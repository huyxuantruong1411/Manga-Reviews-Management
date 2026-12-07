export type GuideTabKey =
	| "curation"
	| "select"
	| "extract"
	| "runs"
	| "library"
	| "review"
	| "exports"
	| "settings";

export interface GuideCardContent {
	id: string;
	title: string;
	badge?: string;
	what: string;
	when: string;
	steps: string[];
	tips: string[];
	shortcuts?: Array<{ key: string; label: string }>;
	relatedTab?: { tab: GuideTabKey; sub?: string; label: string };
}

export interface GuideTourStep extends GuideCardContent {
	targetId: string;
	tab: GuideTabKey;
	sub?: string;
	side?: "top" | "bottom" | "left" | "right";
}

export interface TabGuideMeta {
	tab: GuideTabKey;
	shortLabel: string;
	stepNumber: number;
	summary: string;
	when: string;
	defaultTourStepId: string;
	pins: GuideCardContent[];
}

export const FLOW_STEPS_ORDER: Array<{
	tab: GuideTabKey;
	stepNumber: number;
	shortLabel: string;
}> = [
	{ tab: "curation", stepNumber: 1, shortLabel: "Tinh tuyển" },
	{ tab: "select", stepNumber: 2, shortLabel: "Chọn trang" },
	{ tab: "extract", stepNumber: 3, shortLabel: "Trích xuất" },
	{ tab: "runs", stepNumber: 4, shortLabel: "Tiến trình" },
	{ tab: "library", stepNumber: 5, shortLabel: "Thư viện" },
	{ tab: "review", stepNumber: 6, shortLabel: "Duyệt QA" },
	{ tab: "exports", stepNumber: 7, shortLabel: "Xuất dữ liệu" },
	{ tab: "settings", stepNumber: 8, shortLabel: "Cài đặt" },
];

export const GUIDE_TOUR_STEPS: GuideTourStep[] = [
	{
		id: "overview-caps",
		targetId: "semantic-capability-bar",
		tab: "curation",
		side: "bottom",
		badge: "Tổng quan hệ thống",
		title: "Thanh Năng lực & Chính sách hiện hành",
		what: "Hiển thị nhanh cấu hình phần cứng đang kích hoạt (CPU/GPU), số stage AI sẵn sàng chạy, trạng thái VLM ngoài và các lưu ý hệ thống.",
		when: "Kiểm tra nhanh trước khi chạy quét hoặc tạo job trích xuất nặng để biết máy đã bật GPU và model nào sẵn sàng.",
		steps: [
			"Xem chip 'Hồ sơ' (ví dụ gpu6 hoặc auto) và số stage sẵn sàng (ví dụ 37/41).",
			"Kiểm tra nhãn 'VLM ngoài: tắt' để biết ảnh truyện đang được giữ 100% cục bộ.",
			"Nếu thấy nút lưu ý, bấm vào để xem chi tiết cảnh báo phần cứng/chính sách.",
		],
		tips: [
			"Khi Worker nền (arq:semantic) chưa chạy, thanh cảnh báo màu hổ phách ngay bên dưới cho phép bấm 'Khởi động Worker' trong 1 nhấp.",
		],
		relatedTab: {
			tab: "settings",
			sub: "runtime",
			label: "Xem Worker & Model AI",
		},
	},
	{
		id: "overview-flow",
		targetId: "semantic-tablist",
		tab: "curation",
		side: "bottom",
		badge: "Luồng thao tác chuẩn",
		title: "8 bước khép kín trong Phòng đặc trưng",
		what: "Thanh 8 tab sắp xếp đúng theo dây chuyền xử lý ngữ nghĩa manga từ dữ liệu thô tới kiểm định chất lượng và xuất tập dữ liệu.",
		when: "Dùng làm bản đồ điều hướng chính trong suốt quá trình làm việc.",
		steps: [
			"Bước 1 (Tinh tuyển) -> Bước 2 (Chọn trang): lọc ảnh sạch và gom danh sách trang.",
			"Bước 3 (Trích xuất) -> Bước 4 (Tiến trình): chọn stage AI chạy nền và theo dõi job.",
			"Bước 5 (Thư viện) -> Bước 6 (Duyệt QA) -> Bước 7 (Xuất): xem lớp phủ, duyệt mâu thuẫn/Bộ vàng và đóng gói JSONL/Parquet.",
			"Bước 8 (Cài đặt & Vận hành): nơi chỉnh toàn bộ cấu hình, model, QA và bảo trì bằng GUI.",
		],
		tips: [
			"Bạn có thể bật nút 'Gợi ý' ở góc trên để hiện thanh sơ đồ 1 → 8 thu gọn và các ghim (?) ngay trong từng tab.",
		],
	},
	{
		id: "tab-curation",
		targetId: "semantic-tab-curation",
		tab: "curation",
		side: "bottom",
		badge: "Bước 1 / 8",
		title: "1. Tinh tuyển (Lọc ảnh đầu vào)",
		what: "Tự động phân loại mọi trang manga thành Hợp lệ (ELIGIBLE), Cần duyệt (REVIEW) hoặc Loại (trang trắng, credit, ghi chú dịch, banner, trùng lặp, ảnh hỏng).",
		when: "Chạy đầu tiên sau khi nhập chương mới hoặc khi muốn kiểm tra trang nào đủ điều kiện đưa vào trích xuất AI.",
		steps: [
			"Bấm 'Quét ngay' (hoặc chọn bộ truyện cụ thể) để tạo phiên tinh tuyển nền.",
			"Lọc danh sách trang theo trạng thái hoặc từ khóa tìm kiếm.",
			"Bấm vào trang để 'Ghi đè thủ công' (Giữ lại / Loại trừ) trừ các tệp bị hỏng thực sự.",
			"Mở 'Ngưỡng & Hiệu chuẩn' để chạy thử What-If xem ngưỡng mới làm đổi bao nhiêu trang trước khi lưu.",
		],
		tips: [
			"Ghi đè thủ công luôn được bảo toàn khi chạy lại quét tự động.",
			"Có thể gán nhãn Giữ/Loại nhanh hơn ở Tab 6 -> sub-tab 'Gán nhãn Tinh tuyển'.",
		],
		relatedTab: {
			tab: "review",
			sub: "curation",
			label: "Gán nhãn Tinh tuyển",
		},
	},
	{
		id: "stage-grid",
		targetId: "semantic-stage-grid",
		tab: "curation",
		side: "top",
		badge: "41 Stage AI",
		title: "Bảng trạng thái 41 Stage đã đăng ký",
		what: "Liệt kê toàn bộ stage từ trích xuất bố cục, OCR, âm thanh SFX, cảm xúc, độ sâu 3D tới suy luận chuỗi chương và VLM.",
		when: "Xem khi thắc mắc vì sao một stage đang bật được (ready), đang hạ cấp (degraded) hay bị khóa (unavailable).",
		steps: [
			"Stage 'ready' đã đủ trọng số model và sẵn sàng chạy ngay.",
			"Stage 'unavailable' cho biết thiếu model, chưa có handler (như chr.gaze), hoặc VLM đang tắt theo chính sách riêng tư.",
		],
		tips: [
			"Muốn mở 3 stage VLM (vlm.page, seq.coref, seq.memory), chỉ cần cấu hình VLM tại Tab 8 -> 'Cài đặt hệ thống'.",
		],
		relatedTab: {
			tab: "settings",
			sub: "config",
			label: "Mở Cài đặt VLM",
		},
	},
	{
		id: "tab-select",
		targetId: "semantic-tab-select",
		tab: "select",
		side: "bottom",
		badge: "Bước 2 / 8",
		title: "2. Chọn trang (Đa chế độ & PageSet)",
		what: "Tạo tập trang mục tiêu để trích xuất bằng cây thư mục truyện/chương, lưới chọn ô (hỗ trợ Shift+Click), bộ lọc hoặc công thức Selection DSL.",
		when: "Dùng trước khi tạo job trích xuất hàng loạt, hoặc khi muốn lưu lại một tập trang cố định (PageSet) để chạy nhiều lần hoặc xuất dữ liệu.",
		steps: [
			"Chọn manga bên trái rồi chọn chương/trang ở lưới bên phải; trang bị loại sẽ hiển thị khóa an toàn.",
			"Bấm 'Thêm vào rổ' để gom nhiều truyện hoặc bật công tắc đưa thêm trang REVIEW nếu cần.",
			"Lưu rổ thành PageSet đặt tên rõ ràng (có thể đóng băng bằng 'Freeze' hoặc trộn hợp/giao/hiệu giữa hai tập).",
			"Nhấn 'Đưa sang Trích xuất' để chuyển thẳng danh sách đã chọn sang Tab 3.",
		],
		tips: [
			"Chọn ô nhanh bằng bàn phím (Space) hoặc kéo vùng với Shift+Click giống trình quản lý ảnh.",
		],
		shortcuts: [
			{ key: "Space", label: "Chọn / bỏ chọn trang đang focus" },
			{ key: "Shift + Click", label: "Chọn liên tiếp nhiều trang" },
		],
		relatedTab: {
			tab: "extract",
			label: "Sang Tab 3 Trích xuất",
		},
	},
	{
		id: "tab-extract",
		targetId: "semantic-tab-extract",
		tab: "extract",
		side: "bottom",
		badge: "Bước 3 / 8",
		title: "3. Trích xuất (Lập kế hoạch & Chạy Job)",
		what: "Chọn nguồn trang (từ Rổ Tab 2 hoặc PageSet), tick các stage muốn tính, chọn chính sách ngữ cảnh chuỗi và backend VLM.",
		when: "Khi bạn đã có danh sách trang sạch từ Tab 1–2 và muốn bắt đầu chạy AI tạo đặc trưng.",
		steps: [
			"Chọn nguồn trang đầu vào ('Rổ hiện tại' hoặc 'PageSet đã lưu').",
			"Chọn nhanh preset hoặc tick từng stage; các stage phụ thuộc bắt buộc sẽ tự động được tick theo.",
			"Nếu dùng stage VLM, chọn backend (off, Ollama cục bộ, OpenAI-Compat hoặc Gemini API kèm xác nhận opt-in).",
			"Nhấn 'Xem trước kế hoạch (Dry-run)' để kiểm tra số trang tái sử dụng (reuse 100%) và chi phí trước khi bấm 'Bắt đầu trích xuất'.",
		],
		tips: [
			"Những trang đã chạy thành công ở lần trước với cùng cấu hình sẽ được tái sử dụng tự động mà không tốn GPU.",
		],
		relatedTab: {
			tab: "runs",
			label: "Xem Tiến trình chạy",
		},
	},
	{
		id: "tab-runs",
		targetId: "semantic-tab-runs",
		tab: "runs",
		side: "bottom",
		badge: "Bước 4 / 8",
		title: "4. Tiến trình (Giám sát SSE & Điều khiển Job)",
		what: "Theo dõi tiến trình job theo thời gian thực qua SSE/polling, xem cảnh báo vận hành (PSI drift, hàng đợi HITL, khóa GPU) và bảng hiệu năng p50/p95 từng stage.",
		when: "Mở ngay sau khi khởi chạy job ở Tab 3 hoặc khi cần Tạm dừng, Tiếp tục, Hủy hay Chạy lại riêng các phần lỗi.",
		steps: [
			"Chọn job ở danh sách bên trái để xem số chunk hoàn thành / tái sử dụng / lỗi / giữ QA.",
			"Dùng nút Tạm dừng, Tiếp tục, Chạy lại lỗi hoặc Hủy job trực tiếp khi cần điều phối GPU.",
			"Theo dõi bảng '/metrics/stages' phía dưới để biết tỷ lệ tái sử dụng và độ trễ trung vị mỗi stage.",
		],
		tips: [
			"Nếu thấy cảnh báo GPU đang bận bởi Translation Studio, Worker sẽ tự chờ gọn theo timeout cấu hình chứ không làm treo máy.",
		],
	},
	{
		id: "tab-library",
		targetId: "semantic-tab-library",
		tab: "library",
		side: "bottom",
		badge: "Bước 5 / 8",
		title: "5. Thư viện đặc trưng (SVG Overlay & Tìm kiếm 4 chế độ)",
		what: "Duyệt mọi trang đã trích xuất, bật/tắt lớp phủ trực quan (Khung tranh, Bong bóng thoại, Văn bản OCR, Nhân vật), tìm kiếm 4 chế độ và khám phá đồ thị nhân vật MNKG.",
		when: "Dùng để nghiệm thu kết quả AI trên từng trang truyện, tìm các trang giống nhau về bố cục/cảm xúc hoặc đánh dấu tính lại (stale).",
		steps: [
			"Chọn chế độ tìm: 'Ảnh tương đồng' (vector), 'Theo Tag WD', 'Văn bản OCR/RAG', hoặc 'Tìm kiếm lai (Hybrid)'.",
			"Chọn một trang để xem lớp phủ SVG, JSON chi tiết từng head stage và chọn lớp ảnh xử lý.",
			"Bấm 'Đánh dấu cũ' nếu bạn muốn ép tính lại đặc trưng trang đó ở lần chạy kế tiếp.",
		],
		tips: [
			"Hỗ trợ chuyển đổi hệ tọa độ chuẩn hóa [0..1] hoặc pixel gốc để kiểm tra khung cắt chính xác.",
		],
	},
	{
		id: "review-hitl",
		targetId: "semantic-review-hitl",
		tab: "review",
		sub: "hitl",
		side: "bottom",
		badge: "Bước 6A / 8",
		title: "6. Duyệt HITL, Hiệu chuẩn & Kiểm Drift PSI",
		what: "Nơi con người xử lý các mục bị QA giữ lại (mâu thuẫn VLM, độ tin cậy thấp), xem các chỉ số bất định u_aleatoric/u_epistemic, khớp bảng hiệu chuẩn và kiểm tra trượt phân phối PSI.",
		when: "Mở khi thấy cảnh báo hàng đợi HITL đầy, khóa xuất bản PSI >= 0.25, hoặc muốn kiểm chứng chất lượng đầu ra trước khi xuất dữ liệu.",
		steps: [
			"Dùng thẻ 'Tổng quan QA' phía trên để bấm 'Khớp hiệu chuẩn' hoặc 'Kiểm Drift' cho stage bất kỳ.",
			"Lọc danh sách theo trạng thái (open/resolved) hoặc lý do giữ HITL.",
			"Chọn ứng viên người nói Top-K bằng 1 nhấp hoặc chỉnh claim rồi bấm Chấp nhận (A) / Sửa (E) / Từ chối (R).",
			"Nếu duyệt nhầm, chuyển sang bộ lọc 'Đã duyệt (resolved)' và bấm 'Hoàn tác duyệt (U)'.",
		],
		tips: [
			"Phím J/K di chuyển lên xuống trong hàng đợi HITL rất nhanh mà không đụng phím với sub-tab Tinh tuyển bên cạnh.",
		],
		shortcuts: [
			{ key: "J / K", label: "Xuống / Lên mục HITL" },
			{ key: "A / E / R", label: "Chấp nhận / Sửa / Từ chối" },
			{ key: "U", label: "Hoàn tác mục đã duyệt" },
		],
	},
	{
		id: "review-curation",
		targetId: "semantic-review-curation",
		tab: "review",
		sub: "curation",
		side: "bottom",
		badge: "Bước 6B / 8",
		title: "Gán nhãn Tinh tuyển (Keep / Junk)",
		what: "Hàng đợi gán nhãn nhanh ảnh thật là trang truyện (Keep) hay trang rác/credit/chú thích (Junk) để nuôi dữ liệu hiệu chuẩn ngưỡng tinh tuyển.",
		when: "Dùng khi bạn muốn hệ thống tự học ngưỡng lọc chính xác cho bộ sưu tập manga của mình (khuyến nghị đủ 100 nhãn, gồm 30 nhãn rác).",
		steps: [
			"Quan sát trang đang hiển thị và ghi chú lý do nếu cần.",
			"Bấm nút 'Giữ (K)' hoặc 'Loại (X)' (tự động khóa phím tắt khi con trỏ đang nằm trong ô nhập ghi chú).",
		],
		tips: [
			"Đã được tách thành sub-tab riêng để phím K (Keep) không bao giờ xung đột với phím K (Lên mục) của HITL.",
		],
		shortcuts: [
			{ key: "K", label: "Gán nhãn Giữ (Keep)" },
			{ key: "X", label: "Gán nhãn Loại (Junk)" },
		],
	},
	{
		id: "review-golden",
		targetId: "semantic-review-golden",
		tab: "review",
		sub: "golden",
		side: "bottom",
		badge: "Bước 6C / 8",
		title: "Bộ vàng (Golden Set) & Huấn luyện Linear Head",
		what: "Tạo bộ chuẩn đánh giá độc lập theo phân tầng & tác giả chưa thấy (Unseen-Author), ghi nhãn chuẩn L1/L2/L3 kèm ảnh xem trước và kiểm tra cổng Canary/Release.",
		when: "Dùng khi muốn đo độ chính xác thực tế của mô hình trên dữ liệu thật của bạn hoặc đủ 300 nhãn L1 để tinh chỉnh Linear Head (UP-11).",
		steps: [
			"Thử 'Xem trước phân bổ' (dry-run) trước khi bấm 'Tạo & Lưu Bộ vàng' để không ghi nhầm DB.",
			"Bấm vào chip trang trong split để tự điền Page UID, xem ảnh thu nhỏ, chọn L1/L2/L3 và lưu nhãn.",
			"Theo dõi thanh tiến độ n / 300; khi đạt ngưỡng, chạy 'Huấn luyện Linear Head' ngay tại đây.",
		],
		tips: [
			"Hai nhãn trên cùng một trang bởi hai lượt gán sẽ tự động tính độ đồng thuận Kappa test-retest.",
		],
	},
	{
		id: "tab-exports",
		targetId: "semantic-tab-exports",
		tab: "exports",
		side: "bottom",
		badge: "Bước 7 / 8",
		title: "7. Xuất dữ liệu (JSONL / Parquet + SHA-256)",
		what: "Đóng gói đặc trưng đã nghiệm thu từ một PageSet hoặc một Job thành tệp JSONL, JSONL+npy, hoặc Parquet (Snappy) kèm tệp manifest.json chứa mã kiểm SHA-256.",
		when: "Dùng ở bước cuối khi đã hài lòng với dữ liệu ở Tab 5–6 và muốn tải về để phân tích hoặc huấn luyện mô hình ngoài.",
		steps: [
			"Chọn loại nguồn ('Tập trang PageSet' hoặc 'Theo Job ID') và chọn hệ tọa độ xuất.",
			"Chọn định dạng ('JSONL', 'JSONL + npy', hoặc 'Parquet (Snappy)').",
			"Bấm 'Tạo gói xuất' rồi tải từng tệp ngay trên danh sách phía dưới.",
		],
		tips: [
			"Gói xuất có thời hạn lưu trữ mặc định 14 ngày (có thể đổi ở Tab 8) và hỗ trợ dọn tự động bằng GC.",
		],
	},
	{
		id: "settings-config",
		targetId: "semantic-settings-config",
		tab: "settings",
		sub: "config",
		side: "bottom",
		badge: "Bước 8A / 8",
		title: "8. Cài đặt hệ thống (Thay thế hoàn toàn .env)",
		what: "Form đồ họa chỉnh toàn bộ khóa SEMANTIC_*, bật/tắt module, hồ sơ GPU, khóa API Gemini / OpenAI-Compat (dạng ẩn an toàn), giới hạn job và đồng bộ tùy chọn xuống .env.",
		when: "Mở bất cứ khi nào cần thay đổi cấu hình, bật VLM đám mây, tăng giới hạn trang mỗi job hoặc khôi phục mặc định an toàn.",
		steps: [
			"Ví dụ bật Gemini VLM: đổi 'Backend VLM mặc định' sang Gemini API, tick cho phép upload ngoài, nhập API key (nếu chưa lưu) và bấm 'Lưu cấu hình'.",
			"Giữ tick 'Ghi đồng bộ xuống tệp .env' nếu muốn cấu hình còn nguyên sau khi khởi động lại máy chủ.",
			"Dùng nút 'Khôi phục mặc định' khi cần đưa toàn bộ tùy chọn về mức an toàn ban đầu.",
		],
		tips: [
			"Khóa API đã lưu chỉ hiện dạng rút gọn masked (ví dụ AIza...7890) và không bao giờ lộ ra log kiểm toán.",
		],
	},
	{
		id: "settings-ops",
		targetId: "semantic-settings-runtime",
		tab: "settings",
		sub: "runtime",
		side: "bottom",
		badge: "Bước 8B–8D / 8",
		title: "Worker, Model AI, Chính sách QA & Bảo trì",
		what: "Ba sub-tab còn lại trong Cài đặt giúp bạn quản lý vòng đời Worker nền & 14 model AI, chỉnh YAML Chính sách QA trực tiếp, và chạy GC/Đối soát/Backfill/Sao lưu BSON.",
		when: "Dùng khi khởi động lại Worker, tải hoặc kiểm tra SHA-256 model, xem trang còn thiếu đặc trưng (Backfill -> điền thẳng sang Tab 3), hoặc sao lưu dữ liệu nhãn.",
		steps: [
			"Ở 'Worker & Model AI': bật/tắt arq:semantic, bấm 'Dự toán VRAM & Bản quyền' hoặc cài/kiểm tra SHA-256 cho từng model.",
			"Ở 'Chính sách QA': chỉnh ngưỡng routing/PSI/Golden rồi lưu thẳng sang tệp override cục bộ.",
			"Ở 'Bảo trì & Chẩn đoán': chạy GC dry-run, đối soát MongoDB <-> LanceDB, bấm 'Kiểm tra trang còn thiếu' rồi 'Điền sang Tab 3' hoặc sao lưu BSON ra ngoài thư mục mã nguồn.",
		],
		tips: [
			"Chức năng sao lưu BSON luôn chặn lưu nhầm vào trong thư mục mã nguồn để bảo vệ repo sạch sẽ.",
		],
	},
];

export const TAB_GUIDE_META: Record<GuideTabKey, TabGuideMeta> = {
	curation: {
		tab: "curation",
		shortLabel: "1. Tinh tuyển",
		stepNumber: 1,
		summary:
			"Bước khởi đầu: quét lọc ảnh sạch (ELIGIBLE), phát hiện trang credit/trùng/hỏng và xem 41 stage sẵn sàng.",
		when: "Chạy ngay khi nhập chương manga mới hoặc trước khi gom trang.",
		defaultTourStepId: "tab-curation",
		pins: [
			{
				id: "pin-cur-scan",
				title: "Quét tinh tuyển & Ghi đè",
				what: "Phân loại nhanh trang truyện vs trang rác/credit/ảnh lỗi mà không sửa file ảnh gốc.",
				when: "Khi vừa thêm chương mới hoặc đổi bộ ngưỡng lọc.",
				steps: [
					"Bấm 'Quét ngay' để Worker xử lý nền các trang PENDING.",
					"Bấm nút ghi đè trên từng thẻ trang nếu muốn ép giữ lại hoặc loại bỏ.",
				],
				tips: [
					"Ảnh bị đánh dấu hỏng (EXCLUDED_CORRUPT) luôn bị khóa ép giữ để tránh crash stage AI.",
				],
			},
			{
				id: "pin-cur-whatif",
				title: "Ngưỡng & Mô phỏng What-If",
				what: "Xem trước có bao nhiêu trang thay đổi trạng thái trước khi lưu ngưỡng mới.",
				when: "Trước khi tinh chỉnh thông số độ mờ, độ tối, hay tỷ lệ chữ.",
				steps: [
					"Mở ngăn 'Ngưỡng & Hiệu chuẩn'.",
					"Chỉnh số rồi bấm 'Xem trước (what-if)' trước khi áp dụng.",
				],
				tips: [
					"Nên gán ít nhất 100 nhãn tại Tab 6 -> Gán nhãn Tinh tuyển để đánh giá khách quan.",
				],
				relatedTab: {
					tab: "review",
					sub: "curation",
					label: "Mở hàng đợi nhãn",
				},
			},
		],
	},
	select: {
		tab: "select",
		shortLabel: "2. Chọn trang",
		stepNumber: 2,
		summary:
			"Gom tập trang theo bộ truyện, chương, lưới ảnh hoặc bộ lọc rồi lưu thành PageSet cố định.",
		when: "Dùng trước Tab 3 để chỉ định chính xác những trang cần AI xử lý.",
		defaultTourStepId: "tab-select",
		pins: [
			{
				id: "pin-sel-grid",
				title: "Lưới chọn & Rổ đa truyện",
				what: "Chọn nhiều trang từ nhiều manga khác nhau vào cùng một rổ tạm hoặc tập PageSet.",
				when: "Khi chỉ muốn chạy AI trên một vài bộ hoặc chương tiêu biểu.",
				steps: [
					"Chọn Manga ở cây bên trái -> tick chương hoặc các ô ảnh bên phải.",
					"Dùng Space hoặc Shift+Click để chọn dải trang nhanh.",
					"Bấm 'Lưu PageSet' nếu muốn dùng lại nhiều lần hoặc đưa thẳng sang Tab 3.",
				],
				tips: [
					"Mặc định chỉ các trang ELIGIBLE mới mở khóa; bật tùy chọn bao gồm REVIEW nếu cần duyệt thêm.",
				],
				shortcuts: [
					{ key: "Space", label: "Chọn ô" },
					{ key: "Shift + Click", label: "Chọn nhiều ô" },
				],
			},
			{
				id: "pin-sel-set",
				title: "Đóng băng & Phép toán PageSet",
				what: "Gộp (Union), Giao (Intersect) hoặc Trừ (Diff) các PageSet và khóa cố định danh sách trang.",
				when: "Khi cần tái lập đúng tập trang chuẩn cho thử nghiệm hoặc xuất bản.",
				steps: [
					"Lưu PageSet từ rổ -> chọn phép toán nếu cần kết hợp hai tập.",
					"Bấm 'Freeze' khi muốn khóa không cho thêm/bớt trang vào tập đó nữa.",
				],
				tips: [
					"PageSet đã đóng băng vẫn có thể dùng làm nguồn cho Tab 3 (Trích xuất) và Tab 7 (Xuất dữ liệu).",
				],
			},
		],
	},
	extract: {
		tab: "extract",
		shortLabel: "3. Trích xuất",
		stepNumber: 3,
		summary:
			"Chọn các stage AI (bố cục, OCR, vector, VLM), kiểm tra Dry-run và gửi job sang Worker nền.",
		when: "Sau khi có tập trang từ Tab 2 (hoặc được điền tự động từ Backfill ở Tab 8).",
		defaultTourStepId: "tab-extract",
		pins: [
			{
				id: "pin-ext-deps",
				title: "Tự động phụ thuộc & Dry-run",
				what: "Khi tick một stage bậc cao, hệ thống tự tick các stage tiền đề và ước lượng VRAM/reuse bằng Dry-run.",
				when: "Luôn nên bấm 'Xem trước kế hoạch' với các job lớn.",
				steps: [
					"Chọn nguồn Rổ hoặc PageSet -> chọn preset hoặc tick các stage cần chạy.",
					"Nhấn 'Xem trước kế hoạch' để thấy số trang được tái sử dụng 100%.",
					"Bấm 'Bắt đầu trích xuất' để đẩy sang Tab 4.",
				],
				tips: [
					"Bật 'Buộc tính lại toàn bộ' chỉ khi bạn vừa đổi model hoặc muốn làm mới dữ liệu đã có.",
				],
				relatedTab: { tab: "runs", label: "Theo dõi ở Tab 4" },
			},
			{
				id: "pin-ext-vlm",
				title: "Chính sách VLM & Bảo mật ảnh",
				what: "Hỗ trợ tắt VLM, chạy Ollama cục bộ, OpenAI-Compat nội bộ hoặc Gemini API đám mây.",
				when: "Khi cần suy luận nội dung trang phức tạp bằng vlm.page hoặc seq.coref.",
				steps: [
					"Chọn backend VLM ngay trong form job (mặc định đọc từ Tab 8).",
					"Nếu chọn Gemini, cần bật quyền gửi ảnh ngoài ở Tab 8 và tick xác nhận opt-in trước khi chạy.",
				],
				tips: [
					"Không mất bất kỳ chi phí API nào khi VLM đang để ở chế độ tắt hoặc Ollama cục bộ.",
				],
			},
		],
	},
	runs: {
		tab: "runs",
		shortLabel: "4. Tiến trình",
		stepNumber: 4,
		summary:
			"Theo dõi luồng chạy SSE trực tiếp, tạm dừng/hủy job và kiểm tra chỉ số p50/p95 từng stage.",
		when: "Dùng trong lúc Worker đang xử lý job hoặc khi kiểm tra trang lỗi/cảnh báo GPU.",
		defaultTourStepId: "tab-runs",
		pins: [
			{
				id: "pin-runs-ctrl",
				title: "Điều khiển & Tự phục hồi Job",
				what: "Cho phép Tạm dừng, Tiếp tục, Hủy job giữa chừng hoặc chỉ Chạy lại phần lỗi (retry).",
				when: "Khi cần nhường GPU cho tác vụ khác hoặc xử lý các chunk bị lỗi tạm thời.",
				steps: [
					"Chọn job đang quan tâm ở cột trái.",
					"Dùng các nút điều khiển ở góc trên panel chi tiết job.",
				],
				tips: [
					"Các trang đã hoàn tất trước khi hủy/lỗi vẫn được giữ và tái sử dụng cho lần chạy sau.",
				],
			},
			{
				id: "pin-runs-metrics",
				title: "Cảnh báo PSI / HITL / GPU & Metrics",
				what: "Hiển thị các cảnh báo vận hành theo thời gian thực và thống kê p50/p95 của /metrics/stages.",
				when: "Kiểm tra định kỳ để phát hiện nghẽn hàng đợi HITL hoặc trễ GPU.",
				steps: [
					"Xem thanh cảnh báo phía trên nếu xuất hiện GPU bận, HITL gần đầy hoặc PSI cao.",
					"Kiểm tra bảng bên dưới để theo dõi failure_rate và reuse_rate.",
				],
				tips: [
					"Nếu worker chưa chạy khiến job đứng yên ở trạng thái queued, bấm 'Khởi động Worker' ở banner cảnh báo.",
				],
			},
		],
	},
	library: {
		tab: "library",
		shortLabel: "5. Thư viện đặc trưng",
		stepNumber: 5,
		summary:
			"Kiểm tra lớp phủ khung/thoại/nhân vật trên ảnh, tìm kiếm đa phương thức (bao gồm Hybrid) và xem đồ thị MNKG.",
		when: "Dùng sau khi job ở Tab 4 hoàn tất để xem và tìm kiếm đặc trưng đã lưu.",
		defaultTourStepId: "tab-library",
		pins: [
			{
				id: "pin-lib-search",
				title: "4 chế độ Tìm kiếm & Hybrid",
				what: "Tìm theo trang tương đồng vector, tag anime/manga WD, từ khóa OCR/RAG, hoặc tìm kiếm lai Hybrid.",
				when: "Khi tra cứu cảnh truyện tương tự, lời thoại hoặc nhóm thẻ bối cảnh.",
				steps: [
					"Chọn chế độ ở ô 'Chế độ tìm kiếm đặc trưng'.",
					"Nhập từ khóa/tag hoặc Page UID tham chiếu rồi bấm Tìm.",
				],
				tips: [
					"Tìm kiếm lai (Hybrid) kết hợp cả ngữ nghĩa vector và từ khóa văn bản/tag trong một lần truy vấn.",
				],
			},
			{
				id: "pin-lib-overlay",
				title: "Lớp phủ SVG & Đánh dấu cũ (Stale)",
				what: "Vẽ khung tranh, bóng thoại, vùng chữ, thực thể nhân vật chồng lên trang và xem bản ghi JSON đầy đủ.",
				when: "Khi muốn nghiệm thu độ chính xác bố cục từng trang hoặc ép tính lại 1 trang.",
				steps: [
					"Chọn trang bên trái -> bật/tắt 4 công tắc lớp phủ phía trên ảnh.",
					"Bấm 'Đánh dấu cũ' nếu trang đó cần trích xuất lại.",
				],
				tips: [
					"Đồ thị nhân vật MNKG bên dưới giúp dò nhanh nhân vật xuất hiện ở trang nào và liên kết khái niệm gì.",
				],
			},
		],
	},
	review: {
		tab: "review",
		shortLabel: "6. Duyệt chất lượng",
		stepNumber: 6,
		summary:
			"Quản trị chất lượng 3 lớp: Duyệt HITL (mâu thuẫn/hiệu chuẩn/drift), Gán nhãn Tinh tuyển (Keep/Junk) và Bộ vàng L1–L3.",
		when: "Dùng khi có mục cần con người duyệt, PSI tăng cao, hoặc khi gán nhãn chuẩn Bộ vàng.",
		defaultTourStepId: "review-hitl",
		pins: [
			{
				id: "pin-rev-hitl",
				title: "Duyệt HITL, Khớp hiệu chuẩn & Kiểm Drift",
				what: "Xử lý item có điểm tin cậy thấp/mâu thuẫn VLM, kiểm tra trượt phân phối PSI và chạy khớp hiệu chuẩn xác suất.",
				when: "Khi hàng đợi HITL > 0 hoặc cảnh báo PSI Drift hiện lên.",
				steps: [
					"Dùng 'Khớp hiệu chuẩn' hoặc 'Kiểm Drift' ngay trong Tổng quan QA.",
					"Duyệt từng item HITL ở phía dưới và Hoàn tác (U) nếu cần sửa quyết định.",
				],
				tips: [
					"Phím J/K/A/E/R/U chỉ hoạt động tại sub-tab 'Duyệt HITL', tách biệt hoàn toàn với sub-tab bên cạnh.",
				],
				shortcuts: [
					{ key: "J / K", label: "Chọn mục HITL" },
					{ key: "A / E / R", label: "Duyệt" },
					{ key: "U", label: "Hoàn tác" },
				],
			},
			{
				id: "pin-rev-cur",
				title: "Gán nhãn Tinh tuyển (K / X)",
				what: "Đánh dấu trang thật (Giữ - K) hay trang thừa/credit (Loại - X) để tinh chỉnh bộ lọc.",
				when: "Khi muốn tích lũy >= 100 nhãn thực tế để bật hiệu chuẩn bộ lọc tự động.",
				steps: [
					"Chuyển sang sub-tab 'Gán nhãn Tinh tuyển'.",
					"Xem ảnh trang và nhấn K hoặc X (tự bỏ qua phím tắt khi đang gõ ghi chú).",
				],
				tips: [
					"Gán nhãn càng đa dạng bộ truyện, ngưỡng tự động càng chính xác.",
				],
				shortcuts: [
					{ key: "K", label: "Giữ" },
					{ key: "X", label: "Loại" },
				],
			},
			{
				id: "pin-rev-gold",
				title: "Bộ vàng (Golden Set) & UP-11",
				what: "Tạo bộ chia đánh giá phân tầng, gán nhãn chuẩn L1–L3 có ảnh xem trước và kiểm tra điều kiện huấn luyện Linear Head (n / 300).",
				when: "Khi lập chuẩn đo lường mô hình hoặc tiến tới huấn luyện tinh chỉnh đầu tuyến tính.",
				steps: [
					"Chạy 'Xem trước phân bổ' (dry-run) trước khi lưu Bộ vàng.",
					"Chọn trang trong split -> điền nhãn L1/L2/L3 -> Lưu nhãn.",
					"Chạy Canary Gate, Release Gate hoặc Huấn luyện Linear Head khi đủ 300 nhãn L1.",
				],
				tips: [
					"Chưa đủ 300 nhãn L1 hệ thống sẽ tự động chặn rõ ràng (INSUFFICIENT_HUMAN_LABELS) để bảo đảm độ tin cậy.",
				],
			},
		],
	},
	exports: {
		tab: "exports",
		shortLabel: "7. Xuất dữ liệu",
		stepNumber: 7,
		summary:
			"Xuất toàn bộ bản ghi đặc trưng từ PageSet hoặc Job theo định dạng JSONL, JSONL+npy hoặc Parquet (Snappy).",
		when: "Ở bước cuối khi đã hoàn tất trích xuất và kiểm duyệt chất lượng.",
		defaultTourStepId: "tab-exports",
		pins: [
			{
				id: "pin-exp-fmt",
				title: "Định dạng xuất & Manifest SHA-256",
				what: "Mỗi gói xuất đều kèm tệp manifest.json chứa mã băm SHA-256 cho từng tệp dữ liệu.",
				when: "Dùng Parquet khi cần tải nhanh vào công cụ phân tích bảng (Pandas/DuckDB/Polars); dùng JSONL khi đọc tuần tự theo dòng.",
				steps: [
					"Chọn nguồn PageSet hoặc Job -> chọn định dạng ('Parquet (Snappy)', 'JSONL' hoặc 'JSONL+npy').",
					"Bấm 'Tạo gói xuất' và tải xuống ở bảng danh sách ngay phía dưới.",
				],
				tips: [
					"Bạn có thể dọn các gói xuất quá hạn TTL ngay tại Tab 8 -> 'Bảo trì & Chẩn đoán' -> Dọn rác GC.",
				],
				relatedTab: {
					tab: "settings",
					sub: "ops",
					label: "Dọn rác ở Tab 8",
				},
			},
		],
	},
	settings: {
		tab: "settings",
		shortLabel: "8. Cài đặt & Vận hành",
		stepNumber: 8,
		summary:
			"Trung tâm điều khiển không-CLI: cấu hình hệ thống, Worker & 14 Model AI, Chính sách QA và Bảo trì/Chẩn đoán.",
		when: "Dùng khi thiết lập lần đầu, thay đổi API key, bật Gemini/model NC, dọn rác hoặc sao lưu.",
		defaultTourStepId: "settings-config",
		pins: [
			{
				id: "pin-set-cfg",
				title: "Cài đặt hệ thống & Bảo mật Key",
				what: "Thay thế hoàn toàn việc sửa thủ công file .env cho toàn bộ tùy chọn SEMANTIC_*.",
				when: "Khi bật/tắt tính năng, cấu hình Gemini/Ollama/OpenAI-Compat hoặc đặt giới hạn GPU/CPU.",
				steps: [
					"Chỉnh các thông số mong muốn; nhập API Key (hoặc bấm Xóa để gỡ khóa cũ).",
					"Giữ tick 'Ghi đồng bộ xuống tệp .env' và bấm 'Lưu cấu hình' để áp dụng tức thì.",
				],
				tips: [
					"Khóa API mới sẽ có hiệu lực ngay với server và worker nền mà không cần khởi động lại tay.",
				],
			},
			{
				id: "pin-set-rt",
				title: "Worker nền & 14 Model AI",
				what: "Điều khiển tiến trình arq:semantic và quản lý cài đặt/xác minh SHA-256/gỡ bỏ từng checkpoint.",
				when: "Khi Worker tắt, muốn kiểm tra CUDA/VRAM khả dụng hoặc tải thêm model mới.",
				steps: [
					"Bấm Khởi động / Khởi động lại / Dừng ở thẻ đầu trang nếu cần điều khiển Worker.",
					"Bấm 'Dự toán VRAM & Bản quyền' trước khi nhấn Cài đặt hoặc Xác minh từng model.",
				],
				tips: [
					"Các model phi thương mại (NC như Magi v2) luôn đòi hỏi bật cờ NC ở Cài đặt và xác nhận hộp thoại bản quyền.",
				],
			},
			{
				id: "pin-set-ops",
				title: "Chính sách QA & Bảo trì (Backfill / Backup)",
				what: "Chỉnh tệp chính sách QA bằng form, dọn rác GC, đối soát LanceDB, tìm trang thiếu (Backfill -> Tab 3) và sao lưu BSON.",
				when: "Khi muốn bảo trì sạch dữ liệu hoặc chạy chẩn đoán phần cứng / benchmark.",
				steps: [
					"Chạy thử GC hoặc Đối soát ở chế độ dry-run trước khi thực thi xóa mồ côi.",
					"Dùng 'Kiểm tra trang còn thiếu' rồi bấm 'Điền sang Tab 3' để tự nạp đúng danh sách trang thiếu vào Trích xuất.",
					"Sao lưu BSON sang một thư mục bên ngoài mã nguồn (ví dụ D:/backups/...).",
				],
				tips: [
					"Mọi tác vụ chẩn đoán (probe_env, consistency, readiness, benchmark) đều lưu nhật ký ngay phía dưới.",
				],
			},
		],
	},
};

export function getStepIndexForTab(
	tab: GuideTabKey,
	sub?: string | null,
): number {
	if (sub) {
		const exactSubIdx = GUIDE_TOUR_STEPS.findIndex(
			(s) => s.tab === tab && s.sub === sub,
		);
		if (exactSubIdx >= 0) return exactSubIdx;
	}
	const tabMeta = TAB_GUIDE_META[tab];
	const preferredIdx = GUIDE_TOUR_STEPS.findIndex(
		(s) => s.id === tabMeta.defaultTourStepId,
	);
	if (preferredIdx >= 0) return preferredIdx;
	const firstTabIdx = GUIDE_TOUR_STEPS.findIndex((s) => s.tab === tab);
	return firstTabIdx >= 0 ? firstTabIdx : 0;
}
