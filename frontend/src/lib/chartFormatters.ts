/**
 * Shared Recharts axis formatting, nice numeric domain calculation,
 * and responsive chart height helpers to prevent label clipping,
 * skipped category ticks, and floating-point axis artifacts.
 */

export function formatAxisNumber(value: number, unit = ""): string {
	if (!Number.isFinite(value)) return "";
	const rounded =
		Math.abs(value) >= 1000
			? `${Number((value / 1000).toFixed(1))}k`
			: Math.abs(value) >= 100
				? String(Math.round(value))
				: String(Number(value.toFixed(1)));
	const cleaned = rounded.endsWith(".0k")
		? `${rounded.slice(0, -3)}k`
		: rounded;
	return `${cleaned}${unit}`;
}

export function formatCategoryTick(label: string, maxChars = 22): string {
	if (!label) return "";
	const trimmed = label.trim();
	if (trimmed.length <= maxChars) return trimmed;
	return `${trimmed.slice(0, Math.max(1, maxChars - 1))}…`;
}

export function getHorizontalBarChartHeight(
	itemCount: number,
	rowHeight = 34,
	basePadding = 84,
	minHeight = 280,
): number {
	return Math.max(minHeight, itemCount * rowHeight + basePadding);
}

export function computeNiceDomain(
	values: number[],
	bounds?: [number, number],
): [number, number] {
	const finite = values.filter((v) => Number.isFinite(v));
	if (finite.length === 0) {
		return bounds ?? [0, 10];
	}
	let minVal = Math.min(...finite);
	let maxVal = Math.max(...finite);

	if (minVal === maxVal) {
		minVal -= 0.5;
		maxVal += 0.5;
	}

	const span = Math.max(0.4, maxVal - minVal);
	const pad = Math.max(0.15, span * 0.08);
	let lo = Math.floor((minVal - pad) * 10) / 10;
	let hi = Math.ceil((maxVal + pad) * 10) / 10;

	if (bounds) {
		lo = Math.max(bounds[0], lo);
		hi = Math.min(bounds[1], hi);
		if (hi <= lo) return bounds;
	}
	return [Number(lo.toFixed(1)), Number(hi.toFixed(1))];
}
