# 02 — Data Marts Spec: Gold Layer v1.1 & Statistical Contracts

> **Phạm vi**: Nâng cấp dbt-duckdb Gold layer (`analytics/dbt_project/`), `analytics/schema_contract.yml`, và `analytics/scripts/export_arrow.py` để phục vụ **Insight Studio**.
> **Tương thích**: Mọi thay đổi trên 9 mart cũ đều là **additive** (chỉ thêm cột). Không đổi tên hoặc xóa cột hiện có.

---

## 1. Chiến lược phiên bản & tương thích ngược

| Trường | v1.0 (hiện tại) | v1.1 (mục tiêu) | Ghi chú |
|---|---:|---:|---|
| `PIPELINE_VERSION` | `1.0.0` | `1.1.0` | Trong [export_arrow.py](../../../analytics/scripts/export_arrow.py) |
| `metric_definition_version` | `1.0.0` | `1.1.0` | Trong [dbt_project.yml](../../../analytics/dbt_project/dbt_project.yml) và manifest |
| `min_ui_version` | `1.0.0` | `1.0.0` | Giữ `1.0.0` để không làm vỡ UI cũ; UI mới dùng **capability detection** kiểm tra từng mart trong `manifest.datasets` |
| Số Gold mart xuất bản | `9` | `12` | 9 mart cũ (4 mở rộng, 5 giữ nguyên) + 3 mart mới |

### Cập nhật bắt buộc khi mở rộng

1. [schema_contract.yml](../../../analytics/schema_contract.yml): thêm 3 khóa vào `marts_enabled`:
   - `gld_manga_insight_profile: true`
   - `gld_fit_backtest: true`
   - `gld_insight_feed: true`
2. [export_arrow.py](../../../analytics/scripts/export_arrow.py):
   - Khai báo `GOLD_MART_META` cho 3 mart mới (`grain`, `description`, `max_rows`, `max_bytes`).
   - Mở rộng `BANNED_SENSITIVE_COLUMNS` bổ sung: `description`, `cover_url`, `image_url`, `review_title`, `alt_titles`.
   - Đảm bảo 100% cột xuất ra là scalar phẳng (`date32[day]`, `timestamp[us, tz=UTC]`, `int64`, `float64`, `bool`, `string`).
3. [test_phase5_e2e_synthetic.py](../../../analytics/tests/test_phase5_e2e_synthetic.py): cập nhật assertion `datasets_published == 12` (thay cho `9`).

---

## 2. Cấu hình `dbt` vars & Macros thống kê mới

### 2.1 Vars thêm vào [dbt_project.yml](../../../analytics/dbt_project/dbt_project.yml)

```yaml
vars:
  # ... giữ nguyên vars hiện có ...
  metric_definition_version: "1.1.0"

  # Insight & statistical thresholds (v1.1)
  fdr_alpha: 0.10
  taste_min_n: 10
  taste_lift_threshold: 0.5
  hidden_gem_max_share: 0.03
  overcollected_min_share: 0.10
  synergy_excess_threshold: 0.2
  stale_backlog_days: 180
  fit_prior_tag_k: 10
  fit_prior_demo_k: 10
  fit_prior_creator_k: 5
  fit_w_tag: 1.0
  fit_w_demo: 0.5
  fit_w_creator: 1.0
  max_insights_per_type: 10
```

### 2.2 Macros thêm vào [stats_helpers.sql](../../../analytics/dbt_project/macros/stats_helpers.sql)

> [!WARNING]
> **DuckDB 1.4.5 KHÔNG có hàm `erfc` hoặc `erf`.** Đã kiểm chứng trực tiếp trên môi trường `analytics`. Phải cài macro `two_sided_normal_p` bằng xấp xỉ hữu tỉ **Abramowitz & Stegun 7.1.26** (sai số tuyệt đối `< 1.5e-7`, đã đối chiếu live tại `z = 0, 1, 1.96, 2.576, 3.291`).

```sql
{% macro two_sided_normal_p(z_expr) -%}
case
    when {{ z_expr }} is null then null
    else (
        least(1.0, greatest(0.0,
            2.0 * (1.0 / sqrt(2.0 * pi())) * exp(-0.5 * ({{ z_expr }}) * ({{ z_expr }}))
            * (1.0 / (1.0 + 0.2316419 * abs({{ z_expr }})))
            * (
                0.319381530
                + (1.0 / (1.0 + 0.2316419 * abs({{ z_expr }}))) * (
                    -0.356563782
                    + (1.0 / (1.0 + 0.2316419 * abs({{ z_expr }}))) * (
                        1.781477937
                        + (1.0 / (1.0 + 0.2316419 * abs({{ z_expr }}))) * (
                            -1.821255978
                            + (1.0 / (1.0 + 0.2316419 * abs({{ z_expr }}))) * 1.330274429
                        )
                    )
                )
            )
        ))
    )
end
{%- endmacro %}
```

> Lưu ý triển khai: nên tính `k = 1.0 / (1.0 + 0.2316419 * abs(z))` trong một CTE trung gian rồi gọi macro/biểu thức đa thức để SQL dễ đọc và tránh lặp phép chia.

**Benjamini–Hochberg FDR `q`-value (`benjamini_hochberg_q`)**:

Thực hiện bằng 2 bước CTE (chỉ xếp hạng trên tập `p_col is not null`):

1. Bước xếp hạng:
   ```sql
   case when p_value is not null then
       row_number() over (partition by <partition_cols>, (p_value is not null) order by p_value asc, mart_row_key asc)
   end as bh_rank,
   count(p_value) over (partition by <partition_cols>) as bh_m
   ```
2. Bước đơn điệu ngược (enforce monotonicity từ lớn xuống nhỏ):
   ```sql
   case when p_value is not null then
       least(1.0, min(p_value * bh_m::double / bh_rank::double) over (
           partition by <partition_cols>, (p_value is not null)
           order by bh_rank desc
           rows between unbounded preceding and current row
       ))
   end as fdr_q_value
   ```

**Spearman rank correlation có xử lý đồng hạng (ties)** dùng `corr()` native của DuckDB:

```sql
avg_rank(x) = 0.5 * (
    rank() over (order by x)
    + count(*) over (order by x range between unbounded preceding and current row)
)
spearman_rho = corr(avg_rank(actual), avg_rank(predicted))
```

---

## 3. Thay đổi cộng thêm trên 4 Gold mart hiện có

5 mart **giữ nguyên schema**: `gld_series_completion_friction`, `gld_review_aspect_profile`, `gld_metadata_health`, `gld_external_consensus_gap`, `gld_ocr_lexical_atlas`.

### 3.1 [gld_taste_calibration.sql](../../../analytics/dbt_project/models/gold/gld_taste_calibration.sql)

| Cột mới | Kiểu Arrow | Nullable | Định nghĩa |
|---|---|---|---|
| `dimension_entity_id` | `string` | Không | `tb.tag_id` khi `dimension_type = 'tag'`; ngược lại bằng `dimension_value`. Dùng cho deep-link Library `/?selectedTags=<tag_id>` |
| `library_share` | `float64` | Có | `total_manga_count / cohort_total_manga_count` (trong cùng `cohort_scope`) |
| `z_score` | `float64` | Có | `(raw_mean_personal_rating - global_baseline_mean) / (rating_stddev / sqrt(rated_manga_count))`; `NULL` khi `rated_manga_count < 3` hoặc `rating_stddev is null` hoặc `rating_stddev <= 0` |
| `p_value` | `float64` | Có | `two_sided_normal_p(z_score)` |
| `fdr_q_value` | `float64` | Có | BH `q`-value phân vùng theo `(cohort_scope, dimension_type)` |
| `passes_fdr` | `bool` | Không | `coalesce(fdr_q_value <= var('fdr_alpha'), false)` |
| `is_k_robust` | `bool` | Không | `rated_manga_count >= 5` và dấu `(shrunk_k5 - global_mean)` trùng dấu `(shrunk_k25 - global_mean)` (khác 0) |

### 3.2 [gld_tag_synergy.sql](../../../analytics/dbt_project/models/gold/gld_tag_synergy.sql)

Join `gld_taste_calibration` (`cohort_scope = 'all_library'`, `dimension_type = 'tag'`) theo `dimension_entity_id` để lấy `tag_a_shrunk_lift` và `tag_b_shrunk_lift`.

| Cột mới | Kiểu Arrow | Nullable | Định nghĩa |
|---|---|---|---|
| `tag_a_shrunk_lift` | `float64` | Có | `shrunk_lift_vs_baseline` của tag A |
| `tag_b_shrunk_lift` | `float64` | Có | `shrunk_lift_vs_baseline` của tag B |
| `synergy_excess_lift` | `float64` | Có | `shrunk_rating_lift - greatest(tag_a_shrunk_lift, tag_b_shrunk_lift)` — mức cặp vượt trội hơn tag đơn mạnh nhất trong cặp |
| `pair_z_score` | `float64` | Có | `(pair_raw_mean_rating - global_rated_mean) / (pair_rating_stddev / sqrt(rated_pair_count))`; `NULL` khi `rated_pair_count < 3` hoặc `not min_support_met` hoặc `stddev <= 0` |
| `pair_p_value` | `float64` | Có | `two_sided_normal_p(pair_z_score)` |
| `pair_fdr_q_value` | `float64` | Có | BH `q`-value trên tập các cặp có `min_support_met = true` và `pair_p_value is not null` |
| `passes_fdr` | `bool` | Không | `coalesce(pair_fdr_q_value <= var('fdr_alpha'), false)` |

### 3.3 [gld_creator_consistency.sql](../../../analytics/dbt_project/models/gold/gld_creator_consistency.sql)

Nguồn `creator_slug` lấy từ [slv_manga_creator_bridge.sql](../../../analytics/dbt_project/models/silver/slv_manga_creator_bridge.sql) (đóng Gap G6).

| Cột mới | Kiểu Arrow | Nullable | Định nghĩa |
|---|---|---|---|
| `creator_slug` | `string` | Có | `max(b.creator_slug)` — dùng dựng route `/author/<creator_id>/<creator_slug>` |
| `shrunk_lift_vs_baseline` | `float64` | Có | `shrunk_mean_rating - global_baseline_mean` |
| `unrated_work_count` | `int64` | Không | `distinct_manga_count - rated_work_count` |
| `backlog_work_count` | `int64` | Không | `count(distinct b.manga_id) filter (where m.read_status in ('unread', 'plan_to_read'))` |

### 3.4 [gld_backlog_velocity.sql](../../../analytics/dbt_project/models/gold/gld_backlog_velocity.sql)

| Cột mới | Kiểu Arrow | Nullable | Định nghĩa |
|---|---|---|---|
| `backlog_active_count` | `int64` | Không | `current_unread_count + current_plan_to_read_count` |
| `median_active_backlog_age_days` | `float64` | Có | `median(days_since_added) filter (where read_status in ('unread', 'plan_to_read'))` |
| `p90_active_backlog_age_days` | `float64` | Có | `quantile_cont(days_since_added, 0.90) filter (where read_status in ('unread', 'plan_to_read'))` |

---

## 4. Đặc tả 3 Gold mart mới

### 4.1 Mart 10 — `gld_manga_insight_profile`

- **Grain**: `manga_id` (1 dòng / manga active trong `slv_manga_current`).
- **Budget**: `max_rows: 25000`, `max_bytes: 15_000_000`.
- **Quyền riêng tư**: chỉ ID, tiêu đề, metadata scalar, điểm thành phần taste-fit, 3 lý do ngắn và cờ hành động. Không description, không prose review, không URL ảnh/cover.

#### Công thức Exact Leave-One-Out (LOO) chống rò rỉ dữ liệu

Ký hiệu trên tập manga có điểm `personal_rating is not null`:
- Toàn cục: $(N_g, S_g)$. Với manga $m$: nếu đã chấm $r_m$ thì $N_{g,(-m)} = N_g - 1,\; S_{g,(-m)} = S_g - r_m$, $\mu_{(-m)} = S_{g,(-m)} / N_{g,(-m)}$; nếu chưa chấm thì dùng $(N_g, S_g)$.
- Với mỗi nhóm $j$ (tag $t$, demographic $d$, creator canonical `identity_confidence = 'high'` $c$): đặt $(n_j, s_j)$ là số manga đã chấm và tổng điểm trong nhóm $j$. Khi chấm cho manga $m$:
  - $n_{j,(-m)} = n_j - \mathbb{I}(r_m \text{ not null})$
  - $s_{j,(-m)} = s_j - \text{coalesce}(r_m, 0)$
  - $\text{lift}_{j,(-m)} = \frac{s_{j,(-m)} + k_j \cdot \mu_{(-m)}}{n_{j,(-m)} + k_j} - \mu_{(-m)}$
- Ngưỡng đóng góp tối thiểu (nếu dưới ngưỡng thì bỏ qua nhóm đó):
  - Tag: $n_{t,(-m)} \ge 3$, prior $k_{\text{tag}} = 10$.
  - Demographic: $n_{d,(-m)} \ge 5$, prior $k_{\text{demo}} = 10$.
  - Creator (`identity_confidence = 'high'`): $n_{c,(-m)} \ge 2$, prior $k_{\text{creator}} = 5$.
- Tổng hợp:
  - `tag_component` = trung bình $\text{lift}_{t,(-m)}$ của các tag đủ ngưỡng (`NULL` nếu không có).
  - `demographic_component` = $\text{lift}_{d,(-m)}$ nếu đủ ngưỡng (`NULL` nếu không).
  - `creator_component` = trung bình $\text{lift}_{c,(-m)}$ của các creator đủ ngưỡng (`NULL` nếu không).
  - Với trọng số mặc định $(w_{\text{tag}}, w_{\text{demo}}, w_{\text{creator}}) = (1.0, 0.5, 1.0)$:
    $$\text{predicted\_rating} = \text{clamp}\!\left(\mu_{(-m)} + \frac{\sum_i w_i \cdot c_i}{\sum_i w_i \cdot \mathbb{I}(c_i \ne \text{NULL})},\; 1.0,\; 10.0\right)$$
  - Nhờ Exact LOO, `predicted_rating` trên manga **đã chấm** hoàn toàn không dùng chính $r_m$, nên `gld_fit_backtest` đọc trực tiếp từ mart này mà không lặp lại logic SQL.

#### Schema đầy đủ (`gld_manga_insight_profile`)

| Cột | Kiểu Arrow | Nullable | Định nghĩa / Rule |
|---|---|---|---|
| `as_of_date` | `date32[day]` | Không | `var('as_of_date')` |
| `release_id` | `string` | Không | `var('release_id')` |
| `metric_definition_version` | `string` | Không | `var('metric_definition_version')` |
| `mart_row_key` | `string` | Không | `manga_id` |
| `manga_id` | `string` | Không | Canonical manga `_id` |
| `manga_title` | `string` | Không | `manga_title_raw` |
| `read_status` | `string` | Không | Trạng thái đọc từ `slv_manga_current` |
| `publication_status` | `string` | Có | `ongoing`/`completed`/`hiatus`/`cancelled`/… |
| `publication_demographic` | `string` | Có | Demographic |
| `original_language` | `string` | Có | `ja`/`ko`/`zh`/… |
| `content_rating` | `string` | Có | `safe`/`suggestive`/… |
| `publication_year` | `int64` | Có | Năm xuất bản |
| `declared_chapters` | `int64` | Có | Số chương khai báo metadata ngoài |
| `personal_rating` | `float64` | Có | Điểm cá nhân 1–10 (hoặc NULL) |
| `added_at` | `timestamp[us, tz=UTC]` | Có | Thời điểm thêm vào thư viện |
| `completed_at` | `timestamp[us, tz=UTC]` | Có | Thời điểm hoàn thành |
| `backlog_age_days` | `int64` | Có | `datediff('day', added_at::date, as_of_date)` khi `read_status in ('unread','plan_to_read','on_hold')`; ngược lại `NULL` |
| `tag_ids_csv` | `string` | Có | `string_agg(distinct tag_id, ',' order by tag_id)` |
| `canonical_creator_ids_csv` | `string` | Có | `string_agg(distinct creator_id, ',' order by creator_id)` chỉ lọc `identity_confidence = 'high'` |
| `has_personal_review` | `bool` | Không | Có ít nhất 1 dòng active trong `slv_review_current` |
| `has_external_score` | `bool` | Không | `tracker_mal_score is not null or tracker_anilist_mean_score is not null` |
| `external_best_score_10` | `float64` | Có | Ưu tiên `tracker_mal_score`, fallback `tracker_anilist_mean_score / 10.0` |
| `global_baseline_mean` | `float64` | Có | $\mu_{(-m)}$ (hoặc $\mu$ cho manga chưa chấm) |
| `tag_component` | `float64` | Có | Thành phần lift tag |
| `tag_component_n` | `int64` | Không | Số tag đóng góp đủ ngưỡng |
| `demographic_component` | `float64` | Có | Thành phần lift demographic |
| `creator_component` | `float64` | Có | Thành phần lift creator canonical |
| `creator_component_n` | `int64` | Không | Số creator high-conf đóng góp đủ ngưỡng |
| `predicted_rating` | `float64` | Có | Điểm dự đoán `[1.0, 10.0]`; `NULL` nếu cả 3 thành phần đều `NULL` |
| `fit_confidence` | `string` | Không | `high` (≥3 tag & ≥1 creator hoặc ≥5 tag), `medium` (≥2 tín hiệu thành phần), `low` (1 tín hiệu), `insufficient_data` (0 tín hiệu) |
| `fit_reason_1` | `string` | Có | Top 1 tín hiệu theo `abs(lift)`, định dạng `"<kind>\|<+0.62>\|<label>"` với `kind ∈ {tag, demographic, creator}` |
| `fit_reason_2` | `string` | Có | Top 2 tín hiệu |
| `fit_reason_3` | `string` | Có | Top 3 tín hiệu |
| `missing_key_fields_csv` | `string` | Có | Tập con của 6 field chính nối dấu `,`: `publication_year,publication_demographic,declared_chapters,published_start_date,tag_ids,creators_canonical` |
| `missing_key_fields_count` | `int64` | Không | Số field thiếu trong 6 field trên (`0..6`) |
| `has_stale_tracker` | `bool` | Không | `tracker_fetched_at` có giá trị và cách `as_of_date` > 30 ngày |
| `is_next_read_candidate` | `bool` | Không | `read_status in ('unread','plan_to_read')` và `predicted_rating is not null` và `fit_confidence in ('high','medium','low')` |
| `is_completed_unrated` | `bool` | Không | `read_status = 'completed'` và `personal_rating is null` |
| `is_stale_backlog` | `bool` | Không | `read_status in ('unread','plan_to_read','on_hold')` và `backlog_age_days > var('stale_backlog_days')` |
| `needs_metadata_fix` | `bool` | Không | `missing_key_fields_count >= 2` |
| `needs_tracker_enrichment` | `bool` | Không | `(personal_rating is not null and not has_external_score)` hoặc `has_stale_tracker` |
| `reliability_status` | `string` | Không | Map trực tiếp từ `fit_confidence` |

> **Ghi chú**: Vì `tag_ids_csv`, `canonical_creator_ids_csv`, `missing_key_fields_csv` chỉ dùng cho filter/match trong UI (tối đa vài chục ID ngắn), chúng là scalar `string` hợp lệ trong Arrow.

---

### 4.2 Mart 11 — `gld_fit_backtest`

- **Grain**: `model_variant` (đúng 5 dòng: `full_model`, `tag_only`, `demographic_only`, `creator_only`, `baseline_mean`).
- **Budget**: `max_rows: 100`, `max_bytes: 500_000`.
- **Nguồn**: `gld_manga_insight_profile` lọc `personal_rating is not null` (tận dụng trực tiếp các thành phần LOO).

| Cột | Kiểu Arrow | Nullable | Định nghĩa |
|---|---|---|---|
| `as_of_date` | `date32[day]` | Không | `var('as_of_date')` |
| `release_id` | `string` | Không | `var('release_id')` |
| `metric_definition_version` | `string` | Không | `var('metric_definition_version')` |
| `mart_row_key` | `string` | Không | `model_variant` |
| `model_variant` | `string` | Không | `full_model` / `tag_only` / `demographic_only` / `creator_only` / `baseline_mean` |
| `evaluated_manga_count` | `int64` | Không | Số manga có điểm thực tế **và** điểm dự đoán không NULL của biến thể |
| `total_rated_manga_count` | `int64` | Không | Tổng manga có `personal_rating is not null` |
| `prediction_coverage_rate` | `float64` | Có | `evaluated_manga_count / total_rated_manga_count` |
| `spearman_rho` | `float64` | Có | Spearman rank correlation có xử lý ties (`NULL` cho `baseline_mean` hoặc khi `evaluated_manga_count < 10`) |
| `pearson_r` | `float64` | Có | `corr(personal_rating, pred)` (`NULL` khi `baseline_mean` hoặc `n < 10`) |
| `mae` | `float64` | Có | `avg(abs(personal_rating - pred))` |
| `rmse` | `float64` | Có | `sqrt(avg(power(personal_rating - pred, 2)))` |
| `baseline_mae` | `float64` | Có | `mae` của `baseline_mean` (trên cùng tập `evaluated_manga_count` để so sánh công bằng) |
| `mae_improvement_pct` | `float64` | Có | `(baseline_mae - mae) / nullif(baseline_mae, 0)` |
| `top_quintile_high_rate` | `float64` | Có | Tỉ lệ `personal_rating >= 8.0` trong nhóm top 20% theo `pred` (`ntile` hoặc ngưỡng `quantile_cont(0.80)`) |
| `library_high_rate` | `float64` | Có | Tỉ lệ `personal_rating >= 8.0` trên tập được đánh giá |
| `top_quintile_lift` | `float64` | Có | `top_quintile_high_rate / nullif(library_high_rate, 0)` |
| `reliability_status` | `string` | Không | `reliability_from_n('evaluated_manga_count', 15, 50, 150)` |
| `interpretation_caveat` | `string` | Không | Ghi chú đánh giá Exact Leave-One-Out trên dữ liệu cá nhân lịch sử; không phản ánh độ chính xác tương lai tuyệt đối |

---

### 4.3 Mart 12 — `gld_insight_feed`

- **Grain**: `insight_id` (khóa xác định để tính năng ẩn insight & so sánh giữa 2 release ổn định).
- **Budget**: `max_rows: 2000`, `max_bytes: 5_000_000`.
- **Quy tắc sinh `insight_id`**:
  `insight_type || ':' || cohort_scope || ':' || subject_type || ':' || subject_id` (không gắn `release_id`, không gắn số metric động → ổn định xuyên suốt các release để hỗ trợ dismiss và release diff).
- **Chặn dữ liệu yếu**: `where reliability_status <> 'insufficient_data' or insight_type = 'OCR_COVERAGE_LOW'`.
- **Giới hạn mật độ**: `qualify row_number() over (partition by cohort_scope, insight_type order by priority_score desc, insight_id asc) <= var('max_insights_per_type')`.

#### Schema đầy đủ (`gld_insight_feed` — 32 cột phẳng gồm 4 cột metadata chuẩn + 28 cột nghiệp vụ)

| Cột | Kiểu Arrow | Nullable | Định nghĩa |
|---|---|---|---|
| `as_of_date` | `date32[day]` | Không | `var('as_of_date')` |
| `release_id` | `string` | Không | `var('release_id')` |
| `metric_definition_version` | `string` | Không | `var('metric_definition_version')` |
| `mart_row_key` | `string` | Không | Bằng `insight_id` |
| `insight_id` | `string` | Không | Khóa xác định duy nhất |
| `insight_family` | `string` | Không | `taste` / `synergy` / `journey` / `creator` / `consensus` / `reviews` / `data_quality` / `ocr` |
| `insight_type` | `string` | Không | 1 trong 16 giá trị ở bảng ánh xạ bên dưới |
| `cohort_scope` | `string` | Không | `all_library` / `completed_only` |
| `severity` | `string` | Không | `critical` / `warning` / `opportunity` / `info` |
| `priority_score` | `float64` | Không | `[0, 100]`; `data_quality` & `ocr` bị trần `<= 70` |
| `subject_type` | `string` | Không | `tag` / `tag_pair` / `dimension` / `creator` / `manga` / `bucket` / `cohort` / `provider` / `aspect` / `field` / `library` / `ocr` |
| `subject_id` | `string` | Không | ID chuẩn hóa (vd. `tag_id`, `a__b`, `creator_id`, `field_name`) |
| `subject_label` | `string` | Không | Nhãn hiển thị ngắn (tên tag/creator/field/bucket) |
| `secondary_label` | `string` | Có | Nhãn phụ (vd. tên tag B, role creator, tên bucket đối chứng) |
| `metric_name` | `string` | Không | Tên chỉ số chính (`shrunk_lift_vs_baseline`, `synergy_excess_lift`, …) |
| `metric_value` | `float64` | Có | Giá trị đo được |
| `baseline_value` | `float64` | Có | Giá trị tham chiếu / baseline |
| `effect_size` | `float64` | Có | Độ lệch chuẩn hóa để hiển thị (vd. lift hoặc chênh %) |
| `ci95_lower` | `float64` | Có | Cận dưới CI95 (nếu có) |
| `ci95_upper` | `float64` | Có | Cận trên CI95 (nếu có) |
| `sample_size` | `int64` | Không | Cỡ mẫu `n` (hoặc `count` đối với data-quality) |
| `denominator_size` | `int64` | Có | Mẫu số tổng thể |
| `fdr_q_value` | `float64` | Có | `q`-value BH (nếu insight qua kiểm định đa giả thuyết) |
| `passes_fdr` | `bool` | Không | Có vượt ngưỡng `var('fdr_alpha')` hay không |
| `reliability_status` | `string` | Không | `high` / `medium` / `low` / `insufficient_data` (riêng `OCR_COVERAGE_LOW`) |
| `caveat_code` | `string` | Không | Mã ngắn tra từ điển UI: `obs_assoc`, `exploratory_pair`, `right_censored`, `partial_audit`, `sparse_external`, `mention_only`, `presence_not_accuracy`, `ocr_scanned_only` |
| `target_view` | `string` | Không | View đích trong Insight Studio (`taste`/`synergy`/`journey`/`creators`/`consensus`/`quality`/`actions`) |
| `focus_token` | `string` | Có | Token mở `EntityDrawer`, định dạng `<entityType>:<key>` |
| `explorer_preset_id` | `string` | Có | ID preset trong [olapPresets.ts](../../../frontend/src/config/olapPresets.ts) |
| `action_type` | `string` | Không | `none` / `open_library_filter` / `triage_backlog` / `open_creator` / `open_view` / `rate_completed` / `fix_metadata` / `enrich_trackers` / `scan_ocr` |
| `action_target_count` | `int64` | Không | Số manga/item liên quan hành động (`0` nếu `none`) |
| `action_payload_json` | `string` | Có | JSON phẳng tối giản theo `action_type` (xem bảng dưới) |

#### Bảng ánh xạ 16 `insight_type` → Nguồn Gold, chuẩn hóa `effect_size_norm` & `action_payload_json`

| `insight_type` | Family | Nguồn mart | `effect_size_norm` | `target_view` / `explorer_preset_id` | `action_payload_json` |
|---|---|---|---|---|---|
| `TASTE_STRONG_POSITIVE` | `taste` | `gld_taste_calibration` | `abs(shrunk_lift_vs_baseline) / 2.0` | `taste` / `taste-calibration` | `{"selectedTags":["<id>"],"readStatuses":["unread","plan_to_read"]}` |
| `TASTE_STRONG_NEGATIVE` | `taste` | `gld_taste_calibration` | `abs(shrunk_lift_vs_baseline) / 2.0` | `taste` / `taste-calibration` | `null` |
| `TASTE_HIDDEN_GEM` | `taste` | `gld_taste_calibration` | `abs(shrunk_lift_vs_baseline) / 2.0` | `taste` / `taste-calibration` | `{"selectedTags":["<id>"],"readStatuses":["unread","plan_to_read"]}` |
| `TASTE_OVERCOLLECTED` | `taste` | `gld_taste_calibration` | `abs(shrunk_lift_vs_baseline) / 1.0` | `taste` / `taste-calibration` | `{"queue":"stale_backlog","tagId":"<id>"}` |
| `SYNERGY_COMBO` | `synergy` | `gld_tag_synergy` | `abs(synergy_excess_lift) / 1.5` | `synergy` / `tag-synergy` | `{"selectedTags":["<a>","<b>"],"tagMode":"all"}` |
| `COMPLETION_LENGTH_FRICTION` | `journey` | `gld_series_completion_friction` | `abs(share_diff) / 0.5` | `journey` / `completion-friction` | `null` |
| `BACKLOG_AGING` | `journey` | `gld_manga_insight_profile` | `least(1.0, median_age / 365.0)` | `journey` / `backlog-velocity` | `{"queue":"stale_backlog"}` |
| `CREATOR_RELIABLE_FAVORITE` | `creator` | `gld_creator_consistency` | `abs(shrunk_lift_vs_baseline) / 2.0` | `creators` / `creator-consistency` | `{"creatorId":"<id>","creatorSlug":"<slug>"}` |
| `CREATOR_HIT_OR_MISS` | `creator` | `gld_creator_consistency` | `rating_stddev / 3.0` | `creators` / `creator-consistency` | `{"creatorId":"<id>","creatorSlug":"<slug>"}` |
| `CONSENSUS_BIAS` | `consensus` | `gld_external_consensus_gap` | `abs(mean_signed_gap) / 2.0` | `consensus` / `external-consensus` | `null` |
| `CONSENSUS_OUTLIERS` | `consensus` | `gld_external_consensus_gap` | `least(1.0, outlier_count / 15.0)` | `consensus` / `external-consensus` | `{"view":"consensus","minAbsGap":2.5}` |
| `ASPECT_BAND_CONTRAST` | `reviews` | `gld_review_aspect_profile` | `abs(rate_diff) / 0.5` | `quality` / `review-aspects` | `null` |
| `DATA_RATING_COVERAGE` | `data_quality` | `gld_manga_insight_profile` | `least(1.0, count / 50.0)` | `actions` / `metadata-health` | `{"queue":"completed_unrated"}` |
| `DATA_METADATA_GAP` | `data_quality` | `gld_metadata_health` | `(1.0 - field_presence_rate)` | `quality` / `metadata-health` | `{"queue":"metadata_fix","fieldName":"<field>"}` |
| `DATA_TRACKER_GAP` | `data_quality` | `gld_manga_insight_profile` | `least(1.0, count / 50.0)` | `actions` / `external-consensus` | `{"queue":"tracker_enrichment"}` |
| `OCR_COVERAGE_LOW` | `ocr` | `gld_ocr_lexical_atlas` | `1.0 - page_scan_coverage_rate` | `quality` / `ocr-lexical-atlas` | `{"route":"/panel-words-detector"}` |

Công thức `priority_score`:
```sql
least(
    case when insight_family in ('data_quality', 'ocr') then 70.0 else 100.0 end,
    greatest(0.0,
        100.0
        * least(1.0, greatest(0.0, effect_size_norm))
        * case reliability_status when 'high' then 1.0 when 'medium' then 0.75 when 'low' then 0.4 else 0.25 end
        * (ln(1.0 + greatest(0, sample_size)) / ln(101.0))
        * case when action_type <> 'none' and action_target_count > 0 then 1.2 else 1.0 end
    )
)
```

---

## 5. Kiểm thử dữ liệu & Contract Gates

### 5.1 Bổ sung vào [gold/schema.yml](../../../analytics/dbt_project/models/gold/schema.yml)

- `gld_manga_insight_profile`: `unique`, `not_null` trên `mart_row_key`; `accepted_values` cho `fit_confidence` (`high`, `medium`, `low`, `insufficient_data`).
- `gld_fit_backtest`: `unique`, `not_null` trên `mart_row_key`; `accepted_values` cho `model_variant` (`full_model`, `tag_only`, `demographic_only`, `creator_only`, `baseline_mean`).
- `gld_insight_feed`: `unique`, `not_null` trên `mart_row_key`, `insight_id`; `accepted_values` cho `insight_family`, `insight_type` (16 giá trị), `severity`, `action_type`.

### 5.2 Bổ sung vào [test_gold_contract.sql](../../../analytics/dbt_project/tests/test_gold_contract.sql)

1. `fdr_q_out_of_bounds_or_below_p`: kiểm tra cả `gld_taste_calibration` và `gld_tag_synergy` không có `fdr_q_value < 0`, `fdr_q_value > 1`, hoặc `fdr_q_value < p_value - 1e-9`.
2. `weak_insight_leak`: không có dòng `gld_insight_feed` nào `reliability_status = 'insufficient_data' and insight_type <> 'OCR_COVERAGE_LOW'`.
3. `insight_priority_out_of_bounds`: không có dòng nào `priority_score < 0 or priority_score > 100`, hoặc `(insight_family in ('data_quality','ocr') and priority_score > 70.0001)`.
4. `predicted_rating_out_of_bounds`: không có dòng `gld_manga_insight_profile` nào `predicted_rating is not null and (predicted_rating < 1.0 or predicted_rating > 10.0)`.

### 5.3 Bổ sung vào [run_pipeline.py](../../../analytics/scripts/run_pipeline.py) & pytest

- `_run_gold_sanity_checks`: xác nhận `gold.gld_fit_backtest` có đúng 5 dòng, `gold.gld_insight_feed` không chứa dòng `insufficient_data` ngoài `OCR_COVERAGE_LOW`.
- Tạo test mới `analytics/tests/test_phase6_insights_marts.py`:
  1. Fixture synthetic nhỏ có 1 manga điểm cực đoan (10.0) gắn 1 tag hiếm → khẳng định Exact LOO **không** đưa 10.0 vào chính dự đoán của nó.
  2. Fixture nhiều tag có `p_value` tăng dần → khẳng định `fdr_q_value` đơn điệu không giảm và `>= p_value`.
  3. Kiểm chứng `_normalize_arrow_table` chặn các cột cấm mới (`description`, `cover_url`, `image_url`, `review_title`, `alt_titles`).
  4. Kiểm chứng `insight_id` giữ nguyên khi dữ liệu đổi nhẹ nhưng cùng thực thể.
