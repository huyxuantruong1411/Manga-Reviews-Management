export interface ChapterNavItem {
	id: string;
	chapter_number: string;
	chapter_numeric?: number | null;
	volume?: string | null;
	language?: string | null;
	translated_language?: string | null;
	title?: string | null;
	page_count?: number;
}

export interface ChapterNavigationResult<T extends ChapterNavItem> {
	prevChapter: T | null;
	nextChapter: T | null;
	currentIndex: number;
	totalInStream: number;
	activeLanguage: string;
	hasMixedLanguages: boolean;
	orderedChapters: T[];
}

export function normalizeChapterLanguage(
	item: Pick<ChapterNavItem, "language" | "translated_language">,
): string {
	const raw = (item.language ?? item.translated_language ?? "")
		.trim()
		.toLowerCase();
	return raw || "unknown";
}

export function parseChapterNumberForNav(rawValue?: string | null): {
	numeric: number | null;
	normalizedText: string;
} {
	const text = (rawValue ?? "").trim();
	if (!text) {
		return { numeric: null, normalizedText: "" };
	}

	const lower = text.toLowerCase();
	if (lower === "oneshot" || lower === "one-shot") {
		return { numeric: 0, normalizedText: lower };
	}

	const strictNumeric = Number(text);
	if (Number.isFinite(strictNumeric)) {
		return { numeric: strictNumeric, normalizedText: lower };
	}

	const match = text.match(/(\d+(?:\.\d+)?)/);
	if (match) {
		const parsed = Number.parseFloat(match[1]);
		if (Number.isFinite(parsed)) {
			return { numeric: parsed, normalizedText: lower };
		}
	}

	return { numeric: null, normalizedText: lower };
}

function parseVolumeForSort(rawVolume?: string | null): number | null {
	const text = (rawVolume ?? "").trim();
	if (!text) return null;
	const n = Number(text);
	if (Number.isFinite(n)) return n;
	const match = text.match(/(\d+(?:\.\d+)?)/);
	return match ? Number.parseFloat(match[1]) : null;
}

export function compareChaptersForNav<T extends ChapterNavItem>(
	a: T,
	b: T,
): number {
	const numA = parseChapterNumberForNav(a.chapter_number);
	const numB = parseChapterNumberForNav(b.chapter_number);
	const effectiveA =
		numA.numeric !== null
			? numA.numeric
			: typeof a.chapter_numeric === "number" &&
					Number.isFinite(a.chapter_numeric) &&
					a.chapter_numeric > 0
				? a.chapter_numeric
				: null;
	const effectiveB =
		numB.numeric !== null
			? numB.numeric
			: typeof b.chapter_numeric === "number" &&
					Number.isFinite(b.chapter_numeric) &&
					b.chapter_numeric > 0
				? b.chapter_numeric
				: null;

	if (effectiveA !== null && effectiveB !== null) {
		if (effectiveA !== effectiveB) {
			return effectiveA - effectiveB;
		}
	} else if (effectiveA !== null) {
		return -1;
	} else if (effectiveB !== null) {
		return 1;
	}

	const volA = parseVolumeForSort(a.volume);
	const volB = parseVolumeForSort(b.volume);
	if (volA !== null && volB !== null && volA !== volB) {
		return volA - volB;
	}

	const textCmp = (a.chapter_number || "").localeCompare(
		b.chapter_number || "",
		undefined,
		{ numeric: true, sensitivity: "base" },
	);
	if (textCmp !== 0) return textCmp;

	const langCmp = normalizeChapterLanguage(a).localeCompare(
		normalizeChapterLanguage(b),
	);
	if (langCmp !== 0) return langCmp;

	return (a.id || "").localeCompare(b.id || "");
}

export function resolveAdjacentChapters<T extends ChapterNavItem>(
	chapters: readonly T[],
	activeChapter: T | null | undefined,
	options?: { scopeByLanguage?: boolean },
): ChapterNavigationResult<T> {
	if (!activeChapter || chapters.length === 0) {
		return {
			prevChapter: null,
			nextChapter: null,
			currentIndex: -1,
			totalInStream: 0,
			activeLanguage: activeChapter
				? normalizeChapterLanguage(activeChapter)
				: "unknown",
			hasMixedLanguages: false,
			orderedChapters: [],
		};
	}

	const scopeByLanguage = options?.scopeByLanguage ?? true;
	const activeLanguage = normalizeChapterLanguage(activeChapter);
	const distinctLanguages = new Set(
		chapters.map((ch) => normalizeChapterLanguage(ch)),
	);
	const hasMixedLanguages = distinctLanguages.size > 1;

	let pool = scopeByLanguage
		? chapters.filter((ch) => normalizeChapterLanguage(ch) === activeLanguage)
		: [...chapters];

	if (!pool.some((ch) => ch.id === activeChapter.id)) {
		pool = [...chapters];
	}

	const orderedChapters = [...pool].sort(compareChaptersForNav);
	const currentIndex = orderedChapters.findIndex(
		(ch) => ch.id === activeChapter.id,
	);

	if (currentIndex === -1) {
		return {
			prevChapter: null,
			nextChapter: null,
			currentIndex: -1,
			totalInStream: orderedChapters.length,
			activeLanguage,
			hasMixedLanguages,
			orderedChapters,
		};
	}

	return {
		prevChapter: currentIndex > 0 ? orderedChapters[currentIndex - 1] : null,
		nextChapter:
			currentIndex < orderedChapters.length - 1
				? orderedChapters[currentIndex + 1]
				: null,
		currentIndex,
		totalInStream: orderedChapters.length,
		activeLanguage,
		hasMixedLanguages,
		orderedChapters,
	};
}
