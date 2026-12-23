# 00 — Hiện trạng Medallion OLAP Lab (audit ngày 2026-12-23)

## 1. Kiến trúc đang chạy

```mermaid
flowchart LR
    M["MongoDB (read-only)"] --> B["Bronze Parquet dt=YYYY-MM-DD"]
    B --> S["dbt-duckdb Silver (22 models)"]
    S --> G["Gold: 9 marts"]
    G --> A["Arrow IPC stream + manifest.json"]
    A --> F["FastAPI /api/analytics-lab (allow-list, read-only)"]
    F --> P["MedallionOlapLabTab: Perspective WASM, 9 preset"]
    P --> U["/analytics?tab=olap-lab"]
```

| Lớp | File chính | Ghi chú |
|---|---|---|
| Pipeline CLI | [run_pipeline.py](../../../analytics/scripts/run_pipeline.py), [export_arrow.py](../../../analytics/scripts/export_arrow.py) | Chỉ chạy bằng CLI. `GOLD_MART_META` khai báo budget từng mart; guard cột nhạy cảm; Arrow stream; publish atomically qua `current_release.json` |
| Contract | [schema_contract.yml](../../../analytics/schema_contract.yml) | `marts_enabled` bật/tắt từng mart; `data_availability` mô tả độ phủ |
| Gold tests | [gold/schema.yml](../../../analytics/dbt_project/models/gold/schema.yml), [stats_helpers.sql](../../../analytics/dbt_project/macros/stats_helpers.sql) | Macro sẵn có: `wilson_lower/upper`, `reliability_from_n` |
| Backend | [analytics_lab.py](../../../backend/routers/analytics_lab.py), [analytics_lab_service.py](../../../backend/services/analytics_lab_service.py) | 4 endpoint: `health`, `manifest`, `releases/{id}/manifest`, `releases/{id}/datasets/{name}.arrow`. Không có endpoint liệt kê release |
| Backend test | [test_analytics_lab.py](../../../backend/tests/test_analytics_lab.py) | Traversal, disabled, unlisted, sha256 header |
| Frontend | `MedallionOlapLabTab.tsx` *(đã chuyển sang [OlapExplorerView.tsx](../../../frontend/src/components/insights/views/OlapExplorerView.tsx))* (610 dòng), [olapPresets.ts](../../../frontend/src/config/olapPresets.ts), [perspective.ts](../../../frontend/src/lib/perspective.ts), [analyticsLab.ts](../../../frontend/src/api/analyticsLab.ts) | Lazy-load trong [AnalyticsPage.tsx](../../../frontend/src/pages/AnalyticsPage.tsx) (4.556 dòng, tab thứ 6 `olap-lab`) |
| Navigation | [navigation.ts](../../../frontend/src/config/navigation.ts), [App.tsx](../../../frontend/src/App.tsx) | Nhóm "Phân tích" chỉ có **1** mục `/analytics`. `/analytics-lab` redirect → `/analytics?tab=olap-lab` |
| E2E pipeline test | [test_phase5_e2e_synthetic.py](../../../analytics/tests/test_phase5_e2e_synthetic.py) | Assert cứng `datasets_published == 9` → phải cập nhật khi thêm mart |
| Frontend test | — | **Không có** Playwright spec nào phủ OLAP Lab |

## 2. Dữ liệu thật trong release đang active

Release `rel-20261128-185630-fe01`, snapshot `2026-11-28` (**đã cũ 25 ngày** so với hôm nay), pipeline/metrics `1.0.0`.

| Mart | Rows | Reliability (high / med / low / insuff) | Nhận xét khả năng sinh insight |
|---|---:|---|---|
| `gld_taste_calibration` | 191 | 82 / 38 / 32 / 39 | **Tốt** — đủ cho forest plot, quadrant, FDR |
| `gld_tag_synergy` | 1.422 | 130 / 205 / 425 / 662 | **Tốt** — 335 cặp ≥ medium |
| `gld_series_completion_friction` | 52 | 23 / 8 / 5 / 16 | Khá — so sánh bucket có CI Wilson |
| `gld_creator_consistency` | 1.372 | 10 / 19 / 49 / 1.294 | **Mỏng** — chỉ ~29 creator đáng xếp hạng |
| `gld_review_aspect_profile` | 100 | 50 / 30 / 10 / 10 | Khá — tương phản aspect giữa band điểm |
| `gld_backlog_velocity` | 21 | 9 / 0 / 0 / 12 | Mỏng — audit coverage 34,99% |
| `gld_metadata_health` | 50 | 30 / 0 / 20 / 0 | Tốt cho hành động "sửa metadata" |
| `gld_external_consensus_gap` | 55 | 30 / 0 / 9 / 16 | Thưa — 41 manga có tracker score |
| `gld_ocr_lexical_atlas` | 1 | 0 / 0 / 0 / 1 | Không đủ — chỉ hiển thị coverage |

Bối cảnh thư viện: 2.864 manga, **574 có điểm (≈20%)**, 603 review active, 79 tag, 3.035 creator.

## 3. Những gì đang làm tốt (giữ nguyên)

- Ranh giới bảo mật chặt: allow-list theo manifest, chặn traversal/symlink, regex `release_id`/`dataset_name`, cache immutable + ETag SHA-256.
- Thống kê có kỷ luật: shrinkage, Wilson CI, nhãn reliability, caveat từng mart, che cohort chưa trưởng thành.
- Perspective được lazy-load; các tab phân tích cũ không tải WASM.
- Đủ 4 trạng thái (loading/empty/error/disabled) cho viewport Perspective.

## 4. Gap so với mục tiêu "insight chuyên sâu + hành động"

| # | Gap | Bằng chứng | Hệ quả |
|---|---|---|---|
| G1 | Không có tầng **insight** — chỉ có preset biểu đồ | `OlapInsightPreset` chỉ gồm `question`, `caveats`, `defaultConfig` | Người dùng phải tự diễn giải 9 biểu đồ |
| G2 | Visual đã cam kết trong [07-INSIGHT-CATALOG.md](../analytics-medallion/07-INSIGHT-CATALOG.md) chưa có | Không có forest plot CI, heatmap/network tag-pair, drill-down tác phẩm của creator, danh sách metadata stale theo manga, FDR | Không trả lời được câu "đâu là tín hiệu thật" |
| G3 | **Không có mart mức manga** | Chỉ `gld_external_consensus_gap` và OCR có `manga_id` | Không thể tạo danh sách hành động (đọc gì tiếp, chấm bù, dọn backlog) |
| G4 | Không có drill-down/liên kết ngược về app | Không link `/manga/:id`, `/author/:id/:slug`, Library filter | Insight không dẫn đến hành động |
| G5 | Không có kiểm định đa giả thuyết | Catalog yêu cầu FDR cho taste/tag; mart không có `p_value`/`q_value` | Dễ "đọc nhầm" nhiễu thành insight với 191+1.422 dòng |
| G6 | `gld_creator_consistency` thiếu `creator_slug` | Route tác giả là `author/:id/:slug` | Không deep-link được trang tác giả |
| G7 | Trạng thái không nằm trong URL | `activePresetId` là `useState` | Không chia sẻ/deep-link preset, không quay lại đúng view |
| G8 | Không tách menu | Nhóm "Phân tích" chỉ có `/analytics` | Không đáp ứng yêu cầu tách tab riêng |
| G9 | Không có cảnh báo độ cũ snapshot; frontend bỏ qua `min_ui_version` | `ReleaseManifest.min_ui_version` không được đọc | Insight cũ 25 ngày nhưng UI không báo |
| G10 | Không có endpoint liệt kê release | Router chỉ có 4 route | Không so sánh "điều gì thay đổi từ snapshot trước" |
| G11 | Không có test UI cho OLAP | `frontend/tests/` không có spec | Regression không được bắt |

## 5. Bug / nợ kỹ thuật phát hiện (sửa trong WP3)

| # | Vấn đề | Vị trí | Sửa |
|---|---|---|---|
| B1 | Badge "Reliability" hiển thị `high` nếu **có ít nhất 1** dòng high — creator mart có 1.294/1.372 dòng insufficient vẫn hiện "high" | `summarizeDominantReliability` trong `MedallionOlapLabTab.tsx` | Thay bằng thanh phân bố 4 mức + nhãn theo **tỉ lệ** (vd. "71% ≥ medium") |
| B2 | Caveat/denominator **hard-code số liệu** sẽ cũ theo release ("N=2,864", "34.99%", "41 tracker-enriched", "30 of 64,014 pages") | `olapPresets.ts` | Tham số hóa từ manifest/data (`source_summary`, cột trong mart) hoặc bỏ số cụ thể |
| B3 | Scatter Tag Synergy chỉ gán nhãn `tag_label_a` | preset `tag-synergy` | Insight Studio dùng nhãn cặp `A × B`; Explorer giữ nguyên nhưng thêm cột `tag_label_b` vào tooltip columns |
| B4 | Dùng token legacy `[var(--bg-card)]`, `[var(--text-primary)]`… bị guard `legacy_token_class` | toàn bộ `MedallionOlapLabTab.tsx`; quy tắc tại [check_ui_debt.py](../../../scripts/ci/check_ui_debt.py) | Code mới **bắt buộc** dùng token semantic (`bg-card`, `text-foreground`, `border-border`, `text-muted-foreground`); khi di chuyển file sang Explorer, chuyển token luôn để giảm baseline |
| B5 | RUNBOOK trỏ `/analytics?tab=olap-lab` | [RUNBOOK.md](../../../analytics/RUNBOOK.md) | Cập nhật sang `/insights` |

## 6. Ràng buộc kỹ thuật cần tôn trọng

- **Arrow chỉ cột scalar phẳng** (không list/struct/decimal) → danh sách tag/creator của manga phải mã hóa chuỗi phân tách `|`.
- **Budget** theo `GOLD_MART_META` (`max_rows`, `max_bytes`) — mart mới phải khai báo.
- **Không có unit-test runner frontend** (không vitest). Logic phức tạp đặt ở dbt (test bằng pytest + dbt tests); frontend kiểm bằng Playwright với fixture Arrow tổng hợp.
- `QueryClientProvider` **không global** — chỉ có trong [SemanticLabPage.tsx](../../../frontend/src/pages/SemanticLabPage.tsx); trang mới tự bọc provider theo cùng pattern.
- Library đã hỗ trợ deep-link filter qua URL (`selectedTags`, `tagMode`, `readStatuses`, `demographics`, `ratingMin`…) — xem [MangaListPage.tsx](../../../frontend/src/pages/MangaListPage.tsx). Dùng cho drill-down "xem trong thư viện".
- `MangaUpdate` hỗ trợ partial update `read_status`, `personal_rating` — xem [manga.py](../../../backend/models/manga.py).
- Guard UI debt cấm: `<button>/<input>/<select>/<img>` thô, hex literal, `style={{}}`, `z-[n]`, `animate-spin`, `text-[10px]`, `window.confirm`.
