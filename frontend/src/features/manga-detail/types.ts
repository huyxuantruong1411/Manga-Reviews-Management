import type { MALExtendedMetadata } from "../../types/externalReview";

export type MangaDetailTabKey =
	| "details"
	| "chapters"
	| "panels"
	| "reviews"
	| "art"
	| "recommendations"
	| "logs";

export interface Tag {
	_id: string;
	name: { en: string; vi?: string | null };
	color?: string;
	source: string;
	group?: string;
	description?: { en: string; vi?: string | null } | null;
}

export interface MangaLink {
	title: string;
	url: string;
}

export interface TrackerMetadataCombined {
	published_start_date?: string | null;
	published_end_date?: string | null;
	average_score?: number | null;
	popularity?: number | null;
	source?: string | null;
	format?: string | null;
}

export interface AniListMetadata {
	id?: number;
	title?: { romaji?: string; english?: string; native?: string };
	start_date?: string | null;
	end_date?: string | null;
	status?: string | null;
	average_score?: number | null;
	mean_score?: number | null;
	popularity?: number | null;
	favourites?: number | null;
	source?: string | null;
	format?: string | null;
	genres?: string[];
	site_url?: string;
}

export interface MALMetadata {
	id?: number;
	title?: string;
	start_date?: string | null;
	end_date?: string | null;
	status?: string | null;
	score?: number | null;
	score_100?: number | null;
	scored_by?: number | null;
	rank?: number | null;
	popularity?: number | null;
	members?: number | null;
	favorites?: number | null;
	type?: string | null;
	site_url?: string;
}

export interface TrackerMetadataPayload {
	fetched_at?: string;
	anilist?: AniListMetadata | null;
	myanimelist?: MALMetadata | null;
	mal?: { id?: string | number } | null;
	mal_id?: string | number | null;
	mal_extended?: MALExtendedMetadata | null;
	combined?: TrackerMetadataCombined;
}

export interface MangaCreatorRef {
	creator_id: string;
	slug?: string;
	name: string;
	role: string;
	mangadex_id?: string | null;
}

export interface Manga {
	_id: string;
	mangadex_id: string | null;
	title: string;
	alt_titles: string[];
	description: string;
	author: string;
	artist: string;
	creators?: MangaCreatorRef[];
	year: string;
	status: string;
	read_status: string;
	personal_rating: number | null;
	tag_ids: string[];
	links: MangaLink[];
	added_at: string;
	updated_at: string;
	cover_url: string | null;
	cover_censored?: boolean;
	content_rating?: string | null;
	publication_demographic?: string | null;
	original_language?: string | null;
	published_start_date?: string | null;
	published_end_date?: string | null;
	volumes?: number | null;
	chapters?: number | null;
	tracker_metadata?: TrackerMetadataPayload | null;
}

export interface Review {
	_id: string;
	title: string;
	content_json: any;
	created_at: string;
	updated_at: string;
}

export interface AuditLog {
	_id: string;
	action: string;
	field?: string;
	old_value?: string;
	new_value?: string;
	timestamp: string;
	note?: string;
	entity_title?: string;
	actor?: string;
	details?: any;
}

// DownloadTask interface is imported from useDownload.tsx
