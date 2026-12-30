import type {
	CardAspectRatio,
	CardSize,
	HydratedTierItem,
} from "@/types/tierlist";

export interface BoardCardItem extends Partial<HydratedTierItem> {
	manga_id: string;
	title: string;
	cover_url?: string | null;
	default_cover_url?: string | null;
	personal_rating?: number | null;
	read_status?: string;
	year?: string | null;
	status?: string | null;
	content_rating?: string | null;
	tag_ids?: string[];
	cover_censored?: boolean;
	creator_role?: "author" | "artist" | "both";
	is_newly_discovered?: boolean;
	note?: string | null;
	last_read_at?: string | null;
}

export interface BoardViewSettings {
	card_aspect: CardAspectRatio;
	card_size: CardSize;
	show_title: boolean;
	show_rating: boolean;
	show_role_badge?: boolean;
}

export type PoolSortMode = "last_read" | "rating" | "title" | "year";
