import type {
	CardAspectRatio,
	CardSize,
	HydratedTierItem,
	HydratedTierRow,
	PresetKind,
} from "./tierlist";

export type ActivityKind =
	| "completed"
	| "reading"
	| "re_reading"
	| "dropped"
	| "on_hold";

export type MemberOrigin = "filter" | "manual" | "list" | "paste" | "file";

export type PeriodPreset =
	| "this_week"
	| "last_week"
	| "last_7_days"
	| "this_month"
	| "last_month"
	| "last_30_days"
	| "this_quarter"
	| "first_half"
	| "second_half"
	| "this_year"
	| "last_year"
	| "all_time"
	| "custom";

export interface PeriodSpec {
	preset: PeriodPreset | string;
	date_from: string | null;
	date_to: string | null;
	timezone: string;
}

export interface PoolFilter {
	period: PeriodSpec;
	activities: ActivityKind[];
	include_tags: string[];
	include_tag_mode: "any" | "all";
	exclude_tags: string[];
	content_ratings: string[];
	demographics: string[];
	original_languages: string[];
	publication_statuses: string[];
	year_start: string | null;
	year_end: string | null;
	rating_min: number | null;
	rating_max: number | null;
	include_list_ids: string[];
	exclude_list_ids: string[];
}

export interface TierboardSettings {
	card_aspect: CardAspectRatio;
	card_size: CardSize;
	show_title: boolean;
	show_rating: boolean;
}

export interface TierboardHydratedItem extends HydratedTierItem {
	last_read_at?: string | null;
}

export interface TierboardHydratedRow extends Omit<HydratedTierRow, "items"> {
	items: TierboardHydratedItem[];
}

export interface TierboardAnalyticsSummary {
	total_members: number;
	ranked_count: number;
	unranked_count: number;
	excluded_count: number;
	completion_pct: number;
	overall_ranked_avg_rating?: number | null;
}

export interface TierboardCoverPreview {
	manga_id: string;
	title: string;
	cover_url?: string | null;
	default_cover_url?: string | null;
	cover_censored?: boolean;
	content_rating?: string | null;
	tag_ids: string[];
}

export interface TierboardSummaryItem {
	_id: string;
	title: string;
	description?: string | null;
	has_filter: boolean;
	filter?: PoolFilter | null;
	member_count: number;
	ranked_count: number;
	tier_count: number;
	cover_previews: TierboardCoverPreview[];
	revision: number;
	last_synced_at?: string | null;
	created_at: string;
	updated_at: string;
}

export interface TierboardDetail {
	_id: string;
	title: string;
	description?: string | null;
	filter?: PoolFilter | null;
	revision: number;
	settings: TierboardSettings;
	tiers: TierboardHydratedRow[];
	unranked_pool: TierboardHydratedItem[];
	excluded_pool: TierboardHydratedItem[];
	analytics: TierboardAnalyticsSummary;
	last_synced_at?: string | null;
	created_at: string;
	updated_at: string;
}

export interface TierboardPoolPreviewResponse {
	total: number;
	items: TierboardHydratedItem[];
	undated_completed_count: number;
}

export interface TierboardCreatePayload {
	title: string;
	description?: string | null;
	filter?: PoolFilter | null;
	list_ids?: string[];
	excluded_ids?: string[];
	preset?: PresetKind;
	settings?: TierboardSettings;
}

export interface TierboardUpdatePayload {
	title?: string;
	description?: string | null;
	settings?: TierboardSettings;
	tiers?: Array<{
		row_id: string;
		label: string;
		color_key: string;
		description?: string | null;
		items: Array<{
			manga_id: string;
			selected_cover_art_id?: string | null;
			selected_minio_key?: string | null;
			note?: string | null;
		}>;
	}>;
	excluded_ids?: string[];
	expected_revision: number;
}

export interface TierboardImportAlreadyItem {
	item: TierboardHydratedItem;
	row_id?: string | null;
	row_label?: string | null;
}

export interface TierboardImportPreviewResponse {
	new: TierboardHydratedItem[];
	already: TierboardImportAlreadyItem[];
	excluded: TierboardHydratedItem[];
	missing: string[];
}

export interface TierboardImportPayload {
	add_ids: string[];
	restore_ids: string[];
	origin: MemberOrigin;
	expected_revision: number;
}

export interface TierboardSyncPreviewResponse {
	to_add: TierboardHydratedItem[];
	no_longer_matching: TierboardHydratedItem[];
	undated_completed_count: number;
}

export interface TierboardSyncPayload {
	filter?: PoolFilter | null;
	add_ids: string[];
	exclude_ids: string[];
	remove_ids: string[];
	expected_revision: number;
}
