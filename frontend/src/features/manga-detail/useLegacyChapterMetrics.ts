import { useMemo } from "react";
import { parseChapterNum } from "./downloadChapterUtils";

interface UseLegacyChapterMetricsOptions {
	// biome-ignore lint/suspicious/noExplicitAny: legacy chapter DTO
	chapters: any[];
	// biome-ignore lint/suspicious/noExplicitAny: legacy storage chapter DTO
	existingStorageChapters: any[];
	selectedLang: string;
	selectedGroups: string[];
	onlyShowDuplicates: boolean;
	onlyShowMissing: boolean;
	chapterSearch: string;
	selectedChapters: string[];
}

export function useLegacyChapterMetrics({
	chapters,
	existingStorageChapters,
	selectedLang,
	selectedGroups,
	onlyShowDuplicates,
	onlyShowMissing,
	chapterSearch,
	selectedChapters,
}: UseLegacyChapterMetricsOptions) {
	const uniqueGroups = useMemo(() => {
		const groupsMap = new Map<
			string,
			{ id: string; name: string; count: number }
		>();
		chapters.forEach((c: any) => {
			const gid = c.group_id || "no-group";
			const gname = c.group_name || "No Group";
			if (!groupsMap.has(gid)) {
				groupsMap.set(gid, { id: gid, name: gname, count: 0 });
			}
			groupsMap.get(gid)!.count += 1;
		});
		return Array.from(groupsMap.values()).sort((a, b) => b.count - a.count);
	}, [chapters]);

	const displayedChapters = useMemo(() => {
		let list = chapters;
		if (!selectedGroups.includes("all") && selectedGroups.length > 0) {
			list = list.filter((c: any) =>
				selectedGroups.includes(c.group_id || "no-group"),
			);
		}

		return [...list].sort((a: any, b: any) => {
			const numA = parseChapterNum(a.chapter);
			const numB = parseChapterNum(b.chapter);
			if (numA !== numB) return numA - numB;
			const strCompare = String(a.chapter).localeCompare(
				String(b.chapter),
				undefined,
				{ numeric: true },
			);
			if (strCompare !== 0) return strCompare;
			return (a.group_name || "").localeCompare(b.group_name || "");
		});
	}, [chapters, selectedGroups]);

	// Filter stored chapters by the currently selected language in Download Modal
	const currentLangStorageChapters = useMemo(() => {
		return existingStorageChapters.filter(
			(sc: any) =>
				(sc.language || "en").toLowerCase() === selectedLang.toLowerCase(),
		);
	}, [existingStorageChapters, selectedLang]);

	// Map of already downloaded/stored chapters in MinIO or MongoDB for current language
	const storageChapterMap = useMemo(() => {
		const map = new Map<string, any>();
		currentLangStorageChapters.forEach((sc: any) => {
			const key = String(sc.chapter_number ?? "")
				.trim()
				.toLowerCase();
			map.set(key, sc);
		});
		return map;
	}, [currentLangStorageChapters]);

	// Find the highest numeric chapter stored in local storage for current language
	const latestStoredChapter = useMemo(() => {
		if (currentLangStorageChapters.length === 0) return null;
		return [...currentLangStorageChapters].sort((a: any, b: any) => {
			const numA =
				typeof a.chapter_numeric === "number"
					? a.chapter_numeric
					: parseChapterNum(a.chapter_number);
			const numB =
				typeof b.chapter_numeric === "number"
					? b.chapter_numeric
					: parseChapterNum(b.chapter_number);
			return numB - numA;
		})[0];
	}, [currentLangStorageChapters]);

	// Calculate missing chapters statistics compared to MangaDex displayed chapters
	const missingStats = useMemo(() => {
		const allKeys = new Set<string>();
		const missingKeys = new Set<string>();

		displayedChapters.forEach((c: any) => {
			const key = String(c.chapter ?? "")
				.trim()
				.toLowerCase();
			allKeys.add(key);
			if (!storageChapterMap.has(key)) {
				missingKeys.add(key);
			}
		});

		return {
			totalUnique: allKeys.size,
			storedUnique: allKeys.size - missingKeys.size,
			missingUnique: missingKeys.size,
			missingKeys,
		};
	}, [displayedChapters, storageChapterMap]);

	const duplicatesInfo = useMemo(() => {
		const chapMap = new Map<string, any[]>();
		displayedChapters.forEach((c: any) => {
			const key = String(c.chapter ?? "")
				.trim()
				.toLowerCase();
			if (!chapMap.has(key)) chapMap.set(key, []);
			chapMap.get(key)!.push(c);
		});

		const duplicateKeys = new Set<string>();
		let totalDuplicateCount = 0;
		chapMap.forEach((items, key) => {
			if (items.length > 1) {
				duplicateKeys.add(key);
				totalDuplicateCount += items.length;
			}
		});

		return {
			chapMap,
			duplicateKeys,
			duplicateCount: duplicateKeys.size,
			totalDuplicateCount,
			uniqueChaptersCount: chapMap.size,
		};
	}, [displayedChapters]);

	const filteredChapters = useMemo(() => {
		let list = displayedChapters;

		if (onlyShowDuplicates) {
			list = list.filter((c: any) => {
				const key = String(c.chapter ?? "")
					.trim()
					.toLowerCase();
				return duplicatesInfo.duplicateKeys.has(key);
			});
		}

		if (onlyShowMissing) {
			list = list.filter((c: any) => {
				const key = String(c.chapter ?? "")
					.trim()
					.toLowerCase();
				return !storageChapterMap.has(key);
			});
		}

		if (chapterSearch.trim()) {
			const q = chapterSearch.trim().toLowerCase();
			list = list.filter(
				(c: any) =>
					String(c.chapter).toLowerCase().includes(q) ||
					(c.title && c.title.toLowerCase().includes(q)) ||
					(c.group_name && c.group_name.toLowerCase().includes(q)),
			);
		}
		return list;
	}, [
		displayedChapters,
		onlyShowDuplicates,
		onlyShowMissing,
		duplicatesInfo.duplicateKeys,
		storageChapterMap,
		chapterSearch,
	]);

	const selectedDuplicatesInfo = useMemo(() => {
		const selectedList = chapters.filter((c: any) =>
			selectedChapters.includes(c.id),
		);
		const chapMap = new Map<string, any[]>();
		selectedList.forEach((c: any) => {
			const key = String(c.chapter ?? "")
				.trim()
				.toLowerCase();
			if (!chapMap.has(key)) chapMap.set(key, []);
			chapMap.get(key)!.push(c);
		});

		const conflicts: { chapter: string; items: any[] }[] = [];
		chapMap.forEach((items) => {
			if (items.length > 1) {
				conflicts.push({ chapter: items[0].chapter, items });
			}
		});
		return conflicts;
	}, [chapters, selectedChapters]);

	return {
		uniqueGroups,
		displayedChapters,
		currentLangStorageChapters,
		storageChapterMap,
		latestStoredChapter,
		missingStats,
		duplicatesInfo,
		filteredChapters,
		selectedDuplicatesInfo,
	};
}
