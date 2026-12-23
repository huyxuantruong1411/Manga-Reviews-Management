export interface MetricDefinition {
	id: string;
	name: string;
	formula: string;
	denominator: string;
	caveat: string;
}

export const CAVEAT_LABELS: Record<string, string> = {
	obs_assoc:
		"Liên hệ quan sát trên thư viện cá nhân — không mang ý nghĩa nhân quả.",
	exploratory_pair:
		"Xếp hạng cặp tag mang tính khám phá; không phải hiệu ứng nhân quả.",
	right_censored:
		"Dùng số chương khai báo từ metadata ngoài; truyện đang đọc/chưa đọc bị cắt phải (right-censored).",
	partial_audit:
		"Lịch sử chuyển trạng thái từ audit log chỉ phủ một phần thư viện; truyện chưa đọc không đồng nghĩa bỏ dở.",
	sparse_external:
		"Mẫu tracker/review ngoài còn thưa; review thu thập không phải mẫu ngẫu nhiên.",
	mention_only:
		"Chỉ đo tần suất nhắc tới khía cạnh — không phân tích cảm xúc (sentiment) hay tâm lý.",
	presence_not_accuracy:
		"Có dữ liệu không đảm bảo dữ liệu chính xác hoặc đồng nhất giữa các nguồn.",
	ocr_scanned_only:
		"Chỉ tính trên các trang đã quét OCR, không đại diện toàn bộ nội dung manga.",
};

export const METRIC_DEFINITIONS: Record<string, MetricDefinition> = {
	shrunk_mean_personal_rating: {
		id: "shrunk_mean_personal_rating",
		name: "Điểm trung bình co (Shrunk Mean)",
		formula: "(n · raw_mean + k · global_mean) / (n + k)",
		denominator: "Manga có personal_rating trong cùng cohort_scope",
		caveat:
			"Kéo mạnh các nhóm có ít mẫu về mức trung bình thư viện để giảm nhiễu mẫu nhỏ.",
	},
	shrunk_lift_vs_baseline: {
		id: "shrunk_lift_vs_baseline",
		name: "Độ lệch so với baseline (Shrunk Lift)",
		formula: "shrunk_mean_personal_rating − global_baseline_mean",
		denominator: "Nhóm đủ điều kiện trong cohort đang xét",
		caveat: "Liên hệ quan sát; không suy diễn nhân quả.",
	},
	fdr_q_value: {
		id: "fdr_q_value",
		name: "FDR q-value (Benjamini–Hochberg)",
		formula: "min_{j ≥ i} (p_(j) · m / j), chặn trong [0, 1]",
		denominator: "Số giả thuyết được kiểm định trong cùng chiều dữ liệu (m)",
		caveat:
			"Kiểm soát tỉ lệ phát hiện giả khi so sánh đồng thời hàng chục tag/cặp tag.",
	},
	smoothed_pmi: {
		id: "smoothed_pmi",
		name: "Smoothed PMI",
		formula: "ln(((nAB + 0.5) · (N + 1)) / ((nA + 0.5) · (nB + 0.5)))",
		denominator: "Tổng số manga active trong thư viện (N)",
		caveat:
			"Dương nghĩa là 2 tag xuất hiện cùng nhau nhiều hơn kỳ vọng độc lập.",
	},
	synergy_excess_lift: {
		id: "synergy_excess_lift",
		name: "Synergy Excess Lift",
		formula: "shrunk_rating_lift(A,B) − max(shrunk_lift(A), shrunk_lift(B))",
		denominator: "Các cặp đạt min_support_met và có điểm chấm",
		caveat:
			"Đo phần vượt trội của combo so với tag đơn mạnh nhất trong cặp; mang tính khám phá.",
	},
	observed_completion_share: {
		id: "observed_completion_share",
		name: "Tỉ lệ hoàn thành quan sát",
		formula: "completed_count / eligible_manga_count (kèm Wilson 95% CI)",
		denominator:
			"Số manga trong từng length_bucket × publication_status_cohort",
		caveat: "Truyện đang xuất bản và chưa đọc bị cắt phải (right-censored).",
	},
	personal_external_gap: {
		id: "personal_external_gap",
		name: "Chênh lệch cá nhân vs cộng đồng",
		formula: "personal_rating − external_score_normalized_10",
		denominator: "Các manga có cả điểm cá nhân lẫn điểm từ nguồn ngoài",
		caveat:
			"Điểm AniList (0–100) đã quy đổi sang thang 0–10; điểm tổng hợp luôn tách khỏi review lẻ.",
	},
	predicted_rating: {
		id: "predicted_rating",
		name: "Điểm dự đoán (Taste-Fit v2)",
		formula: "clamp(μ + Σ(w_i · component_i) / 1.2, 1, 10)",
		denominator:
			"5 thành phần Exact LOO: Genre/Theme, Format, Length, Prominence, Creator (bỏ Demographic)",
		caveat:
			"Mô hình cộng tính có giảm chấn dùng Exact Leave-One-Out để kiểm chứng khách quan.",
	},
	prominence_signal: {
		id: "prominence_signal",
		name: "Tín hiệu độ phủ metadata (Prominence)",
		formula: "0.5 · (LOO lift bucket link + LOO lift bucket tên phụ)",
		denominator:
			"Số lượng link ngoài & alt_titles (không xuất URL hay chuỗi tên)",
		caveat:
			"Liên hệ quan sát giữa mức độ nổi tiếng/phát hành và điểm cá nhân; không mang ý nghĩa nhân quả.",
	},
	spearman_rho: {
		id: "spearman_rho",
		name: "Spearman ρ (Backtest)",
		formula: "Hệ số tương quan hạng giữa điểm thực tế và dự đoán LOO",
		denominator: "Số manga đã chấm có đủ dữ liệu để dự đoán",
		caveat: "Gần 0 nghĩa là tín hiệu gợi ý yếu — cần chấm điểm thêm.",
	},
	aspect_mention_rate: {
		id: "aspect_mention_rate",
		name: "Tần suất nhắc khía cạnh",
		formula: "aspect_review_count / active_review_count (Wilson 95% CI)",
		denominator: "Tổng số review active trong band điểm",
		caveat:
			"Một review có thể nhắc nhiều khía cạnh nên tổng > 100%; không phải điểm sentiment.",
	},
	field_presence_rate: {
		id: "field_presence_rate",
		name: "Độ đầy đủ trường metadata",
		formula: "present_count / eligible_manga_count",
		denominator: "Số manga trong slice_group",
		caveat:
			"Có mặt không đồng nghĩa chính xác hay không xung đột giữa các nguồn.",
	},
	page_scan_coverage_rate: {
		id: "page_scan_coverage_rate",
		name: "Độ phủ quét OCR",
		formula: "current_scanned_pages / eligible_downloaded_pages",
		denominator: "Số trang đã tải xuống cục bộ",
		caveat: "Không phản ánh các trang chưa tải hoặc chưa quét.",
	},
};
