# Phân Tích Chuyên Sâu (Insight Studio) — Bộ Spec Triển Khai

> **Trạng thái**: Approved v1.0 · 2026-12-23 · Đã duyệt toàn bộ D1–D7.
> **Đối tượng**: Coding agents (Data/dbt, Backend FastAPI, Frontend React) và reviewer.
> **Tiền đề**: Kế hoạch Medallion gốc tại [analytics-medallion/README.md](../analytics-medallion/README.md) đã hoàn tất Phase 0–5 (Bronze → Silver → Gold → Arrow → Perspective tab).

## Mục tiêu

Nâng cấp **Medallion OLAP Lab** từ một "bàn làm việc Perspective hiển thị 9 mart" thành **Insight Studio**:

1. **Tự sinh insight** có định lượng, khoảng tin cậy, kiểm định đa giả thuyết (FDR) và mức độ tin cậy, thay vì bắt người dùng tự đọc biểu đồ.
2. **Trực quan hóa chuyên biệt** cho từng câu hỏi (forest plot có CI, quadrant, ma trận tag-pair, cohort heatmap, scatter có đường chéo đồng thuận…), có tương tác (cross-filter, drill-down, slider what-if).
3. **Hành động được (actionable)**: mỗi insight dẫn tới hành động cụ thể — đọc gì tiếp, chấm điểm bù, dọn backlog, sửa metadata, làm giàu dữ liệu tracker — thực thi qua API hiện có.
4. **Tách thành mục riêng** trong nhóm menu **"Phân tích"**: route mới `/insights` ("Phân Tích Chuyên Sâu"), tách khỏi trang `/analytics` (phân tích cũ, live MongoDB).

## Thứ tự đọc

| # | File | Nội dung |
|---|---|---|
| 0 | [00-CURRENT-STATE-AUDIT.md](00-CURRENT-STATE-AUDIT.md) | Hiện trạng code + dữ liệu thật, các gap/bug cần xử lý |
| 1 | [01-PRODUCT-UX-SPEC.md](01-PRODUCT-UX-SPEC.md) | Kiến trúc thông tin, 10 view (bổ sung Ecosystem ở v2.0), catalog insight, tương tác, hành động |
| 2 | [02-DATA-MARTS-SPEC.md](02-DATA-MARTS-SPEC.md) | Gold mart mới/sửa đổi, công thức, schema cột chính xác, test |
| 3 | [03-FRONTEND-ARCHITECTURE-SPEC.md](03-FRONTEND-ARCHITECTURE-SPEC.md) | Routing, data layer Arrow, component tree, design system, a11y, perf |
| 4 | [04-WORK-PACKAGES-AND-ACCEPTANCE.md](04-WORK-PACKAGES-AND-ACCEPTANCE.md) | Gói việc cho agent, phụ thuộc, file đụng tới, verification gate |
| 5 | [05-V2-DATA-DRIVEN-UPGRADE.md](05-V2-DATA-DRIVEN-UPGRADE.md) | Nâng cấp v2 dựa trên EDA dữ liệu thật: 2 Silver mới, 13 Gold mart, Taste-Fit 5 thành phần, Smart Actions Hub 5 nhiệm vụ |

## Nguyên tắc bất biến (kế thừa từ Medallion ADR)

- **Snapshot-first, read-only**: Insight Studio chỉ đọc artifact Arrow đã publish. Không chạy dbt/DuckDB/aggregation nặng trong HTTP request.
- **Zero prose trong browser**: không review text, OCR dialogue, external review text, cover/media URL trong Arrow.
- **Không ngôn ngữ nhân quả / tâm lý**: insight là *liên hệ quan sát* (association), luôn kèm `n`, reliability, caveat.
- **Insight bị chặn khi dữ liệu yếu**: `insufficient_data` không bao giờ thành insight card; `low` chỉ hiển thị khi người dùng bật "Hiện tín hiệu yếu".
- **Hành động ghi dữ liệu đi qua API nghiệp vụ hiện có** (`PUT /api/manga/{id}`, `POST /api/manga/{id}/enrich-trackers`), không qua `/api/analytics-lab/*` (giữ router này read-only tuyệt đối).
- Tuân thủ skills repo: `tdd-workflow`, `architecture-guard`, `ui-ux-design`, `web-performance-and-a11y`, `ci-cd-guardian`.

## Quyết định đã chốt

| ID | Câu hỏi | Mặc định đề xuất |
|---|---|---|
| D1 | Route & tên menu | `/insights`, nhãn "Phân Tích Chuyên Sâu" trong nhóm "Phân tích" (tránh `/analytics/insights` vì `NavLink` `/analytics` sẽ active theo prefix) |
| D2 | Perspective Explorer để ở đâu | **Chuyển** sang `/insights?view=explorer`; `/analytics?tab=olap-lab` và `/analytics-lab` redirect về đó. Trang `/analytics` chỉ còn phân tích live |
| D3 | Insight tính ở đâu | **Trong pipeline dbt** (mart `gld_insight_feed`), frontend chỉ render + tương tác nhẹ. Không tính insight ở backend runtime |
| D4 | Giải mã Arrow cho view tùy biến | Thêm dependency `apache-arrow` (pin version, lazy chunk) dùng `tableFromIPC`; **không** nạp Perspective WASM cho view thường |
| D5 | Thư viện biểu đồ | Dùng `recharts` sẵn có + heatmap tự dựng bằng CSS grid; **không** thêm thư viện chart/graph mới |
| D6 | So sánh giữa các release | Đưa vào WP6 (P2, tùy chọn) cùng endpoint `GET /api/analytics-lab/releases` |
| D7 | Nút "Làm mới snapshot" từ UI | **Cập nhật v2.1**: đã tự động hóa 100% lên giao diện qua `backend/services/analytics_pipeline_service.py` (không cần copy/chạy CLI). Hỗ trợ cập nhật đầy đủ, tính lại nhanh từ Bronze cục bộ, theo dõi tiến trình/log đã ẩn thông tin nhạy cảm, hủy tác vụ và đổi phiên bản chính 1-click |
