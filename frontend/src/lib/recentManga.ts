const RECENT_MANGA_KEY = "manga_recent_items_v1";
const MAX_RECENT = 5;

export interface RecentMangaItem {
	id: string;
	title: string;
	author?: string;
	cover_url?: string | null;
	visitedAt: number;
}

export function readRecentManga(): RecentMangaItem[] {
	try {
		const raw = localStorage.getItem(RECENT_MANGA_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed
			.filter(
				(item): item is RecentMangaItem =>
					Boolean(item) &&
					typeof item.id === "string" &&
					typeof item.title === "string",
			)
			.slice(0, MAX_RECENT);
	} catch {
		return [];
	}
}

export function recordRecentManga(
	item: Omit<RecentMangaItem, "visitedAt">,
): void {
	if (!item.id || !item.title) return;
	try {
		const prev = readRecentManga().filter((m) => m.id !== item.id);
		const next: RecentMangaItem[] = [
			{ ...item, visitedAt: Date.now() },
			...prev,
		].slice(0, MAX_RECENT);
		localStorage.setItem(RECENT_MANGA_KEY, JSON.stringify(next));
	} catch {
		// ignore quota / storage errors
	}
}
