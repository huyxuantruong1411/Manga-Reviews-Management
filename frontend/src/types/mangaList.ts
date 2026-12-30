import type { PoolFilter } from "./tierboard";

export type ListItemSource = "manual" | "filter" | "paste" | "file" | "list";

export interface MangaListCoverPreview {
	manga_id: string;
	title: string;
	cover_url?: string | null;
	default_cover_url?: string | null;
	cover_censored?: boolean;
	content_rating?: string | null;
	tag_ids: string[];
}

export interface MangaListSummary {
	_id: string;
	name: string;
	description?: string | null;
	item_count: number;
	cover_previews: MangaListCoverPreview[];
	revision: number;
	created_at: string;
	updated_at: string;
}

export interface MangaListHydratedItem {
	manga_id: string;
	mangadex_id?: string | null;
	title: string;
	cover_url?: string | null;
	default_cover_url?: string | null;
	cover_censored?: boolean;
	personal_rating?: number | null;
	read_status: string;
	year?: string | null;
	status?: string | null;
	content_rating?: string | null;
	tag_ids: string[];
	added_at: string;
	source: ListItemSource;
}

export interface MangaListDetail {
	_id: string;
	name: string;
	description?: string | null;
	items: MangaListHydratedItem[];
	item_count: number;
	revision: number;
	created_at: string;
	updated_at: string;
}

export interface MangaListCreatePayload {
	name: string;
	description?: string | null;
	initial_manga_ids?: string[];
	source?: ListItemSource;
}

export interface MangaListUpdatePayload {
	name?: string;
	description?: string | null;
	expected_revision?: number;
}

export interface MangaListAddItemsResponse {
	added: number;
	skipped_duplicates: number;
	missing: string[];
	revision: number;
	item_count: number;
}

export interface MangaListRemoveItemsResponse {
	removed: number;
	revision: number;
	item_count: number;
}

export interface LibraryQueryParams {
	search?: string;
	read_status?: string;
	read_statuses?: string[];
	exclude_read_statuses?: string[];
	tags?: string[];
	exclude_tags?: string[];
	tag_mode?: string;
	content_ratings?: string[];
	demographics?: string[];
	statuses?: string[];
	original_languages?: string[];
	author?: string;
	artist?: string;
	authors?: string[];
	artists?: string[];
	creator_id?: string;
	rating_min?: number;
	rating_max?: number;
	year?: string;
	year_start?: string;
	year_end?: string;
	is_manual?: boolean;
}

export interface MangaListAddFromFilterPayload {
	pool_filter?: PoolFilter;
	library_query?: LibraryQueryParams;
	expected_revision?: number;
}

export interface ResolveCandidate {
	manga_id: string;
	mangadex_id?: string | null;
	title: string;
	cover_url?: string | null;
	default_cover_url?: string | null;
	cover_censored?: boolean;
	content_rating?: string | null;
	tag_ids: string[];
	year?: string | null;
	personal_rating?: number | null;
}

export interface ResolveAmbiguousEntry {
	raw: string;
	candidates: ResolveCandidate[];
}

export interface MangaListResolvePayload {
	text?: string;
	lines?: string[];
	format: "lines" | "json" | "csv";
	content?: string;
}

export interface MangaListResolveResponse {
	matched: ResolveCandidate[];
	ambiguous: ResolveAmbiguousEntry[];
	not_found: string[];
	duplicate_inputs: string[];
}
