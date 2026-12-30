import { apiUrl } from "@/api/client";
import {
	type ClientTransferPhase,
	emitClientAction,
	removeClientTransfer,
	updateClientAction,
	upsertClientTransfer,
} from "@/lib/activityBus";
import { formatBytes } from "@/lib/semanticFormat";

export interface DownloadProgressSnapshot {
	phase: ClientTransferPhase;
	phaseLabel: string;
	loadedBytes: number;
	totalBytes: number | null;
	progressPct: number;
	speedBps: number | null;
	elapsedSec: number;
}

export interface DownloadFileOptions {
	url: string;
	filename: string;
	label?: string;
	operationId?: string;
	onProgress?: (snap: DownloadProgressSnapshot) => void;
	signal?: AbortSignal;
}

function appendOperationId(rawUrl: string, operationId?: string): string {
	if (!operationId) return rawUrl;
	try {
		const isAbs = /^https?:\/\//i.test(rawUrl);
		const parsed = new URL(
			rawUrl,
			isAbs ? undefined : "http://localhost.local",
		);
		if (!parsed.searchParams.has("operation_id")) {
			parsed.searchParams.set("operation_id", operationId);
		}
		if (isAbs) return parsed.toString();
		return `${parsed.pathname}${parsed.search}${parsed.hash}`;
	} catch {
		const sep = rawUrl.includes("?") ? "&" : "?";
		return `${rawUrl}${sep}operation_id=${encodeURIComponent(operationId)}`;
	}
}

function parseFilenameFromHeader(
	disposition: string | null,
	fallback: string,
): string {
	if (!disposition) return fallback;
	const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
	if (utf8Match?.[1]) {
		try {
			return decodeURIComponent(
				utf8Match[1].trim().replace(/^["']|["']$/g, ""),
			);
		} catch {
			return utf8Match[1].trim();
		}
	}
	const plainMatch = disposition.match(/filename=([^;]+)/i);
	if (plainMatch?.[1]) {
		return plainMatch[1].trim().replace(/^["']|["']$/g, "");
	}
	return fallback;
}

async function extractErrorMessage(res: Response): Promise<string> {
	try {
		const contentType = res.headers.get("content-type") ?? "";
		if (contentType.includes("application/json")) {
			const json = (await res.json()) as {
				detail?: string | { message?: string; code?: string };
			};
			if (typeof json.detail === "string" && json.detail.trim()) {
				return json.detail;
			}
			if (json.detail && typeof json.detail === "object") {
				const msg = json.detail.message?.trim();
				if (msg) return msg;
			}
		} else {
			const txt = (await res.text()).trim();
			if (txt) return txt.slice(0, 240);
		}
	} catch {
		// Fall through to HTTP status text
	}
	return `Không thể tải tệp (HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""}).`;
}

export async function downloadFileWithProgress(
	options: DownloadFileOptions,
): Promise<{ filename: string; bytes: number }> {
	const {
		url,
		filename: requestedFilename,
		label,
		operationId,
		onProgress,
		signal,
	} = options;

	const withOpUrl = appendOperationId(url, operationId);
	const resolvedUrl = /^https?:\/\//i.test(withOpUrl)
		? withOpUrl
		: apiUrl(withOpUrl);

	const transferId = `dl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
	const startedAtMs = Date.now();
	const startedPerf = performance.now();
	const actionLabel = label ?? `Tải xuống ${requestedFilename}`;

	const actionTrace = emitClientAction({
		method: "GET",
		url: withOpUrl,
		label: actionLabel,
		status: "pending",
		payloadSummary: requestedFilename,
	});

	const report = (
		snap: DownloadProgressSnapshot,
		fname = requestedFilename,
	) => {
		upsertClientTransfer({
			id: transferId,
			filename: fname,
			label: actionLabel,
			phase: snap.phase,
			phaseLabel: snap.phaseLabel,
			loadedBytes: snap.loadedBytes,
			totalBytes: snap.totalBytes,
			progressPct: snap.progressPct,
			speedBps: snap.speedBps,
			startedAtMs,
			operationId,
		});
		onProgress?.(snap);
	};

	report({
		phase: "preparing",
		phaseLabel: "Đang chuẩn bị dữ liệu trên máy chủ…",
		loadedBytes: 0,
		totalBytes: null,
		progressPct: 4,
		speedBps: null,
		elapsedSec: 0,
	});

	try {
		const res = await fetch(resolvedUrl, {
			method: "GET",
			signal,
			credentials: "include",
		});

		if (!res.ok) {
			const msg = await extractErrorMessage(res);
			updateClientAction(actionTrace.id, {
				status: "error",
				httpStatus: res.status,
				durationMs: Math.round(performance.now() - startedPerf),
				errorDetail: msg,
			});
			throw new Error(msg);
		}

		const finalFilename = parseFilenameFromHeader(
			res.headers.get("content-disposition"),
			requestedFilename,
		);
		const rawLen = res.headers.get("content-length");
		const parsedLen = rawLen ? Number.parseInt(rawLen, 10) : Number.NaN;
		const totalBytes =
			Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : null;

		let blob: Blob;
		let loadedBytes = 0;

		if (res.body && typeof res.body.getReader === "function") {
			const reader = res.body.getReader();
			const chunks: BlobPart[] = [];
			const dlStartedPerf = performance.now();
			let lastReportPerf = 0;
			let smoothedSpeed: number | null = null;

			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				if (value) {
					chunks.push(value);
					loadedBytes += value.byteLength;
					const nowPerf = performance.now();
					if (nowPerf - lastReportPerf >= 80) {
						lastReportPerf = nowPerf;
						const elapsedDlSec = Math.max(
							0.05,
							(nowPerf - dlStartedPerf) / 1000,
						);
						const instantSpeed = loadedBytes / elapsedDlSec;
						smoothedSpeed =
							smoothedSpeed == null
								? instantSpeed
								: smoothedSpeed * 0.6 + instantSpeed * 0.4;
						const pct = totalBytes
							? Math.min(
									98,
									Math.max(8, Math.round((loadedBytes / totalBytes) * 100)),
								)
							: Math.min(92, 15 + Math.round(Math.log10(loadedBytes + 1) * 10));
						report(
							{
								phase: "downloading",
								phaseLabel: totalBytes
									? `Đang tải về máy (${formatBytes(loadedBytes)} / ${formatBytes(totalBytes)})`
									: `Đang tải về máy (${formatBytes(loadedBytes)})`,
								loadedBytes,
								totalBytes,
								progressPct: pct,
								speedBps: smoothedSpeed,
								elapsedSec: (nowPerf - startedPerf) / 1000,
							},
							finalFilename,
						);
					}
				}
			}

			blob = new Blob(chunks, {
				type: res.headers.get("content-type") || "application/octet-stream",
			});
			loadedBytes = blob.size || loadedBytes;
		} else {
			blob = await res.blob();
			loadedBytes = blob.size;
		}

		report(
			{
				phase: "saving",
				phaseLabel: `Đang lưu ${finalFilename} (${formatBytes(loadedBytes)})…`,
				loadedBytes,
				totalBytes: totalBytes ?? loadedBytes,
				progressPct: 100,
				speedBps: null,
				elapsedSec: (performance.now() - startedPerf) / 1000,
			},
			finalFilename,
		);

		const objUrl = URL.createObjectURL(blob);
		try {
			const a = document.createElement("a");
			a.href = objUrl;
			a.download = finalFilename;
			a.rel = "noopener";
			document.body.appendChild(a);
			a.click();
			a.remove();
		} finally {
			window.setTimeout(() => URL.revokeObjectURL(objUrl), 5_000);
		}

		updateClientAction(actionTrace.id, {
			status: "success",
			httpStatus: res.status,
			durationMs: Math.round(performance.now() - startedPerf),
			payloadSummary: `${finalFilename} · ${formatBytes(loadedBytes)}`,
		});

		return { filename: finalFilename, bytes: loadedBytes };
	} catch (err) {
		const msg =
			err instanceof Error ? err.message : "Không thể tải tệp về máy.";
		updateClientAction(actionTrace.id, {
			status: "error",
			durationMs: Math.round(performance.now() - startedPerf),
			errorDetail: msg,
		});
		throw err;
	} finally {
		removeClientTransfer(transferId);
	}
}
