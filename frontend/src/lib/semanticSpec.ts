import type {
	ChapterSelector,
	CurationStatus,
	PageSelector,
	SelectionBlock,
	SelectionFilters,
	SelectionGridPageItem,
	SelectionSpecV1,
} from "@/types/semantic";

export type ChapterRuleMode =
	| "all"
	| "ids"
	| "range"
	| "numbers"
	| "volumes"
	| "language"
	| "group";

export type PageRuleMode =
	| "all"
	| "numbers"
	| "ranges"
	| "first_n"
	| "last_n"
	| "every_nth"
	| "random";

export interface MangaSelectionDraft {
	mangaId: string;
	title: string;
	chapterMode: ChapterRuleMode;
	chapterIds: string[];
	chapterRangeFrom: number;
	chapterRangeTo: number;
	chapterTextList: string;
	pageMode: PageRuleMode;
	pageTextList: string;
	pageN: number;
	pageOffset: number;
	pageSeed: number;
	excludeDuplicates: boolean;
}

export interface SampleDraft {
	enabled: boolean;
	per: "manga" | "chapter" | "all";
	n: number;
	seed: number;
	stratify: "none" | "position";
}

export interface ChapterPageHit {
	manga_id: string;
	chapter_id: string;
	page_number: number;
}

export interface SelectionBuilderState {
	mangaDrafts: Record<string, MangaSelectionDraft>;
	includedPageUids: string[];
	excludedPageUids: string[];
	selectedPageSetIds: string[];
	chapterPageHits: ChapterPageHit[];
	includeReview: boolean;
	maxPages: number;
	sample: SampleDraft;
}

export function parseChapterPageHits(raw: unknown): ChapterPageHit[] {
	if (!Array.isArray(raw)) return [];
	const out: ChapterPageHit[] = [];
	for (const entry of raw) {
		if (!entry || typeof entry !== "object") continue;
		const rec = entry as Record<string, unknown>;
		const pageNumber = Number(rec.page_number);
		if (
			typeof rec.manga_id === "string" &&
			typeof rec.chapter_id === "string" &&
			rec.manga_id &&
			rec.chapter_id &&
			Number.isInteger(pageNumber) &&
			pageNumber >= 1
		) {
			out.push({
				manga_id: rec.manga_id,
				chapter_id: rec.chapter_id,
				page_number: pageNumber,
			});
		}
	}
	return out;
}

function compileChapterPageHits(hits: ChapterPageHit[]): SelectionBlock[] {
	const grouped = new Map<
		string,
		{ mangaId: string; chapterId: string; pages: Set<number> }
	>();
	for (const hit of hits) {
		const key = `${hit.manga_id}\u0000${hit.chapter_id}`;
		const bucket = grouped.get(key) ?? {
			mangaId: hit.manga_id,
			chapterId: hit.chapter_id,
			pages: new Set<number>(),
		};
		bucket.pages.add(hit.page_number);
		grouped.set(key, bucket);
	}
	return Array.from(grouped.values())
		.sort((a, b) =>
			a.mangaId === b.mangaId
				? a.chapterId.localeCompare(b.chapterId)
				: a.mangaId.localeCompare(b.mangaId),
		)
		.map((bucket) => ({
			type: "manga" as const,
			manga_ids: [bucket.mangaId],
			chapters: { mode: "ids" as const, ids: [bucket.chapterId] },
			pages: {
				mode: "numbers" as const,
				values: Array.from(bucket.pages).sort((a, b) => a - b),
			},
		}));
}

export function createDefaultMangaDraft(
	mangaId: string,
	title: string,
): MangaSelectionDraft {
	return {
		mangaId,
		title,
		chapterMode: "all",
		chapterIds: [],
		chapterRangeFrom: 1,
		chapterRangeTo: 10,
		chapterTextList: "",
		pageMode: "all",
		pageTextList: "",
		pageN: 3,
		pageOffset: 0,
		pageSeed: 42,
		excludeDuplicates: true,
	};
}

export function parseCsvStrings(input: string): string[] {
	return input
		.split(/[,\s]+/)
		.map((s) => s.trim())
		.filter(Boolean);
}

export function parseCsvNumbers(input: string): number[] {
	return input
		.split(/[,\s]+/)
		.map((s) => Number.parseInt(s.trim(), 10))
		.filter((n) => Number.isFinite(n) && n >= 1);
}

export function parsePageRanges(input: string): Array<[number, number]> {
	const out: Array<[number, number]> = [];
	for (const part of input.split(",")) {
		const trimmed = part.trim();
		if (!trimmed) continue;
		const match = /^(\d+)\s*-\s*(\d+)$/.exec(trimmed);
		if (match) {
			const a = Number.parseInt(match[1], 10);
			const b = Number.parseInt(match[2], 10);
			if (a >= 1 && b >= a) {
				out.push([a, b]);
			}
		} else {
			const single = Number.parseInt(trimmed, 10);
			if (Number.isFinite(single) && single >= 1) {
				out.push([single, single]);
			}
		}
	}
	return out;
}

function compileChapterSelector(draft: MangaSelectionDraft): ChapterSelector {
	switch (draft.chapterMode) {
		case "ids":
			return draft.chapterIds.length > 0
				? { mode: "ids", ids: [...draft.chapterIds].sort() }
				: { mode: "all" };
		case "range":
			return {
				mode: "range",
				from: Math.max(0, draft.chapterRangeFrom),
				to: Math.max(draft.chapterRangeFrom, draft.chapterRangeTo),
			};
		case "numbers": {
			const values = parseCsvStrings(draft.chapterTextList);
			return values.length > 0 ? { mode: "numbers", values } : { mode: "all" };
		}
		case "volumes": {
			const values = parseCsvStrings(draft.chapterTextList);
			return values.length > 0 ? { mode: "volumes", values } : { mode: "all" };
		}
		case "language": {
			const values = parseCsvStrings(draft.chapterTextList);
			return values.length > 0 ? { mode: "language", values } : { mode: "all" };
		}
		case "group": {
			const values = parseCsvStrings(draft.chapterTextList);
			return values.length > 0 ? { mode: "group", values } : { mode: "all" };
		}
		default:
			return { mode: "all" };
	}
}

function compilePageSelector(draft: MangaSelectionDraft): PageSelector {
	const n = Math.max(1, draft.pageN);
	switch (draft.pageMode) {
		case "numbers": {
			const values = parseCsvNumbers(draft.pageTextList);
			return values.length > 0 ? { mode: "numbers", values } : { mode: "all" };
		}
		case "ranges": {
			const values = parsePageRanges(draft.pageTextList);
			return values.length > 0 ? { mode: "ranges", values } : { mode: "all" };
		}
		case "first_n":
			return { mode: "first_n", n };
		case "last_n":
			return { mode: "last_n", n };
		case "every_nth":
			return {
				mode: "every_nth",
				n,
				offset: Math.max(0, draft.pageOffset),
			};
		case "random":
			return { mode: "random", n, seed: draft.pageSeed };
		default:
			return { mode: "all" };
	}
}

export function buildSelectionSpecV1(
	state: SelectionBuilderState,
): SelectionSpecV1 {
	const includes: SelectionBlock[] = [];

	const sortedDrafts = Object.values(state.mangaDrafts).sort((a, b) =>
		a.mangaId.localeCompare(b.mangaId),
	);
	for (const draft of sortedDrafts) {
		const filters: SelectionFilters | undefined = draft.excludeDuplicates
			? { exclude_duplicates: true }
			: undefined;
		includes.push({
			type: "manga",
			manga_ids: [draft.mangaId],
			chapters: compileChapterSelector(draft),
			pages: compilePageSelector(draft),
			...(filters ? { filters } : {}),
		});
	}

	for (const setId of state.selectedPageSetIds) {
		includes.push({ type: "page_set", set_id: setId });
	}

	includes.push(...compileChapterPageHits(state.chapterPageHits));

	if (state.includedPageUids.length > 0) {
		includes.push({
			type: "page_uids",
			ids: [...state.includedPageUids],
		});
	}

	const excludes: SelectionBlock[] = [];
	if (state.excludedPageUids.length > 0) {
		excludes.push({
			type: "page_uids",
			ids: [...state.excludedPageUids],
		});
	}

	return {
		version: 1,
		includes,
		excludes,
		eligibility: {
			mode: state.includeReview ? "include_review" : "eligible_only",
			honor_overrides: true,
		},
		limits: {
			max_pages: Math.max(1, Math.min(5000, state.maxPages)),
		},
		ordering: ["manga_title", "chapter_numeric", "page_number"],
		sample: state.sample.enabled
			? {
					per: state.sample.per,
					n: Math.max(1, state.sample.n),
					seed: state.sample.seed,
					stratify: state.sample.stratify,
				}
			: null,
		strict: false,
	};
}

export function isCurationStatusSelectable(
	status: CurationStatus,
	includeReview: boolean,
): boolean {
	if (status === "ELIGIBLE") return true;
	if (includeReview && status === "REVIEW") return true;
	return false;
}

export function isPageSelectable(
	page: Pick<SelectionGridPageItem, "effective_status">,
	includeReview: boolean,
): boolean {
	return isCurationStatusSelectable(page.effective_status, includeReview);
}

export function computeShiftRangePageUids(
	items: SelectionGridPageItem[],
	anchorUid: string | null,
	targetUid: string,
	includeReview: boolean,
): string[] {
	if (!anchorUid) {
		const target = items.find((item) => item.page_uid === targetUid);
		return target && isPageSelectable(target, includeReview) ? [targetUid] : [];
	}
	const anchorIdx = items.findIndex((item) => item.page_uid === anchorUid);
	const targetIdx = items.findIndex((item) => item.page_uid === targetUid);
	if (anchorIdx === -1 || targetIdx === -1) {
		const target = items.find((item) => item.page_uid === targetUid);
		return target && isPageSelectable(target, includeReview) ? [targetUid] : [];
	}
	const lo = Math.min(anchorIdx, targetIdx);
	const hi = Math.max(anchorIdx, targetIdx);
	const selected: string[] = [];
	for (let i = lo; i <= hi; i++) {
		const item = items[i];
		if (isPageSelectable(item, includeReview)) {
			selected.push(item.page_uid);
		}
	}
	return selected;
}
