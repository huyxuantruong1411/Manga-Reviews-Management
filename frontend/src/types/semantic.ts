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
