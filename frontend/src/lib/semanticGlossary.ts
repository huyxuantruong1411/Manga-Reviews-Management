export interface SemanticGlossaryEntry {
	key: string;
	label: string;
	short: string;
	description: string;
}

export const SEMANTIC_GLOSSARY: Record<string, SemanticGlossaryEntry> = {
	HELD: {
		key: "HELD",
		label: "Đang giữ chờ duyệt",
		short: "Giữ chờ duyệt",
		description:
			"Đầu ra được AI trích xuất nhưng độ tin cậy chưa đủ cao nên hệ thống giữ lại để kiểm tra thủ công trước khi dùng chính thức.",
	},
	HITL: {
		key: "HITL",
		label: "Duyệt có con người kiểm chứng",
		short: "Duyệt tay",
		description:
			"Hàng đợi Human-in-the-Loop gồm các mục cần người vận hành xác nhận hoặc sửa lại để đảm bảo chất lượng dữ liệu.",
	},
	PSI: {
		key: "PSI",
		label: "Độ trôi dữ liệu (PSI)",
		short: "Độ trôi dữ liệu",
		description:
			"Chỉ số Population Stability Index đo mức thay đổi phân bố dữ liệu mới so với tập chuẩn; vượt ngưỡng sẽ kích hoạt khóa an toàn.",
	},
	ECE: {
		key: "ECE",
		label: "Sai số hiệu chuẩn (ECE)",
		short: "Sai số hiệu chuẩn",
		description:
			"Expected Calibration Error đo độ lệch giữa điểm tin cậy mô hình dự đoán và tỷ lệ đúng thực tế trên tập kiểm định.",
	},
	CRC: {
		key: "CRC",
		label: "Kiểm soát rủi ro có hiệu chuẩn (CRC)",
		short: "Kiểm soát rủi ro",
		description:
			"Conformal Risk Control tự động chọn ngưỡng chấp nhận sao cho tỷ lệ sai sót trên dữ liệu tự động nằm dưới mức mục tiêu.",
	},
	raw_conf: {
		key: "raw_conf",
		label: "Độ tin cậy thô",
		short: "Độ tin cậy thô",
		description:
			"Điểm xác suất gốc do mô hình trả về trước khi qua bước hiệu chuẩn và kiểm định rủi ro.",
	},
	stage_key: {
		key: "stage_key",
		label: "Mã bước xử lý",
		short: "Bước xử lý",
		description:
			"Định danh kỹ thuật của một bước phân tích ngữ nghĩa (ví dụ: OCR lời thoại, tách khung, mô tả ngữ cảnh).",
	},
	T2_HITL: {
		key: "T2_HITL",
		label: "Nhóm cần duyệt tay (Bậc 2)",
		short: "Cần duyệt bậc 2",
		description:
			"Mức định tuyến QA yêu cầu người vận hành xác nhận trước khi chốt vào thư viện chuẩn.",
	},
	staged: {
		key: "staged",
		label: "Đang chờ tổng hợp",
		short: "Chờ tổng hợp",
		description:
			"Đặc trưng đã chạy xong ở tầng trung gian nhưng chưa đóng gói vào hồ sơ trang hoàn chỉnh.",
	},
	"arq:semantic": {
		key: "arq:semantic",
		label: "Hàng đợi xử lý nền ngữ nghĩa",
		short: "Worker nền",
		description:
			"Tiến trình nền chuyên xử lý tác vụ nặng (quét tinh tuyển, trích xuất GPU/OCR, cài model) qua Redis ARQ.",
	},
	MODEL_NOT_INSTALLED: {
		key: "MODEL_NOT_INSTALLED",
		label: "Chưa cài đặt trọng số mô hình",
		short: "Thiếu mô hình",
		description:
			"Mô hình AI cho bước này chưa được tải về máy chủ. Mở mục Cài đặt › Worker & Model AI để tải xuống.",
	},
	VLM: {
		key: "VLM",
		label: "Mô hình ngôn ngữ-thị giác (VLM)",
		short: "Mô hình đa phương thức",
		description:
			"Vision-Language Model dùng để đọc hiểu cảnh truyện và hội thoại sâu; chỉ gửi ảnh ra ngoài khi bật xác nhận rõ ràng.",
	},
	SHA: {
		key: "SHA",
		label: "Mã băm kiểm toàn vẹn (SHA)",
		short: "Mã kiểm tra tệp",
		description:
			"Chữ ký nội dung tệp giúp tái sử dụng kết quả cũ chính xác nếu trang truyện và cấu hình không thay đổi.",
	},
};

export function lookupGlossary(termKey: string): SemanticGlossaryEntry {
	return (
		SEMANTIC_GLOSSARY[termKey] ?? {
			key: termKey,
			label: termKey,
			short: termKey,
			description: `Thuật ngữ kỹ thuật trong hệ thống: ${termKey}.`,
		}
	);
}
