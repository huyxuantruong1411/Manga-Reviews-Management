export interface DatasetSchemaField {
	name: string;
	type: string;
}

export interface DatasetManifestEntry {
	name: string;
	enabled: boolean;
	relative_path?: string;
	rows?: number;
	bytes?: number;
	sha256?: string;
	mime_type?: string;
	schema?: DatasetSchemaField[];
	grain: string;
	description: string;
	max_rows?: number;
	max_bytes?: number;
	reliability_counts?: Record<string, number>;
}

export type AnalyticsPipelineMode = "full" | "rebuild_latest";
export type AnalyticsPipelineState =
	| "idle"
	| "running"
	| "cancelling"
	| "succeeded"
	| "failed"
	| "cancelled";

export interface AnalyticsPipelineStatus {
	job_id: string | null;
	status: AnalyticsPipelineState;
	mode: AnalyticsPipelineMode | null;
	stage: string;
	progress_pct: number;
	started_at: string | null;
	completed_at: string | null;
	last_release_id: string | null;
	error_message: string | null;
	recent_logs: string[];
	available_bronze_snapshots: string[];
}

export interface ReleaseActivateResult {
	active_release_id: string;
	snapshot_date: string | null;
	published_at: string;
}

export interface ReleaseSummaryItem {
	release_id: string;
	created_at: string;
	snapshot_date: string | null;
	pipeline_version: string | null;
	metric_definition_version: string | null;
	status: string;
	enabled_datasets: number;
	has_insight_feed: boolean;
	has_manga_profile: boolean;
	is_active: boolean;
}

export interface ReleaseManifest {
	release_id: string;
	created_at: string;
	snapshot_date: string;
	pipeline_version: string;
	min_ui_version: string;
	metric_definition_version: string;
	git_commit?: string | null;
	status: string;
	data_classification: string;
	privacy_notice: string;
	source_summary: Record<
		string,
		{ snapshot_date: string; document_count: number }
	>;
	datasets: Record<string, DatasetManifestEntry>;
}

export class AnalyticsLabApiError extends Error {
	statusCode: number;
	constructor(message: string, statusCode: number) {
		super(message);
		this.name = "AnalyticsLabApiError";
		this.statusCode = statusCode;
	}
}

export async function fetchActiveManifest(): Promise<ReleaseManifest> {
	const resp = await fetch("/api/analytics-lab/manifest", {
		headers: { Accept: "application/json" },
	});
	if (!resp.ok) {
		const text = await resp.text().catch(() => "");
		throw new AnalyticsLabApiError(
			text || `Failed to load Analytics Lab manifest (${resp.status})`,
			resp.status,
		);
	}
	return (await resp.json()) as ReleaseManifest;
}

export async function fetchReleaseManifest(
	releaseId: string,
): Promise<ReleaseManifest> {
	const safeRelease = encodeURIComponent(releaseId);
	const resp = await fetch(
		`/api/analytics-lab/releases/${safeRelease}/manifest`,
		{
			headers: { Accept: "application/json" },
		},
	);
	if (!resp.ok) {
		const text = await resp.text().catch(() => "");
		throw new AnalyticsLabApiError(
			text || `Failed to load manifest for ${releaseId} (${resp.status})`,
			resp.status,
		);
	}
	return (await resp.json()) as ReleaseManifest;
}

export async function fetchReleasesList(
	limit = 50,
): Promise<ReleaseSummaryItem[]> {
	const resp = await fetch(`/api/analytics-lab/releases?limit=${limit}`, {
		headers: { Accept: "application/json" },
	});
	if (!resp.ok) {
		return [];
	}
	return (await resp.json()) as ReleaseSummaryItem[];
}

export async function fetchDatasetArrowBuffer(
	releaseId: string,
	datasetName: string,
): Promise<ArrayBuffer> {
	const safeRelease = encodeURIComponent(releaseId);
	const safeDataset = encodeURIComponent(datasetName);
	const resp = await fetch(
		`/api/analytics-lab/releases/${safeRelease}/datasets/${safeDataset}.arrow`,
	);
	if (!resp.ok) {
		const text = await resp.text().catch(() => "");
		throw new AnalyticsLabApiError(
			text ||
				`Failed to fetch Arrow stream for ${datasetName} (${resp.status})`,
			resp.status,
		);
	}
	const buf = await resp.arrayBuffer();
	if (buf.byteLength === 0) {
		throw new Error(`Received empty Arrow IPC stream for ${datasetName}.`);
	}
	return buf;
}

export async function fetchPipelineStatus(): Promise<AnalyticsPipelineStatus> {
	const resp = await fetch("/api/analytics-lab/pipeline/status", {
		headers: { Accept: "application/json" },
	});
	if (!resp.ok) {
		const text = await resp.text().catch(() => "");
		throw new AnalyticsLabApiError(
			text || `Không thể lấy trạng thái pipeline (${resp.status})`,
			resp.status,
		);
	}
	return (await resp.json()) as AnalyticsPipelineStatus;
}

export async function triggerPipelineRun(
	mode: AnalyticsPipelineMode = "full",
	forceExtract = false,
): Promise<AnalyticsPipelineStatus> {
	const resp = await fetch("/api/analytics-lab/pipeline/run", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json",
		},
		body: JSON.stringify({ mode, force_extract: forceExtract }),
	});
	if (!resp.ok) {
		const text = await resp.text().catch(() => "");
		throw new AnalyticsLabApiError(
			text || `Không thể khởi chạy cập nhật dữ liệu (${resp.status})`,
			resp.status,
		);
	}
	return (await resp.json()) as AnalyticsPipelineStatus;
}

export async function cancelPipelineRun(): Promise<AnalyticsPipelineStatus> {
	const resp = await fetch("/api/analytics-lab/pipeline/cancel", {
		method: "POST",
		headers: { Accept: "application/json" },
	});
	if (!resp.ok) {
		const text = await resp.text().catch(() => "");
		throw new AnalyticsLabApiError(
			text || `Không thể hủy tiến trình (${resp.status})`,
			resp.status,
		);
	}
	return (await resp.json()) as AnalyticsPipelineStatus;
}

export async function activateRelease(
	releaseId: string,
): Promise<ReleaseActivateResult> {
	const safeRelease = encodeURIComponent(releaseId);
	const resp = await fetch(
		`/api/analytics-lab/releases/${safeRelease}/activate`,
		{
			method: "POST",
			headers: { Accept: "application/json" },
		},
	);
	if (!resp.ok) {
		const text = await resp.text().catch(() => "");
		throw new AnalyticsLabApiError(
			text || `Không thể kích hoạt phiên bản ${releaseId} (${resp.status})`,
			resp.status,
		);
	}
	return (await resp.json()) as ReleaseActivateResult;
}
