import type { ReleaseManifest } from "@/api/analyticsLab";

export type InsightViewId =
	| "overview"
	| "ecosystem"
	| "taste"
	| "synergy"
	| "journey"
	| "creators"
	| "consensus"
	| "quality"
	| "actions"
	| "explorer";

export type CohortScope = "all_library" | "completed_only";
export type MinReliability = "high" | "medium" | "low";
export type ReliabilityStatus = "high" | "medium" | "low" | "insufficient_data";

export type FocusEntityType =
	| "tag"
	| "pair"
	| "creator"
	| "manga"
	| "field"
	| "aspect";

export interface FocusTarget {
	type: FocusEntityType;
	key: string;
}

export type InsightFamily =
	| "taste"
	| "synergy"
	| "journey"
	| "creator"
	| "consensus"
	| "reviews"
	| "data_quality"
	| "ocr";

export type InsightType =
	| "TASTE_STRONG_POSITIVE"
	| "TASTE_STRONG_NEGATIVE"
	| "TASTE_HIDDEN_GEM"
	| "TASTE_OVERCOLLECTED"
	| "SYNERGY_COMBO"
	| "COMPLETION_LENGTH_FRICTION"
	| "BACKLOG_AGING"
	| "CREATOR_RELIABLE_FAVORITE"
	| "CREATOR_HIT_OR_MISS"
	| "CONSENSUS_BIAS"
	| "CONSENSUS_OUTLIERS"
	| "ASPECT_BAND_CONTRAST"
	| "DATA_RATING_COVERAGE"
	| "DATA_METADATA_GAP"
	| "DATA_TRACKER_GAP"
	| "OCR_COVERAGE_LOW"
	| "EFFORT_QUALITY_PARADOX"
	| "PROMINENCE_QUALITY_SIGNAL"
	| "FAV_CREATOR_UNREAD_GEMS"
	| "REVIEWED_UNRATED_QUICKWIN"
	| "STATUS_ANOMALY_ALERT"
	| "OVERCOLLECTED_ARCHETYPE";

export type InsightSeverity = "critical" | "warning" | "opportunity" | "info";

export type InsightActionType =
	| "none"
	| "open_library_filter"
	| "triage_backlog"
	| "open_creator"
	| "open_view"
	| "rate_completed"
	| "fix_metadata"
	| "enrich_trackers"
	| "scan_ocr";

export type ActionQueueId =
	| "next_read"
	| "completed_unrated"
	| "stale_backlog"
	| "metadata_fix"
	| "tracker_enrichment";

export interface BaseMartRow {
	as_of_date: string | null;
	release_id: string | null;
	metric_definition_version: string | null;
	mart_row_key: string;
}

export interface TasteCalibrationRow extends BaseMartRow {
	cohort_scope: CohortScope;
	dimension_type: string;
	dimension_value: string;
	dimension_subtype: string | null;
	total_manga_count: number;
	rated_manga_count: number;
	rating_coverage_rate: number | null;
	raw_mean_personal_rating: number | null;
	raw_median_personal_rating: number | null;
	rating_stddev: number | null;
	global_baseline_mean: number | null;
	global_baseline_median: number | null;
	shrinkage_prior_k: number;
	shrunk_mean_personal_rating: number | null;
	raw_lift_vs_baseline: number | null;
	shrunk_lift_vs_baseline: number | null;
	ci95_lower: number | null;
	ci95_upper: number | null;
	reliability_status: ReliabilityStatus;
	quality_warning_count: number;
	interpretation_caveat: string | null;
	// v1.1 additive
	dimension_entity_id: string | null;
	library_share: number | null;
	z_score: number | null;
	p_value: number | null;
	fdr_q_value: number | null;
	passes_fdr: boolean | null;
	is_k_robust: boolean | null;
}

export interface TagSynergyRow extends BaseMartRow {
	tag_id_a: string;
	tag_label_a: string;
	tag_group_a: string | null;
	tag_id_b: string;
	tag_label_b: string;
	tag_group_b: string | null;
	eligible_manga_count: number;
	tag_a_count: number;
	tag_b_count: number;
	co_occurrence_count: number;
	support: number;
	confidence_a_to_b: number | null;
	confidence_b_to_a: number | null;
	lift: number | null;
	smoothed_pmi: number | null;
	rated_pair_count: number;
	pair_raw_mean_rating: number | null;
	global_rated_mean: number | null;
	shrinkage_prior_k: number;
	shrunk_pair_mean_rating: number | null;
	shrunk_rating_lift: number | null;
	pair_rating_stddev: number | null;
	min_support_met: boolean;
	is_exploratory_unadjusted: boolean;
	reliability_status: ReliabilityStatus;
	quality_warning_count: number;
	interpretation_caveat: string | null;
	// v1.1 additive
	tag_a_shrunk_lift: number | null;
	tag_b_shrunk_lift: number | null;
	synergy_excess_lift: number | null;
	pair_z_score: number | null;
	pair_p_value: number | null;
	pair_fdr_q_value: number | null;
	passes_fdr: boolean | null;
}

export interface SeriesCompletionRow extends BaseMartRow {
	length_bucket: string;
	length_bucket_order: number;
	publication_status_cohort: string;
	demographic_scope: string;
	eligible_manga_count: number;
	completed_count: number;
	reading_count: number;
	plan_to_read_count: number;
	unread_count: number;
	on_hold_count: number;
	dropped_count: number;
	observed_completion_share: number | null;
	completion_ci95_lower: number | null;
	completion_ci95_upper: number | null;
	drop_or_hold_share: number | null;
	right_censored_active_share: number | null;
	valid_completion_latency_n: number;
	median_acquisition_to_completion_days: number | null;
	avg_declared_chapters: number | null;
	is_metadata_chapter_count: boolean;
	reliability_status: ReliabilityStatus;
	quality_warning_count: number;
	interpretation_caveat: string | null;
	// v2.0 additive fields
	rated_count?: number | null;
	avg_personal_rating?: number | null;
	oneshot_count?: number | null;
	non_oneshot_completed_share?: number | null;
}

export interface CreatorConsistencyRow extends BaseMartRow {
	creator_id: string;
	creator_name: string;
	role: "author" | "artist";
	identity_confidence: string;
	identity_resolution_method: string | null;
	is_ranked_eligible: boolean;
	distinct_manga_count: number;
	rated_work_count: number;
	rating_coverage_rate: number | null;
	raw_mean_rating: number | null;
	median_rating: number | null;
	rating_stddev: number | null;
	rating_iqr: number | null;
	global_baseline_mean: number | null;
	shrinkage_prior_k: number;
	shrunk_mean_rating: number | null;
	ci95_lower: number | null;
	ci95_upper: number | null;
	high_rated_share: number | null;
	low_rated_share: number | null;
	reliability_status: ReliabilityStatus;
	quality_warning_count: number;
	// v1.1 additive
	creator_slug: string | null;
	shrunk_lift_vs_baseline: number | null;
	unrated_work_count: number | null;
	backlog_work_count: number | null;
}

export interface ReviewAspectRow extends BaseMartRow {
	aspect: string;
	rating_band: string;
	review_cohort: string;
	active_review_count: number;
	distinct_manga_count: number;
	aspect_review_count: number;
	aspect_mention_rate: number | null;
	mention_ci95_lower: number | null;
	mention_ci95_upper: number | null;
	aspect_evidence_count: number;
	band_avg_word_count: number | null;
	avg_words_in_mentioning_reviews: number | null;
	avg_associated_manga_rating: number | null;
	taxonomy_version: string | null;
	classifier_method: string | null;
	sentiment_enabled: boolean;
	reliability_status: ReliabilityStatus;
	quality_warning_count: number;
	interpretation_caveat: string | null;
}

export interface BacklogVelocityRow extends BaseMartRow {
	cohort_month: string;
	cohort_month_start: string | null;
	milestone_window_days: number;
	cohort_acquisition_count: number;
	mature_eligible_count: number;
	is_cohort_fully_matured: boolean;
	is_cohort_matured: boolean;
	completed_within_window_count: number;
	cohort_completion_rate: number | null;
	completion_ci95_lower: number | null;
	completion_ci95_upper: number | null;
	status_event_coverage_rate: number | null;
	audit_transition_count: number;
	current_unread_count: number;
	current_plan_to_read_count: number;
	current_on_hold_count: number;
	current_dropped_count: number;
	current_completed_count: number;
	median_unread_backlog_age_days: number | null;
	p90_unread_backlog_age_days: number | null;
	reliability_status: ReliabilityStatus;
	quality_warning_count: number;
	interpretation_caveat: string | null;
	// v1.1 additive
	backlog_active_count: number | null;
	median_active_backlog_age_days: number | null;
	p90_active_backlog_age_days: number | null;
}

export interface MetadataHealthRow extends BaseMartRow {
	slice_group: string;
	field_name: string;
	field_category: string;
	eligible_manga_count: number;
	present_count: number;
	missing_or_null_count: number;
	field_presence_rate: number;
	provenance_attributed_count: number;
	locked_manga_count: number;
	stale_count: number;
	unresolved_or_low_conf_links: number;
	completeness_tier: "complete" | "partial" | "sparse" | string;
	reliability_status: ReliabilityStatus;
	quality_warning_count: number;
	interpretation_caveat: string | null;
}

export interface ExternalConsensusRow extends BaseMartRow {
	manga_id: string;
	manga_title: string;
	provider_source: string;
	score_kind: string;
	personal_rating: number | null;
	read_status: string | null;
	external_score_raw: number | null;
	external_score_scale: string | null;
	external_score_normalized_10: number | null;
	external_score_median_10: number | null;
	personal_external_gap: number | null;
	abs_gap: number | null;
	external_sample_count: number | null;
	recommendation_share: number | null;
	preliminary_share: number | null;
	spoiler_share: number | null;
	last_synced_at: string | null;
	freshness_days: number | null;
	is_convenience_sample: boolean;
	reliability_status: ReliabilityStatus;
	quality_warning_count: number;
	interpretation_caveat: string | null;
}

export interface OcrLexicalRow extends BaseMartRow {
	manga_id: string;
	manga_title: string;
	language: string;
	scan_mode: string;
	pipeline_version: number;
	eligible_downloaded_pages: number;
	current_scanned_pages: number;
	stale_scanned_pages: number;
	page_scan_coverage_rate: number | null;
	panel_count: number;
	panels_with_text_count: number;
	token_occurrence_count: number;
	unique_lemma_count: number;
	type_token_ratio: number | null;
	noun_share: number | null;
	verb_share: number | null;
	adj_share: number | null;
	unknown_pos_share: number | null;
	tokens_per_scanned_page: number | null;
	is_full_manga_text: boolean;
	reliability_status: ReliabilityStatus;
	quality_warning_count: number;
	interpretation_caveat: string | null;
}

export interface EcosystemFormatRow extends BaseMartRow {
	facet_type:
		| "length_oneshot_separated"
		| "platform_link"
		| "prominence_links_bucket"
		| "prominence_alts_bucket"
		| "format_tag"
		| "taste_archetype"
		| "behavioral_dynamics"
		| string;
	facet_key: string;
	facet_label: string;
	facet_order: number;
	secondary_group: string | null;
	manga_count: number;
	rated_count: number;
	completed_count: number;
	unread_count: number;
	library_share: number | null;
	completed_share: number | null;
	completion_ci95_lower: number | null;
	completion_ci95_upper: number | null;
	avg_personal_rating: number | null;
	raw_lift_vs_baseline: number | null;
	shrunk_mean_rating: number | null;
	shrunk_lift_vs_baseline: number | null;
	ci95_lower: number | null;
	ci95_upper: number | null;
	metric_value: number | null;
	secondary_value: number | null;
	reliability_status: ReliabilityStatus;
	interpretation_caveat: string | null;
}

export interface MangaInsightProfileRow extends BaseMartRow {
	manga_id: string;
	manga_title: string;
	read_status: string;
	publication_status: string | null;
	publication_demographic: string | null;
	original_language: string | null;
	content_rating: string | null;
	publication_year: number | null;
	declared_chapters: number | null;
	personal_rating: number | null;
	added_at: string | null;
	completed_at: string | null;
	backlog_age_days: number | null;
	tag_ids_csv: string | null;
	canonical_creator_ids_csv: string | null;
	has_personal_review: boolean;
	has_external_score: boolean;
	external_best_score_10: number | null;
	global_baseline_mean: number | null;
	tag_component: number | null;
	tag_component_n: number;
	demographic_component: number | null;
	creator_component: number | null;
	creator_component_n: number;
	predicted_rating: number | null;
	fit_confidence: ReliabilityStatus;
	fit_reason_1: string | null;
	fit_reason_2: string | null;
	fit_reason_3: string | null;
	missing_key_fields_csv: string | null;
	missing_key_fields_count: number;
	has_stale_tracker: boolean;
	is_next_read_candidate: boolean;
	is_completed_unrated: boolean;
	is_stale_backlog: boolean;
	needs_metadata_fix: boolean;
	needs_tracker_enrichment: boolean;
	reliability_status: ReliabilityStatus;
	// v2.0 additive fields (optional for v1.1 Arrow backward compatibility)
	genre_theme_component?: number | null;
	genre_theme_component_n?: number | null;
	format_component?: number | null;
	length_component?: number | null;
	prominence_component?: number | null;
	model_version_tag?: string | null;
	has_mangadex_id?: boolean | null;
	link_count?: number | null;
	alt_title_count?: number | null;
	description_char_count?: number | null;
	has_mal_link?: boolean | null;
	has_anilist_link?: boolean | null;
	has_official_english?: boolean | null;
	has_commercial_jp?: boolean | null;
	is_oneshot?: boolean | null;
	is_award_winning?: boolean | null;
	is_adaptation?: boolean | null;
	is_anthology?: boolean | null;
	length_tier_non_oneshot?: string | null;
	downloaded_chapters?: number | null;
	downloaded_pages?: number | null;
	review_count?: number | null;
	has_finalized_review?: boolean | null;
	has_draft_review?: boolean | null;
	review_total_words?: number | null;
	is_fav_creator_work?: boolean | null;
	is_fav_creator_unread_completed?: boolean | null;
	is_award_winning_unread_completed?: boolean | null;
	is_plan_to_read_ready_completed?: boolean | null;
	is_reviewed_unrated?: boolean | null;
	is_completed_series_unrated?: boolean | null;
	is_completed_oneshot_unrated?: boolean | null;
	is_high_rated_no_review?: boolean | null;
	is_favorite_draft_review?: boolean | null;
	is_on_hold_pub_completed?: boolean | null;
	is_read_completed_pub_ongoing?: boolean | null;
	is_downloaded_unread?: boolean | null;
	is_backlog_low_fit?: boolean | null;
	is_real_metadata_gap?: boolean | null;
	real_metadata_gap_reasons_csv?: string | null;
	is_enrichable_rated?: boolean | null;
	is_enrichable_high_fit_backlog?: boolean | null;
}

export interface FitBacktestRow extends BaseMartRow {
	model_variant:
		| "full_model"
		| "genre_theme_only"
		| "format_only"
		| "length_only"
		| "prominence_only"
		| "tag_only"
		| "demographic_only"
		| "creator_only"
		| "baseline_mean"
		| string;
	evaluated_manga_count: number;
	total_rated_manga_count: number;
	prediction_coverage_rate: number | null;
	spearman_rho: number | null;
	pearson_r: number | null;
	mae: number | null;
	rmse: number | null;
	baseline_mae: number | null;
	mae_improvement_pct: number | null;
	top_quintile_high_rate: number | null;
	library_high_rate: number | null;
	top_quintile_lift: number | null;
	reliability_status: ReliabilityStatus;
	interpretation_caveat: string | null;
}

export interface InsightFeedRow extends BaseMartRow {
	insight_id: string;
	insight_family: InsightFamily;
	insight_type: InsightType;
	cohort_scope: CohortScope;
	severity: InsightSeverity;
	priority_score: number;
	subject_type: string;
	subject_id: string;
	subject_label: string;
	secondary_label: string | null;
	metric_name: string;
	metric_value: number | null;
	baseline_value: number | null;
	effect_size: number | null;
	ci95_lower: number | null;
	ci95_upper: number | null;
	sample_size: number;
	denominator_size: number | null;
	fdr_q_value: number | null;
	passes_fdr: boolean;
	reliability_status: ReliabilityStatus;
	caveat_code: string;
	target_view: InsightViewId;
	focus_token: string | null;
	explorer_preset_id: string | null;
	action_type: InsightActionType;
	action_target_count: number;
	action_payload_json: string | null;
}

export interface ReleaseCapabilities {
	hasInsightFeed: boolean;
	hasMangaProfile: boolean;
	hasFitBacktest: boolean;
	isLegacyV1Release: boolean;
	snapshotAgeDays: number | null;
	requiresNewerUi: boolean;
	manifest: ReleaseManifest;
}
