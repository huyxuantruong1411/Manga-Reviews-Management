export type RatingTone = "top" | "good" | "mid" | "low" | "unrated";

export interface RatingMeta {
	score: number;
	label: string;
	shortLabel: string;
	tone: RatingTone;
	badgeClass: string;
	textClass: string;
	starClass: string;
}

const TONE_CLASSES: Record<
	RatingTone,
	{ badgeClass: string; textClass: string; starClass: string }
> = {
	top: {
		badgeClass: "border-primary/40 bg-primary/12 text-foreground",
		textClass: "text-primary",
		starClass: "fill-primary text-primary",
	},
	good: {
		badgeClass:
			"border-success-border/70 bg-success-subtle text-success-foreground",
		textClass: "text-success-foreground",
		starClass: "fill-success text-success",
	},
	mid: {
		badgeClass:
			"border-warning-border/70 bg-warning-subtle text-warning-foreground",
		textClass: "text-warning-foreground",
		starClass: "fill-warning text-warning",
	},
	low: {
		badgeClass:
			"border-destructive-border/70 bg-destructive-subtle text-destructive-foreground",
		textClass: "text-destructive-foreground",
		starClass: "fill-destructive text-destructive",
	},
	unrated: {
		badgeClass: "border-border bg-muted/50 text-muted-foreground",
		textClass: "text-muted-foreground",
		starClass: "text-muted-foreground",
	},
};

const RATING_DEFINITIONS: ReadonlyArray<{
	score: number;
	label: string;
	shortLabel: string;
	tone: RatingTone;
}> = [
	{ score: 10, label: "Tuyệt tác", shortLabel: "Tuyệt tác", tone: "top" },
	{ score: 9.5, label: "Siêu phẩm", shortLabel: "Siêu phẩm", tone: "top" },
	{ score: 9, label: "Xuất sắc", shortLabel: "Xuất sắc", tone: "top" },
	{ score: 8.5, label: "Rất cuốn", shortLabel: "Rất cuốn", tone: "top" },
	{ score: 8, label: "Rất hay", shortLabel: "Rất hay", tone: "good" },
	{ score: 7.5, label: "Hay", shortLabel: "Hay", tone: "good" },
	{ score: 7, label: "Khá hay", shortLabel: "Khá hay", tone: "good" },
	{ score: 6.5, label: "Ổn áp", shortLabel: "Ổn áp", tone: "mid" },
	{ score: 6, label: "Tạm ổn", shortLabel: "Tạm ổn", tone: "mid" },
	{ score: 5.5, label: "Trung bình khá", shortLabel: "TB khá", tone: "mid" },
	{ score: 5, label: "Trung bình", shortLabel: "Trung bình", tone: "mid" },
	{ score: 4.5, label: "Hơi đuối", shortLabel: "Hơi đuối", tone: "low" },
	{ score: 4, label: "Chưa tốt", shortLabel: "Chưa tốt", tone: "low" },
	{ score: 3.5, label: "Kém", shortLabel: "Kém", tone: "low" },
	{ score: 3, label: "Rất kém", shortLabel: "Rất kém", tone: "low" },
	{ score: 2.5, label: "Tệ", shortLabel: "Tệ", tone: "low" },
	{ score: 2, label: "Rất tệ", shortLabel: "Rất tệ", tone: "low" },
	{ score: 1.5, label: "Thảm họa", shortLabel: "Thảm họa", tone: "low" },
	{ score: 1, label: "Không thể xem", shortLabel: "Không ổn", tone: "low" },
	{ score: 0.5, label: "Cực tệ", shortLabel: "Cực tệ", tone: "low" },
	{ score: 0, label: "0 điểm", shortLabel: "0 điểm", tone: "low" },
];

const RATING_MAP = new Map<number, RatingMeta>(
	RATING_DEFINITIONS.map((def) => [
		def.score,
		{
			...def,
			...TONE_CLASSES[def.tone],
		},
	]),
);

export interface RatingIntegerRow {
	score: number;
	label: string;
	tone: RatingTone;
	halfScore: number | null;
	halfLabel: string | null;
}

export const RATING_INTEGER_ROWS: ReadonlyArray<RatingIntegerRow> = [
	10, 9, 8, 7, 6, 5, 4, 3, 2, 1,
].map((score) => {
	const meta = RATING_MAP.get(score);
	if (!meta) {
		throw new Error(`Missing rating metadata for score ${score}`);
	}
	const halfScore = score < 10 ? score + 0.5 : null;
	const halfMeta = halfScore !== null ? RATING_MAP.get(halfScore) : null;
	return {
		score,
		label: meta.label,
		tone: meta.tone,
		halfScore,
		halfLabel: halfMeta?.label ?? null,
	};
});

export function formatRatingScore(score: number): string {
	return score.toFixed(1);
}

export function getRatingMeta(
	score: number | null | undefined,
): RatingMeta | null {
	if (score === null || score === undefined || !Number.isFinite(score)) {
		return null;
	}
	const clamped = Math.max(0, Math.min(10, score));
	const snapped = Math.round(clamped * 2) / 2;
	return RATING_MAP.get(snapped) ?? null;
}
