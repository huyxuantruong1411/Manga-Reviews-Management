import type { PeriodPreset, PeriodSpec, PoolFilter } from "../types/tierboard";

/**
 * Format a local Date object as YYYY-MM-DD using local calendar fields ONLY.
 * Never use `toISOString()` because UTC conversion shifts dates in UTC+7/UTC-5.
 */
export function formatLocalIsoDate(date: Date): string {
	const y = date.getFullYear();
	const m = String(date.getMonth() + 1).padStart(2, "0");
	const d = String(date.getDate()).padStart(2, "0");
	return `${y}-${m}-${d}`;
}

export function formatDisplayDate(iso: string | null): string {
	if (!iso) return "";
	const parts = iso.split("-");
	if (parts.length !== 3) return iso;
	return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatShortDisplayDate(iso: string | null): string {
	if (!iso) return "";
	const parts = iso.split("-");
	if (parts.length !== 3) return iso;
	return `${parts[2]}/${parts[1]}`;
}

export function getBrowserTimezone(): string {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Saigon";
	} catch {
		return "Asia/Saigon";
	}
}

export function getMondayOfWeek(ref: Date): Date {
	const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
	const day = d.getDay(); // 0 = Sun, 1 = Mon, ...
	const diff = day === 0 ? -6 : 1 - day;
	d.setDate(d.getDate() + diff);
	return d;
}

export function resolvePeriodPreset(
	preset: PeriodPreset,
	now: Date = new Date(),
	timezone: string = getBrowserTimezone(),
): PeriodSpec {
	const y = now.getFullYear();
	const m = now.getMonth();
	const d = now.getDate();

	switch (preset) {
		case "this_week": {
			const start = getMondayOfWeek(now);
			const end = new Date(
				start.getFullYear(),
				start.getMonth(),
				start.getDate() + 6,
			);
			return {
				preset,
				date_from: formatLocalIsoDate(start),
				date_to: formatLocalIsoDate(end),
				timezone,
			};
		}
		case "last_week": {
			const thisMon = getMondayOfWeek(now);
			const start = new Date(
				thisMon.getFullYear(),
				thisMon.getMonth(),
				thisMon.getDate() - 7,
			);
			const end = new Date(
				thisMon.getFullYear(),
				thisMon.getMonth(),
				thisMon.getDate() - 1,
			);
			return {
				preset,
				date_from: formatLocalIsoDate(start),
				date_to: formatLocalIsoDate(end),
				timezone,
			};
		}
		case "last_7_days": {
			const start = new Date(y, m, d - 6);
			const end = new Date(y, m, d);
			return {
				preset,
				date_from: formatLocalIsoDate(start),
				date_to: formatLocalIsoDate(end),
				timezone,
			};
		}
		case "this_month": {
			const start = new Date(y, m, 1);
			const end = new Date(y, m + 1, 0);
			return {
				preset,
				date_from: formatLocalIsoDate(start),
				date_to: formatLocalIsoDate(end),
				timezone,
			};
		}
		case "last_month": {
			const start = new Date(y, m - 1, 1);
			const end = new Date(y, m, 0);
			return {
				preset,
				date_from: formatLocalIsoDate(start),
				date_to: formatLocalIsoDate(end),
				timezone,
			};
		}
		case "last_30_days": {
			const start = new Date(y, m, d - 29);
			const end = new Date(y, m, d);
			return {
				preset,
				date_from: formatLocalIsoDate(start),
				date_to: formatLocalIsoDate(end),
				timezone,
			};
		}
		case "this_quarter": {
			const qStartMonth = Math.floor(m / 3) * 3;
			const start = new Date(y, qStartMonth, 1);
			const end = new Date(y, qStartMonth + 3, 0);
			return {
				preset,
				date_from: formatLocalIsoDate(start),
				date_to: formatLocalIsoDate(end),
				timezone,
			};
		}
		case "first_half": {
			return {
				preset,
				date_from: formatLocalIsoDate(new Date(y, 0, 1)),
				date_to: formatLocalIsoDate(new Date(y, 5, 30)),
				timezone,
			};
		}
		case "second_half": {
			return {
				preset,
				date_from: formatLocalIsoDate(new Date(y, 6, 1)),
				date_to: formatLocalIsoDate(new Date(y, 11, 31)),
				timezone,
			};
		}
		case "this_year": {
			return {
				preset,
				date_from: `${y}-01-01`,
				date_to: `${y}-12-31`,
				timezone,
			};
		}
		case "last_year": {
			return {
				preset,
				date_from: `${y - 1}-01-01`,
				date_to: `${y - 1}-12-31`,
				timezone,
			};
		}
		case "all_time": {
			return { preset, date_from: null, date_to: null, timezone };
		}
		default: {
			return {
				preset: "custom",
				date_from: `${y}-01-01`,
				date_to: formatLocalIsoDate(now),
				timezone,
			};
		}
	}
}

export const PERIOD_PRESET_OPTIONS: Array<{
	value: PeriodPreset;
	label: string;
}> = [
	{ value: "this_week", label: "Tuần này" },
	{ value: "last_week", label: "Tuần trước" },
	{ value: "last_7_days", label: "7 ngày qua" },
	{ value: "this_month", label: "Tháng này" },
	{ value: "last_month", label: "Tháng trước" },
	{ value: "last_30_days", label: "30 ngày qua" },
	{ value: "this_quarter", label: "Quý này" },
	{ value: "first_half", label: "6 tháng đầu năm" },
	{ value: "second_half", label: "6 tháng cuối năm" },
	{ value: "this_year", label: "Năm nay" },
	{ value: "last_year", label: "Năm ngoái" },
	{ value: "all_time", label: "Tất cả" },
	{ value: "custom", label: "Tùy chọn" },
];

export function formatPeriodRangeSummary(period: PeriodSpec): string {
	if (!period.date_from && !period.date_to) return "Toàn bộ thời gian";
	if (period.date_from && period.date_to) {
		return `${formatDisplayDate(period.date_from)} – ${formatDisplayDate(period.date_to)}`;
	}
	if (period.date_from) return `Từ ${formatDisplayDate(period.date_from)}`;
	return `Đến ${formatDisplayDate(period.date_to)}`;
}

export function createDefaultPoolFilter(
	preset: PeriodPreset = "this_year",
): PoolFilter {
	return {
		period: resolvePeriodPreset(preset),
		activities: ["completed"],
		include_tags: [],
		include_tag_mode: "any",
		exclude_tags: [],
		content_ratings: [],
		demographics: [],
		original_languages: [],
		publication_statuses: [],
		year_start: null,
		year_end: null,
		rating_min: null,
		rating_max: null,
		include_list_ids: [],
		exclude_list_ids: [],
	};
}

export function suggestTierboardTitle(
	sourceMode: "filter" | "list" | "empty",
	period: PeriodSpec,
	listNames: string[] = [],
): string {
	if (sourceMode === "list") {
		if (listNames.length === 1) return `Tier list · ${listNames[0]}`;
		if (listNames.length > 1)
			return `Tier list · ${listNames.length} danh sách`;
		return "Tier list từ danh sách";
	}
	if (sourceMode === "empty") return "Tier list mới";

	switch (period.preset) {
		case "this_year":
		case "last_year": {
			const year = period.date_from?.slice(0, 4) || new Date().getFullYear();
			return `Tier list ${year}`;
		}
		case "this_week":
		case "last_week":
			return `Tier list tuần ${formatShortDisplayDate(period.date_from)} – ${formatShortDisplayDate(period.date_to)}`;
		case "this_month":
		case "last_month": {
			if (period.date_from) {
				const [yr, mo] = period.date_from.split("-");
				return `Tier list tháng ${Number(mo)}/${yr}`;
			}
			return "Tier list tháng";
		}
		case "first_half":
			return `Tier list H1/${period.date_from?.slice(0, 4) || new Date().getFullYear()}`;
		case "second_half":
			return `Tier list H2/${period.date_from?.slice(0, 4) || new Date().getFullYear()}`;
		case "all_time":
			return "Tier list toàn thư viện";
		default:
			if (period.date_from && period.date_to) {
				return `Tier list ${formatShortDisplayDate(period.date_from)} – ${formatShortDisplayDate(period.date_to)}`;
			}
			return "Tier list theo bộ lọc";
	}
}
