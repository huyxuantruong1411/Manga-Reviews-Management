# 03 — Frontend Architecture Spec: Insight Studio

> **Mục tiêu**: Xây dựng trang `/insights` độc lập, nhanh, tách khỏi Perspective WASM cho các view thông thường, tuân thủ tuyệt đối Design System v2 và ratchet guard [check_ui_debt.py](../../../scripts/ci/check_ui_debt.py).

---

## 1. Tách điều hướng, Routing & Backward Compatibility

| File | Thay đổi |
|---|---|
| [navigation.ts](../../../frontend/src/config/navigation.ts) | Trong group `id: "analytics"` ("Phân tích"), đặt `end: true` cho item `/analytics` và bỏ `"olap"` khỏi `keywords` của `/analytics`. Thêm item thứ 2: `{ id: "insights", to: "/insights", label: "Phân Tích Chuyên Sâu", icon: Sparkles, keywords: ["insight", "chuyen sau", "olap", "medallion", "goi y", "hanh dong", "perspective"] }`. Cập nhật `aliasMap["/analytics-lab"] = "/insights"`. |
| [App.tsx](../../../frontend/src/App.tsx) | Thêm `const InsightsPage = lazy(() => import("./pages/InsightsPage"));` và `<Route path="insights" element={<InsightsPage />} />`. Đổi redirect `analytics-lab` → `<Navigate to="/insights?view=explorer" replace />`. |
| [AnalyticsPage.tsx](../../../frontend/src/pages/AnalyticsPage.tsx) | Gỡ bỏ lazy import `MedallionOlapLabTab` và nút tab thứ 6 `olap-lab`. Ngay đầu render, nếu `rawTab === "olap-lab"` thì trả `<Navigate to="/insights?view=explorer" replace />` để giữ bookmark/link cũ hoạt động. |

> Lưu ý: **không** dùng `/analytics/insights` vì `NavLink` trỏ `/analytics` có thể bị highlight nhầm khi chưa set `end`.

---

## 2. Tầng dữ liệu Arrow & Caching (Zero-WASM cho view thường)

### 2.1 Dependency & Giải mã Arrow

- Thêm `"apache-arrow": "17.0.0"` (pin exact, khớp peer của `@perspective-dev/client@5.10.0`) vào [package.json](../../../frontend/package.json).
- Tạo `frontend/src/lib/arrowLoader.ts`:
  - `decodeArrowStream<T>(buffer: ArrayBuffer): T[]` dùng `tableFromIPC(new Uint8Array(buffer))`.
  - Chuẩn hóa kiểu an toàn:
    - `bigint` → `Number(v)` (cảnh báo khi vượt `Number.MAX_SAFE_INTEGER`).
    - `Date32` / `Timestamp(us, UTC)` (Arrow có thể trả số ms/epoch hoặc `Date`) → ISO string `YYYY-MM-DD` / ISO UTC hoặc `null`.
    - Cột mới của v1.1 nếu thiếu trên release v1.0 cũ → điền `null` (chịu lỗi mềm, không crash UI).
  - Helper `exportRowsToCsv(filename, columns, rows)`: escape chuẩn RFC 4180, thêm UTF-8 BOM `\uFEFF` để tiếng Việt hiển thị đúng khi mở bằng Excel.

### 2.2 TanStack Query (tự bọc Provider)

Repo không đặt `QueryClientProvider` ở root (`main.tsx`). Bọc riêng trong `InsightsPage.tsx` theo đúng pattern của [SemanticLabPage.tsx](../../../frontend/src/pages/SemanticLabPage.tsx):

- Manifest query: `queryKey: ["analytics-lab", "manifest"]`, `staleTime: 60_000`.
- Dataset query: `queryKey: ["analytics-lab", "dataset", releaseId, datasetName]`, `staleTime: Number.POSITIVE_INFINITY`, `gcTime: 30 * 60_000` (artifact theo `releaseId` là bất biến).
- Chỉ tải mart thực sự cần cho `view` hiện tại:

| `view` | Datasets tải |
|---|---|
| `overview` | `gld_insight_feed`, `gld_taste_calibration`, `gld_external_consensus_gap`, `gld_fit_backtest`, `gld_manga_insight_profile` |
| `taste` | `gld_taste_calibration`, `gld_tag_synergy`, `gld_manga_insight_profile` |
| `synergy` | `gld_tag_synergy`, `gld_taste_calibration`, `gld_manga_insight_profile` |
| `journey` | `gld_series_completion_friction`, `gld_backlog_velocity`, `gld_manga_insight_profile` |
| `creators` | `gld_creator_consistency`, `gld_manga_insight_profile` |
| `consensus` | `gld_external_consensus_gap`, `gld_manga_insight_profile` |
| `quality` | `gld_review_aspect_profile`, `gld_metadata_health`, `gld_ocr_lexical_atlas`, `gld_manga_insight_profile` |
| `actions` | `gld_manga_insight_profile`, `gld_metadata_health` |
| `explorer` | Để Perspective WASM tự fetch qua `OlapExplorerView` |

### 2.3 Cô lập Perspective WASM

- **Chỉ** `frontend/src/components/insights/views/OlapExplorerView.tsx` được phép import [perspective.ts](../../../frontend/src/lib/perspective.ts) và các gói `@perspective-dev/*`.
- `OlapExplorerView` được bọc `React.lazy` trong `InsightsPage.tsx` kèm `<Suspense fallback={...}>`.
- **Gate kiểm chứng**: truy cập `/insights?view=overview` không phát sinh bất kỳ request mạng `*.wasm` nào.

### 2.4 Capability & Legacy Release Degradation

Hook `useReleaseCapabilities(manifest)` tính:
- `hasInsightFeed = Boolean(manifest.datasets.gld_insight_feed?.enabled)`
- `hasMangaProfile = Boolean(manifest.datasets.gld_manga_insight_profile?.enabled)`
- `hasFitBacktest = Boolean(manifest.datasets.gld_fit_backtest?.enabled)`
- `isLegacyV1Release = !hasInsightFeed || !hasMangaProfile || !hasFitBacktest`
- `snapshotAgeDays`: số ngày chênh giữa `today` (local) và `manifest.snapshot_date`.
- `requiresNewerUi`: so sánh semver `manifest.min_ui_version` với hằng `INSIGHTS_UI_VERSION = "1.1.0"`.

Khi mở release v1.0 cũ (như `rel-20261128-185630-fe01`):
- Hiển thị banner thông báo chạy lại pipeline để bật Insight Feed & Actions Hub.
- Các view dùng 9 mart gốc (`taste`, `synergy`, `journey`, `creators`, `consensus`, `quality`, `explorer`) **vẫn hoạt động bình thường** (ẩn những widget phụ thuộc `gld_manga_insight_profile`).

---

## 3. Quản lý URL State & Cross-Filtering

Hook `frontend/src/hooks/useInsightsUrlState.ts`:

| Param | Giá trị hợp lệ | Mặc định | Ghi chú |
|---|---|---|---|
| `view` | `overview \| taste \| synergy \| journey \| creators \| consensus \| quality \| actions \| explorer` | `overview` | Giá trị lạ fallback `overview` |
| `scope` | `all_library \| completed_only` | `all_library` | Map vào `cohort_scope` |
| `minRel` | `high \| medium \| low` | `medium` | Không bao giờ cho phép `insufficient_data` ngoài `explorer` |
| `fdrOnly` | `1 \| 0` | `1` | Bật lọc `passes_fdr` cho taste |
| `focus` | `<entityType>:<key>` | `null` | `entityType ∈ {tag, pair, creator, manga, field, aspect}`. Khi đổi `view` trực tiếp thì xóa `focus`; chỉ giữ khi chuyển có chủ đích qua CTA "Xem chi tiết" |
| `preset` | ID trong [olapPresets.ts](../../../frontend/src/config/olapPresets.ts) | `taste-calibration` | Chỉ dùng khi `view=explorer` |
| `focusCol` / `focusVal` | Cột nằm trong whitelist `focusColumns` của preset | `null` | Chặn tuyệt đối chèn filter cột lạ vào Perspective `defaultConfig.filter` |

Mọi chuyển đổi `view` / filter bọc trong `startTransition(...)` để giữ tương tác mượt.

---

## 4. Kiến trúc thư mục & Cây Component

> Mục tiêu: mỗi file `.tsx` **≤ 400 dòng** để dễ review, không kéo `max_file_lines` của repo tăng lên.

```text
frontend/src/
├── pages/
│   └── InsightsPage.tsx                    # QueryClientProvider + PageShell + Header + Tabs + EntityDrawer
├── types/
│   └── insights.ts                         # Typed rows cho 12 Gold marts, URL state, action queue items
├── config/
│   ├── olapPresets.ts                      # Thêm focusColumns whitelist; sửa bug B2 (tham số hóa caveats) & B3 (tag_label_b)
│   └── insights/
│       ├── insightTemplates.ts             # 16 template tiếng Việt khớp 01-PRODUCT-UX-SPEC.md §4
│       └── metricDefinitions.ts            # Registry công thức/mẫu số/caveat đồng bộ 08-METRICS-DICTIONARY.md
├── lib/
│   ├── arrowLoader.ts                      # tableFromIPC decoder + CSV exporter (UTF-8 BOM)
│   └── insightScoring.ts                   # Pure TS: recomputeShrunkMean, isKRobust, recomputePredictedRating, summarizeReliabilityDistribution, formatInsightHeadline, formatInsightMarkdown
├── hooks/
│   ├── useInsightsUrlState.ts              # Parse/update URL searchParams an toàn
│   ├── useAnalyticsLabDatasets.ts          # TanStack Query wrappers + useReleaseCapabilities
│   └── useInsightActions.ts                # Live pre-flight GET, write API, batch runner (max 50, conc=3), localStorage done/dismissed
└── components/insights/
    ├── shared/
    │   ├── ReleaseFreshnessBanner.tsx      # Banner độ cũ snapshot (8-30 vàng, >30 đỏ) + legacy warning + nút copy CLI
    │   ├── GlobalInsightFilters.tsx        # Sticky desktop bar / mobile Sheet
    │   ├── ReliabilityBadge.tsx            # Badge đơn cho dòng dữ liệu
    │   ├── ReliabilityDistributionBar.tsx  # Thanh 4 mức + nhãn tỉ lệ (sửa bug B1)
    │   ├── MetricExplainer.tsx             # Popover ⓘ từ metricDefinitions.ts
    │   ├── InsightCard.tsx                 # Card chuẩn: headline, bằng chứng, mini-visual, CTA, dismiss, copy Markdown
    │   ├── ChartTableToggle.tsx            # Toggle "Biểu đồ / Bảng" dùng chung cho a11y
    │   └── EntityDrawer.tsx                # Sheet phải (desktop) / dưới (mobile) render body theo focus entityType
    ├── charts/
    │   ├── ForestPlotChart.tsx             # Recharts ComposedChart + Scatter + ErrorBar + ReferenceLine
    │   ├── QuadrantScatterChart.tsx        # Recharts ScatterChart + ReferenceLine chia 4 góc phần tư
    │   ├── TagSynergyMatrix.tsx            # CSS Grid heatmap top-K (20 desktop / 10 mobile) + keyboard arrow nav
    │   ├── CohortHeatmap.tsx               # CSS Grid cohort × window + pattern cho ô chưa trưởng thành
    │   └── ConsensusScatterChart.tsx       # Recharts ScatterChart + ReferenceLine segment y=x và ±1
    └── views/
        ├── OverviewView.tsx
        ├── TasteView.tsx
        ├── SynergyView.tsx
        ├── JourneyView.tsx
        ├── CreatorsView.tsx
        ├── ConsensusView.tsx
        ├── QualityView.tsx
        ├── ActionsView.tsx                 # @tanstack/react-virtual khi > 100 dòng + slider trọng số what-if
        └── OlapExplorerView.tsx            # Di chuyển từ MedallionOlapLabTab.tsx, lazy-load WASM, thêm CSV export & save config
```

---

## 5. Kiến trúc thực thi Action (`useInsightActions.ts`)

Dùng `client` Axios sẵn có tại [client.ts](../../../frontend/src/api/client.ts) để tự động phát activity trace vào hệ thống observability.

### Quy trình ghi an toàn 4 bước

1. **Pre-flight live check**: gọi `GET /api/manga/{manga_id}` ([manga.py](../../../backend/routers/manga.py)). So sánh `live.read_status` / `live.personal_rating` với giá trị trong snapshot. Nếu đã khác (vd. người dùng đã đọc xong sau thời điểm snapshot) → trả trạng thái `stale_conflict`, không ghi đè và báo rõ lý do.
2. **Gọi API nghiệp vụ hiện có** (tuyệt đối không ghi qua `/api/analytics-lab/*`):
   - Đổi trạng thái đọc / chấm điểm: `PUT /api/manga/{manga_id}` (chỉ gửi trường cần sửa: `{ read_status }` hoặc `{ personal_rating }`).
   - Làm giàu tracker: `POST /api/manga/{manga_id}/enrich-trackers`.
3. **Batch executor**:
   - Giới hạn cứng `MAX_BATCH_SIZE = 50`.
   - Concurrency pool `CONCURRENCY = 3` (tránh dội tải backend & tracker ngoài).
   - Bắt buộc xác nhận bằng shadcn `AlertDialog` trước khi chạy batch (cấm `window.confirm`).
   - Hiển thị thanh `Progress` + `aria-live="polite"` và bảng tổng kết: thành công / bỏ qua (conflict) / lỗi (kèm Retry).
4. **Local persistence tối giản** (chỉ lưu ID & cấu hình, **không** lưu dữ liệu bản ghi/prose):
   - `insights:done:<release_id>`: mảng `manga_id` đã xử lý xong.
   - `insights:dismissed:<release_id>`: mảng `insight_id` đã ẩn.
   - `insights:explorer-config:<preset_id>`: cấu hình viewer Perspective đã lưu.

---

## 6. Design System v2, UI Debt Guard & A11y (WCAG AA)

Tái sử dụng patterns sẵn có từ [patterns/index.ts](../../../frontend/src/components/patterns/index.ts) (`PageShell`, `ChartCard`, `DataState`, `StatCard`, `StatusBadge`, `FilterBar`) và primitives trong `frontend/src/components/ui/`.

### Checklist tuân thủ [check_ui_debt.py](../../../scripts/ci/check_ui_debt.py) (0 vi phạm mới)

| Quy tắc | Cách tuân thủ trong Insight Studio |
|---|---|
| `raw_button` / `raw_input` / `raw_select` / `raw_img` | Dùng `Button`, `Input`, `Select`, `Slider`, `Checkbox`, `Tabs`, `Sheet`, `AlertDialog`, `Popover` từ `@/components/ui/` |
| `legacy_token_class` | Dùng `bg-card`, `bg-muted`, `text-foreground`, `text-muted-foreground`, `border-border`, `text-primary` thay cho `[var(--bg-*/text-*/border-*/brand-*)]` |
| `raw_palette_class` | Cấm `gray/zinc/slate/neutral/stone-*`. Dùng semantic tokens (`bg-success-subtle`, `text-success-foreground`, `bg-warning-subtle`, `bg-destructive-subtle`, `bg-info-subtle`) từ [index.css](../../../frontend/src/index.css) và `CHART_PALETTE` từ [chartTheme.ts](../../../frontend/src/components/analytics/chartTheme.ts) |
| `tiny_text` | Cấm `text-[<=11px]`. Dùng `text-xs` hoặc `text-2xs` |
| `hex_literal` | Cấm mã màu `#...` trong `.tsx` |
| `inline_style` | **Cạm bẫy quan trọng**: Guard cấm cả `style={{...}}` trong `.tsx`! Xem cách xử lý ngay dưới |
| `arbitrary_z_index` / `spinner` / `native_dialog` | Cấm `z-[n]`, `animate-spin` (dùng `Skeleton`), `window.confirm/alert/prompt` (dùng `AlertDialog`) |

#### Cách tránh `inline_style` khi vẽ visualization

- **Heatmap (`TagSynergyMatrix`, `CohortHeatmap`) và thanh độ phủ (`ReliabilityDistributionBar`)**: map giá trị số về **các bậc class Tailwind rời rạc** (vd. 7–9 mức cường độ diverging dùng `bg-success/15`, `bg-success/35`, `bg-success/60`, `bg-destructive/15`…) + class CSS thuần trong [index.css](../../../frontend/src/index.css) cho pattern gạch chéo (`repeating-linear-gradient`) biểu diễn ô thiếu support / chưa trưởng thành.
- **ForestPlot / Scatter / Whisker CI**: render bằng Recharts SVG (`ComposedChart`, `Scatter`, `ErrorBar`, `ReferenceLine`), không dùng `<div style={{ left: ... }}>`.
- **Thanh toán nợ cũ khi di chuyển Explorer**: chuyển `MedallionOlapLabTab.tsx` sang [OlapExplorerView.tsx](../../../frontend/src/components/insights/views/OlapExplorerView.tsx) đồng thời sửa hết **27** `legacy_token_class` và `text-[11px]`, sau đó chạy `python scripts/ci/check_ui_debt.py --update` để kéo baseline xuống.

### Accessibility & Performance

- Mọi biểu đồ có `ChartTableToggle` để chuyển sang bảng dữ liệu `Table` chuẩn HTML (hỗ trợ screen reader & đối chiếu số liệu).
- Không truyền đạt thông tin chỉ bằng màu: luôn kèm pattern (gạch chéo) hoặc nhãn text/icon.
- Các ô trong `TagSynergyMatrix` và `CohortHeatmap` là `Button` focusable, hỗ trợ phím mũi tên di chuyển và `Enter` mở `EntityDrawer`.
- `aria-live="polite"` thông báo số insight sau lọc và tiến độ thao tác batch.
- `ActionsView` dùng `@tanstack/react-virtual` khi danh sách > 100 dòng.
- Responsive `375px` → `1440px+`: không tràn ngang; `GlobalInsightFilters` gập vào `Sheet` dưới `md`; `TagSynergyMatrix` mặc định top 10 tag trên mobile và top 20 trên desktop.

---

## 7. Backend API bổ sung (WP6 — P2 tùy chọn)

Giữ router [analytics_lab.py](../../../backend/routers/analytics_lab.py) **read-only 100%**. Khi triển khai so sánh release (WP6):

- Trong [analytics_lab_service.py](../../../backend/services/analytics_lab_service.py): thêm `list_releases(limit: int = 50) -> list[dict[str, Any]]`.
  - Duyệt các thư mục con của `get_releases_root()`, validate tên bằng `_validate_release_id`, kiểm tra symlink/traversal bằng `_ensure_safe_path`.
  - Chỉ đọc `manifest.json`, trả metadata tóm tắt (không bao giờ lộ đường dẫn tuyệt đối trên đĩa).
  - Sắp xếp mới nhất trước (`created_at` desc) và gắn cờ `is_active`.
- Trong [analytics_lab.py](../../../backend/routers/analytics_lab.py): thêm `GET /api/analytics-lab/releases` trả `list[AnalyticsLabReleaseSummary]` (Pydantic v2).
