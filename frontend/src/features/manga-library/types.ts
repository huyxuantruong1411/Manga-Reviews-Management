import type React from "react";
import type { AppearanceLayout } from "@/hooks/useAppearance";

export interface LibraryTag {
	_id: string;
	name: { en: string; vi?: string | null };
	color?: string;
	source: string;
	group?: string;
}

export interface LibraryTrackerMetadata {
	combined?: {
		chapters?: number | null;
		volumes?: number | null;
		format?: string | null;
	} | null;
}

export interface LibraryManga {
	_id: string;
	mangadex_id: string | null;
	title: string;
	alt_titles?: string[];
	author: string;
	artist: string;
	cover_url: string | null;
	cover_censored?: boolean;
	read_status: string;
	personal_rating: number | null;
	tag_ids: string[];
	year?: string;
	volumes?: number | null;
	chapters?: number | null;
	published_start_date?: string | null;
	published_end_date?: string | null;
	added_at?: string | null;
	updated_at?: string | null;
	completed_at?: string | null;
	reading_at?: string | null;
	content_rating?: string;
	publication_demographic?: string;
	status?: string;
	original_language?: string;
	description?: string;
	tracker_metadata?: LibraryTrackerMetadata | null;
	links?: Array<{ title: string; url: string }>;
}

export interface MangaLibraryViewProps {
	mangas: LibraryManga[];
	allTags: LibraryTag[];
	displayLayout: AppearanceLayout;
	focusedCardIndex: number;
	setFocusedCardIndex: (idx: number) => void;
	focusCardAt: (idx: number) => void;
	computeGridColumns: () => number;
	gridContainerRef: React.RefObject<HTMLDivElement | null>;
	shouldStaggerGrid: boolean;
	isRatingHidden: boolean;
	blurEnabled: boolean;
	shouldBlur: (manga: LibraryManga) => boolean;
	onOpenDetail: (mangaId: string, tab?: string) => void;
	onZoomCover: (zoomUrl: string) => void;
	onQuickUpdateStatus: (mangaId: string, status: string) => void;
	onQuickUpdateRating: (mangaId: string, rating: number | null) => void;
	renderCreatorLinks: (creatorString: string) => React.ReactNode;
}

export interface ReadStatusOption {
	value: string;
	label: string;
	shortLabel: string;
	dotClass: string;
	pillClass: string;
}

export const READ_STATUS_OPTIONS: ReadonlyArray<ReadStatusOption> = [
	{
		value: "unread",
		label: "Chưa đọc",
		shortLabel: "Chưa đọc",
		dotClass: "bg-muted-foreground",
		pillClass: "border-border bg-muted text-foreground",
	},
	{
		value: "reading",
		label: "Đang đọc",
		shortLabel: "Đang đọc",
		dotClass: "bg-status-reading",
		pillClass: "border-info-border/60 bg-info-subtle text-info-foreground",
	},
	{
		value: "completed",
		label: "Hoàn thành",
		shortLabel: "Hoàn thành",
		dotClass: "bg-status-completed",
		pillClass:
			"border-success-border/60 bg-success-subtle text-success-foreground",
	},
	{
		value: "on_hold",
		label: "Tạm dừng",
		shortLabel: "Tạm dừng",
		dotClass: "bg-status-on-hold",
		pillClass:
			"border-warning-border/60 bg-warning-subtle text-warning-foreground",
	},
	{
		value: "plan_to_read",
		label: "Dự định đọc",
		shortLabel: "Dự định",
		dotClass: "bg-status-plan",
		pillClass: "border-info-border/60 bg-info-subtle text-info-foreground",
	},
	{
		value: "re_reading",
		label: "Đọc lại",
		shortLabel: "Đọc lại",
		dotClass: "bg-primary",
		pillClass: "border-primary/40 bg-primary/10 text-foreground",
	},
	{
		value: "dropped",
		label: "Bỏ dở",
		shortLabel: "Bỏ dở",
		dotClass: "bg-status-dropped",
		pillClass:
			"border-destructive-border/60 bg-destructive-subtle text-destructive-foreground",
	},
];

const READ_STATUS_MAP = new Map(
	READ_STATUS_OPTIONS.map((opt) => [opt.value, opt]),
);

export function getReadStatusMeta(status?: string | null): ReadStatusOption {
	const key = (status || "unread").toLowerCase();
	return READ_STATUS_MAP.get(key) ?? READ_STATUS_OPTIONS[0];
}

export interface BadgeToneMeta {
	label: string;
	className: string;
}

export function getPublicationStatusMeta(
	status?: string | null,
): BadgeToneMeta | null {
	if (!status || !status.trim()) return null;
	const s = status.trim().toLowerCase();
	if (s === "completed") {
		return {
			label: "Completed",
			className: "border-info-border/60 bg-info-subtle text-info-foreground",
		};
	}
	if (s === "ongoing") {
		return {
			label: "Ongoing",
			className:
				"border-success-border/60 bg-success-subtle text-success-foreground",
		};
	}
	if (s === "hiatus") {
		return {
			label: "Hiatus",
			className:
				"border-warning-border/60 bg-warning-subtle text-warning-foreground",
		};
	}
	if (s === "cancelled") {
		return {
			label: "Cancelled",
			className:
				"border-destructive-border/60 bg-destructive-subtle text-destructive-foreground",
		};
	}
	return {
		label: status,
		className: "border-border bg-muted text-foreground",
	};
}

export function getContentRatingMeta(
	rating?: string | null,
): BadgeToneMeta | null {
	if (!rating || !rating.trim()) return null;
	const r = rating.trim().toLowerCase();
	if (r === "pornographic" || r === "mature") {
		return {
			label: "Mature",
			className:
				"border-destructive-border/60 bg-destructive-subtle text-destructive-foreground",
		};
	}
	if (r === "erotica") {
		return {
			label: "Erotica",
			className:
				"border-destructive-border/50 bg-destructive-subtle text-destructive-foreground",
		};
	}
	if (r === "suggestive") {
		return {
			label: "Suggestive",
			className:
				"border-warning-border/60 bg-warning-subtle text-warning-foreground",
		};
	}
	if (r === "safe") {
		return {
			label: "Safe",
			className:
				"border-success-border/60 bg-success-subtle text-success-foreground",
		};
	}
	return {
		label: rating,
		className: "border-border bg-muted text-foreground",
	};
}

export function formatMangaScale(
	manga: LibraryManga,
	resolvedTags: ReadonlyArray<LibraryTag>,
): string | null {
	const vols = manga.volumes ?? manga.tracker_metadata?.combined?.volumes;
	const chaps = manga.chapters ?? manga.tracker_metadata?.combined?.chapters;
	const parts: string[] = [];
	if (typeof vols === "number" && Number.isFinite(vols) && vols > 0) {
		parts.push(`${vols} Vol`);
	}
	if (typeof chaps === "number" && Number.isFinite(chaps) && chaps > 0) {
		parts.push(`${chaps} Ch`);
	}
	if (parts.length > 0) {
		return parts.join(" · ");
	}
	const isOneshot = resolvedTags.some(
		(t) => t.name.en.trim().toLowerCase() === "oneshot",
	);
	if (isOneshot) {
		return "Oneshot";
	}
	return null;
}

export interface CreatorDisplay {
	unified: boolean;
	author: string;
	artist: string;
}

export function getCreatorDisplay(
	author?: string | null,
	artist?: string | null,
): CreatorDisplay {
	const a = (author || "").trim();
	const ar = (artist || "").trim();
	const aValid = a.length > 0 && a.toLowerCase() !== "n/a";
	const arValid = ar.length > 0 && ar.toLowerCase() !== "n/a";
	if (aValid && arValid && a.toLowerCase() === ar.toLowerCase()) {
		return { unified: true, author: a, artist: ar };
	}
	return {
		unified: false,
		author: aValid ? a : "Unknown",
		artist: arValid ? ar : "",
	};
}

export function resolveMangaTags(
	tagIds: ReadonlyArray<string>,
	tagMap: ReadonlyMap<string, LibraryTag>,
): LibraryTag[] {
	const result: LibraryTag[] = [];
	for (const tid of tagIds) {
		const tag = tagMap.get(tid);
		if (tag) result.push(tag);
	}
	return result;
}

export function formatShortViDate(iso?: string | null): string | null {
	if (!iso) return null;
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return null;
	const day = String(date.getDate()).padStart(2, "0");
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const year = date.getFullYear();
	return `${day}/${month}/${year}`;
}

export function getPrimaryTimelineMeta(
	manga: LibraryManga,
): { label: string; value: string } | null {
	if (manga.read_status === "completed") {
		const completed = formatShortViDate(manga.completed_at);
		if (completed) return { label: "Hoàn thành", value: completed };
	}
	if (manga.read_status === "reading" || manga.read_status === "re_reading") {
		const reading = formatShortViDate(manga.reading_at);
		if (reading) return { label: "Bắt đầu đọc", value: reading };
	}
	const added = formatShortViDate(manga.added_at);
	if (added) return { label: "Thêm vào", value: added };
	const updated = formatShortViDate(manga.updated_at);
	if (updated) return { label: "Cập nhật", value: updated };
	return null;
}

export function formatOriginalLanguageLabel(
	lang?: string | null,
): string | null {
	if (!lang || !lang.trim()) return null;
	const normalized = lang.trim().toLowerCase();
	const map: Record<string, string> = {
		ja: "Tiếng Nhật",
		ko: "Tiếng Hàn",
		zh: "Tiếng Trung",
		"zh-hk": "Tiếng Trung",
		en: "Tiếng Anh",
		vi: "Tiếng Việt",
	};
	return map[normalized] ?? lang.trim().toUpperCase();
}
