import type {
	CalibrationTableDTO,
	CapabilitiesResponse,
	ChapterListItem,
	CoordMode,
	CurationPageDTO,
	CurationPagesResponse,
	CurationReviewQueueResponse,
	CurationRunResponse,
	CurationSummaryDTO,
	CurationThresholdsConfig,
	CurationThresholdsResponse,
	DriftListResponseDTO,
	ExportFormat,
	ExtractedPageListItem,
	FeatureHeadItem,
	GraphCharactersResponse,
	GraphNeighborsResponse,
	HitlClaimItem,
	HitlItemDTO,
	HitlListResponseDTO,
	HitlSpeakerLink,
	MangaListItem,
	PageSetDTO,
	PageSetItemDTO,
	QaSummaryDTO,
	SearchMode,
	SelectionGridPagesResponse,
	SelectionPreviewResponse,
	SelectionSpecV1,
	SemanticExportItem,
	SemanticJobDTO,
	SemanticPageBundle,
	SemanticPageRecord,
	SemanticSearchResponse,
	StageMetricsResponseDTO,
	WhatIfReport,
} from "../types/semantic";
import client from "./client";

let cachedCapabilities: {
	at: number;
	enabled: boolean;
	data: CapabilitiesResponse | null;
} | null = null;

const CACHE_TTL_MS = 30_000;

export async function checkSemanticEnabled(): Promise<boolean> {
	const now = Date.now();
	if (cachedCapabilities && now - cachedCapabilities.at < CACHE_TTL_MS) {
		return cachedCapabilities.enabled;
	}
	try {
		const res = await client.get<CapabilitiesResponse>(
			"/api/semantic/capabilities",
		);
		cachedCapabilities = { at: now, enabled: true, data: res.data };
		return true;
	} catch {
		cachedCapabilities = { at: now, enabled: false, data: null };
		return false;
	}
}

export const semanticApi = {
	getCapabilities: async (): Promise<CapabilitiesResponse> => {
		const res = await client.get<CapabilitiesResponse>(
			"/api/semantic/capabilities",
		);
		cachedCapabilities = {
			at: Date.now(),
			enabled: true,
			data: res.data,
		};
		return res.data;
	},

	// Library helpers for trees/dropdowns
	listMangas: async (
		search = "",
		limit = 60,
	): Promise<{ items: MangaListItem[]; total: number }> => {
		const res = await client.get<{
			items: Array<Record<string, unknown>>;
			total: number;
		}>("/api/manga", { params: { search: search || undefined, limit } });
		const items: MangaListItem[] = (res.data.items || []).map((raw) => ({
			id: String(raw.id ?? raw._id ?? ""),
			title: String(raw.title ?? "Không rõ tên"),
			original_language:
				typeof raw.original_language === "string"
					? raw.original_language
					: undefined,
		}));
		return { items, total: Number(res.data.total || items.length) };
	},

	listMangaChapters: async (mangaId: string): Promise<ChapterListItem[]> => {
		const res = await client.get<{ chapters: ChapterListItem[] }>(
			`/api/manga/${mangaId}/chapters`,
		);
		return res.data.chapters || [];
	},

	// Curation endpoints
	getCurationSummary: async (
		mangaId?: string | null,
	): Promise<CurationSummaryDTO> => {
		const res = await client.get<CurationSummaryDTO>(
			"/api/semantic/curation/summary",
			{ params: mangaId ? { manga_id: mangaId } : undefined },
		);
		return res.data;
	},

	listCurationPages: async (params: {
		manga_id?: string;
		chapter_id?: string;
		status?: string;
		flag?: string;
		q?: string;
		limit?: number;
		cursor?: string;
	}): Promise<CurationPagesResponse> => {
		const res = await client.get<CurationPagesResponse>(
			"/api/semantic/curation/pages",
			{ params },
		);
		return res.data;
	},

	startCurationScan: async (body: {
		manga_ids?: string[];
		chapter_ids?: string[];
		page_uids?: string[];
		force?: boolean;
		what_if?: boolean;
		thresholds?: CurationThresholdsConfig;
	}): Promise<CurationRunResponse | WhatIfReport> => {
		const res = await client.post<CurationRunResponse | WhatIfReport>(
			"/api/semantic/curation/scan",
			body,
		);
		return res.data;
	},

	getCurationRun: async (runId: string): Promise<CurationRunResponse> => {
		const res = await client.get<CurationRunResponse>(
			`/api/semantic/curation/runs/${runId}`,
		);
		return res.data;
	},

	overrideCurationPage: async (
		pageUid: string,
		body: { mode: "force_include" | "force_exclude" | null; note: string },
	): Promise<CurationPageDTO> => {
		const res = await client.patch<CurationPageDTO>(
			`/api/semantic/curation/pages/${encodeURIComponent(pageUid)}/override`,
			body,
		);
		return res.data;
	},

	getReviewQueue: async (params: {
		strategy?: "boundary" | "random" | "stratified";
		limit?: number;
		manga_id?: string;
	}): Promise<CurationReviewQueueResponse> => {
		const res = await client.get<CurationReviewQueueResponse>(
			"/api/semantic/curation/review-queue",
			{ params },
		);
		return res.data;
	},

	recordCurationLabel: async (body: {
		page_uid: string;
		label: "keep" | "junk";
		junk_kind?: string | null;
		note?: string;
		apply_override?: boolean;
	}): Promise<{ label_id: string; page: CurationPageDTO }> => {
		const res = await client.post<{ label_id: string; page: CurationPageDTO }>(
			"/api/semantic/curation/labels",
			body,
		);
		return res.data;
	},

	getThresholds: async (): Promise<CurationThresholdsResponse> => {
		const res = await client.get<CurationThresholdsResponse>(
			"/api/semantic/curation/thresholds",
		);
		return res.data;
	},

	updateThresholds: async (
		thresholds: CurationThresholdsConfig,
	): Promise<CurationThresholdsResponse> => {
		const res = await client.put<CurationThresholdsResponse>(
			"/api/semantic/curation/thresholds",
			{ thresholds },
		);
		return res.data;
	},

	startCalibration: async (body: {
		manga_ids?: string[];
		sample_n?: number;
	}): Promise<{ run_id: string; job_id: string; state: string }> => {
		const res = await client.post<{
			run_id: string;
			job_id: string;
			state: string;
		}>("/api/semantic/curation/calibrate", body);
		return res.data;
	},

	getCalibrationReport: async (runId: string): Promise<CurationRunResponse> => {
		const res = await client.get<CurationRunResponse>(
			`/api/semantic/curation/calibrate/${runId}`,
		);
		return res.data;
	},

	// Selection & Page Sets
	previewSelection: async (body: {
		spec: SelectionSpecV1;
		stages?: string[];
	}): Promise<SelectionPreviewResponse> => {
		const res = await client.post<SelectionPreviewResponse>(
			"/api/semantic/selection/preview",
			body,
		);
		return res.data;
	},

	listSelectionPages: async (params: {
		manga_id: string;
		chapter_id?: string;
		limit?: number;
		cursor?: string;
	}): Promise<SelectionGridPagesResponse> => {
		const res = await client.get<SelectionGridPagesResponse>(
			"/api/semantic/selection/pages",
			{ params },
		);
		return res.data;
	},

	listPageSets: async (): Promise<PageSetDTO[]> => {
		const res = await client.get<PageSetDTO[]>("/api/semantic/page-sets");
		return res.data;
	},

	getPageSet: async (setId: string): Promise<PageSetDTO> => {
		const res = await client.get<PageSetDTO>(
			`/api/semantic/page-sets/${setId}`,
		);
		return res.data;
	},

	getPageSetItems: async (
		setId: string,
		limit = 200,
	): Promise<{ items: PageSetItemDTO[]; total: number }> => {
		const res = await client.get<{ items: PageSetItemDTO[]; total: number }>(
			`/api/semantic/page-sets/${setId}/items`,
			{ params: { limit } },
		);
		return res.data;
	},

	createPageSet: async (body: {
		name: string;
		description?: string;
		kind?: "static" | "dynamic";
		spec?: SelectionSpecV1 | null;
		page_uids?: string[] | null;
		freeze?: boolean;
		tags?: string[];
	}): Promise<PageSetDTO> => {
		const res = await client.post<PageSetDTO>("/api/semantic/page-sets", body);
		return res.data;
	},

	updatePageSet: async (
		setId: string,
		body: {
			name?: string;
			description?: string;
			add_page_uids?: string[];
			remove_page_uids?: string[];
		},
	): Promise<PageSetDTO> => {
		const res = await client.put<PageSetDTO>(
			`/api/semantic/page-sets/${setId}`,
			body,
		);
		return res.data;
	},

	freezePageSet: async (setId: string): Promise<PageSetDTO> => {
		const res = await client.post<PageSetDTO>(
			`/api/semantic/page-sets/${setId}/freeze`,
		);
		return res.data;
	},

	duplicatePageSet: async (
		setId: string,
		name?: string,
	): Promise<PageSetDTO> => {
		const res = await client.post<PageSetDTO>(
			`/api/semantic/page-sets/${setId}/duplicate`,
			name ? { name } : undefined,
		);
		return res.data;
	},

	combinePageSets: async (
		setId: string,
		body: {
			op: "union" | "intersect" | "diff";
			other_set_id: string;
			name: string;
		},
	): Promise<PageSetDTO> => {
		const res = await client.post<PageSetDTO>(
			`/api/semantic/page-sets/${setId}/combine`,
			body,
		);
		return res.data;
	},

	deletePageSet: async (setId: string): Promise<void> => {
		await client.delete(`/api/semantic/page-sets/${setId}`);
	},

	// Jobs & Orchestration (Tab 3 & Tab 4)
	previewJobPlan: async (body: {
		name?: string;
		selection_spec: SelectionSpecV1;
		stages: string[];
		options?: Record<string, unknown>;
	}): Promise<SemanticJobDTO> => {
		const res = await client.post<SemanticJobDTO>("/api/semantic/jobs", body, {
			params: { dry_run: true },
		});
		return res.data;
	},

	createJob: async (body: {
		name?: string;
		selection_spec: SelectionSpecV1;
		stages: string[];
		options?: Record<string, unknown>;
	}): Promise<SemanticJobDTO> => {
		const res = await client.post<SemanticJobDTO>("/api/semantic/jobs", body);
		return res.data;
	},

	listJobs: async (params?: {
		state?: string;
		limit?: number;
	}): Promise<{ items: SemanticJobDTO[]; total: number }> => {
		const res = await client.get<{ items: SemanticJobDTO[]; total: number }>(
			"/api/semantic/jobs",
			{ params },
		);
		return res.data;
	},

	getJob: async (jobId: string): Promise<SemanticJobDTO> => {
		const res = await client.get<SemanticJobDTO>(
			`/api/semantic/jobs/${encodeURIComponent(jobId)}`,
		);
		return res.data;
	},

	pauseJob: async (jobId: string): Promise<SemanticJobDTO> => {
		const res = await client.post<SemanticJobDTO>(
			`/api/semantic/jobs/${encodeURIComponent(jobId)}/pause`,
		);
		return res.data;
	},

	resumeJob: async (jobId: string): Promise<SemanticJobDTO> => {
		const res = await client.post<SemanticJobDTO>(
			`/api/semantic/jobs/${encodeURIComponent(jobId)}/resume`,
		);
		return res.data;
	},

	cancelJob: async (jobId: string): Promise<SemanticJobDTO> => {
		const res = await client.post<SemanticJobDTO>(
			`/api/semantic/jobs/${encodeURIComponent(jobId)}/cancel`,
		);
		return res.data;
	},

	retryJob: async (jobId: string): Promise<SemanticJobDTO> => {
		const res = await client.post<SemanticJobDTO>(
			`/api/semantic/jobs/${encodeURIComponent(jobId)}/retry`,
		);
		return res.data;
	},

	getStageMetrics: async (): Promise<StageMetricsResponseDTO> => {
		const res = await client.get<StageMetricsResponseDTO>(
			"/api/semantic/metrics/stages",
		);
		return res.data;
	},

	// Feature Library & Page Record (Tab 5)
	listExtractedPages: async (params?: {
		manga_id?: string;
		chapter_id?: string;
		stage_key?: string;
		has_bundle?: boolean;
		is_stale?: boolean;
		limit?: number;
		offset?: number;
	}): Promise<{
		items: ExtractedPageListItem[];
		total: number;
		limit: number;
		offset: number;
	}> => {
		const res = await client.get<{
			items: ExtractedPageListItem[];
			total: number;
			limit: number;
			offset: number;
		}>("/api/semantic/pages", { params });
		return res.data;
	},

	getPageRecord: async (
		pageUid: string,
		params?: {
			stages?: string;
			include_payload?: boolean;
			coords?: CoordMode;
		},
	): Promise<SemanticPageRecord> => {
		const res = await client.get<SemanticPageRecord>(
			`/api/semantic/pages/${encodeURIComponent(pageUid)}/record`,
			{ params },
		);
		return res.data;
	},

	getPageFeatures: async (pageUid: string): Promise<FeatureHeadItem[]> => {
		const res = await client.get<FeatureHeadItem[]>(
			`/api/semantic/pages/${encodeURIComponent(pageUid)}/features`,
		);
		return res.data;
	},

	getPageBundle: async (
		pageUid: string,
		coords: CoordMode = "normalized",
	): Promise<SemanticPageBundle> => {
		const res = await client.get<SemanticPageBundle>(
			`/api/semantic/pages/${encodeURIComponent(pageUid)}/bundle`,
			{ params: { coords } },
		);
		return res.data;
	},

	invalidateFeatures: async (body: {
		page_uids?: string[];
		set_id?: string;
		stage_keys: string[];
		reason: string;
	}): Promise<{
		ok: boolean;
		page_count: number;
		invalidated_heads: number;
	}> => {
		const res = await client.post<{
			ok: boolean;
			page_count: number;
			invalidated_heads: number;
		}>("/api/semantic/features/invalidate", body);
		return res.data;
	},

	// Exports (Tab 7)
	createExport: async (body: {
		set_id?: string;
		job_id?: string;
		format?: ExportFormat;
		stages?: string[];
		coords?: CoordMode;
		include_vectors?: boolean;
	}): Promise<SemanticExportItem> => {
		const res = await client.post<SemanticExportItem>(
			"/api/semantic/exports",
			body,
		);
		return res.data;
	},

	listExports: async (): Promise<{
		items: SemanticExportItem[];
		total: number;
	}> => {
		const res = await client.get<{
			items: SemanticExportItem[];
			total: number;
		}>("/api/semantic/exports");
		return res.data;
	},

	getExport: async (exportId: string): Promise<SemanticExportItem> => {
		const res = await client.get<SemanticExportItem>(
			`/api/semantic/exports/${encodeURIComponent(exportId)}`,
		);
		return res.data;
	},

	getExportDownloadUrl: (exportId: string, fileName: string): string =>
		`/api/semantic/exports/${encodeURIComponent(exportId)}/download/${encodeURIComponent(fileName)}`,

	// Phase 3 (`SF-306`): Multi-modal Search
	searchFeatures: async (body: {
		mode: SearchMode;
		page_uid?: string;
		slot?: string;
		vector_stage?: string;
		text?: string;
		tags?: string[];
		scope?: { manga_ids?: string[]; chapter_ids?: string[] };
		k?: number;
	}): Promise<SemanticSearchResponse> => {
		const res = await client.post<SemanticSearchResponse>(
			"/api/semantic/search",
			body,
		);
		return res.data;
	},

	// Phase 4 (`SF-403` / `SF-404` / `SF-406`): QA Gate, HITL & Drift
	getQaSummary: async (): Promise<QaSummaryDTO> => {
		const res = await client.get<QaSummaryDTO>("/api/semantic/qa/summary");
		return res.data;
	},

	listHitlItems: async (params?: {
		status?: string;
		reason?: string;
		manga_id?: string;
		limit?: number;
	}): Promise<HitlListResponseDTO> => {
		const res = await client.get<HitlListResponseDTO>("/api/semantic/qa/hitl", {
			params,
		});
		return res.data;
	},

	resolveHitlItem: async (
		itemId: string,
		body: {
			decision: "accept" | "edit" | "reject";
			edited_claims?: HitlClaimItem[];
			edited_speaker_links?: HitlSpeakerLink[];
			note?: string;
			actor?: string;
		},
	): Promise<HitlItemDTO> => {
		const res = await client.post<HitlItemDTO>(
			`/api/semantic/qa/hitl/${encodeURIComponent(itemId)}/resolve`,
			body,
		);
		return res.data;
	},

	undoHitlItem: async (
		itemId: string,
		body?: {
			reason?: string;
			actor?: string;
		},
	): Promise<HitlItemDTO> => {
		const res = await client.post<HitlItemDTO>(
			`/api/semantic/qa/hitl/${encodeURIComponent(itemId)}/undo`,
			body ?? {},
		);
		return res.data;
	},

	listCalibrationTables: async (): Promise<{
		tables: CalibrationTableDTO[];
		total: number;
	}> => {
		const res = await client.get<{
			tables: CalibrationTableDTO[];
			total: number;
		}>("/api/semantic/qa/calibration");
		return res.data;
	},

	getDrift: async (): Promise<DriftListResponseDTO> => {
		const res = await client.get<DriftListResponseDTO>(
			"/api/semantic/qa/drift",
		);
		return res.data;
	},

	managePublishHold: async (body: {
		action: "lock" | "override";
		reason: string;
		actor?: string;
	}): Promise<{ publish_locked: boolean; reason: string; action: string }> => {
		const res = await client.post<{
			publish_locked: boolean;
			reason: string;
			action: string;
		}>("/api/semantic/qa/publish-hold", body);
		return res.data;
	},

	// Phase 5 (`SF-503` / `SF-506`): MNKG Graph & Characters
	listGraphCharacters: async (params?: {
		manga_id?: string;
		chapter_id?: string;
		limit?: number;
	}): Promise<GraphCharactersResponse> => {
		const res = await client.get<GraphCharactersResponse>(
			"/api/semantic/graph/characters",
			{ params },
		);
		return res.data;
	},

	getGraphNeighbors: async (params: {
		node_id: string;
		hops?: number;
		limit?: number;
	}): Promise<GraphNeighborsResponse> => {
		const res = await client.get<GraphNeighborsResponse>(
			"/api/semantic/graph/neighbors",
			{ params },
		);
		return res.data;
	},
};
