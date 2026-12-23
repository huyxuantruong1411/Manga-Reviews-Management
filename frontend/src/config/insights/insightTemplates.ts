import type {
	InsightFamily,
	InsightFeedRow,
	InsightType,
} from "@/types/insights";

export const INSIGHT_FAMILY_LABELS: Record<InsightFamily, string> = {
	taste: "Gu đọc",
	synergy: "Kết hợp tag",
	journey: "Hành trình & Backlog",
	creator: "Tác giả & Họa sĩ",
	consensus: "So với cộng đồng",
	reviews: "Khía cạnh review",
	data_quality: "Chất lượng dữ liệu",
	ocr: "Độ phủ OCR",
};

const FIELD_VI_LABELS: Record<string, string> = {
	publication_year: "Năm xuất bản",
	publication_demographic: "Đối tượng (Demographic)",
	declared_chapters: "Số chương khai báo",
	declared_volumes: "Số tập khai báo",
	missing_chapters_completed: "Series đã END thiếu số chương",
	invalid_or_missing_year: "Năm xuất bản thiếu/không hợp lệ",
	manual_no_mangadex_id: "Entry thủ công thiếu MangaDex ID",
	published_start_date: "Ngày bắt đầu phát hành",
	published_end_date: "Ngày kết thúc phát hành",
	tag_ids: "Thẻ (Tags)",
	creators_canonical: "Tác giả/Họa sĩ chuẩn hóa",
	tracker_metadata: "Dữ liệu Tracker (MAL/AniList)",
	personal_rating: "Điểm cá nhân",
};

const BUCKET_VI_LABELS: Record<string, string> = {
	"01_1_to_15_short": "ngắn (1–15 ch)",
	"02_16_to_50_medium": "trung bình (16–50 ch)",
	"03_51_to_150_long": "dài (51–150 ch)",
	"04_151_plus_epic": "rất dài (151+ ch)",
	missing_metadata: "thiếu số chương",
};

const PROVIDER_VI_LABELS: Record<string, string> = {
	myanimelist_aggregate: "MyAnimeList",
	anilist_aggregate: "AniList",
	myanimelist_reviews: "Review MAL",
};

const ASPECT_VI_LABELS: Record<string, string> = {
	art: "Nét vẽ (Art)",
	character: "Nhân vật",
	plot: "Cốt truyện",
	pacing: "Nhịp truyện",
	worldbuilding: "Xây dựng thế giới",
	theme: "Chủ đề",
	dialogue: "Lời thoại",
	ending: "Kết thúc",
	emotion: "Cảm xúc",
	adaptation: "Chuyển thể",
};

export function labelFieldVi(field: string): string {
	return FIELD_VI_LABELS[field] ?? field;
}

export function labelBucketVi(bucket: string): string {
	return BUCKET_VI_LABELS[bucket] ?? bucket;
}

export function labelProviderVi(provider: string): string {
	return PROVIDER_VI_LABELS[provider] ?? provider;
}

export function labelAspectVi(aspect: string): string {
	return ASPECT_VI_LABELS[aspect] ?? aspect;
}

function fmtNum(v: number | null | undefined, digits = 2): string {
	if (v === null || v === undefined || !Number.isFinite(v)) return "—";
	return v.toFixed(digits);
}

function fmtPct(v: number | null | undefined, digits = 0): string {
	if (v === null || v === undefined || !Number.isFinite(v)) return "—";
	return `${(v * 100).toFixed(digits)}%`;
}

export function formatInsightHeadline(row: InsightFeedRow): string {
	const t: InsightType = row.insight_type;
	const eff = row.effect_size ?? 0;
	const absEff = Math.abs(eff);

	switch (t) {
		case "TASTE_STRONG_POSITIVE":
			return `Bạn chấm ${row.subject_label} cao hơn trung bình +${fmtNum(absEff)} điểm (n=${row.sample_size})`;
		case "TASTE_STRONG_NEGATIVE":
			return `${row.subject_label} thường bị bạn chấm thấp hơn ${fmtNum(absEff)} điểm (n=${row.sample_size})`;
		case "TASTE_HIDDEN_GEM":
			return `${row.subject_label} ít có trong thư viện nhưng bạn rất thích (+${fmtNum(absEff)}) — đáng khám phá thêm`;
		case "TASTE_OVERCOLLECTED":
			return `Bạn sưu tầm nhiều ${row.subject_label} (${fmtPct(row.metric_value, 1)}) nhưng chấm dưới trung bình (${fmtNum(eff)})`;
		case "SYNERGY_COMBO":
			return `Combo ${row.subject_label} × ${row.secondary_label ?? ""} được chấm cao hơn từng tag riêng lẻ +${fmtNum(absEff)}`;
		case "COMPLETION_LENGTH_FRICTION":
			return `Series ${labelBucketVi(row.subject_label)} được hoàn thành ${fmtPct(row.metric_value)} so với ${fmtPct(row.baseline_value)} ở series ngắn`;
		case "BACKLOG_AGING":
			return `Một nửa backlog đã nằm chờ hơn ${Math.round(row.metric_value ?? 0)} ngày`;
		case "CREATOR_RELIABLE_FAVORITE":
			return `${row.subject_label} (${row.secondary_label === "artist" ? "họa sĩ" : "tác giả"}) ổn định ở mức ${fmtNum(row.metric_value)}/10 qua ${row.sample_size} tác phẩm`;
		case "CREATOR_HIT_OR_MISS":
			return `Tác phẩm của ${row.subject_label} rất thất thường với bạn (σ=${fmtNum(row.metric_value)})`;
		case "CONSENSUS_BIAS": {
			const stance = eff < 0 ? "khắt khe hơn" : "dễ dãi hơn";
			return `Bạn ${stance} ${labelProviderVi(row.subject_label)} trung bình ${fmtNum(absEff)} điểm (n=${row.sample_size})`;
		}
		case "CONSENSUS_OUTLIERS":
			return `${Math.round(row.metric_value ?? row.sample_size)} manga bạn đánh giá lệch mạnh so với cộng đồng`;
		case "ASPECT_BAND_CONTRAST": {
			const dir = eff >= 0 ? "nhiều hơn" : "ít hơn";
			return `Review điểm cao nhắc tới ${labelAspectVi(row.subject_label)} ${dir} ${Math.round(absEff * 100)} điểm % so với review điểm thấp`;
		}
		case "DATA_RATING_COVERAGE":
			return `${row.sample_size} manga đã hoàn thành chưa có điểm — chấm bù để insight chính xác hơn`;
		case "DATA_METADATA_GAP":
			return row.secondary_label === "real_catalog_gap"
				? `${row.sample_size} manga gặp lỗi thực chất: ${labelFieldVi(row.subject_label)}`
				: `Trường ${labelFieldVi(row.subject_label)} chỉ có ở ${fmtPct(row.metric_value)} manga`;
		case "DATA_TRACKER_GAP":
			return `${row.sample_size} manga đã chấm chưa có điểm MAL/AniList để so sánh`;
		case "OCR_COVERAGE_LOW":
			return `OCR mới phủ ${fmtPct(row.metric_value, 2)} trang — Lexical Atlas chưa đủ dữ liệu`;
		case "EFFORT_QUALITY_PARADOX":
			return `Nghịch lý công sức–chất lượng: ${row.subject_label} đạt ${fmtNum(row.metric_value)}/10 (+${fmtNum(absEff)} so với series ngắn)`;
		case "PROMINENCE_QUALITY_SIGNAL":
			return `Nhóm ${row.subject_label} có điểm TB ${fmtNum(row.metric_value)}/10 (+${fmtNum(absEff)} so với nhóm ít link)`;
		case "FAV_CREATOR_UNREAD_GEMS":
			return `${row.sample_size} truyện đã END của tác giả ruột đang chờ bạn đọc`;
		case "REVIEWED_UNRATED_QUICKWIN":
			return `${row.sample_size} manga đã viết review nhưng quên chấm điểm`;
		case "STATUS_ANOMALY_ALERT":
			return `${row.sample_size} manga lệch trạng thái đọc vs phát hành cần rà soát`;
		case "OVERCOLLECTED_ARCHETYPE":
			return `Nhóm ${row.subject_label} chiếm ${fmtPct(row.metric_value, 1)} thư viện nhưng thấp hơn nền ${fmtNum(absEff)} điểm`;
		default:
			return row.subject_label;
	}
}
