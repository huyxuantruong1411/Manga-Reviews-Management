import type {
	ActiveExportOperationDTO,
	ActivitySnapshotDTO,
	AdminBackfillResponseDTO,
	AdminReconcileResponseDTO,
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
	ExportDqReportDTO,
	ExportFormat,
	ExtractedMangasSummaryResponse,
	ExtractedPageListItem,
	FeatureHeadItem,
	GoldCsvImportResponse,
	GoldEvalRunDTO,
	GoldenLabelItemDTO,
	GoldenSummaryDTO,
	GoldLabelType,
	GraphCharactersResponse,
	GraphNeighborsResponse,
	HitlClaimItem,
	HitlItemDTO,
	HitlListResponseDTO,
	HitlSpeakerLink,
	MangaListItem,
	PageSetDTO,
	PageSetItemDTO,
	PipelineCreatePayload,
	PipelineRecoverPayload,
	PipelineResumePayload,
	PipelineRunDTO,
	QaPolicyResponseDTO,
	QaSummaryDTO,
	SearchMode,
	SelectionGridPagesResponse,
	SelectionPreviewResponse,
	SelectionSpecV1,
	SemanticExportItem,
	SemanticGuiSettingsDTO,
	SemanticGuiSettingsUpdatePayload,
	SemanticJobDTO,
	SemanticModelCatalogItemDTO,
	SemanticOpsTaskDTO,
	SemanticPageBundle,
	SemanticPageRecord,
	SemanticSearchResponse,
	SemanticWorkerStatusDTO,
	StageMetricsResponseDTO,
	WhatIfReport,
} from "../types/semantic";
import client, { apiUrl } from "./client";

let cachedCapabilities: {
	at: number;
	enabled: boolean;
	data: CapabilitiesResponse | null;
} | null = null;

const CACHE_TTL_MS = 30_000;

export function invalidateSemanticCapabilitiesCache(): void {
	cachedCapabilities = null;
}

export function notifySemanticConfigChanged(): void {
	invalidateSemanticCapabilitiesCache();
	if (typeof window !== "undefined") {
		window.dispatchEvent(new CustomEvent("semantic:config-changed"));
	}
}

export async function checkSemanticEnabled(): Promise<boolean> {
	const now = Date.now();
	if (cachedCapabilities && now - cachedCapabilities.at < CACHE_TTL_MS) {
		return cachedCapabilities.enabled;
	}
	try {
		const res = await client.get<CapabilitiesResponse>(
			"/api/semantic/capabilities",
			{ timeout: 8000 },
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
			{ timeout: 8000 },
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

	getMangaById: async (mangaId: string): Promise<MangaListItem | null> => {
		const res = await client.get<Record<string, unknown>>(
			`/api/manga/${encodeURIComponent(mangaId)}`,
		);
		const raw = res.data;
		const id = String(raw.id ?? raw._id ?? mangaId);
		if (!id) return null;
		return {
			id,
			title: String(raw.title ?? "Không rõ tên"),
			original_language:
				typeof raw.original_language === "string"
					? raw.original_language
					: undefined,
		};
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

	listExtractedMangasSummary:
		async (): Promise<ExtractedMangasSummaryResponse> => {
			const res = await client.get<ExtractedMangasSummaryResponse>(
				"/api/semantic/pages/summary-by-manga",
			);
			return res.data;
		},

	// Exports (Tab 7)
	createExport: async (body: {
		set_id?: string;
		job_id?: string;
		manga_id?: string;
		chapter_ids?: string[];
		page_uids?: string[];
		format?: ExportFormat;
		stages?: string[];
		coords?: CoordMode;
		include_vectors?: boolean;
		compact?: boolean;
		note?: string;
		include_layers?: boolean;
		include_original?: boolean;
		include_page_images?: boolean;
		include_pdf?: boolean;
		overlay_layers?: string[];
		pdf_max_pages?: number;
		operation_id?: string;
	}): Promise<SemanticExportItem> => {
		const res = await client.post<SemanticExportItem>(
			"/api/semantic/exports",
			body,
			body.format === "audit_pdf" ? { timeout: 300_000 } : undefined,
		);
		return res.data;
	},

	getExportOperationStatus: async (
		operationId: string,
	): Promise<ActiveExportOperationDTO> => {
		const res = await client.get<ActiveExportOperationDTO>(
			`/api/semantic/exports/operations/${encodeURIComponent(operationId)}`,
		);
		return res.data;
	},

	generateExportAuditPdf: async (
		exportId: string,
		body?: {
			include_layers?: boolean;
			include_original?: boolean;
			include_page_images?: boolean;
			include_pdf?: boolean;
			overlay_layers?: string[];
			pdf_max_pages?: number;
			force?: boolean;
			operation_id?: string;
		},
	): Promise<SemanticExportItem> => {
		const res = await client.post<SemanticExportItem>(
			`/api/semantic/exports/${encodeURIComponent(exportId)}/audit-pdf`,
			body ?? {},
			{ timeout: 300_000 },
		);
		return res.data;
	},

	getPageAuditPdfUrl: (
		pageUid: string,
		params?: {
			coords?: CoordMode;
			layers?: string[];
			include_layers?: boolean;
			include_original?: boolean;
			compact?: boolean;
			operation_id?: string;
		},
	): string => {
		const qs = new URLSearchParams();
		if (params?.coords) qs.set("coords", params.coords);
		if (params?.layers && params.layers.length > 0) {
			qs.set("layers", params.layers.join(","));
		}
		if (params?.include_layers !== undefined) {
			qs.set("include_layers", String(params.include_layers));
		}
		if (params?.include_original !== undefined) {
			qs.set("include_original", String(params.include_original));
		}
		if (params?.compact !== undefined) {
			qs.set("compact", String(params.compact));
		}
		if (params?.operation_id) {
			qs.set("operation_id", params.operation_id);
		}
		const query = qs.toString();
		return `/api/semantic/pages/${encodeURIComponent(pageUid)}/audit.pdf${query ? `?${query}` : ""}`;
	},

	getPageAuditBundleUrl: (
		pageUid: string,
		params?: {
			coords?: CoordMode;
			layers?: string[];
			include_layers?: boolean;
			include_original?: boolean;
			compact?: boolean;
			operation_id?: string;
		},
	): string => {
		const qs = new URLSearchParams();
		if (params?.coords) qs.set("coords", params.coords);
		if (params?.layers && params.layers.length > 0) {
			qs.set("layers", params.layers.join(","));
		}
		if (params?.include_layers !== undefined) {
			qs.set("include_layers", String(params.include_layers));
		}
		if (params?.include_original !== undefined) {
			qs.set("include_original", String(params.include_original));
		}
		if (params?.compact !== undefined) {
			qs.set("compact", String(params.compact));
		}
		if (params?.operation_id) {
			qs.set("operation_id", params.operation_id);
		}
		const query = qs.toString();
		return `/api/semantic/pages/${encodeURIComponent(pageUid)}/audit-bundle.zip${query ? `?${query}` : ""}`;
	},

	updateExportNote: async (
		exportId: string,
		note: string | null,
	): Promise<SemanticExportItem> => {
		const res = await client.patch<SemanticExportItem>(
			`/api/semantic/exports/${encodeURIComponent(exportId)}`,
			{ note },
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

	runExportDqReport: async (exportId: string): Promise<ExportDqReportDTO> => {
		const res = await client.post<ExportDqReportDTO>(
			`/api/semantic/exports/${encodeURIComponent(exportId)}/dq-report`,
		);
		return res.data;
	},

	getExportDqReport: async (exportId: string): Promise<ExportDqReportDTO> => {
		const res = await client.get<ExportDqReportDTO>(
			`/api/semantic/exports/${encodeURIComponent(exportId)}/dq-report`,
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

	bulkResolveHitl: async (body: {
		reason: string;
		decision: "accept" | "reject";
		note?: string;
		actor?: string;
		limit?: number;
	}): Promise<{
		resolved_count: number;
		failed_ids: string[];
		drained_overflow_count: number;
		open_count: number;
		queue_overflow_count: number;
	}> => {
		const res = await client.post("/api/semantic/qa/hitl/bulk-resolve", body);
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

	// Full GUI Settings, Worker, Models, QA Policy & Ops (`UP-GUI`)
	getGuiSettings: async (): Promise<SemanticGuiSettingsDTO> => {
		const res = await client.get<SemanticGuiSettingsDTO>(
			"/api/semantic/settings",
		);
		return res.data;
	},

	updateGuiSettings: async (
		body: SemanticGuiSettingsUpdatePayload,
	): Promise<SemanticGuiSettingsDTO> => {
		const res = await client.put<SemanticGuiSettingsDTO>(
			"/api/semantic/settings",
			body,
		);
		notifySemanticConfigChanged();
		return res.data;
	},

	resetGuiSettings: async (body?: {
		persist_to_env?: boolean;
	}): Promise<SemanticGuiSettingsDTO> => {
		const res = await client.post<SemanticGuiSettingsDTO>(
			"/api/semantic/settings/reset",
			body ?? { persist_to_env: true },
		);
		notifySemanticConfigChanged();
		return res.data;
	},

	getWorkerStatus: async (): Promise<SemanticWorkerStatusDTO> => {
		const res = await client.get<SemanticWorkerStatusDTO>(
			"/api/semantic/worker/status",
		);
		return res.data;
	},

	startWorker: async (): Promise<{ running: boolean; pid: number | null }> => {
		const res = await client.post<{ running: boolean; pid: number | null }>(
			"/api/semantic/worker/start",
		);
		return res.data;
	},

	stopWorker: async (): Promise<{ running: boolean; stopped: boolean }> => {
		const res = await client.post<{ running: boolean; stopped: boolean }>(
			"/api/semantic/worker/stop",
		);
		return res.data;
	},

	restartWorker: async (): Promise<{
		running: boolean;
		pid: number | null;
	}> => {
		const res = await client.post<{ running: boolean; pid: number | null }>(
			"/api/semantic/worker/restart",
		);
		return res.data;
	},

	releaseWarmGpu: async (): Promise<SemanticWorkerStatusDTO> => {
		const res = await client.post<SemanticWorkerStatusDTO>(
			"/api/semantic/worker/release-gpu",
		);
		return res.data;
	},

	listModels: async (): Promise<{
		items: SemanticModelCatalogItemDTO[];
		total: number;
	}> => {
		const res = await client.get<{
			items: SemanticModelCatalogItemDTO[];
			total: number;
		}>("/api/semantic/models");
		return res.data;
	},

	planModels: async (body?: {
		model_keys?: string[];
		acknowledge_license?: boolean;
	}): Promise<{ items: Array<Record<string, unknown>> }> => {
		const res = await client.post<{ items: Array<Record<string, unknown>> }>(
			"/api/semantic/models/plan",
			body ?? {},
		);
		return res.data;
	},

	installModel: async (
		modelKey: string,
		body?: { acknowledge_license?: boolean },
	): Promise<SemanticOpsTaskDTO> => {
		const res = await client.post<SemanticOpsTaskDTO>(
			`/api/semantic/models/${encodeURIComponent(modelKey)}/install`,
			body ?? {},
		);
		return res.data;
	},

	verifyModel: async (
		modelKey: string,
		body?: { verify_file_hashes?: boolean },
	): Promise<SemanticOpsTaskDTO> => {
		const res = await client.post<SemanticOpsTaskDTO>(
			`/api/semantic/models/${encodeURIComponent(modelKey)}/verify`,
			body ?? { verify_file_hashes: true },
		);
		return res.data;
	},

	uninstallModel: async (
		modelKey: string,
	): Promise<{ model_key: string; removed: boolean }> => {
		const res = await client.delete<{ model_key: string; removed: boolean }>(
			`/api/semantic/models/${encodeURIComponent(modelKey)}`,
		);
		return res.data;
	},

	getQaPolicy: async (): Promise<QaPolicyResponseDTO> => {
		const res = await client.get<QaPolicyResponseDTO>(
			"/api/semantic/qa/policy",
		);
		return res.data;
	},

	updateQaPolicy: async (body: {
		config: Record<string, unknown>;
		actor?: string;
	}): Promise<QaPolicyResponseDTO> => {
		const res = await client.put<QaPolicyResponseDTO>(
			"/api/semantic/qa/policy",
			body,
		);
		return res.data;
	},

	resetQaPolicy: async (): Promise<QaPolicyResponseDTO> => {
		const res = await client.post<QaPolicyResponseDTO>(
			"/api/semantic/qa/policy/reset",
		);
		return res.data;
	},

	fitCalibration: async (body: {
		stage_key: string;
		field_name?: string;
		method?: "temperature" | "platt" | "isotonic";
	}): Promise<Record<string, unknown>> => {
		const res = await client.post<Record<string, unknown>>(
			"/api/semantic/qa/calibration/fit",
			body,
		);
		return res.data;
	},

	checkDrift: async (body: {
		stage_key: string;
		bins?: number;
	}): Promise<Record<string, unknown>> => {
		const res = await client.post<Record<string, unknown>>(
			"/api/semantic/qa/drift/check",
			body,
		);
		return res.data;
	},

	getGoldenSummary: async (): Promise<GoldenSummaryDTO> => {
		const res = await client.get<GoldenSummaryDTO>("/api/semantic/qa/golden");
		return res.data;
	},

	buildGoldenSet: async (body: {
		target_n?: number | null;
		unseen_author_ratio?: number;
		seed?: number;
		dry_run?: boolean;
	}): Promise<Record<string, unknown>> => {
		const res = await client.post<Record<string, unknown>>(
			"/api/semantic/qa/golden/build",
			body,
		);
		return res.data;
	},

	listGoldenLabels: async (params?: {
		page_uid?: string;
		label_level?: string;
		limit?: number;
	}): Promise<{ items: GoldenLabelItemDTO[]; total: number }> => {
		const res = await client.get<{
			items: GoldenLabelItemDTO[];
			total: number;
		}>("/api/semantic/qa/golden/labels", { params });
		return res.data;
	},

	addGoldenLabel: async (body: {
		page_uid: string;
		manga_id?: string;
		label_level: "L1" | "L2" | "L3";
		stage_key?: string;
		annotator?: string;
		split?: "calibration" | "evaluation";
		payload: Record<string, unknown>;
	}): Promise<GoldenLabelItemDTO> => {
		const res = await client.post<GoldenLabelItemDTO>(
			"/api/semantic/qa/golden/labels",
			body,
		);
		return res.data;
	},

	importGoldCsv: async (body: {
		label_type: GoldLabelType;
		csv_text: string;
		split?: "calibration" | "evaluation";
		annotator?: string;
	}): Promise<GoldCsvImportResponse> => {
		const res = await client.post<GoldCsvImportResponse>(
			"/api/semantic/qa/gold/import-csv",
			body,
		);
		return res.data;
	},

	scoreGoldExport: async (body: {
		export_id: string;
		split?: "calibration" | "evaluation";
	}): Promise<GoldEvalRunDTO> => {
		const res = await client.post<GoldEvalRunDTO>(
			"/api/semantic/qa/gold/score",
			body,
		);
		return res.data;
	},

	listGoldEvalRuns: async (params?: {
		export_id?: string;
		limit?: number;
	}): Promise<{ items: GoldEvalRunDTO[]; total: number }> => {
		const res = await client.get<{ items: GoldEvalRunDTO[]; total: number }>(
			"/api/semantic/qa/gold/eval-runs",
			{ params },
		);
		return res.data;
	},

	runAdminGc: async (body?: {
		dry_run?: boolean;
	}): Promise<Record<string, unknown>> => {
		const res = await client.post<Record<string, unknown>>(
			"/api/semantic/admin/gc",
			body ?? { dry_run: true },
		);
		return res.data;
	},

	runAdminReconcile: async (body?: {
		dry_run?: boolean;
		include_vectors?: boolean;
	}): Promise<AdminReconcileResponseDTO> => {
		const res = await client.post<AdminReconcileResponseDTO>(
			"/api/semantic/admin/reconcile",
			body ?? { dry_run: true, include_vectors: true },
		);
		return res.data;
	},

	runAdminBackfill: async (body: {
		stage_key: string;
		manga_id?: string;
		dry_run?: boolean;
	}): Promise<AdminBackfillResponseDTO> => {
		const res = await client.post<AdminBackfillResponseDTO>(
			"/api/semantic/admin/backfill",
			body,
		);
		return res.data;
	},

	runAdminBackup: async (body: {
		directory: string;
		writers_paused?: boolean;
	}): Promise<Record<string, unknown>> => {
		const res = await client.post<Record<string, unknown>>(
			"/api/semantic/admin/backup",
			body,
		);
		return res.data;
	},

	verifyAdminBackup: async (body: {
		directory: string;
	}): Promise<Record<string, unknown>> => {
		const res = await client.post<Record<string, unknown>>(
			"/api/semantic/admin/backup/verify",
			body,
		);
		return res.data;
	},

	listOpsTasks: async (
		limit = 30,
	): Promise<{ items: SemanticOpsTaskDTO[]; total: number }> => {
		const res = await client.get<{
			items: SemanticOpsTaskDTO[];
			total: number;
		}>("/api/semantic/ops/tasks", { params: { limit } });
		return res.data;
	},

	createOpsTask: async (body: {
		kind: string;
		params?: Record<string, unknown>;
	}): Promise<SemanticOpsTaskDTO> => {
		const res = await client.post<SemanticOpsTaskDTO>(
			"/api/semantic/ops/tasks",
			body,
		);
		return res.data;
	},

	getOpsTask: async (taskId: string): Promise<SemanticOpsTaskDTO> => {
		const res = await client.get<SemanticOpsTaskDTO>(
			`/api/semantic/ops/tasks/${encodeURIComponent(taskId)}`,
		);
		return res.data;
	},

	cancelOpsTask: async (taskId: string): Promise<SemanticOpsTaskDTO> => {
		const res = await client.post<SemanticOpsTaskDTO>(
			`/api/semantic/ops/tasks/${encodeURIComponent(taskId)}/cancel`,
		);
		return res.data;
	},

	resumeOpsTask: async (taskId: string): Promise<SemanticOpsTaskDTO> => {
		const res = await client.post<SemanticOpsTaskDTO>(
			`/api/semantic/ops/tasks/${encodeURIComponent(taskId)}/resume`,
		);
		return res.data;
	},

	// End-to-end Auto-Pipeline orchestrator
	createPipeline: async (
		body: PipelineCreatePayload,
	): Promise<PipelineRunDTO> => {
		const res = await client.post<PipelineRunDTO>(
			"/api/semantic/pipelines",
			body,
		);
		return res.data;
	},

	listPipelines: async (params?: {
		state?: string;
		manga_id?: string;
		limit?: number;
	}): Promise<{ items: PipelineRunDTO[]; total: number }> => {
		const res = await client.get<{ items: PipelineRunDTO[]; total: number }>(
			"/api/semantic/pipelines",
			{ params },
		);
		return res.data;
	},

	getPipeline: async (pipelineId: string): Promise<PipelineRunDTO> => {
		const res = await client.get<PipelineRunDTO>(
			`/api/semantic/pipelines/${encodeURIComponent(pipelineId)}`,
		);
		return res.data;
	},

	pausePipeline: async (pipelineId: string): Promise<PipelineRunDTO> => {
		const res = await client.post<PipelineRunDTO>(
			`/api/semantic/pipelines/${encodeURIComponent(pipelineId)}/pause`,
		);
		return res.data;
	},

	resumePipeline: async (
		pipelineId: string,
		body?: PipelineResumePayload,
	): Promise<PipelineRunDTO> => {
		const res = await client.post<PipelineRunDTO>(
			`/api/semantic/pipelines/${encodeURIComponent(pipelineId)}/resume`,
			body ?? {},
		);
		return res.data;
	},

	cancelPipeline: async (pipelineId: string): Promise<PipelineRunDTO> => {
		const res = await client.post<PipelineRunDTO>(
			`/api/semantic/pipelines/${encodeURIComponent(pipelineId)}/cancel`,
		);
		return res.data;
	},

	retryPipeline: async (pipelineId: string): Promise<PipelineRunDTO> => {
		const res = await client.post<PipelineRunDTO>(
			`/api/semantic/pipelines/${encodeURIComponent(pipelineId)}/retry`,
		);
		return res.data;
	},

	recoverPipeline: async (
		pipelineId: string,
		body?: PipelineRecoverPayload,
	): Promise<PipelineRunDTO> => {
		const res = await client.post<PipelineRunDTO>(
			`/api/semantic/pipelines/${encodeURIComponent(pipelineId)}/recover`,
			body ?? { restart: true },
		);
		return res.data;
	},

	getActivitySnapshot: async (limit = 120): Promise<ActivitySnapshotDTO> => {
		const res = await client.get<ActivitySnapshotDTO>(
			"/api/semantic/activity/snapshot",
			{ params: { limit }, timeout: 10000 },
		);
		return res.data;
	},

	getActivityStreamUrl: (): string => apiUrl("/api/semantic/activity/stream"),
};
