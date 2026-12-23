import type {
	InsightFeedRow,
	MinReliability,
	ReliabilityStatus,
} from "@/types/insights";

export const RELIABILITY_RANK: Record<ReliabilityStatus, number> = {
	high: 3,
	medium: 2,
	low: 1,
	insufficient_data: 0,
};

export function meetsMinReliability(
	status: ReliabilityStatus | string | null | undefined,
	minRel: MinReliability,
): boolean {
	const key = (status ?? "insufficient_data") as ReliabilityStatus;
	const rank = RELIABILITY_RANK[key] ?? 0;
	if (rank === 0) return false;
	return rank >= RELIABILITY_RANK[minRel];
}

export interface ReliabilityDistributionSummary {
	total: number;
	high: number;
	medium: number;
	low: number;
	insufficient_data: number;
	usableCount: number;
	usablePct: number;
	label: string;
	dominantTone: "success" | "info" | "warning" | "destructive" | "neutral";
}

/**
 * Replaces the legacy dominant-reliability bug (B1): reports actual proportions instead of
 * claiming "high" when even a single row out of 1,300+ is high.
 */
export function summarizeReliabilityDistribution(
	counts?: Record<string, number>,
): ReliabilityDistributionSummary {
	const high = counts?.high ?? 0;
	const medium = counts?.medium ?? 0;
	const low = counts?.low ?? 0;
	const insufficient_data = counts?.insufficient_data ?? 0;
	const total = high + medium + low + insufficient_data;

	if (total === 0) {
		return {
			total: 0,
			high: 0,
			medium: 0,
			low: 0,
			insufficient_data: 0,
			usableCount: 0,
			usablePct: 0,
			label: "Chưa có dữ liệu",
			dominantTone: "neutral",
		};
	}

	const usableCount = high + medium;
	const usablePct = Math.round((usableCount / total) * 100);
	const lowOrBetterPct = Math.round(((usableCount + low) / total) * 100);

	if (usablePct >= 60) {
		return {
			total,
			high,
			medium,
			low,
			insufficient_data,
			usableCount,
			usablePct,
			label: `${usablePct}% đạt ≥ Trung bình`,
			dominantTone: "success",
		};
	}
	if (usablePct >= 25) {
		return {
			total,
			high,
			medium,
			low,
			insufficient_data,
			usableCount,
			usablePct,
			label: `${usablePct}% đạt ≥ Trung bình`,
			dominantTone: "info",
		};
	}
	if (lowOrBetterPct >= 20) {
		return {
			total,
			high,
			medium,
			low,
			insufficient_data,
			usableCount,
			usablePct,
			label: `Mỏng (${usablePct}% ≥ TB)`,
			dominantTone: "warning",
		};
	}
	return {
		total,
		high,
		medium,
		low,
		insufficient_data,
		usableCount,
		usablePct,
		label: `Dữ liệu yếu (${usablePct}% ≥ TB)`,
		dominantTone: "destructive",
	};
}

export function recomputeShrunkMean(
	rawMean: number | null | undefined,
	n: number,
	globalMean: number | null | undefined,
	k: number,
): number | null {
	if (
		rawMean === null ||
		rawMean === undefined ||
		globalMean === null ||
		globalMean === undefined ||
		n <= 0
	) {
		return null;
	}
	const safeK = Math.max(0, k);
	return (n * rawMean + safeK * globalMean) / (n + safeK);
}

/**
 * Checks if lift sign remains consistent across shrinkage prior range k in [5, 25].
 */
export function isKRobustClient(
	rawMean: number | null | undefined,
	n: number,
	globalMean: number | null | undefined,
): boolean {
	if (
		n < 5 ||
		rawMean === null ||
		rawMean === undefined ||
		globalMean === null ||
		globalMean === undefined
	) {
		return false;
	}
	const s5 = recomputeShrunkMean(rawMean, n, globalMean, 5);
	const s25 = recomputeShrunkMean(rawMean, n, globalMean, 25);
	if (s5 === null || s25 === null) return false;
	return (s5 - globalMean) * (s25 - globalMean) > 0;
}

export interface FitWeights {
	tag: number;
	demographic: number;
	creator: number;
}

export const DEFAULT_FIT_WEIGHTS: FitWeights = {
	tag: 1.0,
	demographic: 0.5,
	creator: 1.0,
};

export function recomputePredictedRating(
	globalBaseline: number | null | undefined,
	tagComp: number | null | undefined,
	demoComp: number | null | undefined,
	creatorComp: number | null | undefined,
	weights: FitWeights,
): number | null {
	if (globalBaseline === null || globalBaseline === undefined) return null;
	let wSum = 0;
	let wcSum = 0;

	if (tagComp !== null && tagComp !== undefined && weights.tag > 0) {
		wSum += weights.tag;
		wcSum += weights.tag * tagComp;
	}
	if (demoComp !== null && demoComp !== undefined && weights.demographic > 0) {
		wSum += weights.demographic;
		wcSum += weights.demographic * demoComp;
	}
	if (
		creatorComp !== null &&
		creatorComp !== undefined &&
		weights.creator > 0
	) {
		wSum += weights.creator;
		wcSum += weights.creator * creatorComp;
	}
	if (wSum <= 0) return null;
	const raw = globalBaseline + wcSum / wSum;
	return Math.max(1.0, Math.min(10.0, raw));
}

export interface FitWeightsV2 {
	genreTheme: number;
	format: number;
	length: number;
	prominence: number;
	creator: number;
}

export const DEFAULT_FIT_WEIGHTS_V2: FitWeightsV2 = {
	genreTheme: 1.4,
	format: 0.6,
	length: 0.9,
	prominence: 0.7,
	creator: 1.0,
};

export function recomputePredictedRatingV2(
	row: {
		global_baseline_mean: number | null;
		genre_theme_component?: number | null;
		tag_component?: number | null;
		format_component?: number | null;
		length_component?: number | null;
		prominence_component?: number | null;
		creator_component?: number | null;
	},
	weights: FitWeightsV2,
): number | null {
	const mu = row.global_baseline_mean;
	if (mu === null || mu === undefined) return null;

	const g = row.genre_theme_component ?? row.tag_component ?? null;
	const f = row.format_component ?? null;
	const l = row.length_component ?? null;
	const p = row.prominence_component ?? null;
	const c = row.creator_component ?? null;

	let active = 0;
	let weighted = 0;
	if (g !== null && weights.genreTheme > 0) {
		weighted += weights.genreTheme * g;
		active += 1;
	}
	if (f !== null && weights.format > 0) {
		weighted += weights.format * f;
		active += 1;
	}
	if (l !== null && weights.length > 0) {
		weighted += weights.length * l;
		active += 1;
	}
	if (p !== null && weights.prominence > 0) {
		weighted += weights.prominence * p;
		active += 1;
	}
	if (c !== null && weights.creator > 0) {
		weighted += weights.creator * c;
		active += 1;
	}
	if (active === 0) return null;
	return Math.max(1.0, Math.min(10.0, mu + weighted / 1.2));
}

/**
 * Selects up to `limit` top insights while guaranteeing distinct `insight_type` values first,
 * preventing one insight family/type from monopolizing the Overview Top 3 cards.
 */
export function selectDiverseTopInsights(
	rows: InsightFeedRow[],
	limit = 3,
): InsightFeedRow[] {
	const sorted = [...rows].sort((a, b) => b.priority_score - a.priority_score);
	const chosen: InsightFeedRow[] = [];
	const seenTypes = new Set<string>();
	const seenFamilies = new Set<string>();

	// Pass 1: distinct family + distinct type
	for (const r of sorted) {
		if (chosen.length >= limit) break;
		if (!seenFamilies.has(r.insight_family) && !seenTypes.has(r.insight_type)) {
			chosen.push(r);
			seenFamilies.add(r.insight_family);
			seenTypes.add(r.insight_type);
		}
	}
	// Pass 2: distinct type if fewer families available
	for (const r of sorted) {
		if (chosen.length >= limit) break;
		if (!seenTypes.has(r.insight_type)) {
			chosen.push(r);
			seenTypes.add(r.insight_type);
		}
	}
	// Pass 3: fill remaining by score
	const chosenIds = new Set(chosen.map((c) => c.insight_id));
	for (const r of sorted) {
		if (chosen.length >= limit) break;
		if (!chosenIds.has(r.insight_id)) {
			chosen.push(r);
			chosenIds.add(r.insight_id);
		}
	}
	return chosen;
}

export interface ParsedFitReason {
	kind: "tag" | "demographic" | "creator" | string;
	liftText: string;
	liftValue: number;
	label: string;
}

export function parseFitReason(
	raw: string | null | undefined,
): ParsedFitReason | null {
	if (!raw) return null;
	const parts = raw.split("|");
	if (parts.length < 3) return null;
	const kind = parts[0];
	const liftText = parts[1];
	const label = parts.slice(2).join("|");
	const liftValue = Number.parseFloat(liftText);
	return {
		kind,
		liftText,
		liftValue: Number.isFinite(liftValue) ? liftValue : 0,
		label,
	};
}

export function compareSemver(
	a: string | null | undefined,
	b: string | null | undefined,
): number {
	const parse = (v: string | null | undefined) =>
		(v ?? "0.0.0")
			.split(".")
			.slice(0, 3)
			.map((p) => Number.parseInt(p, 10) || 0);
	const pa = parse(a);
	const pb = parse(b);
	for (let i = 0; i < 3; i += 1) {
		if (pa[i] !== pb[i]) return pa[i] - pb[i];
	}
	return 0;
}

export function parseActionPayload(
	raw: string | null | undefined,
): Record<string, unknown> | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === "object"
			? (parsed as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

export function buildLibraryFilterUrl(
	payload: Record<string, unknown> | null,
): string | null {
	if (!payload) return null;
	const params = new URLSearchParams();
	const tags = payload.selectedTags;
	if (Array.isArray(tags) && tags.length > 0) {
		params.set("selectedTags", tags.map(String).join(","));
	}
	if (payload.tagMode === "any" || payload.tagMode === "all") {
		params.set("tagMode", payload.tagMode);
	}
	const statuses = payload.readStatuses;
	if (Array.isArray(statuses) && statuses.length > 0) {
		params.set("readStatuses", statuses.map(String).join(","));
	}
	const qs = params.toString();
	return qs ? `/?${qs}` : "/";
}

export function formatInsightMarkdown(
	row: InsightFeedRow,
	headline: string,
): string {
	const parts = [
		`### ${headline}`,
		`- Loại: \`${row.insight_type}\` (${row.insight_family})`,
		`- Độ ưu tiên: **${row.priority_score.toFixed(1)}/100** · Tin cậy: \`${row.reliability_status}\``,
		`- Mẫu: n = ${row.sample_size}${row.denominator_size ? ` / ${row.denominator_size}` : ""}`,
	];
	if (row.metric_value !== null && row.metric_value !== undefined) {
		parts.push(
			`- Giá trị: ${row.metric_value.toFixed(2)}${row.baseline_value !== null ? ` (baseline ${row.baseline_value.toFixed(2)})` : ""}`,
		);
	}
	if (row.fdr_q_value !== null && row.fdr_q_value !== undefined) {
		parts.push(`- FDR q = ${row.fdr_q_value.toFixed(3)}`);
	}
	return parts.join("\n");
}
