export type HardwareProfile =
	| "cpu"
	| "gpu6"
	| "gpu12"
	| "gpu24"
	| "external_or_gpu24";

export type ReadinessStatus =
	| "ready"
	| "degraded"
	| "unavailable"
	| "disabled_by_policy"
	| "not_implemented";

export type CurationStatus =
	| "PENDING"
	| "ELIGIBLE"
	| "REVIEW"
	| "EXCLUDED_CORRUPT"
	| "EXCLUDED_TOO_SMALL"
	| "EXCLUDED_BLANK"
	| "EXCLUDED_LOW_INFO"
	| "EXCLUDED_JUNK_CREDIT"
	| "EXCLUDED_JUNK_TL_NOTE"
	| "EXCLUDED_NON_NARRATIVE_COVER"
	| "EXCLUDED_FANART_MEME"
	| "EXCLUDED_DUPLICATE"
	| "EXCLUDED_UNSUPPORTED_FORMAT"
	| "EXCLUDED_MANUAL";

export interface ModelStatus {
	model_key: string;
	hf_id: string | null;
	license: string;
	license_class: string;
	status: "not_installed" | "installed" | "verified" | "failed" | "builtin";
	vram_mb_fp16: number;
}

export interface CapabilityStage {
	key: string;
	title: string;
	phase: number;
	scope: string;
	runtime: string;
	status: ReadinessStatus;
	mode: string | null;
	reasons: string[];
	license_class: string;
	min_profile: HardwareProfile;
	requires: string[];
	uses: string[];
	requires_ok: boolean;
	models: ModelStatus[];
}

export interface CapabilitiesResponse {
	profile: HardwareProfile;
	probe: Record<string, unknown>;
	stages: CapabilityStage[];
	policy: {
		noncommercial_allowed: boolean;
		external_vlm_allowed: boolean;
		vlm_backend: string;
		qa_enabled: boolean;
		psi_lock_enabled: boolean;
	};
	warnings: string[];
}

export interface ReasonDTO {
	code: string;
	source: string;
	detail: string;
}

export interface OverrideDTO {
	mode: "force_include" | "force_exclude" | null;
	by: string;
	at: string | null;
	note: string;
}

export interface CurationPageDTO {
	page_uid: string;
	manga_id: string;
	chapter_id: string;
	page_number: number;
	status: CurationStatus;
	effective_status: CurationStatus;
	effective_eligible: boolean;
	eligibility_source: "computed" | "override";
	flags: string[];
	reasons: ReasonDTO[];
	override: OverrideDTO | null;
	thumb_url: string | null;
	is_stale: boolean;
	stale_reason?: string | null;
	content_sha256?: string | null;
	curation_version?: string;
	fusion_score?: number | null;
	updated_at?: string | null;
}

export interface CurationSummaryDTO {
	total: number;
	curated: number;
	by_status: Record<string, number>;
	by_flag: Record<string, number>;
	stale: number;
	pending: number;
}

export interface CurationPagesResponse {
	items: CurationPageDTO[];
	next_cursor: string | null;
	total: number;
}

export interface CurationReviewQueueResponse {
	items: CurationPageDTO[];
	total_review: number;
	labels_count: number;
}

export interface CurationThresholdsConfig {
	version: number;
	reference_height: number;
	image: {
		hard_min_short_side: number;
		soft_min_short_side: number;
		max_pixels: number;
		aspect: {
			strip_max: number;
			banner_min: number;
			page_range: [number, number];
			spread_range: [number, number];
		};
	};
	blank: {
		lum_std_max: number;
		tail_ratio_min: number;
		white_level: number;
		black_level: number;
	};
	low_information: {
		ink_ratio_max: number;
		canny_density_max: number;
		strict: boolean;
	};
	blur: {
		lap_var_1024_max: number;
		canny_density_max: number;
	};
	colorfulness: {
		color_page_min: number;
	};
	dedup: {
		phash_hamming_near: number;
		pdq_hamming_near: number;
		pdq_quality_min: number;
		credit_min_chapters: number;
		credit_edge_ratio_min: number;
		edge_window: number;
	};
	structure: {
		panel_max_sane: number;
		narrative_panel_range: [number, number];
		narrative_bubble_in_panel_min: number;
	};
	zeroshot: {
		enabled: "auto" | "off";
		margin_junk: number;
		margin_keep: number;
		margin_ambiguous: number;
	};
	ocr_gating: {
		edge_window: number;
		run_when_ambiguous: boolean;
	};
	fusion: {
		mode: "rules" | "learned_lr";
		j_lo: number;
		j_hi: number;
		weights: Record<string, unknown>;
	};
	learned_lr: Record<string, number>;
	acceptance: Record<string, number>;
	sanity: {
		warn_if_excluded_or_review_ratio_over: number;
	};
}

export interface CurationThresholdsResponse {
	thresholds: CurationThresholdsConfig;
	config_hash: string;
	curation_version: string;
	stale_marked?: number | null;
}

export interface WhatIfReport {
	mode?: string;
	total_evaluated: number;
	changed_count: number;
	transitions: Record<string, number>;
	examples: Array<{
		page_uid: string;
		manga_id: string;
		chapter_id: string;
		page_number: number;
		old_status: string;
		new_status: string;
	}>;
	candidate_config_hash: string;
}

export interface CurationRunResponse {
	run_id: string;
	job_id?: string;
	kind?: string;
	state: "queued" | "running" | "completed" | "partial" | "failed";
	counts?: {
		total: number;
		processed: number;
		skipped_unchanged: number;
		failed: number;
		by_status?: Record<string, number>;
	};
	report?: CalibrationReportData;
}

export interface CalibrationMetricDist {
	count: number;
	min?: number;
	max?: number;
	mean?: number;
	p1?: number;
	p5?: number;
	p25?: number;
	p50?: number;
	p75?: number;
	p95?: number;
	p99?: number;
}

export interface CalibrationReportData {
	run_id: string;
	dry_run: boolean;
	sample_size: number;
	excluded_or_review_ratio: number;
	distributions: {
		single_pages: {
			count: number;
			metrics: Record<string, CalibrationMetricDist>;
		};
		spread_pages: {
			count: number;
			metrics: Record<string, CalibrationMetricDist>;
		};
	};
	current_thresholds: CurationThresholdsConfig;
	proposed_thresholds: CurationThresholdsConfig;
	what_if: WhatIfReport;
	acceptance: {
		status: string;
		accepted: boolean;
		n_labels: number;
		n_junk: number;
		precision_eligible: number | null;
		junk_recall: number | null;
		false_exclude_rate: number | null;
	};
	warnings: Array<{ code: string; message: string; ratio?: number }>;
	generated_at: string;
}

export type ChapterSelector =
	| { mode: "all" }
	| { mode: "ids"; ids: string[] }
	| { mode: "range"; from: number; to: number }
	| { mode: "numbers"; values: string[] }
	| { mode: "volumes"; values: string[] }
	| { mode: "language"; values: string[] }
	| { mode: "group"; values: string[] };

export type PageSelector =
	| { mode: "all" }
	| { mode: "numbers"; values: number[] }
	| { mode: "ranges"; values: Array<[number, number]> }
	| { mode: "first_n" | "last_n"; n: number }
	| { mode: "every_nth"; n: number; offset?: number }
	| { mode: "random"; n: number; seed?: number };

export interface SelectionFilters {
	status_in?: string[];
	status_not_in?: string[];
	flags_any?: string[];
	flags_none?: string[];
	has_text?: boolean;
	panel_count_between?: [number, number];
	language_in?: string[];
	min_short_side?: number;
	extracted?: { stage_key: string; state: "has_current" | "missing" | "stale" };
	exclude_duplicates?: boolean;
}

export type SelectionBlock =
	| {
			type: "manga";
			manga_ids: string[];
			chapters?: ChapterSelector;
			pages?: PageSelector;
			filters?: SelectionFilters;
	  }
	| { type: "page_uids"; ids: string[] }
	| { type: "page_set"; set_id: string }
	| {
			type: "search_hits";
			source: "panel_words" | "semantic";
			query?: Record<string, unknown>;
			page_uids?: string[];
	  }
	| { type: "job"; job_id: string; which: "done" | "failed" | "stale" };

export interface SelectionSpecV1 {
	version: 1;
	includes: SelectionBlock[];
	excludes?: SelectionBlock[];
	eligibility?: {
		mode: "eligible_only" | "include_review" | "all_curated";
		honor_overrides: boolean;
	};
	limits?: { max_pages: number };
	ordering?: Array<
		"manga_title" | "chapter_numeric" | "page_number" | "created_at"
	>;
	sample?: {
		per: "manga" | "chapter" | "all";
		n: number;
		seed?: number;
		stratify?: "none" | "position";
	} | null;
	strict?: boolean;
}

export interface SelectionPreviewSample {
	page_uid: string;
	manga_id: string;
	manga_title: string;
	chapter_id: string;
	page_number: number;
	effective_status: CurationStatus;
	flags: string[];
	reasons: ReasonDTO[];
	thumb_url: string | null;
	reason_code?: string;
}

export interface SelectionPreviewResponse {
	spec_normalized: SelectionSpecV1;
	spec_hash: string;
	totals: {
		matched: number;
		selectable: number;
		review: number;
		blocked: number;
		not_curated: number;
		missing: number;
	};
	by_reason: Record<string, number>;
	by_manga: Array<{
		manga_id: string;
		title: string;
		matched: number;
		selectable: number;
		review: number;
		blocked: number;
		not_curated: number;
	}>;
	samples: {
		selectable: SelectionPreviewSample[];
		review: SelectionPreviewSample[];
		blocked: SelectionPreviewSample[];
		not_curated: SelectionPreviewSample[];
		missing?: Array<{ page_uid: string }>;
	};
	matched_page_uids: string[];
	selectable_page_uids: string[];
	unknown_manga_ids: string[];
	reuse?: {
		per_stage: Record<
			string,
			{ has_current: number; stale: number; missing: number }
		>;
	} | null;
	context?: {
		selected: number;
		context_only: number;
		total_with_context: number;
	} | null;
	hint?: string | null;
}

export interface SelectionGridPageItem {
	page_uid: string;
	manga_id: string;
	chapter_id: string;
	chapter_number: string;
	page_number: number;
	effective_status: CurationStatus;
	effective_eligible: boolean;
	eligibility_source: "computed" | "override";
	flags: string[];
	reasons: ReasonDTO[];
	is_stale: boolean;
	thumb_url: string | null;
	extracted: Record<string, "has_current" | "stale">;
}

export interface SelectionGridPagesResponse {
	items: SelectionGridPageItem[];
	total: number;
	next_cursor: string | null;
}

export interface PageSetDTO {
	set_id: string;
	name: string;
	description: string;
	kind: "static" | "dynamic";
	frozen: boolean;
	counts: Record<string, number>;
	spec: SelectionSpecV1 | null;
	tags: string[];
	created_at: string;
	updated_at: string;
}

export interface PageSetItemDTO {
	page_uid: string;
	order: number;
	manga_id: string;
	chapter_id: string;
	page_number: number;
	effective_status: CurationStatus;
	flags: string[];
	thumb_url: string | null;
	added_by: string;
}

export interface MangaListItem {
	id: string;
	title: string;
	original_language?: string;
}

export interface ChapterListItem {
	id: string;
	manga_id: string;
	chapter_number: string;
	chapter_numeric?: number;
	volume?: string | null;
	title?: string | null;
	language?: string | null;
	scanlation_group?: string | null;
	page_count?: number;
}

export type CoordMode = "normalized" | "pixel" | "lmm_1000";
export type ExportFormat = "jsonl" | "jsonl+npy" | "parquet" | "audit_pdf";

export interface StagePlanItem {
	key: string;
	reason: "requested" | "required_by" | "optional";
	mode: string | null;
	units_total: number;
	units_reused: number;
	units_to_compute: number;
	est_seconds: number | null;
	est_confidence: string;
}

export type JobState =
	| "queued"
	| "planning"
	| "running"
	| "paused"
	| "completed"
	| "partial"
	| "failed"
	| "cancelled"
	| "failed_precondition";

export interface SemanticFailedUnitDTO {
	page_uid: string;
	stage_key: string;
	error_code?: string | null;
	error_message?: string | null;
	error_details?: {
		stderr_tail?: string;
		log_file?: string;
		[key: string]: unknown;
	} | null;
}

export interface SemanticJobDTO {
	ok?: boolean;
	dry_run?: boolean;
	job_id: string;
	name: string;
	state: JobState;
	options: Record<string, unknown>;
	stages_requested?: string[];
	stages_planned: StagePlanItem[];
	totals: {
		pages_selected: number;
		pages_context: number;
		pages_eligible?: number;
		pages_total?: number;
		units_total: number;
		units_reused: number;
		units_to_compute: number;
	};
	progress?: {
		done: number;
		reused?: number;
		failed: number;
		skipped: number;
		held?: number;
		current_stage?: string | null;
	};
	warnings?: string[];
	precondition_reasons?: string[];
	failed_units?: SemanticFailedUnitDTO[];
	error?:
		| {
				code?: string;
				message?: string;
				reasons?: string[];
				details?: unknown;
		  }
		| string
		| null;
	created_at?: string;
	started_at?: string | null;
	finished_at?: string | null;
	worker_pid?: number | null;
	heartbeat_at?: string | null;
	active_stage?: string | null;
	active_page_uid?: string | null;
	is_stalled?: boolean;
	stall_reason?: string | null;
	seconds_since_heartbeat?: number | null;
}

export interface SemanticJobEvent {
	type: string;
	job_id: string;
	ts?: string;
	stage_key?: string | null;
	page_uid?: string | null;
	state?: string | null;
	message?: string | null;
	progress?: SemanticJobDTO["progress"];
}

export interface ExtractedChapterSummaryDTO {
	chapter_id: string;
	chapter_number: string;
	page_count: number;
	stale_pages: number;
	page_uids: string[];
}

export interface ExtractedMangaSummaryDTO {
	manga_id: string;
	manga_title: string;
	total_pages: number;
	stale_pages: number;
	updated_at: string;
	chapters: ExtractedChapterSummaryDTO[];
}

export interface ExtractedMangasSummaryResponse {
	items: ExtractedMangaSummaryDTO[];
	total_mangas: number;
	total_pages: number;
}

export interface ExtractedPageListItem {
	page_uid: string;
	manga_id: string;
	manga_title: string;
	chapter_id: string;
	chapter_number: string;
	page_number: number;
	width: number;
	height: number;
	thumb_url: string | null;
	stage_keys: string[];
	stage_count: number;
	has_bundle: boolean;
	is_stale: boolean;
	updated_at: string;
}

export interface FeatureHeadItem {
	stage_key: string;
	feature_id: string;
	mode: string;
	stage_version: string;
	is_stale: boolean;
	stale_reason: string | null;
	q_summary: {
		conf_status?: string;
		qa_gate_tier?: string;
		raw_conf?: number | null;
	};
	produced_at: string;
}

export interface BundlePanelItem {
	panel_id: string;
	order: number;
	bbox: [number, number, number, number];
	polygon?: Array<[number, number]>;
	artistic_signals?: Record<string, number | null>;
}

export interface BundleBalloonItem {
	balloon_id: string;
	panel_id: string | null;
	bbox: [number, number, number, number];
	polygon?: Array<[number, number]>;
	tail_tip?: [number, number] | null;
	bubble_class?: string | null;
}

export interface BundleTextItem {
	text_id: string;
	panel_id: string | null;
	balloon_id: string | null;
	bbox: [number, number, number, number];
	layer_type: string;
	is_essential_text: boolean;
	global_reading_order: number;
	intra_panel_order: number;
	normalized?: string;
	ocr_raw?: string;
}

export interface BundleEntityItem {
	entity_id: string;
	kind: "face" | "body";
	panel_id: string | null;
	bbox: [number, number, number, number];
}

export interface SemanticPageBundle {
	schema: string;
	page_uid: string;
	idempotency_key: string;
	reading_direction: "rtl" | "ltr";
	is_double_spread: boolean;
	panels: BundlePanelItem[];
	balloons: BundleBalloonItem[];
	text_elements: BundleTextItem[];
	entities: BundleEntityItem[];
	missing_components: string[];
	component_modes: Record<string, string>;
	layer_urls?: Record<string, string>;
}

export interface SemanticPageRecord {
	schema: string;
	coords: CoordMode;
	page: {
		page_uid: string;
		manga_id: string;
		chapter_id: string;
		page_number: number;
		content_sha256: string;
		width: number;
		height: number;
		image_url: string | null;
	};
	curation: {
		status: CurationStatus;
		effective_status: CurationStatus;
		eligibility_source: string;
		flags: string[];
		reasons: ReasonDTO[];
	};
	bundle: SemanticPageBundle | null;
	features: Record<
		string,
		{
			feature_id?: string;
			mode?: string;
			stage_version?: string;
			is_stale?: boolean;
			stale_reason?: string | null;
			status?: string;
			reasons?: string[];
			q_summary?: {
				conf_status?: string;
				qa_gate_tier?: string;
			};
			payload?: Record<string, unknown>;
		}
	>;
	vectors: Record<
		string,
		Array<{ slot: string; table: string; vector_id: string; dim?: number }>
	>;
	provenance: {
		models: Array<{
			model_key: string;
			weights_sha256: string;
			license_class: string;
		}>;
		jobs: string[];
		generated_at: string;
		git_commit: string;
	};
}

export interface SemanticExportFileItem {
	name: string;
	sha256: string;
	bytes: number;
	content_type?: string;
}

export type SemanticExportState =
	| "queued"
	| "running"
	| "completed"
	| "partial"
	| "failed"
	| "expired";

export interface ExportDqCheckItem {
	code: string;
	title: string;
	value: string | number | boolean | null;
	status: "PASS" | "WARN" | "FAIL";
	detail: string;
	remediation?: string | null;
}

export interface ExportDqDiffItemDTO {
	code: string;
	prev_status: "PASS" | "WARN" | "FAIL" | string;
	curr_status: "PASS" | "WARN" | "FAIL" | string;
	prev_value: string | number | null;
	curr_value: string | number | null;
	delta?: number | null;
	improved?: boolean | null;
}

export interface ExportDqReportDTO {
	schema: string;
	schema_version?: string;
	export_id?: string;
	record_count: number;
	manifest_record_count?: number | null;
	summary: {
		pass: number;
		warn: number;
		fail: number;
		total: number;
		overall_status: "PASS" | "WARN" | "FAIL";
	};
	thresholds?: Record<string, number>;
	results: ExportDqCheckItem[];
	baseline_export_id?: string | null;
	baseline_diff?: ExportDqDiffItemDTO[];
	generated_at: string;
}

export interface SemanticExportItem {
	export_id: string;
	source: Record<string, unknown>;
	source_label?: string | null;
	manga_titles?: string[];
	format: ExportFormat;
	coords: CoordMode;
	compact?: boolean;
	record_count: number;
	requested_count?: number;
	missing_count?: number;
	files: SemanticExportFileItem[];
	total_bytes?: number;
	manifest: Record<string, unknown>;
	dq_report?: ExportDqReportDTO | null;
	note?: string | null;
	error?: string | null;
	state: SemanticExportState;
	effective_state?: SemanticExportState;
	is_expired?: boolean;
	created_at: string;
	updated_at?: string | null;
	expires_at: string;
}

export type SearchMode = "vector_similar" | "text" | "tags" | "hybrid";

export interface SemanticSearchHitDTO {
	page_uid: string;
	manga_id: string;
	manga_title: string;
	chapter_id: string;
	chapter_number: string;
	page_number: number;
	panel: string | null;
	score: number;
	why: string[];
	matched_tags: string[];
	snippet: string | null;
	thumb_url: string | null;
}

export interface SemanticSearchResponse {
	mode: SearchMode;
	vector_table: string | null;
	total: number;
	hits: SemanticSearchHitDTO[];
}

export interface QaOperationalMetricsDTO {
	held_backlog: {
		open: number;
		limit: number;
		ratio: number;
	};
	contradiction_rate: number;
	calibration_coverage: number;
	human_agreement_rate: number;
}

export interface QaSummaryDTO {
	tier_counts: Record<string, number>;
	publish_counts: Record<string, number>;
	hitl: {
		open: number;
		resolved: number;
		rejected: number;
		max_open: number;
		queue_overflow: boolean;
		queue_overflow_count?: number;
	};
	drift: {
		max_psi: number;
		publish_locked: boolean;
		lock_reason: string | null;
	};
	operational_metrics: QaOperationalMetricsDTO;
}

export interface HitlQualitySummary {
	raw_conf?: number | null;
	calibrated_conf?: number | null;
	u_aleatoric?: number | null;
	u_epistemic?: number | null;
	qa_gate_tier?: string;
	flags?: string[];
}

export interface HitlClaimItem {
	claim_id: string;
	subject_mark?: string;
	subject_id?: string;
	predicate: string;
	object: string;
	raw_conf?: number;
	calibrated_conf?: number | null;
	u_aleatoric?: number | null;
	u_epistemic?: number | null;
	grounding_panel_mark?: string;
	status?: string;
	contradiction_code?: string;
}

export interface HitlSpeakerCandidate {
	entity_id?: string;
	mark?: string;
	score?: number;
}

export interface HitlSpeakerLink {
	bubble_mark?: string;
	bubble_id?: string;
	speaker_mark?: string;
	speaker_entity_id?: string;
	addressee_mark?: string;
	confidence?: number;
	top_k?: HitlSpeakerCandidate[];
}

export interface HitlItemDTO {
	item_id: string;
	page_uid: string;
	manga_id: string;
	chapter_id: string;
	stage_key: string;
	vlm_feature_id?: string;
	status: "open" | "resolved" | "rejected";
	priority: number;
	reason: string;
	reasons?: string[];
	qa_gate_tier?: string;
	quality?: HitlQualitySummary;
	contradictions: Array<{
		claim_id?: string;
		code?: string;
		predicate?: string;
		object?: string;
	}>;
	claims: HitlClaimItem[];
	speaker_links: HitlSpeakerLink[];
	decision?: string;
	resolution_note?: string;
	undo_count?: number;
	last_undo?: {
		by?: string;
		reason?: string;
		at?: string;
		reverted_decision?: string;
	};
	thumb_url?: string | null;
	created_at?: string;
	updated_at?: string;
}

export interface HitlReasonFacetDTO {
	reason: string;
	count: number;
}

export interface HitlListResponseDTO {
	items: HitlItemDTO[];
	total: number;
	open_count: number;
	max_open: number;
	queue_overflow: boolean;
	queue_overflow_count?: number;
	stale_held_count?: number;
	stale_threshold_days?: number;
	reasons_available?: HitlReasonFacetDTO[];
}

export interface StageMetricEntryDTO {
	total_runs: number;
	succeeded: number;
	failed: number;
	dlq: number;
	reused?: number;
	reuse_rate?: number;
	escalated?: number;
	escalation_rate?: number;
	failure_rate: number;
	p50_ms: number | null;
	p95_ms: number | null;
}

export interface OperationalAlertDTO {
	code: "psi_drift" | "hitl_queue_full" | "gpu_busy" | string;
	severity: "critical" | "warning" | "info" | string;
	title: string;
	message: string;
	value?: number | boolean | null;
}

export interface StageMetricsResponseDTO {
	stages: Record<string, StageMetricEntryDTO>;
	alerts?: OperationalAlertDTO[];
	gpu_status?: {
		busy: boolean;
		semantic_lock_held: boolean;
		holders: string[];
		translation_busy: boolean;
	};
}

export interface CalibrationTableDTO {
	table_id: string;
	stage_key: string;
	field_name: string;
	version: number;
	method: string;
	n_samples: number;
	active: boolean;
	needs_refit?: boolean;
	metrics_before?: Record<string, number>;
	metrics_after?: Record<string, number>;
	created_at?: string;
}

export interface DriftSnapshotDTO {
	stage_key: string;
	psi: number;
	status: "stable" | "moderate_drift" | "critical_drift";
	locked: boolean;
	window_end: string;
}

export interface DriftListResponseDTO {
	snapshots: DriftSnapshotDTO[];
	total: number;
	publish_locked: boolean;
}

export interface MnkgNodeDTO {
	node_id: string;
	node_type: string;
	label: string;
	manga_id?: string;
	chapter_id?: string;
	page_uid?: string;
	page_uids?: string[];
	members?: string[];
}

export interface MnkgEdgeDTO {
	edge_id: string;
	src_id: string;
	dst_id: string;
	relation: string;
	page_uid?: string;
	order_index?: number;
}

export interface GraphCharactersResponse {
	items: MnkgNodeDTO[];
	total: number;
}

export interface GraphNeighborsResponse {
	center: string;
	hops: number;
	nodes: MnkgNodeDTO[];
	edges: MnkgEdgeDTO[];
}

export interface SemanticGuiSettingsDTO {
	enabled: boolean;
	profile: "auto" | "cpu" | "gpu6" | "gpu12" | "gpu24" | "external_or_gpu24";
	runtime_python_path: string;
	runtime_keep_warm: boolean;
	runtime_idle_ttl_s: number;
	auto_start_worker: boolean;
	models_dir: string;
	lance_dir: string;
	artifact_prefix: string;
	allow_noncommercial_models: boolean;
	allow_cpu_slow: boolean;
	vlm_backend: "off" | "gemini" | "ollama" | "openai_compat";
	vlm_allow_external_upload: boolean;
	vlm_max_pages_per_job: number;
	vlm_gemini_model: string;
	vlm_ollama_url: string;
	vlm_ollama_model: string;
	vlm_openai_base_url: string;
	vlm_openai_model: string;
	max_pages_per_job: number;
	max_pages_per_set: number;
	confirm_pages: number;
	gpu_concurrency: number;
	gpu_lock_timeout_s: number;
	cpu_concurrency: number;
	respect_translation_gpu: boolean;
	lease_seconds_cpu: number;
	lease_seconds_gpu: number;
	staged_ttl_min: number;
	artifact_warn_gb: number;
	auto_curate_on_import: boolean;
	hitl_max_open: number;
	thresholds_file: string;
	qa_policy_file: string;
	export_ttl_days: number;
	qa_enabled: boolean;
	psi_lock_enabled: boolean;
	has_gemini_api_key: boolean;
	gemini_api_key_hint: string;
	has_vlm_openai_api_key: boolean;
	vlm_openai_api_key_hint: string;
	env_file_exists: boolean;
	updated_at: string | null;
}

export type SemanticGuiSettingsUpdatePayload = Partial<
	Omit<
		SemanticGuiSettingsDTO,
		| "has_gemini_api_key"
		| "gemini_api_key_hint"
		| "has_vlm_openai_api_key"
		| "vlm_openai_api_key_hint"
		| "env_file_exists"
		| "updated_at"
	>
> & {
	gemini_api_key?: string | null;
	vlm_openai_api_key?: string | null;
	persist_to_env?: boolean;
	actor?: string;
};

export interface SemanticWorkerStatusDTO {
	running: boolean;
	managed?: boolean;
	external_running?: boolean;
	lifecycle_mode?: string;
	redis_worker_detected: boolean;
	effective_running: boolean;
	pid: number | null;
	started_at: string | null;
	auto_start_worker: boolean;
	last_gc_at?: string | null;
	warm_session?: {
		active_pid?: number | null;
		models?: string[];
		idle_s?: number | null;
		in_use?: boolean;
		vram_mb?: number | null;
	} | null;
	services: {
		mongodb: boolean;
		redis: boolean;
		minio: boolean;
		cuda: boolean;
		gpu_name: string;
		vram_mb: number;
		profile: string;
		gpu_lock: {
			busy: boolean;
			semantic_lock_held: boolean;
			holders: string[];
			translation_busy: boolean;
		};
	};
	queues: {
		jobs_queued: number;
		jobs_running: number;
		curation_active: number;
		hitl_open: number;
	};
	log_tail: string[];
}

export interface SemanticModelCatalogItemDTO {
	model_key: string;
	hf_id: string;
	license: string;
	license_class: string;
	requires_noncommercial_flag: boolean;
	vram_mb_fp16: number;
	dim: number | null;
	tasks: string[];
	source_url: string;
	notes: string;
	stages: string[];
	status: string;
	allowed_by_policy: boolean;
	policy_reason: string;
	revision: string;
	weights_sha256: string;
	verified_at: string | null;
	disk_mb: number;
	vram_fit: {
		execution_mode?: string;
		fits_vram?: boolean;
		required_vram_mb?: number;
		free_vram_mb?: number;
		note?: string;
	};
}

export interface SemanticOpsTaskDTO {
	task_id: string;
	kind: string;
	params: Record<string, unknown>;
	state:
		| "queued"
		| "running"
		| "succeeded"
		| "failed"
		| "cancelled"
		| "interrupted";
	attempt?: number;
	resumable?: boolean;
	execution_mode?: string;
	created_at: string;
	started_at: string | null;
	finished_at: string | null;
	result: Record<string, unknown> | null;
	error: string | null;
}

export interface QaPolicyResponseDTO {
	config: Record<string, unknown>;
	config_hash: string;
}

export interface GoldenLabelItemDTO {
	label_id: string;
	page_uid: string;
	manga_id: string;
	label_level: "L1" | "L2" | "L3";
	stage_key: string;
	annotator: string;
	split: "calibration" | "evaluation";
	payload: Record<string, unknown>;
	canonical_hash: string;
	created_at: string;
}

export interface GoldenSummaryDTO {
	total_labels: number;
	by_level: Record<string, number>;
	double_annotated_pairs: number;
	test_retest_kappa: number | null;
	latest_split: {
		split_id?: string;
		population_size?: number;
		target_n?: number;
		selected_pages?: Array<{
			page_uid: string;
			manga_id: string;
			chapter_id?: string;
			stratum?: string;
			split?: string;
		}>;
		unseen_authors?: string[];
		seed?: number;
		persisted?: boolean;
		created_at?: string;
	} | null;
}

export interface AdminReconcileResponseDTO {
	dry_run: boolean;
	checked_heads: number;
	dangling_heads: number;
	removed_heads: number;
	vectors?: {
		dry_run?: boolean;
		orphan_vectors?: number;
		missing_head_vectors?: number;
		deleted_orphan_vectors?: number;
		tables?: Record<string, Record<string, number>>;
	} | null;
}

export interface AdminBackfillResponseDTO {
	dry_run: boolean;
	stage_key: string;
	manga_id: string | null;
	eligible_pages: number;
	existing_heads: number;
	candidate_pages: number;
	missing_page_uids: string[];
	checked_at: string;
}

export type PipelineState =
	| "queued"
	| "running"
	| "waiting_review"
	| "paused"
	| "completed"
	| "partial"
	| "failed"
	| "cancelled";

export type PipelinePhaseKey = "curation" | "page_set" | "extract" | "export";

export type PipelinePhaseState =
	| "pending"
	| "running"
	| "waiting_review"
	| "paused"
	| "completed"
	| "partial"
	| "skipped"
	| "failed"
	| "cancelled";

export type PipelinePreset =
	| "fast_cpu"
	| "full_local_gpu"
	| "full_with_vlm"
	| "bundle_only"
	| "custom";

export type PipelineReviewPolicy =
	| "eligible_only"
	| "include_review"
	| "pause_if_review";

export interface PipelineLogEntryDTO {
	seq: number;
	ts: string;
	phase: string;
	level: "info" | "warn" | "error" | string;
	message: string;
	data?: Record<string, unknown>;
}

export interface PipelineBatchSummaryDTO {
	job_id: string;
	name: string;
	state: string;
	done: number;
	reused: number;
	failed: number;
	total: number;
	active_stage?: string | null;
}

export interface PipelinePhaseDTO {
	state: PipelinePhaseState;
	progress_pct: number;
	started_at: string | null;
	finished_at: string | null;
	duration_ms: number | null;
	message: string;
	metrics: Record<string, unknown>;
	batches: PipelineBatchSummaryDTO[];
}

export interface PipelineRefsDTO {
	curation_run_id: string | null;
	page_set_id: string | null;
	page_set_name: string | null;
	job_ids: string[];
	active_job_id: string | null;
	export_id: string | null;
	export_files: string[];
}

export interface PipelineConfigDTO {
	run_curation: boolean;
	force_curation: boolean;
	review_policy: PipelineReviewPolicy;
	review_pause_threshold: number;
	save_page_set: boolean;
	page_set_name: string | null;
	freeze_page_set: boolean;
	context_policy: "none" | "window" | "full_chapter";
	force_extract: boolean;
	vlm_backend: "off" | "ollama" | "openai_compat" | "gemini";
	external_upload_confirmed: boolean;
	auto_batch_vlm: boolean;
	auto_export: boolean;
	export_format: ExportFormat;
	export_coords: CoordMode;
	include_vectors: boolean;
}

export interface PipelineRunDTO {
	pipeline_id: string;
	name: string;
	state: PipelineState;
	manga_id: string | null;
	manga_ids: string[];
	manga_title: string;
	chapter_ids: string[];
	preset: PipelinePreset;
	resolved_stages: string[];
	config: PipelineConfigDTO;
	refs: PipelineRefsDTO;
	phases: Record<PipelinePhaseKey, PipelinePhaseDTO>;
	overall_progress_pct: number;
	control_signal: string | null;
	review_gate_acknowledged: boolean;
	error: string | null;
	log_seq: number;
	log_count?: number;
	logs: PipelineLogEntryDTO[];
	created_at: string;
	updated_at: string;
	started_at: string | null;
	finished_at: string | null;
	worker_pid?: number | null;
	heartbeat_at?: string | null;
	current_step?: string | null;
	current_step_label?: string | null;
	is_stalled?: boolean;
	stall_reason?: string | null;
	seconds_since_heartbeat?: number | null;
}

export interface PipelineCreatePayload {
	name?: string;
	manga_id?: string | null;
	manga_title?: string | null;
	chapter_ids?: string[];
	preset: PipelinePreset;
	stages?: string[];
	run_curation: boolean;
	force_curation: boolean;
	review_policy: PipelineReviewPolicy;
	review_pause_threshold: number;
	save_page_set: boolean;
	page_set_name?: string;
	freeze_page_set: boolean;
	context_policy: "none" | "window" | "full_chapter";
	force_extract: boolean;
	vlm_backend: "off" | "ollama" | "openai_compat" | "gemini";
	external_upload_confirmed: boolean;
	auto_batch_vlm: boolean;
	auto_export: boolean;
	export_format: ExportFormat;
	export_coords: CoordMode;
	include_vectors: boolean;
	auto_start_worker: boolean;
}

export interface PipelineResumePayload {
	include_review?: boolean | null;
}

export interface PipelineRecoverPayload {
	restart?: boolean;
}

export interface ActiveExportOperationDTO {
	operation_id: string;
	export_id: string | null;
	kind:
		| "dataset_export"
		| "audit_pdf_attach"
		| "single_page_pdf"
		| "single_page_bundle"
		| string;
	title: string;
	state: "running" | "completed" | "failed" | string;
	phase: string;
	step_label: string;
	progress_pct: number;
	current: number;
	total: number;
	unit: string;
	detail: string | null;
	started_at: string;
	updated_at: string;
	elapsed_ms: number;
	total_bytes: number | null;
	error: string | null;
}

export interface ActivityEventDTO {
	id: string;
	ts: string;
	source:
		| "pipeline"
		| "curation"
		| "extract"
		| "export"
		| "worker"
		| "ops"
		| "system"
		| "ui"
		| string;
	level: "info" | "warn" | "error" | string;
	message: string;
	run_id?: string;
	pipeline_id?: string;
	job_id?: string;
	phase?: string;
	stage_key?: string;
	step?: string;
	current?: number;
	total?: number;
	metrics?: Record<string, unknown>;
}

export interface ActiveCurationRunDTO {
	run_id: string;
	state: string;
	progress_pct?: number;
	current_step?: string | null;
	current_step_label?: string | null;
	step_current?: number;
	step_total?: number;
	ms_per_page?: number | null;
	eta_seconds?: number | null;
	heartbeat_at?: string | null;
	worker_pid?: number | null;
	started_at?: string | null;
	counts?: {
		total?: number;
		processed?: number;
		skipped_unchanged?: number;
		failed?: number;
		eligible?: number;
		review?: number;
		blocked?: number;
	};
}

export interface ActivitySnapshotDTO {
	worker: SemanticWorkerStatusDTO & {
		queues: SemanticWorkerStatusDTO["queues"] & {
			pipelines_active?: number;
			redis_queued?: number;
			redis_in_progress?: number;
		};
	};
	active_pipelines: PipelineRunDTO[];
	active_curations: ActiveCurationRunDTO[];
	active_jobs: Array<
		SemanticJobDTO & {
			active_stage?: string | null;
			active_page_uid?: string | null;
		}
	>;
	active_ops: SemanticOpsTaskDTO[];
	active_exports?: ActiveExportOperationDTO[];
	events: ActivityEventDTO[];
}

export type GoldLabelType =
	| "gold_panels"
	| "gold_text"
	| "gold_emotion"
	| "gold_speaker";

export interface GoldCsvImportResponse {
	label_type: GoldLabelType;
	split: "calibration" | "evaluation";
	imported: number;
	updated: number;
	skipped_empty: number;
	total_for_type: number;
}

export interface GoldEvalRunDTO {
	eval_id: string;
	export_id: string;
	manga_id?: string | null;
	split: "calibration" | "evaluation";
	sample_counts: Record<string, number>;
	metrics: {
		panels?: {
			n: number;
			exact: number;
			ci95: [number, number];
			mae: number;
			under: number;
			over: number;
		};
		ocr?: {
			n: number;
			cer: number;
			wer: number;
			cer_no_space_punct: number;
		};
		emotion?: {
			n_labeled: number;
			unclear_gold: number;
			model_unknown_rate: number;
			accuracy_on_non_unknown: number | null;
			ci95: [number, number] | null;
			majority_class: string;
			majority_class_baseline: number;
			delta_over_baseline: number | null;
		};
		speaker?: {
			n: number;
			top1: number;
			top1_ci95: [number, number];
			top3: number;
		};
	};
	created_at: string;
}
