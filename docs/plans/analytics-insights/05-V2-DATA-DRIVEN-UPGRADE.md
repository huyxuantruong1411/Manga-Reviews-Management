# v2 Data-Driven Metadata Intelligence & Smart Actions Hub

> **Trạng thái**: Approved v2.0 · 2026-12-23 · Đã duyệt áp dụng toàn bộ sau EDA trên snapshot thật `2026-11-28` (`rel-20261128-101719-8ae1`).
> **Phạm vi**: Chỉ sử dụng dữ liệu đã có trong Bronze (không chạm MongoDB, không thêm collection `manga_sources`/`cover_arts`). Tuyệt đối không export URL thô, review prose, description, hay media URL sang Gold/Arrow.

## 1. Bối cảnh & phát hiện từ EDA dữ liệu thật

Phân tích read-only trên **2,864 manga** (574 đã chấm điểm = **20.0%**, snapshot `2026-11-28`) cho thấy bản v1.1 đang bỏ sót lượng lớn tín hiệu metadata giàu thông tin và tạo nhiễu trong các hàng đợi hành động:

### 1.1 Tín hiệu metadata bị bỏ sót trong v1.1

| Tín hiệu | Độ phủ thật | Phát hiện chính |
|---|---|---|
| `links[]` | **21,796 links** trên **2,845/2,864** manga (99.3%) | Gồm 13 loại nền tảng (`MangaDex` 2,845, `MangaUpdates` 2,708, `AniList` 2,635, `MyAnimeList` 2,602, `Anime-Planet` 2,410, `Kitsu` 2,306, `Official Raw` 1,866, `BookWalker` 1,225, `Amazon` 966, `eBookJapan` 843, `Official English` 722, `CDJapan` 440, `NovelUpdates` 228). Số link tương quan thuận với điểm cá nhân (`r = +0.286`: `0–3` link TB **6.66**, `10+` link TB **8.28**). Có `Official English` TB **8.30** vs không có **7.43**; `BookWalker`/`Amazon` TB **8.16**; `eBookJapan` TB **8.21**. |
| `alt_titles[]` | **10,978** mục, phủ **99.1%** | Số tên thay thế tương quan `r = +0.263` (`0–1` TB **7.05** vs `7+` TB **8.19**). Chỉ lưu số lượng (`alt_title_count`), không export chuỗi tên. |
| `description` | phủ **97.6%** | Độ dài mô tả tương quan `r = +0.266`. Chỉ lưu `description_char_count`, không export nội dung. |
| Format tags (`Oneshot`, `Award Winning`, ...) | 12 format tags | **`Oneshot`** (253 bộ): **96.8%** đã đọc xong, điểm TB **6.49** — biến gây nhiễu cấu trúc lớn nhất khi phân tích độ dài. **`Award Winning`** (178 bộ): điểm TB **8.75**, **84 bộ** đã end nhưng chưa đọc. |
| Độ dài *đã tách Oneshot* (series `completed`) | 1,726 series | `1–15` (427, đọc xong 63.9%, TB **7.60**), `16–50` (664, 25.5%, TB **7.82**), `51–150` (465, 11.6%, TB **8.49**), `151+` (170, 7.1%, TB **9.79**, `n = 12`). |
| Động học hành vi (`audit_logs` & `reviews`) | 621 `update_rating`, 481 manga có review | 578 chấm lần đầu, **22 nâng điểm** (TB +0.50), **20 hạ điểm** (TB -0.73). **68 manga đa review** có TB **1,845 từ** (điểm TB 7.93) vs **413 manga 1 review** TB **218 từ** (7.73). |

### 1.2 Điểm yếu thực tế của v1.1

| Hạng mục v1.1 | Vấn đề đo được trên snapshot thật | Khắc phục ở v2 |
|---|---|---|
| `gld_fit_backtest` (`full_model`) | `ρ = 0.368`, `MAE = 1.054` vs baseline `1.102` (**+4.4%**). Thành phần `demographic_only` có `ρ = -0.239` (kéo tụt mô hình). | Chuyển sang **mô hình 5 thành phần Exact LOO cộng tính có giảm chấn** (bỏ `demographic` và era): `genre_theme=1.4`, `format=0.6`, `length=0.9`, `prominence=0.7`, `creator=1.0`. Kết quả kiểm chứng EDA: **ρ ≈ +0.470**, **r ≈ +0.498**, **MAE ≈ 0.944 (+14.4%, gấp 3.3× v1.1)**, Top 20% đạt ≥8.0: **77.2%**, ≥8.5: **58.8%** (nền 30.0%). |
| `next_read` queue | 2,063 bộ — trộn **769 bộ `ongoing`** (chỉ 0.9% hoàn thành, 4 bộ đã chấm). | Mặc định chỉ hiển thị bộ đã `completed` publication (có toggle `Gồm đang xuất bản`, tắt mặc định) + tách sub-lens theo độ tin cậy/ROI. |
| `metadata_fix` queue | 1,384 bộ — **~75% dương tính giả** vì `published_start_date` null 98% và `ongoing` thiếu chapters. | Định nghĩa **`is_real_metadata_gap`** chỉ gồm lỗi thực chất: `completed` thiếu chapters (247), `year` thiếu/không hợp lệ như `"N/A"` (172), hoặc entry thủ công thiếu `mangadex_id` (19) → **~356 bộ**. |
| `stale_backlog` queue | 1,215 bộ — gán cờ cả đợt bulk import tháng 5–6/2026 (2,622 bộ). | Tái định nghĩa cảnh báo hành động dựa trên bất thường trạng thái, đã tải chưa đọc, hoặc backlog lệch gu (predicted ≤ 6.8). |
| Top 3 `gld_insight_feed` | Bị độc chiếm bởi 3 dòng `COMPLETION_LENGTH_FRICTION` cùng điểm 100/100. | Bổ sung `selectDiverseTopInsights(rows, 3)` ở Overview và tái cân bằng trọng số `priority_score` trong `gld_insight_feed`. |

## 2. Thiết kế tầng dữ liệu (Silver & Gold v2)

### 2.1 Hai Silver model mới

1. **`slv_manga_links`** (grain: `manga_id × link_title`, khử trùng lặp):
   - Unnest `$.links` từ `brz_mangas` (snapshot mới nhất của manga đang active).
   - **Chỉ** giữ `link_title` và `link_domain` (trích bằng `regexp_extract`), **không bao giờ** lưu `url` đầy đủ.
2. **`slv_manga_metadata_rich`** (grain: `manga_id`):
   - Cờ link theo nền tảng: `has_mangadex_link`, `has_mal_link`, `has_anilist_link`, `has_mangaupdates_link`, `has_kitsu_link`, `has_official_english`, `has_official_raw`, `has_commercial_jp` (`BookWalker`/`Amazon`/`eBookJapan`/`CDJapan`), `has_novel_updates`, `link_count`, `distinct_link_domain_count`, `prominence_links_bucket`.
   - Thống kê mô tả (chỉ số đếm, không prose): `alt_title_count`, `prominence_alts_bucket`, `description_char_count`.
   - Cờ format tag: `is_oneshot`, `is_award_winning`, `is_adaptation`, `is_anthology`, `is_full_color`, `is_web_comic`, `is_long_strip`.
   - `length_tier_non_oneshot` (`oneshot`, `01_1_to_15`, `02_16_to_50`, `03_51_to_150`, `04_151_plus`, `missing_or_ongoing`).
   - Dữ liệu inventory & review: `downloaded_chapters`, `downloaded_pages`, `review_count`, `has_finalized_review`, `has_draft_review`, `review_total_words`.

### 2.2 Gold mart thứ 13: `gld_ecosystem_and_format_profile`

Bảng hợp nhất đa diện (`facet_type` × `facet_key`) phục vụ view `/insights?view=ecosystem` và preset OLAP thứ 10 (`ecosystem-format`):

| `facet_type` | Ý nghĩa |
|---|---|
| `length_oneshot_separated` | Hiệu ứng độ dài khi tách riêng `Oneshot` và các bucket series `completed`. |
| `platform_link` | Thống kê độ phủ, tỷ lệ hoàn thành và điểm TB theo từng `link_title` (không có URL thô). |
| `prominence_links_bucket` | Phân tầng theo số lượng link (`0–3`, `4–6`, `7–9`, `10+`). |
| `prominence_alts_bucket` | Phân tầng theo số lượng tên thay thế (`0–1`, `2–3`, `4–6`, `7+`). |
| `format_tag` | Thống kê cho từng tag thuộc `group = 'format'`. |
| `taste_archetype` | 8 cụm archetype gu đọc xác định (ví dụ: `Award Winning`, `Long Completed Epic`, `Official English Licensed`, `Commercial JP Licensed`, `Oneshot Short`, `Adaptation`, `Indie/Low-Link`, `Standard Catalog`). |
| `behavioral_dynamics` | Động học chấm điểm (`rating_upgraded`, `rating_downgraded`, `rating_initial_only`) và độ sâu review (`single_review`, `multi_review`). |

### 2.3 Mở rộng các Gold mart hiện có (additive, giữ nguyên cột v1.1)

- **`gld_series_completion_friction`**: thêm `rated_count`, `avg_personal_rating`, `oneshot_count`, `non_oneshot_completed_share`.
- **`gld_manga_insight_profile`**:
  - Giữ toàn bộ cột v1.1 để tương thích ngược.
  - Thêm 5 thành phần Exact LOO v2: `genre_theme_component`, `genre_theme_component_n`, `format_component`, `length_component`, `prominence_component` (tái dùng `creator_component` v1.1), cùng `model_version_tag` (`v2_5comp`).
  - `predicted_rating` v2 dùng tổ hợp cộng tính có giảm chấn (weighted sum / damped factor) trên 5 thành phần, **loại bỏ `demographic_component`**.
  - `fit_reason_1..3` lấy từ cả 5 loại (`genre_theme`, `format`, `length`, `prominence`, `creator`).
  - Thêm trường metadata giàu & cờ hành động v2: `link_count`, `alt_title_count`, `description_char_count`, `has_mangadex_id`, `has_mal_link`, `has_anilist_link`, `has_official_english`, `has_commercial_jp`, `is_oneshot`, `is_award_winning`, `is_adaptation`, `is_anthology`, `length_tier_non_oneshot`, `downloaded_chapters`, `downloaded_pages`, `review_count`, `has_finalized_review`, `has_draft_review`, `review_total_words`, `is_fav_creator_work`.
  - **15 cờ hành động v2**: `is_fav_creator_unread_completed`, `is_award_winning_unread_completed`, `is_plan_to_read_ready_completed`, `is_reviewed_unrated`, `is_completed_series_unrated`, `is_completed_oneshot_unrated`, `is_high_rated_no_review`, `is_favorite_draft_review`, `is_on_hold_pub_completed`, `is_read_completed_pub_ongoing`, `is_downloaded_unread`, `is_backlog_low_fit`, `is_real_metadata_gap`, `real_metadata_gap_reasons_csv`, `is_enrichable_rated`, `is_enrichable_high_fit_backlog`.
  - Cập nhật ngữ nghĩa các cờ cũ: `needs_metadata_fix = is_real_metadata_gap`, `needs_tracker_enrichment = is_enrichable_rated or has_stale_tracker`, `is_next_read_candidate` mặc định ưu tiên publication `completed`.
- **`gld_fit_backtest`**: mở rộng từ 5 → **7** `model_variant`: `full_model`, `genre_theme_only`, `format_only`, `length_only`, `prominence_only`, `creator_only`, `baseline_mean`.
- **`gld_insight_feed`**: mở rộng từ 16 → **22** `insight_type` (thêm `EFFORT_QUALITY_PARADOX`, `PROMINENCE_QUALITY_SIGNAL`, `FAV_CREATOR_UNREAD_GEMS`, `REVIEWED_UNRATED_QUICKWIN`, `STATUS_ANOMALY_ALERT`, `OVERCOLLECTED_ARCHETYPE`); sửa `DATA_METADATA_GAP` chỉ báo lỗi thực chất; tái cân bằng điểm `COMPLETION_LENGTH_FRICTION`/`BACKLOG_AGING`.

## 3. Frontend: View `Ecosystem` & Smart Actions Hub 5 nhiệm vụ

### 3.1 View mới `/insights?view=ecosystem`
- **Effort–Quality Paradox** (dual-axis `ComposedChart`): tỷ lệ hoàn thành giảm theo độ dài nhưng điểm cá nhân tăng mạnh khi đã tách riêng `Oneshot`.
- **8 Taste Archetypes**: so sánh quy mô thư viện, điểm TB, tỷ lệ hoàn thành.
- **Platform & Link Ecosystem**: biểu đồ cột/bảng theo 13 nền tảng (chỉ tên nền tảng + chỉ số tổng hợp).
- **Behavioral Dynamics**: thẻ & biểu đồ biến động nâng/hạ điểm và độ sâu single vs multi-review.
- Mọi widget đều có `ChartTableToggle`, tuân thủ tuyệt đối Design System (0 `style={{...}}`, 0 raw controls/hex).

### 3.2 Overview v2
- Top 3 insight dùng `selectDiverseTopInsights(rows, 3)` để tránh độc chiếm 1 `insight_type`.
- Khối kiểm chứng mô hình (ablation) hiển thị đủ 7 dòng từ `gld_fit_backtest` v2.
- 4 hero StatCards hướng tới ROI cao nhất (Tác giả ruột chưa đọc, Đã review quên chấm, Độ chính xác Taste-Fit v2, Lỗi metadata thực chất).

### 3.3 Smart Actions Hub v2 (`/insights?view=actions`) — 5 mission tabs
1. **Khám phá đọc tiếp**: sub-lens *Tác giả ruột*, *Đạt giải thưởng*, *Plan-to-Read đã END*, *Top Taste-Fit v2* + chip lọc độ dài + toggle `Gồm đang xuất bản` (tắt mặc định) + **5 slider What-If** (đều có `aria-label`).
2. **Chấm điểm & Review**: *Đã review quên chấm*, *Series chưa chấm*, *Oneshot chưa chấm*, *Tâm đắc ≥8.5 thiếu review/nháp*.
3. **Dọn dẹp & Bất thường**: *Tạm dừng đã END*, *Hoàn thành nhưng ongoing*, *Đã tải chưa đọc*, *Backlog lệch gu ≤ 6.8*.
4. **Sửa Metadata thực chất**: lọc theo nguyên nhân thật (`missing_chapters_completed`, `invalid_or_missing_year`, `manual_no_mangadex_id`) + nút 1-click **Đồng bộ MangaDex** (`POST /api/manga/{id}/sync` khi `has_mangadex_id`) + Mở để sửa.
5. **Làm giàu Tracker**: 2 tầng ROI (đã chấm chưa có điểm ngoài / high-fit backlog), chỉ hiện hàng có link MAL hoặc AniList.

## 4. Ràng buộc bảo mật & tiêu chí nghiệm thu

- Bổ sung `url` / raw `links` / `alt_titles` / `description` vào danh sách cấm export tại `export_arrow.py`.
- Đạt **13/13** Arrow marts, `metric_definition_version = "2.0.0"`, `PIPELINE_VERSION = "2.0.0"`.
- Tiêu chí chặn trên snapshot thật: `full_model` `spearman_rho >= 0.42` và `mae_improvement_pct >= 0.10`.
- Đạt đủ local CI gate: `validate_contract`, `pytest analytics/tests`, `ruff`, `check_python.py`, `pytest backend/tests/test_analytics_lab.py backend/tests/test_ui_debt_guard.py`, `check_docs.py`, `generate_api_routes.py --check`, `biome check`, `tsc -b`, `vite build`, `check_ui_debt.py`, Playwright Desktop & Mobile (kèm axe-core WCAG AA).
