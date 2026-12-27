import axios, { type InternalAxiosRequestConfig } from "axios";
import {
	emitClientAction,
	removeClientAction,
	resolveActionLabel,
	summarizePayload,
	updateClientAction,
} from "@/lib/activityBus";
import { rewriteSafeUrlsInPayload } from "@/lib/coverSafety";

const API_BASE_URL =
	import.meta.env.VITE_API_BASE_URL ??
	(typeof window !== "undefined" &&
	window.location.hostname !== "localhost" &&
	window.location.hostname !== "127.0.0.1"
		? ""
		: "http://localhost:8000");

export const apiUrl = (path: string) =>
	`${API_BASE_URL.replace(/\/$/, "")}/${path.replace(/^\//, "")}`;

export interface ApiErrorDetail {
	code?: string;
	message: string;
	hint?: string;
}

export const apiErrorDetail = (
	error: unknown,
	fallback: string,
): ApiErrorDetail => {
	if (axios.isAxiosError(error)) {
		const raw = error.response?.data?.detail;
		if (typeof raw === "string" && raw.trim()) {
			return { message: raw };
		}
		if (raw && typeof raw === "object") {
			const obj = raw as Record<string, unknown>;
			return {
				code: typeof obj.code === "string" ? obj.code : undefined,
				message:
					typeof obj.message === "string" && obj.message.trim()
						? obj.message
						: fallback,
				hint:
					typeof obj.hint === "string" && obj.hint.trim()
						? obj.hint
						: undefined,
			};
		}
		if (error.code === "ECONNABORTED" || /timeout/i.test(error.message)) {
			return {
				code: "TIMEOUT",
				message:
					"Máy chủ backend phản hồi quá chậm (timeout). Vui lòng kiểm tra backend trên cổng 8000 và thử lại.",
			};
		}
		if (typeof error.message === "string" && error.message.trim()) {
			return { message: `${fallback} (${error.message})` };
		}
	}
	if (error instanceof Error && error.message.trim()) {
		return { message: error.message };
	}
	return { message: fallback };
};

export const apiErrorMessage = (error: unknown, fallback: string) =>
	apiErrorDetail(error, fallback).message;

interface TracedAxiosConfig extends InternalAxiosRequestConfig {
	_activityTraceId?: string;
	_activityStartedAt?: number;
}

export const client = axios.create({
	baseURL: API_BASE_URL,
	headers: {
		"Content-Type": "application/json",
	},
	paramsSerializer: {
		indexes: null, // Axios 1.x+ way to serialize arrays as key=val1&key=val2 instead of key[]=val1
	},
});

client.interceptors.request.use((config) => {
	const traced = config as TracedAxiosConfig;
	traced._activityStartedAt = performance.now();
	const method = (config.method ?? "GET").toUpperCase();
	const url = config.url ?? "";
	if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
		const trace = emitClientAction({
			method,
			url,
			label: resolveActionLabel(method, url),
			status: "pending",
			payloadSummary: summarizePayload(config.data),
		});
		traced._activityTraceId = trace.id;
	}
	return config;
});

client.interceptors.response.use(
	(response) => {
		const traced = response.config as TracedAxiosConfig;
		if (traced._activityTraceId) {
			const dur =
				typeof traced._activityStartedAt === "number"
					? Math.max(
							0,
							Math.round(performance.now() - traced._activityStartedAt),
						)
					: undefined;
			const reqId =
				typeof response.headers?.["x-request-id"] === "string"
					? response.headers["x-request-id"]
					: undefined;
			updateClientAction(traced._activityTraceId, {
				status: "success",
				httpStatus: response.status,
				durationMs: dur,
				requestId: reqId,
			});
		}
		if (response.data && typeof response.data === "object") {
			response.data = rewriteSafeUrlsInPayload(response.data);
		}
		return response;
	},
	(error) => {
		const isCanceled =
			axios.isCancel(error) ||
			(axios.isAxiosError(error) &&
				(error.code === "ERR_CANCELED" ||
					Boolean(error.config?.signal?.aborted)));
		if (isCanceled) {
			const traced = ((axios.isAxiosError(error) ? error.config : undefined) ??
				{}) as TracedAxiosConfig;
			if (traced._activityTraceId) {
				removeClientAction(traced._activityTraceId);
			}
			return Promise.reject(error);
		}
		if (axios.isAxiosError(error)) {
			const traced = (error.config ?? {}) as TracedAxiosConfig;
			const method = (traced.method ?? "GET").toUpperCase();
			const url = traced.url ?? "";
			const httpStatus = error.response?.status;
			const detailCode =
				typeof error.response?.data?.detail === "object"
					? error.response.data.detail?.code
					: undefined;
			// Expected 503 when Semantic module is intentionally disabled or passive background polling should not clutter error telemetry
			const isExpectedSemanticOff =
				httpStatus === 503 && detailCode === "SEMANTIC_DISABLED";
			const isBackgroundProbe =
				method === "GET" &&
				/\/api\/(stream-mode|semantic\/(activity\/|capabilities|settings|worker\/status)|downloads\/tasks)/i.test(
					url,
				);
			const dur =
				typeof traced._activityStartedAt === "number"
					? Math.max(
							0,
							Math.round(performance.now() - traced._activityStartedAt),
						)
					: undefined;
			const fallbackMsg =
				!error.response || error.code === "ERR_NETWORK"
					? "Không thể kết nối tới máy chủ backend"
					: error.message || "Request error";
			const errMsg = apiErrorMessage(error, fallbackMsg);
			const reqId =
				typeof error.response?.headers?.["x-request-id"] === "string"
					? error.response.headers["x-request-id"]
					: undefined;

			if (traced._activityTraceId) {
				updateClientAction(traced._activityTraceId, {
					status: "error",
					httpStatus,
					durationMs: dur,
					requestId: reqId,
					errorDetail: errMsg,
				});
			} else if (!isExpectedSemanticOff && !isBackgroundProbe && url) {
				emitClientAction({
					method,
					url,
					label: resolveActionLabel(method, url),
					status: "error",
					httpStatus,
					durationMs: dur,
					requestId: reqId,
					errorDetail: errMsg,
				});
			}
		}
		return Promise.reject(error);
	},
);

export default client;
