# 04 — Work Packages, Verification & Acceptance Plan

> **Mục tiêu**: Chia nhỏ đặc tả thành các gói việc (WP) độc lập để nhiều coding agent có thể triển khai song song, kiểm thử rõ ràng, và khép lại bằng một gate CI/CD duy nhất.

---

## 1. Sơ đồ phụ thuộc & khả năng chạy song song

```mermaid
flowchart LR
    WP1["WP1: Data / dbt / Arrow v1.1 (P0)"]
    WP2["WP2: FE Shell / Routing / Arrow Loader / Explorer (P0)"]
    WP3["WP3: Overview + Taste + Synergy (P0)"]
    WP4["WP4: Journey + Creators + Consensus + Quality (P1)"]
    WP5["WP5: Actions Hub + What-If (P1)"]
    WP6["WP6: Release List API & Diff (P2, tùy chọn)"]
    WP7["WP7: E2E Playwright, A11y Audit & Docs Sync (Gate cuối)"]

    WP1 --> WP3
    WP2 --> WP3
    WP1 --> WP4
    WP2 --> WP4
    WP1 --> WP5
    WP2 --> WP5
    WP2 --> WP6
    WP3 --> WP6
    WP3 --> WP7
    WP4 --> WP7
    WP5 --> WP7
    WP6 -.-> WP7
```

- **Đợt 1 (song song)**: `WP1` và `WP2` không đụng file của nhau.
- **Đợt 2 (song song)**: `WP3`, `WP4`, `WP5` triển khai trên nhánh/workspace riêng sau khi `WP1 + WP2` xong.
- **Đợt 3 (tùy chọn)**: `WP6` (release diff).
- **Đợt 4 (khóa sổ)**: `WP7` kiểm thử đầu-cuối, audit UX/A11y và đồng bộ tài liệu.

---

## 2. Chi tiết từng Work Package

### WP1 — Data, dbt Gold Marts v1.1 & Arrow Export *(P0)*

- **Skills bắt buộc**: `tdd-workflow`, `ci-cd-guardian`.
- **Files chỉnh sửa**:
  - [analytics/dbt_project/dbt_project.yml](../../../analytics/dbt_project/dbt_project.yml)
  - [analytics/dbt_project/macros/stats_helpers.sql](../../../analytics/dbt_project/macros/stats_helpers.sql)
  - [analytics/dbt_project/models/gold/gld_taste_calibration.sql](../../../analytics/dbt_project/models/gold/gld_taste_calibration.sql)
  - [analytics/dbt_project/models/gold/gld_tag_synergy.sql](../../../analytics/dbt_project/models/gold/gld_tag_synergy.sql)
  - [analytics/dbt_project/models/gold/gld_creator_consistency.sql](../../../analytics/dbt_project/models/gold/gld_creator_consistency.sql)
  - [analytics/dbt_project/models/gold/gld_backlog_velocity.sql](../../../analytics/dbt_project/models/gold/gld_backlog_velocity.sql)
  - [analytics/dbt_project/models/gold/schema.yml](../../../analytics/dbt_project/models/gold/schema.yml)
  - [analytics/dbt_project/tests/test_gold_contract.sql](../../../analytics/dbt_project/tests/test_gold_contract.sql)
  - [analytics/schema_contract.yml](../../../analytics/schema_contract.yml)
  - [analytics/scripts/export_arrow.py](../../../analytics/scripts/export_arrow.py)
  - [analytics/scripts/run_pipeline.py](../../../analytics/scripts/run_pipeline.py)
  - [analytics/tests/test_phase4_arrow.py](../../../analytics/tests/test_phase4_arrow.py)
  - [analytics/tests/test_phase5_e2e_synthetic.py](../../../analytics/tests/test_phase5_e2e_synthetic.py)
- **Files tạo mới**:
  - `analytics/dbt_project/models/gold/gld_manga_insight_profile.sql`
  - `analytics/dbt_project/models/gold/gld_fit_backtest.sql`
  - `analytics/dbt_project/models/gold/gld_insight_feed.sql`
  - `analytics/tests/test_phase6_insights_marts.py`
- **TDD & Yêu cầu cốt lõi**:
  - Viết test fail trước trong `analytics/tests/test_phase6_insights_marts.py` (Exact LOO không rò rỉ, BH FDR đơn điệu, cột cấm mới bị chặn, `insight_id` xác định).
  - Cài `two_sided_normal_p` (Abramowitz & Stegun 7.1.26 — không dùng `erfc` trên DuckDB 1.4.5).
  - Cập nhật `datasets_published == 12` trong [test_phase5_e2e_synthetic.py](../../../analytics/tests/test_phase5_e2e_synthetic.py).
  - Chạy lại pipeline trên snapshot hiện có (`--skip-extract --existing-snapshot 2026-11-28`) để xác nhận trên dữ liệu thật mà không chạm MongoDB.
- **Verification Gate**:
  ```powershell
  uv run --project analytics python -m analytics.scripts.validate_contract
  uv run --project analytics python -m pytest analytics/tests
  uv run --project analytics python -m analytics.scripts.run_pipeline --skip-extract --existing-snapshot 2026-11-28
  uv run --project analytics python -m ruff check analytics
  ```
  - Pass toàn bộ pytest + dbt tests + xuất đủ 12 file `.arrow` nằm trong `max_rows` / `max_bytes`.

---

### WP2 — Frontend Shell, Routing, Arrow Loader & Explorer Migration *(P0)*

- **Skills bắt buộc**: `ui-ux-design`, `web-performance-and-a11y`, `ci-cd-guardian`.
- **Files chỉnh sửa**:
  - [frontend/package.json](../../../frontend/package.json) (pin `"apache-arrow": "17.0.0"` và lockfile)
  - [frontend/src/config/navigation.ts](../../../frontend/src/config/navigation.ts)
  - [frontend/src/App.tsx](../../../frontend/src/App.tsx)
  - [frontend/src/pages/AnalyticsPage.tsx](../../../frontend/src/pages/AnalyticsPage.tsx) (gỡ tab `olap-lab`, thêm redirect sang `/insights?view=explorer`)
  - [frontend/src/config/olapPresets.ts](../../../frontend/src/config/olapPresets.ts) (thêm `focusColumns`, sửa bug B2 & B3)
  - [frontend/src/index.css](../../../frontend/src/index.css) (thêm utility class pattern gạch chéo cho ô heatmap thiếu support / chưa trưởng thành)
- **Files tạo mới**:
  - `frontend/src/pages/InsightsPage.tsx`
  - `frontend/src/types/insights.ts`
  - `frontend/src/lib/arrowLoader.ts`
  - `frontend/src/lib/insightScoring.ts`
  - `frontend/src/config/insights/insightTemplates.ts`
  - `frontend/src/config/insights/metricDefinitions.ts`
  - `frontend/src/hooks/useInsightsUrlState.ts`
  - `frontend/src/hooks/useAnalyticsLabDatasets.ts`
  - `frontend/src/components/insights/shared/ReleaseFreshnessBanner.tsx`
  - `frontend/src/components/insights/shared/GlobalInsightFilters.tsx`
  - `frontend/src/components/insights/shared/ReliabilityBadge.tsx`
  - `frontend/src/components/insights/shared/ReliabilityDistributionBar.tsx` (sửa bug B1)
  - `frontend/src/components/insights/shared/MetricExplainer.tsx`
  - `frontend/src/components/insights/shared/ChartTableToggle.tsx`
  - `frontend/src/components/insights/shared/EntityDrawer.tsx`
  - [frontend/src/components/insights/views/OlapExplorerView.tsx](../../../frontend/src/components/insights/views/OlapExplorerView.tsx) (di chuyển từ `MedallionOlapLabTab.tsx`, thanh toán hết 27 `legacy_token_class` & `text-[11px]`, thêm Export CSV + Lưu cấu hình)
- **Xóa sau khi di chuyển**: `frontend/src/components/analytics/MedallionOlapLabTab.tsx` (chỉ xóa sau khi kiểm tra không còn import nào trỏ tới nó).
- **Verification Gate**:
  ```powershell
  pnpm --dir frontend run check
  pnpm --dir frontend run typecheck
  pnpm --dir frontend run build
  uv run --project backend python scripts/ci/check_ui_debt.py
  ```
  - 0 regression trên `check_ui_debt.py` (kỳ vọng kéo giảm `legacy_token_class` ≥ 27).
  - `/insights?view=overview` không tải chunk `*.wasm`; `/insights?view=explorer` khởi tạo Perspective thành công.

---

### WP3 — Core Insight Views: Overview, Taste & Synergy *(P0)*

- **Phụ thuộc**: `WP1`, `WP2`.
- **Skills bắt buộc**: `ui-ux-design`, `web-performance-and-a11y`.
- **Files tạo mới**:
  - `frontend/src/components/insights/shared/InsightCard.tsx`
  - `frontend/src/components/insights/charts/ForestPlotChart.tsx`
  - `frontend/src/components/insights/charts/QuadrantScatterChart.tsx`
  - `frontend/src/components/insights/charts/TagSynergyMatrix.tsx`
  - `frontend/src/components/insights/views/OverviewView.tsx`
  - `frontend/src/components/insights/views/TasteView.tsx`
  - `frontend/src/components/insights/views/SynergyView.tsx`
- **Yêu cầu cốt lõi**:
  - `OverviewView`: Top 3 nổi bật, Taste DNA, Insight feed lọc theo family/severity/dismiss, card độ tin cậy `gld_fit_backtest`, 4 mini-counter dẫn sang `actions`.
  - `TasteView`: ForestPlot CI95 + toggle Raw/Shrunk + slider `k ∈ [0, 30]` + đánh dấu `is_k_robust` + Quadrant "Yêu thích vs Sưu tầm" + EntityDrawer tag kèm link Library `/?selectedTags=<tag_id>`.
  - `SynergyView`: Heatmap top 20 desktop / 10 mobile với điều hướng phím mũi tên + Scatter PMI × rating lift + slider support/rated tối thiểu + EntityDrawer cặp tag.
  - Không dùng `style={{...}}`; mọi chart có `ChartTableToggle`.
- **Verification Gate**: `check`, `typecheck`, `build`, `check_ui_debt.py` đều pass; kiểm tra trực quan ở 375px & 1440px.

---

### WP4 — Secondary Analytical Views: Journey, Creators, Consensus & Quality *(P1)*

- **Phụ thuộc**: `WP1`, `WP2`.
- **Skills bắt buộc**: `ui-ux-design`, `web-performance-and-a11y`.
- **Files tạo mới**:
  - `frontend/src/components/insights/charts/CohortHeatmap.tsx`
  - `frontend/src/components/insights/charts/ConsensusScatterChart.tsx`
  - `frontend/src/components/insights/views/JourneyView.tsx`
  - `frontend/src/components/insights/views/CreatorsView.tsx`
  - `frontend/src/components/insights/views/ConsensusView.tsx`
  - `frontend/src/components/insights/views/QualityView.tsx`
- **Yêu cầu cốt lõi**:
  - `JourneyView`: Completion bar + Wilson CI, Cohort heatmap (ô chưa trưởng thành có pattern, hiển thị `status_event_coverage_rate`), histogram tuổi backlog, scatter triage matrix.
  - `CreatorsView`: Toggle author/artist, dot plot + CI, quadrant nhất quán, drawer tác phẩm từ `canonical_creator_ids_csv` + link `/author/<creator_id>/<creator_slug>`. Empty state rõ khi `< 5` creator đủ điều kiện.
  - `ConsensusView`: Scatter personal × external với đường `y=x` và dải `±1`, mean signed gap theo provider, bảng outlier `abs_gap >= 2`.
  - `QualityView`: Aspect × rating band (mention-only, cấm sentiment), metadata health grid + drawer manga thiếu field, rating coverage gauge, OCR coverage gauge (kèm CTA tới `/panel-words-detector`).
- **Verification Gate**: `check`, `typecheck`, `build`, `check_ui_debt.py` đều pass.

---

### WP5 — Actions Hub & What-If Weight Tuner *(P1)*

- **Phụ thuộc**: `WP1`, `WP2`.
- **Skills bắt buộc**: `ui-ux-design`, `web-performance-and-a11y`.
- **Files tạo mới**:
  - `frontend/src/hooks/useInsightActions.ts`
  - `frontend/src/components/insights/views/ActionsView.tsx`
- **Yêu cầu cốt lõi**:
  - 5 queue: `Đọc gì tiếp`, `Chấm điểm bù`, `Dọn backlog`, `Sửa metadata`, `Làm giàu tracker`.
  - Hiển thị tối đa 3 chip explainability từ `fit_reason_1..3`; ảo hóa với `@tanstack/react-virtual` khi `> 100` dòng.
  - Panel 3 slider trọng số `w_tag`, `w_demographic`, `w_creator ∈ [0, 2]` tính lại `predicted_rating` client-side (không ghi server).
  - Pre-flight `GET /api/manga/{id}` phát hiện `stale_conflict`, batch cap `50`, concurrency `3`, xác nhận bằng shadcn `AlertDialog`, xuất CSV từng queue.
  - Persistence `localStorage` chỉ lưu `manga_id` đã hoàn tất (`insights:done:<release_id>`).
- **Verification Gate**: `check`, `typecheck`, `build`, `check_ui_debt.py` đều pass; kịch bản conflict & thành công được test trong WP7.

---

### WP6 — Release List API & Release Diff *(P2, tùy chọn)*

- **Phụ thuộc**: `WP2`, `WP3`.
- **Skills bắt buộc**: `tdd-workflow`, `architecture-guard`.
- **Files chỉnh sửa**:
  - [backend/services/analytics_lab_service.py](../../../backend/services/analytics_lab_service.py) (thêm `list_releases`)
  - [backend/routers/analytics_lab.py](../../../backend/routers/analytics_lab.py) (thêm `GET /api/analytics-lab/releases` read-only với Pydantic v2 response model)
  - [backend/tests/test_analytics_lab.py](../../../backend/tests/test_analytics_lab.py) (test list, symlink guard, không lộ đường dẫn tuyệt đối)
  - [frontend/src/api/analyticsLab.ts](../../../frontend/src/api/analyticsLab.ts)
  - `frontend/src/components/insights/views/OverviewView.tsx` (thêm khối "Thay đổi từ snapshot trước": insight mới/biến mất, delta `metric_value` so khớp qua `insight_id`)
- **Verification Gate**:
  ```powershell
  uv run --project backend python scripts/ci/check_python.py
  uv run --project backend python -m pytest backend/tests/test_analytics_lab.py
  uv run --project backend python scripts/generate_api_routes.py --check
  ```
  (Nếu thêm endpoint mới, chạy `generate_api_routes.py` để đồng bộ `docs/reference/api-routes.md`.)

---

### WP7 — E2E Playwright, UX/A11y Audit & Docs Sync *(Gate cuối)*

- **Phụ thuộc**: `WP3`, `WP4`, `WP5` (và `WP6` nếu triển khai).
- **Skills bắt buộc**: `web-performance-and-a11y`, `ci-cd-guardian`.
- **Files tạo mới**:
  - `frontend/tests/fixtures/insightsArrowFixtures.ts` (dùng `apache-arrow` `tableToIPC` tạo payload Arrow IPC tổng hợp trong bộ nhớ — không phụ thuộc `.local/analytics/` hay MongoDB)
  - `frontend/tests/insights-studio.spec.ts`
- **Files chỉnh sửa**:
  - [frontend/tests/ux-audit-pages.spec.ts](../../../frontend/tests/ux-audit-pages.spec.ts) (bổ sung route `/insights` và mock `/api/analytics-lab/*`)
  - [docs/code-map.md](../../code-map.md) (cập nhật dòng Medallion OLAP Lab & Insight Studio)
  - [analytics/RUNBOOK.md](../../../analytics/RUNBOOK.md) (sửa bug B5: cập nhật URL sang `/insights` và `/insights?view=explorer`)
  - [docs/plans/analytics-medallion/10-REFERENCE-DECISIONS-AND-CHANGES.md](../analytics-medallion/10-REFERENCE-DECISIONS-AND-CHANGES.md) (ghi chú liên kết sang bộ spec `analytics-insights`)

---

## 3. Kịch bản E2E bắt buộc (`frontend/tests/insights-studio.spec.ts`)

| # | Kịch bản | Assertion chính |
|---|---|---|
| 1 | Navigation & redirects | Sidebar nhóm "Phân tích" có cả `/analytics` và `/insights`; `/analytics?tab=olap-lab` và `/analytics-lab` redirect về `/insights?view=explorer` |
| 2 | Lazy WASM isolation | Vào `/insights?view=overview` → `0` request kết thúc bằng `.wasm`; chuyển sang `?view=explorer` → Perspective viewer render |
| 3 | Legacy v1.0 release degradation | Mock manifest chỉ gồm 9 mart v1.0 → hiển thị banner pipeline cũ; `taste`/`explorer` vẫn render; `overview`/`actions` hiển thị hướng dẫn chạy lại pipeline |
| 4 | Tương tác & cross-filtering | Đổi slider `k` trong `taste` cập nhật giá trị biểu đồ; click tag mở `EntityDrawer` và cập nhật URL `focus=tag:...`; nút "Xem trong thư viện" mang `selectedTags=<tag_id>` |
| 5 | Actions safety | Mock `GET /api/manga/{id}` trả `read_status` khác snapshot → báo `stale_conflict` và không gọi `PUT`; mock khớp snapshot → gọi `PUT /api/manga/{id}`, toast thành công, ẩn khỏi queue hiện tại |
| 6 | Responsive & A11y | Chạy `runAxeWcagCheck` từ [uxInvariants.ts](../../../frontend/tests/helpers/uxInvariants.ts) trên `375x812` và `1440x900` ở `overview`, `taste`, `synergy`, `actions`: `0` lỗi critical/serious, không tràn ngang |

---

## 4. Tổng hợp lệnh CI Gate trước khi push

```powershell
# 1. Analytics / dbt / Arrow
uv run --project analytics python -m analytics.scripts.validate_contract
uv run --project analytics python -m pytest analytics/tests

# 2. Backend
uv run --project backend python scripts/ci/check_python.py
uv run --project backend python -m pytest backend/tests/test_analytics_lab.py backend/tests/test_ui_debt_guard.py

# 3. Docs & API Routes
uv run --project backend python scripts/check_docs.py
uv run --project backend python scripts/generate_api_routes.py --check

# 4. Frontend & E2E
pnpm --dir frontend run check
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
uv run --project backend python scripts/ci/check_ui_debt.py
pnpm --dir frontend run test:e2e -- tests/insights-studio.spec.ts tests/ux-audit-pages.spec.ts
```

> Sau khi kéo giảm UI debt khi di chuyển `MedallionOlapLabTab.tsx`, chạy `uv run --project backend python scripts/ci/check_ui_debt.py --update` trong WP2 và commit baseline mới cùng PR.

---

## 5. Tiêu chí nghiệm thu (Definition of Done)

- [ ] Đủ 12 Gold mart validate + export Arrow IPC stream + mở bằng `tableFromIPC` và Perspective.
- [ ] Zero prose / zero media URL / zero raw BSON trong Arrow release.
- [ ] Route `/insights` tách riêng trong menu "Phân tích", các link cũ redirect an toàn.
- [ ] View mặc định `/insights?view=overview` không tải WASM.
- [ ] Tất cả 16 loại insight hoạt động với template tiếng Việt, chặn `insufficient_data` (trừ `OCR_COVERAGE_LOW`).
- [ ] Actions Hub có pre-flight live conflict check, batch cap 50, AlertDialog xác nhận, CSV export.
- [ ] Tất cả bug audit B1–B5 đã đóng.
- [ ] Toàn bộ lệnh ở mục 4 pass sạch; không còn file untracked nhạy cảm trong `git status`.
