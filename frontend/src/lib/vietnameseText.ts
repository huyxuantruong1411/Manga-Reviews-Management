/**
 * Normalize Vietnamese/Latin text for accent-insensitive matching:
 * decomposes combining marks (NFD), strips diacritics, maps đ/Đ -> d,
 * lowercases, and collapses whitespace.
 */
export function normalizeSearchText(input: string): string {
	return input
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.replace(/đ/g, "d")
		.replace(/Đ/g, "d")
		.toLowerCase()
		.replace(/\s+/g, " ")
		.trim();
}

export function matchesNormalizedQuery(
	query: string,
	...targets: Array<string | undefined | null>
): boolean {
	const needle = normalizeSearchText(query);
	if (!needle) return true;
	const haystack = normalizeSearchText(targets.filter(Boolean).join(" "));
	return haystack.includes(needle);
}
