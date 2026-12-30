export type ClientActionStatus = "pending" | "success" | "error";

export interface ClientActionTrace {
	id: string;
	ts: string;
	method: string;
	url: string;
	label: string;
	status: ClientActionStatus;
	httpStatus?: number;
	durationMs?: number;
	requestId?: string;
	payloadSummary?: string;
	errorDetail?: string;
}

const MAX_CLIENT_ACTIONS = 150;
const SENSITIVE_KEY_RE =
	/^(api[_-]?key|token|secret|password|authorization|gemini_api_key|vlm_openai_api_key)$/i;

let actionsStore: ClientActionTrace[] = [];
const listeners = new Set<() => void>();
let seqCounter = 0;

function notify() {
	for (const fn of listeners) {
		fn();
	}
}

export function subscribeClientActions(fn: () => void): () => void {
	listeners.add(fn);
	return () => {
		listeners.delete(fn);
	};
}

export function getClientActions(): ClientActionTrace[] {
	return actionsStore;
}

export function clearClientActions(): void {
	actionsStore = [];
	notify();
}

export function summarizePayload(data: unknown): string | undefined {
	if (data == null) return undefined;
	if (typeof FormData !== "undefined" && data instanceof FormData) {
		return "[FormData upload]";
	}
	if (typeof data !== "object") {
		const s = String(data);
		return s.length > 140 ? `${s.slice(0, 140)}…` : s;
	}
	try {
		const entries: string[] = [];
		for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
			if (entries.length >= 6) {
				entries.push("…");
				break;
			}
			if (SENSITIVE_KEY_RE.test(k)) {
				entries.push(`${k}=***`);
				continue;
			}
			if (Array.isArray(v)) {
				entries.push(`${k}=[${v.length}]`);
			} else if (v && typeof v === "object") {
				entries.push(`${k}={…}`);
			} else {
				const vs = String(v);
				entries.push(`${k}=${vs.length > 32 ? `${vs.slice(0, 32)}…` : vs}`);
			}
		}
		return entries.join(", ") || undefined;
	} catch {
		return undefined;
	}
}

const EXACT_ROUTE_LABELS: Array<[RegExp, string]> = [
	[
		/\/api\/semantic\/pipelines\/[^/]+\/recover/i,
		"Khôi phục Auto-Pipeline treo",
	],
	[/\/api\/semantic\/pipelines\/[^/]+\/pause/i, "Tạm dừng Auto-Pipeline"],
	[/\/api\/semantic\/pipelines\/[^/]+\/resume/i, "Tiếp tục Auto-Pipeline"],
	[/\/api\/semantic\/pipelines\/[^/]+\/cancel/i, "Hủy Auto-Pipeline"],
	[/\/api\/semantic\/pipelines\/[^/]+\/retry/i, "Chạy lại Auto-Pipeline"],
	[/\/api\/semantic\/pipelines$/i, "Khởi chạy Auto-Pipeline"],
	[/\/api\/semantic\/curation\/scan/i, "Quét tinh tuyển trang"],
	[/\/api\/semantic\/curation\/pages\/.*\/override/i, "Ghi đè tinh tuyển"],
	[/\/api\/semantic\/curation\/thresholds/i, "Cập nhật ngưỡng tinh tuyển"],
	[/\/api\/semantic\/page-sets/i, "Thao tác Tập trang"],
	[/\/api\/semantic\/jobs\/[^/]+\/pause/i, "Tạm dừng Job trích xuất"],
	[/\/api\/semantic\/jobs\/[^/]+\/resume/i, "Tiếp tục Job trích xuất"],
	[/\/api\/semantic\/jobs\/[^/]+\/cancel/i, "Hủy Job trích xuất"],
	[/\/api\/semantic\/jobs\/[^/]+\/retry/i, "Chạy lại đơn vị lỗi"],
	[/\/api\/semantic\/jobs$/i, "Tạo & chạy Job trích xuất"],
	[/\/api\/semantic\/worker\/start/i, "Khởi động Worker Semantic"],
	[/\/api\/semantic\/worker\/stop/i, "Dừng Worker Semantic"],
	[/\/api\/semantic\/worker\/restart/i, "Khởi động lại Worker Semantic"],
	[/\/api\/semantic\/worker\/release-gpu/i, "Giải phóng VRAM phiên Warm"],
	[/\/api\/semantic\/models\/.*\/install/i, "Tải & cài đặt Model AI"],
	[/\/api\/semantic\/models\/.*\/verify/i, "Kiểm tra checksum Model AI"],
	[/\/api\/semantic\/settings/i, "Cập nhật cấu hình Semantic Lab"],
	[/\/api\/semantic\/pages\/.+\/audit\.pdf/i, "Tạo & tải PDF kiểm định trang"],
	[
		/\/api\/semantic\/pages\/.+\/audit-bundle\.zip/i,
		"Tạo & tải gói AI kiểm định trang (.zip)",
	],
	[/\/api\/semantic\/exports\/.+\/audit-pdf/i, "Tạo PDF & gói kiểm định AI"],
	[/\/api\/semantic\/exports\/.+\/download\//i, "Tải tệp gói xuất dữ liệu"],
	[/\/api\/semantic\/exports/i, "Đóng gói xuất dữ liệu Semantic"],
	[/\/api\/semantic\/qa\/hitl/i, "Duyệt HITL chất lượng"],
	[/\/api\/semantic\/ops\/tasks/i, "Chạy tác vụ chẩn đoán Ops"],
	[/\/api\/downloads/i, "Thao tác tải chương truyện"],
	[/\/api\/sync/i, "Đồng bộ MangaDex / Tracker"],
	[/\/api\/vision/i, "Quét OCR / Panel Vision"],
	[/\/api\/translation/i, "Thao tác Translation Studio"],
	[/\/api\/reviews/i, "Lưu / cập nhật bài Review"],
	[/\/api\/chapters/i, "Thao tác dữ liệu Chapter"],
	[/\/api\/manga/i, "Cập nhật thư viện Manga"],
	[/\/api\/settings/i, "Lưu Global Settings"],
];

export function resolveActionLabel(method: string, rawUrl: string): string {
	const upper = method.toUpperCase();
	const pathOnly = rawUrl.split("?")[0] ?? rawUrl;
	for (const [rx, label] of EXACT_ROUTE_LABELS) {
		if (rx.test(pathOnly)) {
			return `${label} (${upper})`;
		}
	}
	return `${upper} ${pathOnly}`;
}

export function emitClientAction(
	partial: Omit<ClientActionTrace, "id" | "ts">,
): ClientActionTrace {
	seqCounter += 1;
	const trace: ClientActionTrace = {
		id: `act-${Date.now()}-${seqCounter}`,
		ts: new Date().toISOString(),
		...partial,
	};
	actionsStore = [trace, ...actionsStore].slice(0, MAX_CLIENT_ACTIONS);
	notify();
	return trace;
}

export function updateClientAction(
	id: string,
	patch: Partial<ClientActionTrace>,
): void {
	let changed = false;
	actionsStore = actionsStore.map((item) => {
		if (item.id !== id) return item;
		changed = true;
		return { ...item, ...patch };
	});
	if (changed) {
		notify();
	}
}

export function removeClientAction(id: string): void {
	const next = actionsStore.filter((item) => item.id !== id);
	if (next.length !== actionsStore.length) {
		actionsStore = next;
		notify();
	}
}

export type ClientTransferPhase = "preparing" | "downloading" | "saving";

export interface ClientTransferProgress {
	id: string;
	filename: string;
	label: string;
	phase: ClientTransferPhase;
	phaseLabel: string;
	loadedBytes: number;
	totalBytes: number | null;
	progressPct: number;
	speedBps: number | null;
	startedAtMs: number;
	operationId?: string;
}

let transfersStore: ClientTransferProgress[] = [];
const transferListeners = new Set<() => void>();

function notifyTransfers() {
	for (const fn of transferListeners) {
		fn();
	}
}

export function subscribeClientTransfers(fn: () => void): () => void {
	transferListeners.add(fn);
	return () => {
		transferListeners.delete(fn);
	};
}

export function getClientTransfers(): ClientTransferProgress[] {
	return transfersStore;
}

export function upsertClientTransfer(item: ClientTransferProgress): void {
	const idx = transfersStore.findIndex((t) => t.id === item.id);
	if (idx === -1) {
		transfersStore = [item, ...transfersStore];
	} else {
		transfersStore = transfersStore.map((t) => (t.id === item.id ? item : t));
	}
	notifyTransfers();
}

export function removeClientTransfer(id: string): void {
	const next = transfersStore.filter((t) => t.id !== id);
	if (next.length !== transfersStore.length) {
		transfersStore = next;
		notifyTransfers();
	}
}
