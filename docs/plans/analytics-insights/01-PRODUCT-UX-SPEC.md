# 01 — Product & UX Spec: Insight Studio

## 1. Kiến trúc thông tin

```mermaid
flowchart TD
    NAV["Sidebar nhóm 'Phân tích'"] --> A["/analytics — Phân Tích & Thống Kê (live MongoDB, giữ nguyên 5 tab)"]
    NAV --> I["/insights — Phân Tích Chuyên Sâu (snapshot Medallion)"]
    I --> V1["overview — Tổng quan insight"]
    I --> V2["taste — Gu đọc"]
    I --> V3["synergy — Kết hợp tag"]
    I --> V4["journey — Hành trình & Backlog"]
    I --> V5["creators — Tác giả & Họa sĩ"]
    I --> V6["consensus — So với cộng đồng"]
    I --> V7["quality — Review & Chất lượng dữ liệu"]
    I --> V8["actions — Trung tâm hành động"]
    I --> V9["explorer — OLAP Explorer (Perspective)"]
```

- URL state: `/insights?view=<id>&scope=all_library|completed_only&minRel=medium|low&focus=<entityType>:<key>`.
- `view` mặc định `overview`. Giá trị lạ → `overview`.
- Redirect tương thích: `/analytics?tab=olap-lab` → `/insights?view=explorer`; `/analytics-lab` → `/insights?view=explorer`.
- Nav item mới: `id: "insights"`, `to: "/insights"`, label **"Phân Tích Chuyên Sâu"**, icon `Sparkles` (lucide), keywords `["insight", "chuyen sau", "olap", "medallion", "goi y", "hanh dong", "perspective"]`. Bỏ keyword `olap` khỏi mục `/analytics`.

## 2. Khung trang (áp dụng cho mọi view)

1. **Header**: tiêu đề + mô tả ngắn; badge `Release`, `Snapshot`, `Metrics vX`.
2. **ReleaseFreshnessBanner**: tính `ageDays = today - snapshot_date`.
   - `≤ 7`: không hiển thị.
   - `8–30`: cảnh báo vàng "Dữ liệu snapshot cũ N ngày — hành động gần đây chưa được phản ánh" + nút copy lệnh `uv run --project analytics python -m analytics.scripts.run_pipeline --allow-existing-uri`.
   - `> 30`: cảnh báo đỏ, cùng nội dung.
   - Nếu manifest thiếu mart của v1.1 (`gld_insight_feed`, `gld_manga_insight_profile`, `gld_fit_backtest`): banner "Release được tạo bởi pipeline cũ — chạy lại pipeline để bật Insight". Các view chỉ dựa trên mart cũ vẫn hoạt động.
3. **GlobalInsightFilters** (sticky dưới header, thu gọn trên mobile thành Sheet):
   - Cohort: `Toàn thư viện` / `Chỉ đã hoàn thành` (map `cohort_scope`).
   - Độ tin cậy tối thiểu: `Cao` / `Trung bình` (mặc định) / `Thấp` (bật "tín hiệu yếu"). `insufficient_data` không bao giờ hiển thị trong view insight (chỉ Explorer).
   - Toggle "Chỉ tín hiệu vượt FDR" (mặc định bật cho taste).
4. **Sub-navigation**: thanh tab ngang cuộn được (shadcn `Tabs` hoặc `ToggleGroup`), có số badge (vd. Actions hiển thị tổng việc cần làm).
5. **EntityDrawer** (shadcn `Sheet`, phải trên desktop, bottom trên mobile): mở khi `focus` có giá trị; dùng chung cho tag / tag-pair / creator / manga / field / aspect.

## 3. Đặc tả từng view

### 3.1 `overview` — Tổng quan insight

| Khối | Nội dung | Dữ liệu |
|---|---|---|
| **Top 3 nổi bật** | 3 insight có `priority_score` cao nhất toàn cục, render thành card lớn | `gld_insight_feed` |
| **Taste DNA** | 5 tag lift dương mạnh nhất, 3 tag lift âm, "độ khắt khe so với cộng đồng" (mean signed gap), "phong cách hoàn thành" (completion share series dài vs ngắn), độ phủ chấm điểm | feed + `gld_taste_calibration` + `gld_external_consensus_gap` |
| **Insight feed** | Danh sách card nhóm theo `insight_family`, lọc theo family/severity, sắp xếp theo priority | `gld_insight_feed` |
| **Độ tin cậy gợi ý** | Spearman ρ, MAE model vs baseline của taste-fit | `gld_fit_backtest` |
| **Việc cần làm** | 4 mini-counter dẫn sang `actions` (Đọc tiếp / Chấm bù / Dọn backlog / Sửa metadata) | `gld_manga_insight_profile` |

**InsightCard** (component trung tâm):
- Headline tiếng Việt render từ template theo `insight_type` (mục 4) + tham số trong dòng mart.
- Dòng bằng chứng: `metric_value` vs `baseline_value`, CI95, `n`, `ReliabilityBadge`, badge `FDR q=0.03` nếu có.
- Mini-visual inline (sparkbar/dot-with-CI) — tùy `insight_type`.
- Nút: **Hành động chính** (theo `action_type`), "Xem chi tiết" (chuyển view + `focus`), "Mở trong Explorer" (`explorer_preset_id` + focus), menu "…" gồm "Ẩn insight này" và "Sao chép dạng Markdown".
- "Ẩn" lưu `insight_id` vào `localStorage` key `insights:dismissed:<release_id>` (chỉ id, không dữ liệu nhạy cảm).

### 3.2 `taste` — Gu đọc

1. **Forest plot** (bắt buộc): mỗi dòng = một giá trị chiều (`dimension_value`), chấm = `shrunk_mean_personal_rating`, whisker = `ci95_lower..ci95_upper`, đường dọc = `global_baseline_mean`. Màu theo hướng lift; độ đậm theo reliability. Selector `dimension_type` (tag / demographic / original_language / content_rating / publication_status). Sắp xếp: lift / n / tên.
2. **Toggle "Raw vs Shrunk"**: hiển thị chấm raw mờ + mũi tên co về baseline để giải thích shrinkage.
3. **Slider "Độ thận trọng thống kê" k ∈ [0, 30]** (mặc định 10): tính lại client-side `shrunk = (n·raw + k·μ)/(n + k)`; đánh dấu dòng **robust** nếu dấu lift không đổi trên toàn dải k ∈ [5, 25] (tính sẵn khi render, không cần backend).
4. **Quadrant "Yêu thích vs Sưu tầm"**: x = `library_share`, y = `shrunk_lift_vs_baseline`; đường chia x = median share, y = 0. Nhãn góc phần tư:
   - "Cốt lõi" (share cao, lift > 0), "Viên ngọc ẩn" (share thấp, lift > 0), "Sưu tầm thừa" (share cao, lift < 0), "Ít hợp" (share thấp, lift < 0).
5. **Drawer khi chọn tag**: thống kê, top 5 tag kết hợp (từ synergy), 10 manga backlog thuộc tag xếp theo `predicted_rating`, nút "Xem trong thư viện" → `/?selectedTags=<tag_id>&readStatuses=unread,plan_to_read`.

### 3.3 `synergy` — Kết hợp tag

1. **Ma trận heatmap** top-K tag (K = 20 desktop, 10 mobile) theo `tag_a_count`. Ô = chỉ số chọn bởi toggle: `smoothed_pmi` / `shrunk_rating_lift` / `synergy_excess_lift`. Ô không đạt `min_support_met` hiển thị gạch chéo (pattern, không chỉ màu). Ô là phần tử focusable, Enter mở drawer cặp.
2. **Scatter PMI × rating lift** có quadrant: "Combo vàng" (PMI > 0, lift > 0), "Hay gặp nhưng nhạt", "Hiếm nhưng hợp", "Tránh".
3. **Slider support tối thiểu** (5 → 50) và **rated_pair tối thiểu** (3 → 20).
4. **Drawer cặp**: support, confidence A→B / B→A, lift, PMI, rating cặp vs từng tag đơn (bar 3 cột), danh sách manga backlog chứa cả 2 tag, nút "Xem trong thư viện" `/?selectedTags=a,b&tagMode=all`.

### 3.4 `journey` — Hành trình & Backlog

1. **Completion theo độ dài series**: bar + Wilson CI cho `observed_completion_share`, chia `publication_status_cohort`; chú thích right-censoring.
2. **Cohort heatmap**: hàng = `cohort_month`, cột = `milestone_window_days` (30/90/180); ô chưa trưởng thành để trống có pattern; overlay `status_event_coverage_rate` (cột phụ).
3. **Phân bố tuổi backlog**: histogram `backlog_age_days` (bin 0–30, 31–90, 91–180, 181–365, 366–730, >730) tách theo `read_status` backlog; vạch median/p90.
4. **Backlog triage matrix**: scatter x = `backlog_age_days`, y = `predicted_rating`; vùng "Đọc ngay" (fit cao), "Cân nhắc bỏ" (cũ + fit thấp). Click điểm → drawer manga.

### 3.5 `creators` — Tác giả & Họa sĩ

1. Toggle `author` / `artist`.
2. **Dot plot + CI** cho creator `is_ranked_eligible`.
3. **Quadrant nhất quán**: x = `rating_stddev`, y = `shrunk_mean_rating - global` → "Yêu thích ổn định", "Thất thường", "Ổn định nhưng nhạt", "Không hợp".
4. **Drawer creator**: tác phẩm trong thư viện (từ `gld_manga_insight_profile` lọc `canonical_creator_ids_csv`), trạng thái đọc, điểm; nút "Trang tác giả" → `/author/<creator_id>/<creator_slug>`; hành động "Thêm các tác phẩm chưa đọc vào Đang đọc/Kế hoạch".
5. Empty state rõ ràng khi < 5 creator đủ điều kiện: "Cần chấm điểm thêm ≥ 3 tác phẩm cho mỗi tác giả để xếp hạng".

### 3.6 `consensus` — So với cộng đồng

1. **Scatter personal × external** (thang 0–10) với đường y = x và dải ±1; màu theo `provider_source`; kích thước theo `external_sample_count` (nếu có).
2. **Thẻ "Độ khắt khe"**: mean signed gap theo provider + CI (bootstrap không cần; dùng t-interval đơn giản tính sẵn trong feed).
3. **Bảng outlier** `abs_gap ≥ 2`, sắp xếp giảm dần, cột freshness.
4. Hành động: "Làm giàu tracker" cho manga đã chấm điểm nhưng chưa có điểm MAL/AniList.

### 3.7 `quality` — Review & Chất lượng dữ liệu

1. **Aspect × rating band**: small multiples hoặc grouped bar với Wilson CI; highlight tương phản band cao vs thấp (insight `ASPECT_BAND_CONTRAST`). Không có sentiment.
2. **Metadata health grid**: hàng = `field_name`, cột = `slice_group`, ô = `field_presence_rate` theo tier màu + nhãn %; click → drawer liệt kê manga thiếu field (từ `missing_key_fields_csv`).
3. **Độ phủ chấm điểm**: gauge `rated / total` + số manga completed chưa chấm.
4. **OCR coverage**: gauge `page_scan_coverage_rate`; khi `insufficient_data` chỉ hiển thị coverage + CTA tới Vision Scanner.

### 3.8 `actions` — Trung tâm hành động

Năm hàng đợi (tab con), mỗi hàng đợi là danh sách ảo hóa (`@tanstack/react-virtual` khi > 100 dòng):

| Queue | Điều kiện (từ `gld_manga_insight_profile`) | Thứ tự | Hành động hàng loạt / đơn lẻ | API |
|---|---|---|---|---|
| **Đọc gì tiếp** | `is_next_read_candidate` | `predicted_rating` desc | "Bắt đầu đọc" → `read_status=reading`; "Mở manga" | `PUT /api/manga/{id}` |
| **Chấm điểm bù** | `is_completed_unrated` | `added_at` desc | Rating inline (0–10, bước 0.5, shadcn `Slider` + input) | `PUT /api/manga/{id}` `{personal_rating}` |
| **Dọn backlog** | `is_stale_backlog` | `backlog_age_days` desc | "Tạm dừng" (`on_hold`) / "Bỏ" (`dropped`) / "Giữ" (dismiss) | `PUT /api/manga/{id}` |
| **Sửa metadata** | `needs_metadata_fix` | `missing_key_fields_count` desc | "Mở để sửa" (navigate `/manga/{id}`), chip các field thiếu | điều hướng |
| **Làm giàu tracker** | `needs_tracker_enrichment` | `personal_rating` desc | "Đồng bộ MAL/AniList" | `POST /api/manga/{id}/enrich-trackers` |

Mỗi dòng hiển thị **lý do** (explainability): tối đa 3 chip từ `fit_reason_{1..3}` (vd. "+0.6 · Romance", "+0.9 · Tác giả X").

**Panel "Tùy chỉnh trọng số gợi ý"** (what-if): 3 slider `w_tag`, `w_demographic`, `w_creator` ∈ [0, 2] (mặc định 1, 0.5, 1). Client tính lại `predicted = μ + Σ wᵢ·componentᵢ / Σ wᵢ·[componentᵢ ≠ null]` và xếp hạng lại; nút "Khôi phục mặc định". Không lưu server.

**Quy tắc an toàn cho thao tác ghi**:
1. Trước khi ghi, gọi `GET /api/manga/{id}` để **xác nhận trạng thái live** (snapshot có thể cũ). Nếu trạng thái live đã khác snapshot (vd. đã `completed`), hiển thị "Đã thay đổi kể từ snapshot" và bỏ qua.
2. Hành động hàng loạt: tối đa 50 mục/lần, chạy tuần tự với concurrency 3, có tiến trình và tóm tắt kết quả; xác nhận bằng shadcn `AlertDialog` (cấm `window.confirm`).
3. Thành công → toast `sonner`, dòng chuyển trạng thái "Đã xử lý — sẽ phản ánh sau lần chạy pipeline tới"; lưu `manga_id` vào `localStorage` `insights:done:<release_id>` để ẩn khỏi queue trong cùng release.
4. Lỗi → giữ dòng, hiển thị lỗi + Retry.
5. Không có hoàn tác tự động trong v1; toast hiển thị trạng thái cũ để người dùng tự sửa.

### 3.9 `explorer` — OLAP Explorer

- Di chuyển nguyên `MedallionOlapLabTab` (đổi tên thành `OlapExplorer`), giữ 9 preset.
- Đọc `preset` từ URL (`?view=explorer&preset=tag-synergy`), cập nhật URL khi đổi preset.
- Hỗ trợ focus filter: `&focusCol=<col>&focusVal=<value>`; chỉ chấp nhận `focusCol` thuộc whitelist `focusColumns` của preset; filter được **nối thêm** vào `defaultConfig.filter`.
- Thêm "Xuất CSV" (Perspective `view.to_csv()` → tải file) và "Lưu cấu hình" (localStorage `insights:explorer-config:<preset_id>`, chỉ lưu config viewer).
- Sửa bug B1, B2, B3 (xem audit).

## 4. Catalog insight v1 (sinh trong `gld_insight_feed`)

Ngưỡng mặc định; agent dữ liệu đặt chúng làm dbt `vars` để tinh chỉnh. Ký hiệu: μ = baseline toàn thư viện, n = mẫu có điểm.

| `insight_type` | Family | Điều kiện phát sinh | Template headline (VI) | `action_type` |
|---|---|---|---|---|
| `TASTE_STRONG_POSITIVE` | taste | `cohort_scope='all_library'`, `rated_manga_count ≥ 10`, `shrunk_lift ≥ +0.5`, `passes_fdr` | "Bạn chấm **{subject}** cao hơn trung bình **+{effect}** điểm (n={n})" | `open_library_filter` (backlog thuộc tag) |
| `TASTE_STRONG_NEGATIVE` | taste | như trên, `shrunk_lift ≤ −0.5` | "**{subject}** thường bị bạn chấm thấp hơn **{effect}** điểm" | `none` |
| `TASTE_HIDDEN_GEM` | taste | `library_share ≤ 0.03`, `rated ≥ 5`, `shrunk_lift ≥ +0.5` | "**{subject}** ít có trong thư viện nhưng bạn rất thích — đáng khám phá thêm" | `open_library_filter` |
| `TASTE_OVERCOLLECTED` | taste | `library_share ≥ 0.10`, `rated ≥ 10`, `shrunk_lift ≤ −0.2` | "Bạn sưu tầm nhiều **{subject}** ({share}%) nhưng chấm dưới trung bình" | `triage_backlog` |
| `SYNERGY_COMBO` | synergy | `min_support_met`, `rated_pair_count ≥ 5`, `smoothed_pmi > 0.3`, `synergy_excess_lift ≥ 0.2`, reliability ≥ medium | "Combo **{a} × {b}** được chấm cao hơn từng tag riêng lẻ **+{excess}**" | `open_library_filter` (cả 2 tag) |
| `COMPLETION_LENGTH_FRICTION` | journey | Bucket có `completion_ci95_upper` < `completion_ci95_lower` của bucket ngắn nhất (cùng cohort xuất bản, `demographic_scope='all'`) | "Series **{bucket}** được hoàn thành {x}% so với {y}% ở series ngắn" | `none` |
| `BACKLOG_AGING` | journey | median tuổi backlog > 180 ngày hoặc p90 > 730 | "Một nửa backlog đã nằm chờ hơn **{median} ngày**" | `triage_backlog` |
| `CREATOR_RELIABLE_FAVORITE` | creator | `is_ranked_eligible`, `shrunk_mean − μ ≥ 0.7`, `rating_stddev ≤ 1.0` | "**{creator}** ({role}) ổn định ở mức {mean}/10 qua {n} tác phẩm" | `open_creator` |
| `CREATOR_HIT_OR_MISS` | creator | `is_ranked_eligible`, `rating_stddev ≥ 2.0` | "Tác phẩm của **{creator}** rất thất thường với bạn (σ={sd})" | `open_creator` |
| `CONSENSUS_BIAS` | consensus | theo `provider_source` aggregate, n ≥ 10, |mean signed gap| ≥ 0.5 | "Bạn **{khắt khe hơn / dễ dãi hơn}** {provider} trung bình **{gap}** điểm (n={n})" | `none` |
| `CONSENSUS_OUTLIERS` | consensus | số manga `abs_gap ≥ 2.5` ≥ 3 | "{count} manga bạn đánh giá lệch mạnh so với cộng đồng" | `open_view` (consensus) |
| `ASPECT_BAND_CONTRAST` | reviews | aspect có Wilson CI band `high` và `low` không chồng lấn, chênh ≥ 15 điểm % | "Review điểm cao nhắc tới **{aspect}** nhiều hơn {diff} điểm % so với review điểm thấp" | `none` |
| `DATA_RATING_COVERAGE` | data_quality | số `is_completed_unrated` ≥ 10 | "{count} manga đã hoàn thành chưa có điểm — chấm bù để insight chính xác hơn" | `rate_completed` |
| `DATA_METADATA_GAP` | data_quality | field chính có `field_presence_rate < 0.6` ở `all_mangas` | "Trường **{field}** chỉ có ở {rate}% manga" | `fix_metadata` |
| `DATA_TRACKER_GAP` | data_quality | số `needs_tracker_enrichment` ≥ 10 | "{count} manga đã chấm chưa có điểm MAL/AniList để so sánh" | `enrich_trackers` |
| `OCR_COVERAGE_LOW` | ocr | coverage < 5% | "OCR mới phủ {rate}% trang — Lexical Atlas chưa đủ dữ liệu" | `scan_ocr` (link Vision Scanner) |

**`priority_score`** (0–100) = `100 × clamp(|effect_size_norm|, 0, 1) × w_rel × log10(1 + n)/log10(1 + n_ref) × w_action`, với `w_rel` = {high: 1, medium: 0.75, low: 0.4}, `w_action` = 1.2 nếu `action_type ≠ none` và `action_target_count > 0`, ngược lại 1; `n_ref` = 100. `effect_size_norm` chuẩn hóa theo family (rating lift /2, share diff /0.5, PMI /2, count-based dùng `min(1, count/50)`). Insight `data_quality` có trần 70 để không lấn át insight gu đọc.

## 5. Tương tác dùng chung

| Tương tác | Mô tả |
|---|---|
| Cross-filter qua URL | Chọn tag/creator ở bất kỳ chart nào → set `focus` → drawer mở; quay lại (Back) đóng drawer |
| Drill-through | Library (URL filter), `/manga/:id`, `/author/:id/:slug`, Explorer (preset + focus) |
| What-if | Slider k (shrinkage), slider support (synergy), slider trọng số gợi ý (actions) |
| Explain | Nút ⓘ trên mỗi metric mở `MetricExplainer` (Popover): công thức, mẫu số, caveat — nội dung lấy từ registry `metricDefinitions.ts` đồng bộ với [08-METRICS-DICTIONARY.md](../analytics-medallion/08-METRICS-DICTIONARY.md) |
| Xem dạng bảng | Mọi chart có toggle "Biểu đồ / Bảng" (a11y + kiểm chứng số) |
| Xuất | Action queue → CSV; insight → Markdown (clipboard) |

## 6. Trạng thái bắt buộc (mỗi view và mỗi chart)

| Trạng thái | Hành vi |
|---|---|
| Loading | Skeleton đúng hình dạng chart (không spinner `animate-spin`) |
| Normal | Như đặc tả |
| Empty | Thông điệp nêu **lý do** (vd. "Không có tag nào đạt n ≥ 10 ở mức tin cậy đã chọn") + CTA (hạ ngưỡng / chấm điểm thêm / chạy pipeline) |
| Error | Thông báo + nút Retry; lỗi 404 manifest → hướng dẫn chạy pipeline |
| Stale/Legacy release | Banner (mục 2) |

## 7. Ngoài phạm vi v1

- Chạy pipeline từ UI; lịch tự động.
- Mô hình ML gợi ý (v1 là mô hình cộng tính giải thích được + backtest).
- Sentiment review; mọi suy diễn tâm lý.
- Phân tích phiên đọc/thời gian đọc (không có telemetry).
- Network graph tag (thay bằng ma trận heatmap).
