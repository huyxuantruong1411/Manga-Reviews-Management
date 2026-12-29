export const parseChapterNum = (ch: unknown): number => {
	const s = String(ch ?? "")
		.trim()
		.replace(/[^0-9.]/g, "");
	const num = Number.parseFloat(s);
	return Number.isNaN(num) ? Number.POSITIVE_INFINITY : num;
};

export const sanitizeDownloadPath = (val: string): string => {
	let cleaned = val.replace(/[*?"<>|]/g, "");
	if (/^[A-Za-z]:/.test(cleaned)) {
		const drive = cleaned.slice(0, 2);
		const rest = cleaned.slice(2).replace(/:/g, "");
		cleaned = drive + rest;
	} else {
		cleaned = cleaned.replace(/:/g, "");
	}
	return cleaned;
};

export const normalizeChapterKey = (ch: unknown): string =>
	String(ch ?? "")
		.trim()
		.toLowerCase();

export const computeGroupCounts = (
	// biome-ignore lint/suspicious/noExplicitAny: legacy MangaDex chapter DTO
	chapters: any[],
): Map<string, number> => {
	const groupCounts = new Map<string, number>();
	for (const c of chapters) {
		const gid = c.group_id || "no-group";
		groupCounts.set(gid, (groupCounts.get(gid) || 0) + 1);
	}
	return groupCounts;
};

export const pickDeduplicatedChapterIds = (
	// biome-ignore lint/suspicious/noExplicitAny: legacy MangaDex chapter DTO
	candidates: any[],
	// biome-ignore lint/suspicious/noExplicitAny: legacy MangaDex chapter DTO
	allChapters: any[],
): string[] => {
	const groupCounts = computeGroupCounts(allChapters);
	// biome-ignore lint/suspicious/noExplicitAny: legacy MangaDex chapter DTO
	const chapMap = new Map<string, any[]>();
	for (const c of candidates) {
		const key = normalizeChapterKey(c.chapter);
		if (!chapMap.has(key)) chapMap.set(key, []);
		chapMap.get(key)?.push(c);
	}

	const chosenIds: string[] = [];
	for (const variants of chapMap.values()) {
		if (variants.length === 1) {
			chosenIds.push(variants[0].id);
		} else {
			const sorted = [...variants].sort((a, b) => {
				const countA = groupCounts.get(a.group_id || "no-group") || 0;
				const countB = groupCounts.get(b.group_id || "no-group") || 0;
				if (countB !== countA) return countB - countA;
				if ((b.pages || 0) !== (a.pages || 0))
					return (b.pages || 0) - (a.pages || 0);
				return (
					new Date(b.publish_at || 0).getTime() -
					new Date(a.publish_at || 0).getTime()
				);
			});
			chosenIds.push(sorted[0].id);
		}
	}
	return chosenIds;
};
