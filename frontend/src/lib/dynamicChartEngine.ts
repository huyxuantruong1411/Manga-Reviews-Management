import type {
	CreatorConsistencyRow,
	MangaInsightProfileRow,
	ReliabilityStatus,
	TagSynergyRow,
	TasteCalibrationRow,
} from "@/types/insights";

export interface PopulationFilter {
	publicationStatus: string;
	demographic: string;
	language: string;
	contentRating: string;
	readStatus: string;
	oneshotMode: "all" | "exclude_oneshot" | "only_oneshot";
	awardOnly: boolean;
	officialEnOnly: boolean;
	ratedOnly: boolean;
	yearMin: number | null;
	yearMax: number | null;
	requiredTagId: string | null;
}

export const DEFAULT_POPULATION_FILTER: PopulationFilter = {
	publicationStatus: "all",
	demographic: "all",
	language: "all",
	contentRating: "all",
	readStatus: "all",
	oneshotMode: "all",
	awardOnly: false,
	officialEnOnly: false,
	ratedOnly: false,
	yearMin: null,
	yearMax: null,
	requiredTagId: null,
};

export function countPopulationFilters(f: PopulationFilter): number {
	return [
		f.publicationStatus !== "all",
		f.demographic !== "all",
		f.language !== "all",
		f.contentRating !== "all",
		f.readStatus !== "all",
		f.oneshotMode !== "all",
		f.awardOnly,
		f.officialEnOnly,
		f.ratedOnly,
		f.yearMin !== null,
		f.yearMax !== null,
		f.requiredTagId !== null,
	].filter(Boolean).length;
}

export function isPopulationFilterActive(f: PopulationFilter): boolean {
	return countPopulationFilters(f) > 0;
}

export function filterMangaPopulation(
	rows: MangaInsightProfileRow[],
	f: PopulationFilter,
): MangaInsightProfileRow[] {
	if (!isPopulationFilterActive(f)) return rows;
	return rows.filter((m) => {
		if (
			f.publicationStatus !== "all" &&
			(m.publication_status ?? "unspecified") !== f.publicationStatus
		) {
			return false;
		}
		if (
			f.demographic !== "all" &&
			(m.publication_demographic ?? "unspecified") !== f.demographic
		) {
			return false;
		}
		if (
			f.language !== "all" &&
			(m.original_language ?? "unknown") !== f.language
		) {
			return false;
		}
		if (
			f.contentRating !== "all" &&
			(m.content_rating ?? "unknown") !== f.contentRating
		) {
			return false;
		}
		if (f.readStatus !== "all" && m.read_status !== f.readStatus) {
			return false;
		}
		if (f.oneshotMode === "exclude_oneshot" && m.is_oneshot) return false;
		if (f.oneshotMode === "only_oneshot" && !m.is_oneshot) return false;
		if (f.awardOnly && !m.is_award_winning) return false;
		if (f.officialEnOnly && !m.has_official_english) return false;
		if (f.ratedOnly && m.personal_rating === null) return false;
		if (f.yearMin !== null && (m.publication_year ?? -1) < f.yearMin) {
			return false;
		}
		if (f.yearMax !== null && (m.publication_year ?? 99999) > f.yearMax) {
			return false;
		}
		if (f.requiredTagId) {
			const csv = m.tag_ids_csv ?? "";
			const hasTag = csv.split(",").some((t) => t.trim() === f.requiredTagId);
			if (!hasTag) return false;
		}
		return true;
	});
}

export type NumericAxisKey =
	| "declared_chapters"
	| "link_count"
	| "alt_title_count"
	| "description_char_count"
	| "publication_year"
	| "backlog_age_days"
	| "review_total_words";

export type CategoricalAxisKey =
	| "publication_demographic"
	| "original_language"
	| "publication_status"
	| "content_rating"
	| "read_status"
	| "taste_archetype";

export type DynamicAxisKey = NumericAxisKey | CategoricalAxisKey;

export type ChartMetricKey =
	| "completedPct"
	| "dropOrHoldPct"
	| "ratedCoveragePct"
	| "mangaCount"
	| "avgRating"
	| "medianRating"
	| "shrunkMean"
	| "shrunkLift"
	| "avgPredicted"
	| "avgExternalScore"
	| "avgChapters"
	| "avgLinks";

export interface AxisPresetMeta {
	key: DynamicAxisKey;
	label: string;
	kind: "numeric" | "categorical";
	unit?: string;
	defaultCutpoints?: string;
	presets?: Array<{ label: string; cutpoints: string }>;
}

export const AXIS_PRESETS: Record<DynamicAxisKey, AxisPresetMeta> = {
	declared_chapters: {
		key: "declared_chapters",
		label: "Số chương khai báo",
		kind: "numeric",
		unit: "ch",
		defaultCutpoints: "15, 50, 150",
		presets: [
			{ label: "Mặc định", cutpoints: "15, 50, 150" },
			{ label: "Chi tiết", cutpoints: "10, 25, 50, 100, 200" },
			{ label: "Ngắn/Dài", cutpoints: "20, 80" },
		],
	},
	link_count: {
		key: "link_count",
		label: "Số liên kết nền tảng",
		kind: "numeric",
		unit: "link",
		defaultCutpoints: "3, 6, 9",
		presets: [
			{ label: "Mặc định", cutpoints: "3, 6, 9" },
			{ label: "Mịn", cutpoints: "2, 4, 6, 8, 10" },
			{ label: "Gộp", cutpoints: "4, 8" },
		],
	},
	alt_title_count: {
		key: "alt_title_count",
		label: "Số tên phụ (alt_titles)",
		kind: "numeric",
		unit: "tên",
		defaultCutpoints: "1, 3, 6",
		presets: [
			{ label: "Mặc định", cutpoints: "1, 3, 6" },
			{ label: "Chi tiết", cutpoints: "1, 2, 4, 8, 15" },
		],
	},
	description_char_count: {
		key: "description_char_count",
		label: "Độ dài mô tả (ký tự)",
		kind: "numeric",
		unit: "kt",
		defaultCutpoints: "150, 400, 800",
		presets: [
			{ label: "Mặc định", cutpoints: "150, 400, 800" },
			{ label: "Gộp", cutpoints: "250, 600" },
		],
	},
	publication_year: {
		key: "publication_year",
		label: "Năm phát hành",
		kind: "numeric",
		unit: "",
		defaultCutpoints: "1999, 2009, 2015, 2019, 2022",
		presets: [
			{ label: "Thập kỷ", cutpoints: "1999, 2009, 2019" },
			{ label: "Chi tiết", cutpoints: "1999, 2009, 2015, 2019, 2022" },
			{ label: "5 năm", cutpoints: "2000, 2005, 2010, 2015, 2020" },
		],
	},
	backlog_age_days: {
		key: "backlog_age_days",
		label: "Tuổi backlog (ngày)",
		kind: "numeric",
		unit: "ngày",
		defaultCutpoints: "30, 90, 180, 365, 730",
		presets: [
			{ label: "Mặc định", cutpoints: "30, 90, 180, 365, 730" },
			{ label: "Quý/Năm", cutpoints: "90, 180, 365" },
		],
	},
	review_total_words: {
		key: "review_total_words",
		label: "Tổng số từ review",
		kind: "numeric",
		unit: "từ",
		defaultCutpoints: "100, 300, 800, 1500",
		presets: [
			{ label: "Mặc định", cutpoints: "100, 300, 800, 1500" },
			{ label: "Ngắn/Dài", cutpoints: "200, 600" },
		],
	},
	publication_demographic: {
		key: "publication_demographic",
		label: "Đối tượng (Demographic)",
		kind: "categorical",
	},
	original_language: {
		key: "original_language",
		label: "Ngôn ngữ gốc",
		kind: "categorical",
	},
	publication_status: {
		key: "publication_status",
		label: "Trạng thái phát hành",
		kind: "categorical",
	},
	content_rating: {
		key: "content_rating",
		label: "Phân loại nội dung",
		kind: "categorical",
	},
	read_status: {
		key: "read_status",
		label: "Trạng thái đọc",
		kind: "categorical",
	},
	taste_archetype: {
		key: "taste_archetype",
		label: "Cụm Archetype",
		kind: "categorical",
	},
};

export interface ChartMetricMeta {
	key: ChartMetricKey;
	label: string;
	unit: string;
	isRating: boolean;
	isLift: boolean;
	isPct: boolean;
}

export const CHART_METRIC_META: Record<ChartMetricKey, ChartMetricMeta> = {
	completedPct: {
		key: "completedPct",
		label: "Tỉ lệ hoàn thành (%)",
		unit: "%",
		isRating: false,
		isLift: false,
		isPct: true,
	},
	dropOrHoldPct: {
		key: "dropOrHoldPct",
		label: "Tỉ lệ Tạm dừng / Bỏ (%)",
		unit: "%",
		isRating: false,
		isLift: false,
		isPct: true,
	},
	ratedCoveragePct: {
		key: "ratedCoveragePct",
		label: "Tỉ lệ đã chấm điểm (%)",
		unit: "%",
		isRating: false,
		isLift: false,
		isPct: true,
	},
	mangaCount: {
		key: "mangaCount",
		label: "Số lượng manga",
		unit: "",
		isRating: false,
		isLift: false,
		isPct: false,
	},
	avgRating: {
		key: "avgRating",
		label: "Điểm TB cá nhân",
		unit: "",
		isRating: true,
		isLift: false,
		isPct: false,
	},
	medianRating: {
		key: "medianRating",
		label: "Trung vị điểm cá nhân",
		unit: "",
		isRating: true,
		isLift: false,
		isPct: false,
	},
	shrunkMean: {
		key: "shrunkMean",
		label: "Điểm co (Shrunk Mean)",
		unit: "",
		isRating: true,
		isLift: false,
		isPct: false,
	},
	shrunkLift: {
		key: "shrunkLift",
		label: "Shrunk Lift vs nền",
		unit: "",
		isRating: false,
		isLift: true,
		isPct: false,
	},
	avgPredicted: {
		key: "avgPredicted",
		label: "Điểm dự đoán TB (Taste-Fit)",
		unit: "",
		isRating: true,
		isLift: false,
		isPct: false,
	},
	avgExternalScore: {
		key: "avgExternalScore",
		label: "Điểm cộng đồng TB (0–10)",
		unit: "",
		isRating: true,
		isLift: false,
		isPct: false,
	},
	avgChapters: {
		key: "avgChapters",
		label: "Số chương TB",
		unit: "",
		isRating: false,
		isLift: false,
		isPct: false,
	},
	avgLinks: {
		key: "avgLinks",
		label: "Số liên kết TB",
		unit: "",
		isRating: false,
		isLift: false,
		isPct: false,
	},
};

export function parseCustomCutpoints(raw: string): number[] {
	const tokens = raw.split(/[,;\s]+/).filter(Boolean);
	const nums: number[] = [];
	const seen = new Set<number>();
	for (const tok of tokens) {
		const n = Number(tok);
		if (Number.isFinite(n) && !seen.has(n)) {
			seen.add(n);
			nums.push(n);
		}
	}
	nums.sort((a, b) => a - b);
	return nums.slice(0, 12);
}

export function deriveTasteArchetype(m: MangaInsightProfileRow): {
	key: string;
	label: string;
	order: number;
} {
	if (m.is_award_winning)
		return { key: "award_winning", label: "Đạt giải thưởng", order: 1 };
	if (m.is_oneshot)
		return { key: "oneshot_short", label: "Oneshot ngắn", order: 8 };
	if (m.publication_status === "completed" && (m.declared_chapters ?? 0) >= 51)
		return {
			key: "long_completed_epic",
			label: "Series dài đã END (51+ ch)",
			order: 2,
		};
	if (m.has_official_english)
		return {
			key: "official_english_licensed",
			label: "Có bản quyền Official EN",
			order: 3,
		};
	if (m.has_commercial_jp)
		return {
			key: "commercial_jp_licensed",
			label: "Phát hành thương mại JP",
			order: 4,
		};
	if (m.is_adaptation)
		return {
			key: "adaptation",
			label: "Chuyển thể (Adaptation)",
			order: 5,
		};
	if ((m.link_count ?? 0) <= 3)
		return {
			key: "indie_low_link",
			label: "Indie / Ít liên kết (≤3)",
			order: 7,
		};
	return { key: "standard_catalog", label: "Catalog tiêu chuẩn", order: 6 };
}

function getNumericValue(
	m: MangaInsightProfileRow,
	axis: NumericAxisKey,
): number | null {
	switch (axis) {
		case "declared_chapters":
			return m.declared_chapters;
		case "link_count":
			return m.link_count ?? null;
		case "alt_title_count":
			return m.alt_title_count ?? null;
		case "description_char_count":
			return m.description_char_count ?? null;
		case "publication_year":
			return m.publication_year;
		case "backlog_age_days":
			return m.backlog_age_days;
		case "review_total_words":
			return m.review_total_words ?? null;
	}
}

function computeMedian(values: number[]): number | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1
		? sorted[mid]
		: (sorted[mid - 1] + sorted[mid]) / 2;
}

function reliabilityFromCount(n: number): ReliabilityStatus {
	if (n < 3) return "insufficient_data";
	if (n < 10) return "low";
	if (n < 25) return "medium";
	return "high";
}

export function formatNumericBucketLabel(
	idx: number,
	cutpoints: number[],
	axis: NumericAxisKey,
): string {
	const unit = AXIS_PRESETS[axis].unit ? ` ${AXIS_PRESETS[axis].unit}` : "";
	const isYear = axis === "publication_year";
	const startZero =
		axis === "link_count" ||
		axis === "alt_title_count" ||
		axis === "description_char_count" ||
		axis === "backlog_age_days" ||
		axis === "review_total_words";

	if (cutpoints.length === 0) return "Tất cả";
	if (idx === 0) {
		if (isYear) return `≤ ${cutpoints[0]}`;
		return `${startZero ? 0 : 1}–${cutpoints[0]}${unit}`;
	}
	if (idx === cutpoints.length) {
		return `${cutpoints[cutpoints.length - 1] + 1}+${unit}`;
	}
	return `${cutpoints[idx - 1] + 1}–${cutpoints[idx]}${unit}`;
}

export interface BinnedDatum {
	key: string;
	label: string;
	order: number;
	mangaCount: number;
	ratedCount: number;
	completedCount: number;
	unreadCount: number;
	planToReadCount: number;
	onHoldCount: number;
	droppedCount: number;
	completedPct: number;
	dropOrHoldPct: number;
	ratedCoveragePct: number;
	avgRating: number | null;
	medianRating: number | null;
	shrunkMean: number | null;
	shrunkLift: number | null;
	avgPredicted: number | null;
	avgExternalScore: number | null;
	avgChapters: number | null;
	avgLinks: number | null;
	reliability: ReliabilityStatus;
}

export interface AggregateBinnedOptions {
	axis: DynamicAxisKey;
	cutpoints?: number[];
	separateOneshot?: boolean;
	includeMissing?: boolean;
	shrinkageK?: number;
}

export function aggregateBinnedSeries(
	rows: MangaInsightProfileRow[],
	opts: AggregateBinnedOptions,
): BinnedDatum[] {
	const meta = AXIS_PRESETS[opts.axis];
	const k = opts.shrinkageK ?? 10;
	const cutpoints =
		opts.cutpoints ??
		(meta.defaultCutpoints ? parseCustomCutpoints(meta.defaultCutpoints) : []);

	const allRatings = rows
		.map((r) => r.personal_rating)
		.filter((v): v is number => v !== null && Number.isFinite(v));
	const globalMean =
		allRatings.length > 0
			? allRatings.reduce((a, b) => a + b, 0) / allRatings.length
			: null;

	const buckets = new Map<
		string,
		{ label: string; order: number; items: MangaInsightProfileRow[] }
	>();

	const push = (
		key: string,
		label: string,
		order: number,
		m: MangaInsightProfileRow,
	) => {
		const existing = buckets.get(key);
		if (existing) {
			existing.items.push(m);
		} else {
			buckets.set(key, { label, order, items: [m] });
		}
	};

	for (const m of rows) {
		if (meta.kind === "numeric") {
			const numAxis = opts.axis as NumericAxisKey;
			if (
				numAxis === "declared_chapters" &&
				opts.separateOneshot &&
				m.is_oneshot
			) {
				push("00_oneshot", "Oneshot", -1, m);
				continue;
			}
			const val = getNumericValue(m, numAxis);
			if (val === null || !Number.isFinite(val)) {
				if (opts.includeMissing) {
					push("missing", "Thiếu dữ liệu", 999, m);
				}
				continue;
			}
			let idx = cutpoints.length;
			for (let i = 0; i < cutpoints.length; i += 1) {
				if (val <= cutpoints[i]) {
					idx = i;
					break;
				}
			}
			const label = formatNumericBucketLabel(idx, cutpoints, numAxis);
			push(`bin_${idx}`, label, idx, m);
		} else {
			const catAxis = opts.axis as CategoricalAxisKey;
			if (catAxis === "taste_archetype") {
				const arch = deriveTasteArchetype(m);
				push(arch.key, arch.label, arch.order, m);
			} else {
				const rawVal = m[catAxis];
				const key =
					rawVal !== null && rawVal !== undefined && String(rawVal) !== ""
						? String(rawVal)
						: "unspecified";
				if (key === "unspecified" && !opts.includeMissing) continue;
				push(key, key === "unspecified" ? "Chưa rõ" : key, 0, m);
			}
		}
	}

	const result: BinnedDatum[] = [];
	for (const [key, b] of buckets.entries()) {
		const n = b.items.length;
		let completed = 0;
		let unread = 0;
		let planToRead = 0;
		let onHold = 0;
		let dropped = 0;
		const ratings: number[] = [];
		const preds: number[] = [];
		const exts: number[] = [];
		const chs: number[] = [];
		const links: number[] = [];

		for (const m of b.items) {
			if (m.read_status === "completed") completed += 1;
			else if (m.read_status === "unread") unread += 1;
			else if (m.read_status === "plan_to_read") planToRead += 1;
			else if (m.read_status === "on_hold") onHold += 1;
			else if (m.read_status === "dropped") dropped += 1;

			if (m.personal_rating !== null && Number.isFinite(m.personal_rating)) {
				ratings.push(m.personal_rating);
			}
			if (m.predicted_rating !== null && Number.isFinite(m.predicted_rating)) {
				preds.push(m.predicted_rating);
			}
			if (
				m.external_best_score_10 !== null &&
				Number.isFinite(m.external_best_score_10)
			) {
				exts.push(m.external_best_score_10);
			}
			if (
				m.declared_chapters !== null &&
				Number.isFinite(m.declared_chapters)
			) {
				chs.push(m.declared_chapters);
			}
			if (
				m.link_count !== null &&
				m.link_count !== undefined &&
				Number.isFinite(m.link_count)
			) {
				links.push(m.link_count);
			}
		}

		const avg = (arr: number[]) =>
			arr.length > 0 ? arr.reduce((a, c) => a + c, 0) / arr.length : null;
		const avgRating = avg(ratings);
		const rn = ratings.length;
		const shrunkMean =
			avgRating !== null && globalMean !== null && rn > 0
				? (rn * avgRating + k * globalMean) / (rn + k)
				: null;
		const shrunkLift =
			shrunkMean !== null && globalMean !== null
				? shrunkMean - globalMean
				: null;

		result.push({
			key,
			label: b.label,
			order: b.order,
			mangaCount: n,
			ratedCount: rn,
			completedCount: completed,
			unreadCount: unread,
			planToReadCount: planToRead,
			onHoldCount: onHold,
			droppedCount: dropped,
			completedPct: n > 0 ? Number(((completed / n) * 100).toFixed(1)) : 0,
			dropOrHoldPct:
				n > 0 ? Number((((onHold + dropped) / n) * 100).toFixed(1)) : 0,
			ratedCoveragePct: n > 0 ? Number(((rn / n) * 100).toFixed(1)) : 0,
			avgRating: avgRating !== null ? Number(avgRating.toFixed(2)) : null,
			medianRating: (() => {
				const med = computeMedian(ratings);
				return med !== null ? Number(med.toFixed(2)) : null;
			})(),
			shrunkMean: shrunkMean !== null ? Number(shrunkMean.toFixed(2)) : null,
			shrunkLift: shrunkLift !== null ? Number(shrunkLift.toFixed(2)) : null,
			avgPredicted: (() => {
				const v = avg(preds);
				return v !== null ? Number(v.toFixed(2)) : null;
			})(),
			avgExternalScore: (() => {
				const v = avg(exts);
				return v !== null ? Number(v.toFixed(2)) : null;
			})(),
			avgChapters: (() => {
				const v = avg(chs);
				return v !== null ? Number(v.toFixed(1)) : null;
			})(),
			avgLinks: (() => {
				const v = avg(links);
				return v !== null ? Number(v.toFixed(1)) : null;
			})(),
			reliability: reliabilityFromCount(rn),
		});
	}

	if (meta.kind === "numeric" || opts.axis === "taste_archetype") {
		result.sort((a, b) => a.order - b.order);
	} else {
		result.sort((a, b) => b.mangaCount - a.mangaCount);
	}
	return result;
}

function calcStdDev(vals: number[], mean: number): number | null {
	if (vals.length < 2) return null;
	const variance =
		vals.reduce((s, v) => s + (v - mean) * (v - mean), 0) / (vals.length - 1);
	return Math.sqrt(variance);
}

/**
 * Live client-side TasteCalibration recalculation when a custom population cohort filter is active.
 */
export function recomputeTasteFromPopulation(
	mangaRows: MangaInsightProfileRow[],
	baseTasteRows: TasteCalibrationRow[],
	dimensionType: string,
	priorK: number,
): TasteCalibrationRow[] {
	const totalN = mangaRows.length;
	if (totalN === 0) return [];

	const tagMeta = new Map<string, { label: string; subtype: string | null }>();
	for (const tr of baseTasteRows) {
		if (tr.dimension_type === "tag" && tr.dimension_entity_id) {
			tagMeta.set(tr.dimension_entity_id, {
				label: tr.dimension_value,
				subtype: tr.dimension_subtype,
			});
		}
	}

	const globalRatings = mangaRows
		.map((m) => m.personal_rating)
		.filter((v): v is number => v !== null && Number.isFinite(v));
	const globalMean =
		globalRatings.length > 0
			? globalRatings.reduce((a, b) => a + b, 0) / globalRatings.length
			: null;
	const globalMedian = computeMedian(globalRatings);

	const groups = new Map<
		string,
		{ label: string; subtype: string | null; total: number; ratings: number[] }
	>();

	const record = (
		key: string,
		label: string,
		subtype: string | null,
		rating: number | null,
	) => {
		let g = groups.get(key);
		if (!g) {
			g = { label, subtype, total: 0, ratings: [] };
			groups.set(key, g);
		}
		g.total += 1;
		if (rating !== null && Number.isFinite(rating)) g.ratings.push(rating);
	};

	for (const m of mangaRows) {
		if (dimensionType === "tag") {
			const seen = new Set<string>();
			for (const rawId of (m.tag_ids_csv ?? "").split(",")) {
				const id = rawId.trim();
				if (!id || seen.has(id)) continue;
				seen.add(id);
				const meta = tagMeta.get(id);
				record(id, meta?.label ?? id, meta?.subtype ?? null, m.personal_rating);
			}
		} else {
			const rawAttr = m[dimensionType as keyof MangaInsightProfileRow];
			const val =
				rawAttr !== null && rawAttr !== undefined && String(rawAttr) !== ""
					? String(rawAttr)
					: "unspecified";
			record(val, val, "manga_attribute", m.personal_rating);
		}
	}

	const rows: TasteCalibrationRow[] = [];
	for (const [key, g] of groups.entries()) {
		const rn = g.ratings.length;
		const rawMean = rn > 0 ? g.ratings.reduce((a, b) => a + b, 0) / rn : null;
		const sd = rawMean !== null ? calcStdDev(g.ratings, rawMean) : null;
		const se = sd !== null && rn >= 2 ? 1.96 * (sd / Math.sqrt(rn)) : null;
		const shrunk =
			rawMean !== null && globalMean !== null && rn > 0
				? (rn * rawMean + priorK * globalMean) / (rn + priorK)
				: null;
		rows.push({
			as_of_date: null,
			release_id: null,
			metric_definition_version: "live_cohort",
			mart_row_key: `cohort:${dimensionType}:${key}`,
			cohort_scope: "all_library",
			dimension_type: dimensionType,
			dimension_value: g.label,
			dimension_subtype: g.subtype,
			total_manga_count: g.total,
			rated_manga_count: rn,
			rating_coverage_rate: g.total > 0 ? rn / g.total : 0,
			raw_mean_personal_rating: rawMean,
			raw_median_personal_rating: computeMedian(g.ratings),
			rating_stddev: sd,
			global_baseline_mean: globalMean,
			global_baseline_median: globalMedian,
			shrinkage_prior_k: priorK,
			shrunk_mean_personal_rating: shrunk,
			raw_lift_vs_baseline:
				rawMean !== null && globalMean !== null ? rawMean - globalMean : null,
			shrunk_lift_vs_baseline:
				shrunk !== null && globalMean !== null ? shrunk - globalMean : null,
			ci95_lower: rawMean !== null && se !== null ? rawMean - se : null,
			ci95_upper: rawMean !== null && se !== null ? rawMean + se : null,
			reliability_status: reliabilityFromCount(rn),
			quality_warning_count: 0,
			interpretation_caveat: "Live cohort recalculation in browser.",
			dimension_entity_id: key,
			library_share: totalN > 0 ? g.total / totalN : 0,
			z_score: null,
			p_value: null,
			fdr_q_value: null,
			passes_fdr: true,
			is_k_robust: null,
		});
	}
	return rows;
}

/**
 * Live client-side CreatorConsistency recalculation on filtered manga cohort.
 */
export function recomputeCreatorsFromPopulation(
	mangaRows: MangaInsightProfileRow[],
	baseCreatorRows: CreatorConsistencyRow[],
	priorK: number,
): CreatorConsistencyRow[] {
	const mangaById = new Map(mangaRows.map((m) => [m.manga_id, m]));
	if (mangaById.size === 0) return [];

	const creatorMeta = new Map<
		string,
		{
			name: string;
			role: "author" | "artist";
			slug: string | null;
			confidence: string;
		}
	>();
	for (const c of baseCreatorRows) {
		creatorMeta.set(`${c.creator_id}:${c.role}`, {
			name: c.creator_name,
			role: c.role,
			slug: c.creator_slug,
			confidence: c.identity_confidence,
		});
	}

	const globalRatings = mangaRows
		.map((m) => m.personal_rating)
		.filter((v): v is number => v !== null && Number.isFinite(v));
	const globalMean =
		globalRatings.length > 0
			? globalRatings.reduce((a, b) => a + b, 0) / globalRatings.length
			: null;

	const buckets = new Map<
		string,
		{
			creatorId: string;
			total: number;
			backlog: number;
			ratings: number[];
		}
	>();

	for (const m of mangaRows) {
		const ids = (m.canonical_creator_ids_csv ?? "")
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		for (const cid of ids) {
			let b = buckets.get(cid);
			if (!b) {
				b = { creatorId: cid, total: 0, backlog: 0, ratings: [] };
				buckets.set(cid, b);
			}
			b.total += 1;
			if (m.read_status === "unread" || m.read_status === "plan_to_read") {
				b.backlog += 1;
			}
			if (m.personal_rating !== null && Number.isFinite(m.personal_rating)) {
				b.ratings.push(m.personal_rating);
			}
		}
	}

	const out: CreatorConsistencyRow[] = [];
	for (const b of buckets.values()) {
		const rn = b.ratings.length;
		const rawMean = rn > 0 ? b.ratings.reduce((a, c) => a + c, 0) / rn : null;
		const sd = rawMean !== null ? calcStdDev(b.ratings, rawMean) : null;
		const se = sd !== null && rn >= 2 ? 1.96 * (sd / Math.sqrt(rn)) : null;
		const shrunk =
			rawMean !== null && globalMean !== null && rn > 0
				? (rn * rawMean + priorK * globalMean) / (rn + priorK)
				: null;

		for (const role of ["author", "artist"] as const) {
			const meta = creatorMeta.get(`${b.creatorId}:${role}`);
			if (!meta) continue;
			out.push({
				as_of_date: null,
				release_id: null,
				metric_definition_version: "live_cohort",
				mart_row_key: `${b.creatorId}:${role}`,
				creator_id: b.creatorId,
				creator_name: meta.name,
				role,
				identity_confidence: meta.confidence,
				identity_resolution_method: "canonical_creator_id",
				is_ranked_eligible: meta.confidence === "high" && rn >= 3,
				distinct_manga_count: b.total,
				rated_work_count: rn,
				rating_coverage_rate: b.total > 0 ? rn / b.total : 0,
				raw_mean_rating: rawMean,
				median_rating: computeMedian(b.ratings),
				rating_stddev: sd,
				rating_iqr: null,
				global_baseline_mean: globalMean,
				shrinkage_prior_k: priorK,
				shrunk_mean_rating: shrunk,
				ci95_lower: rawMean !== null && se !== null ? rawMean - se : null,
				ci95_upper: rawMean !== null && se !== null ? rawMean + se : null,
				high_rated_share:
					rn > 0 ? b.ratings.filter((v) => v >= 8).length / rn : null,
				low_rated_share:
					rn > 0 ? b.ratings.filter((v) => v <= 6).length / rn : null,
				reliability_status: reliabilityFromCount(rn),
				quality_warning_count: 0,
				creator_slug: meta.slug,
				shrunk_lift_vs_baseline:
					shrunk !== null && globalMean !== null ? shrunk - globalMean : null,
				unrated_work_count: b.total - rn,
				backlog_work_count: b.backlog,
			});
		}
	}
	return out;
}

/**
 * Live client-side TagSynergy recalculation on filtered manga cohort.
 */
export function recomputeSynergyFromPopulation(
	mangaRows: MangaInsightProfileRow[],
	baseSynergyRows: TagSynergyRow[],
	minSupport: number,
): TagSynergyRow[] {
	const totalN = mangaRows.length;
	if (totalN === 0) return [];

	const tagMeta = new Map<string, { label: string; group: string | null }>();
	for (const s of baseSynergyRows) {
		tagMeta.set(s.tag_id_a, { label: s.tag_label_a, group: s.tag_group_a });
		tagMeta.set(s.tag_id_b, { label: s.tag_label_b, group: s.tag_group_b });
	}

	const globalRatings = mangaRows
		.map((m) => m.personal_rating)
		.filter((v): v is number => v !== null && Number.isFinite(v));
	const globalMean =
		globalRatings.length > 0
			? globalRatings.reduce((a, b) => a + b, 0) / globalRatings.length
			: null;

	const tagCounts = new Map<string, number>();
	const tagRatingSum = new Map<string, number>();
	const tagRatingN = new Map<string, number>();
	const pairCounts = new Map<
		string,
		{ a: string; b: string; co: number; ratings: number[] }
	>();

	for (const m of mangaRows) {
		const tags = Array.from(
			new Set(
				(m.tag_ids_csv ?? "")
					.split(",")
					.map((t) => t.trim())
					.filter(Boolean),
			),
		).sort();
		for (const t of tags) {
			tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
			if (m.personal_rating !== null && Number.isFinite(m.personal_rating)) {
				tagRatingSum.set(t, (tagRatingSum.get(t) ?? 0) + m.personal_rating);
				tagRatingN.set(t, (tagRatingN.get(t) ?? 0) + 1);
			}
		}
		for (let i = 0; i < tags.length; i += 1) {
			for (let j = i + 1; j < tags.length; j += 1) {
				const a = tags[i];
				const b = tags[j];
				const key = `${a}__${b}`;
				let p = pairCounts.get(key);
				if (!p) {
					p = { a, b, co: 0, ratings: [] };
					pairCounts.set(key, p);
				}
				p.co += 1;
				if (m.personal_rating !== null && Number.isFinite(m.personal_rating)) {
					p.ratings.push(m.personal_rating);
				}
			}
		}
	}

	const k = 10;
	const out: TagSynergyRow[] = [];
	for (const [key, p] of pairCounts.entries()) {
		if (p.co < Math.min(3, minSupport)) continue;
		const nA = tagCounts.get(p.a) ?? 0;
		const nB = tagCounts.get(p.b) ?? 0;
		const lift = nA > 0 && nB > 0 ? (p.co * totalN) / (nA * nB) : null;
		const smoothedPmi = Math.log(
			((p.co + 0.5) * (totalN + 1)) / ((nA + 0.5) * (nB + 0.5)),
		);
		const rn = p.ratings.length;
		const rawPair =
			rn > 0 ? p.ratings.reduce((acc, v) => acc + v, 0) / rn : null;
		const shrunkPair =
			rawPair !== null && globalMean !== null && rn > 0
				? (rn * rawPair + k * globalMean) / (rn + k)
				: null;
		const shrunkLift =
			shrunkPair !== null && globalMean !== null
				? shrunkPair - globalMean
				: null;
		const singleLift = (t: string) => {
			const tn = tagRatingN.get(t) ?? 0;
			const ts = tagRatingSum.get(t) ?? 0;
			if (tn === 0 || globalMean === null) return null;
			return (ts + k * globalMean) / (tn + k) - globalMean;
		};
		const lA = singleLift(p.a);
		const lB = singleLift(p.b);
		const maxSingle =
			lA !== null && lB !== null ? Math.max(lA, lB) : (lA ?? lB);
		const excess =
			shrunkLift !== null && maxSingle !== null ? shrunkLift - maxSingle : null;
		const metaA = tagMeta.get(p.a);
		const metaB = tagMeta.get(p.b);

		out.push({
			as_of_date: null,
			release_id: null,
			metric_definition_version: "live_cohort",
			mart_row_key: key,
			tag_id_a: p.a,
			tag_label_a: metaA?.label ?? p.a,
			tag_group_a: metaA?.group ?? null,
			tag_id_b: p.b,
			tag_label_b: metaB?.label ?? p.b,
			tag_group_b: metaB?.group ?? null,
			eligible_manga_count: totalN,
			tag_a_count: nA,
			tag_b_count: nB,
			co_occurrence_count: p.co,
			support: p.co / totalN,
			confidence_a_to_b: nA > 0 ? p.co / nA : null,
			confidence_b_to_a: nB > 0 ? p.co / nB : null,
			lift,
			smoothed_pmi: smoothedPmi,
			rated_pair_count: rn,
			pair_raw_mean_rating: rawPair,
			global_rated_mean: globalMean,
			shrinkage_prior_k: k,
			shrunk_pair_mean_rating: shrunkPair,
			shrunk_rating_lift: shrunkLift,
			pair_rating_stddev:
				rawPair !== null ? calcStdDev(p.ratings, rawPair) : null,
			min_support_met: p.co >= minSupport,
			is_exploratory_unadjusted: true,
			reliability_status: reliabilityFromCount(rn),
			quality_warning_count: 0,
			interpretation_caveat: "Live cohort recalculation in browser.",
			tag_a_shrunk_lift: lA,
			tag_b_shrunk_lift: lB,
			synergy_excess_lift: excess,
			pair_z_score: null,
			pair_p_value: null,
			pair_fdr_q_value: null,
			passes_fdr: true,
		});
	}
	return out;
}
