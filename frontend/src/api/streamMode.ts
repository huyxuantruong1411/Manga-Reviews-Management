import client from "./client";

export type CoverAbstractionStyle = "cutout" | "mesh" | "mosaic" | "bands";

export interface StreamModeLevels {
	suggestive: number;
	erotica: number;
	pornographic: number;
	unknown: number;
}

export interface StreamModeRules {
	enabled: boolean;
	levels: StreamModeLevels;
	strengths: StreamModeLevels;
	tag_ids: string[];
	tag_groups: string[];
	tag_level: number;
	tag_strength: number;
	style: CoverAbstractionStyle;
	mute_skin: boolean;
}

export interface StreamModeResponse extends StreamModeRules {
	configured: boolean;
}

export const LEVEL_TO_STRENGTH: Record<number, number> = {
	0: 0,
	1: 55,
	2: 80,
	3: 95,
	4: 100,
};

export function strengthToLevel(strength: number): number {
	const s = Math.round(strength);
	if (s <= 0) return 0;
	if (s <= 65) return 1;
	if (s <= 85) return 2;
	if (s <= 99) return 3;
	return 4;
}

export const DEFAULT_STREAM_RULES: StreamModeRules = {
	enabled: false,
	levels: {
		suggestive: 0,
		erotica: 2,
		pornographic: 3,
		unknown: 3,
	},
	strengths: {
		suggestive: 0,
		erotica: 80,
		pornographic: 95,
		unknown: 95,
	},
	tag_ids: [],
	tag_groups: [],
	tag_level: 3,
	tag_strength: 95,
	style: "cutout",
	mute_skin: false,
};

const VALID_STYLES = new Set<CoverAbstractionStyle>([
	"cutout",
	"mesh",
	"mosaic",
	"bands",
]);

function clampLevel(val: unknown, fallback: number, min = 0): number {
	const num = typeof val === "number" ? val : Number(val);
	if (!Number.isFinite(num)) return fallback;
	return Math.min(Math.max(Math.round(num), min), 4);
}

function clampStrength(val: unknown, fallback: number): number {
	const num = typeof val === "number" ? val : Number(val);
	if (!Number.isFinite(num)) return fallback;
	return Math.min(Math.max(Math.round(num), 0), 100);
}

/**
 * Validate and normalize an API response from `/api/stream-mode`.
 * Returns `null` when an unrelated mock/fallback payload (`{}`, `[]`, etc.) is received.
 */
export function normalizeStreamModeResponse(
	raw: unknown,
): StreamModeResponse | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const obj = raw as Record<string, unknown>;
	if (typeof obj.enabled !== "boolean") return null;
	const rawLevels =
		obj.levels && typeof obj.levels === "object"
			? (obj.levels as Record<string, unknown>)
			: {};
	const rawStrengths =
		obj.strengths && typeof obj.strengths === "object"
			? (obj.strengths as Record<string, unknown>)
			: null;
	const levels: StreamModeLevels = {
		suggestive: clampLevel(
			rawLevels.suggestive,
			DEFAULT_STREAM_RULES.levels.suggestive,
		),
		erotica: clampLevel(rawLevels.erotica, DEFAULT_STREAM_RULES.levels.erotica),
		pornographic: clampLevel(
			rawLevels.pornographic,
			DEFAULT_STREAM_RULES.levels.pornographic,
		),
		unknown: clampLevel(rawLevels.unknown, DEFAULT_STREAM_RULES.levels.unknown),
	};
	const strengths: StreamModeLevels = {
		suggestive: clampStrength(
			rawStrengths?.suggestive,
			LEVEL_TO_STRENGTH[levels.suggestive] ?? 0,
		),
		erotica: clampStrength(
			rawStrengths?.erotica,
			LEVEL_TO_STRENGTH[levels.erotica] ?? 80,
		),
		pornographic: clampStrength(
			rawStrengths?.pornographic,
			LEVEL_TO_STRENGTH[levels.pornographic] ?? 95,
		),
		unknown: clampStrength(
			rawStrengths?.unknown,
			LEVEL_TO_STRENGTH[levels.unknown] ?? 95,
		),
	};
	const tagLevel = clampLevel(obj.tag_level, DEFAULT_STREAM_RULES.tag_level, 1);
	const tagStrength = clampStrength(
		obj.tag_strength,
		LEVEL_TO_STRENGTH[tagLevel] ?? 95,
	);
	const style =
		typeof obj.style === "string" &&
		VALID_STYLES.has(obj.style as CoverAbstractionStyle)
			? (obj.style as CoverAbstractionStyle)
			: "cutout";
	return {
		enabled: obj.enabled,
		configured: Boolean(obj.configured),
		levels,
		strengths,
		tag_ids: Array.isArray(obj.tag_ids)
			? obj.tag_ids.map((id) => String(id))
			: [],
		tag_groups: Array.isArray(obj.tag_groups)
			? obj.tag_groups.map((g) => String(g).toLowerCase())
			: [],
		tag_level: tagLevel,
		tag_strength: tagStrength,
		style,
		mute_skin: Boolean(obj.mute_skin),
	};
}

export async function getStreamMode(): Promise<StreamModeResponse | null> {
	const res = await client.get("/api/stream-mode");
	return normalizeStreamModeResponse(res.data);
}

export async function putStreamMode(
	rules: StreamModeRules,
): Promise<StreamModeResponse> {
	const strengths: StreamModeLevels = {
		suggestive: clampStrength(
			rules.strengths?.suggestive,
			LEVEL_TO_STRENGTH[rules.levels.suggestive] ?? 0,
		),
		erotica: clampStrength(
			rules.strengths?.erotica,
			LEVEL_TO_STRENGTH[rules.levels.erotica] ?? 80,
		),
		pornographic: clampStrength(
			rules.strengths?.pornographic,
			LEVEL_TO_STRENGTH[rules.levels.pornographic] ?? 95,
		),
		unknown: clampStrength(
			rules.strengths?.unknown,
			LEVEL_TO_STRENGTH[rules.levels.unknown] ?? 95,
		),
	};
	const tagStrength = clampStrength(
		rules.tag_strength,
		LEVEL_TO_STRENGTH[rules.tag_level] ?? 95,
	);
	const payload: StreamModeRules = {
		enabled: Boolean(rules.enabled),
		levels: {
			suggestive: strengthToLevel(strengths.suggestive),
			erotica: strengthToLevel(strengths.erotica),
			pornographic: strengthToLevel(strengths.pornographic),
			unknown: strengthToLevel(strengths.unknown),
		},
		strengths,
		tag_ids: rules.tag_ids.map((id) => String(id)),
		tag_groups: rules.tag_groups.map((g) => String(g).toLowerCase()),
		tag_level: Math.max(1, strengthToLevel(tagStrength)),
		tag_strength: tagStrength,
		style: VALID_STYLES.has(rules.style) ? rules.style : "cutout",
		mute_skin: Boolean(rules.mute_skin),
	};
	const res = await client.put("/api/stream-mode", payload);
	const normalized = normalizeStreamModeResponse(res.data);
	if (normalized) return normalized;
	return { ...payload, configured: true };
}
