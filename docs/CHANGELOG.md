# 📜 Changelog — Manga Reviews Management & AI Vision Lexis System

> **Phiên bản tài liệu**: 1.9.0  
> **Cập nhật lần cuối**: 01/01/2027  
> **Tổng số commit**: 420+ (single contributor: **Huy1411**)  
> **Giai đoạn**: 24/05/2026 → 01/01/2027  
> **Nhánh chính**: `main` (trước đó: `master`)

---

## Quy ước (Conventions)

| Ký hiệu | Loại thay đổi (Change Type) |
|---|---|
| 🚀 Release | Đóng gói milestone, tái cấu trúc hệ thống lớn |
| 🆕 Added | Tính năng mới hoàn toàn |
| 🔧 Changed | Cải tiến, tái cấu trúc, hoặc nâng cấp tính năng có sẵn |
| 🐛 Fixed | Sửa lỗi |
| 🎨 Style | Thay đổi giao diện, CSS, typography |
| ⚡ Perf | Tối ưu hiệu suất |
| 📝 Docs | Cập nhật tài liệu |
| 🏗️ Infra | Hạ tầng, CI/CD, tooling, DevOps |
| ⚠️ Breaking | Thay đổi phá vỡ tương thích ngược |

---

## Bảng tổng hợp Changelog (Change Log Summary Table)

| Phiên bản (Version) | Ngày cập nhật | Hạng mục / Tính năng | Loại thay đổi | Mô tả chi tiết công việc | Người thực hiện | Trạng thái |
|---|---|---|---|---|---|---|
| **v0.26.0** | 01/01/2027 | Centered WCAG AA Dialogs, 3-Mode Chapter Storage Explorer & `<RatingPicker />` | 🎨 Style | Hoàn tất đợt nâng cấp trải nghiệm thông báo, quản lý chapter và chấm điểm: (1) **Centered & WCAG AA Notification/Confirm Dialogs**: thiết kế lại `alert-dialog.tsx` (căn giữa toàn bộ nội dung, `rounded-2xl`, `max-w-md`, `backdrop-blur-xs`, cân bằng nút footer), nâng cấp `button.tsx` `variant="destructive"` sang token ngữ nghĩa tương phản cao (`bg-destructive-subtle` + `text-destructive-foreground` đạt Dark/Light WCAG 2.1 AA), tinh chỉnh `sonner.tsx`, thêm huy hiệu icon tròn `AlertDialogMedia` trong `useAlert.tsx`, `useConfirm.tsx`, `ConfirmActionDialog.tsx`, `ReviewEditor.tsx`, `TierlistBoardPage.tsx`, `CreatorTierlistWorkspace.tsx`, `ActionsView.tsx`, làm lại `TierlistFeedbackModal.tsx` bằng token ngữ nghĩa, chuyển modal ghi đè trong `DetailAuxModals.tsx` sang `<AlertDialog>`, và thêm `frontend/tests/notification-dialogs.spec.ts`. (2) **Storage & Chapter Manager Redesign + Mode-Specific UX**: bỏ khung lồng đôi ở `MangaDetailPage.tsx`, tách `frontend/src/components/manga/chapter-storage/` (`ChapterStorageToolbar.tsx`, `ChapterStorageList.tsx`, `ChapterPagesExplorer.tsx`) rút gọn `ChapterStorageManager.tsx` từ `4,515 → 3,242` dòng (`-1,273` dòng) và thay 3 lệnh `alert()` bằng `showAlert()`; xây dựng 3 chế độ chapter tách biệt (`Grid` thẻ không cắt chữ nút, `List` cột CSS Grid cân đối kèm nút `Đọc ngay` fill khi hover, `Gọn` dòng đơn mật độ cao), Pages Explorer 3 chế độ (`Nhỏ` / `Vừa` / `Chi tiết` dùng `<MediaImage>`), nút đảo chiều `Cũ → Mới`/`Mới → Cũ`, sửa lỗi trùng icon quả địa cầu ở bộ lọc ngôn ngữ, chuyển mẹo sang `<Tooltip>`, thích nghi theo `displayLayout` (`themes.css`), thêm bộ chuyển `Grid`/`List` lưu trạng thái ở `ListDetailPage.tsx`, và thêm `frontend/tests/chapter-storage-manager.spec.ts`. (3) **MangaDex + Letterboxd `<RatingPicker />`**: thêm `frontend/src/lib/ratingScale.ts` (thang `0.0–10.0` bước `0.5` nhãn tiếng Việt + tone WCAG AA) và `frontend/src/components/ui/RatingPicker.tsx` (thanh 10 sao nửa bước tương tác, danh sách 10 bậc kiểu MangaDex kèm nút `.5` nội tuyến, footer `0.5`/`0.0`/`Xóa điểm`, 5 biến thể trigger `hero`/`hero-banner`/`cover-overlay`/`table-cell`/`inline-badge`), tích hợp vào `MangaHeroHeader.tsx`, `MangaListPage.tsx` (Grid/List/Card) và `ActionRowCard.tsx`, cập nhật `manga-detail-mutations.spec.ts`, và thêm `frontend/tests/rating-picker.spec.ts`. (4) **UI Debt Baseline Ratchet**: hạ `frontend/ui-debt-baseline.json` trên 10 chỉ số (`raw_button -47`, `raw_select -8`, `raw_input -2`, `raw_img -1`, `legacy_token_class -195`, `raw_palette_class -138`, `tiny_text -17`, `inline_style -1`, `arbitrary_z_index -1`, `spinner -2`). | Huy1411 | ✅ Đã hoàn thành |
| **v0.25.0** | 31/12/2026 | Display Layout Styles (`classic`/`mangadex`/`cinematic`/`compact`), Anti-Overlap Floating UI & Global Pointer Affordances | 🆕 Added | Bổ sung **4 kiểu hiển thị bố cục** và xử lý dứt điểm lỗi chồng lấp / con trỏ chuột: (1) **Display Layout Styles**: thêm `layout` (`classic`, `mangadex` banner nền ảnh bìa mờ kiểu MangaDex, `cinematic` thẻ kính editorial, `compact` header gọn nhẹ) lưu trong `appearance.v1` (`useAppearance.tsx`, pre-paint `data-layout` ở `frontend/index.html`, `themes.css`), component Stream-Safe `HeroBackdrop.tsx`, cập nhật `MangaHeroHeader.tsx` cùng bộ chọn đồng bộ ở `GlobalSettingsDialog`, `SettingsPage` (4 wireframe preview), `ThemeToggle` và `CommandPalette` (`Shift+T`). (2) **Anti-Overlap Floating Widgets**: chuyển `SteamNotification` lên góc trên phải (`top-[4.5rem]`), chuyển Sonner `Toaster` trong `App.tsx` lên `top-center`, responsive panel mở rộng `DownloadWidget` (`w-[min(calc(100vw-2rem),24rem)]`), và tự ẩn `ScrollToTopButton` khi `DownloadWidget` đang mở. (3) **Global Pointer Cursors & Contrast**: thay `cursor-default` bằng `cursor-pointer` / `data-disabled:cursor-not-allowed` trên `dropdown-menu.tsx` (cả 4 item primitives), bổ sung `cursor-pointer` cho `switch`, `radio-group`, `slider`, `accordion`, `toggle`, mở rộng `@layer base` ở `index.css`, nâng tương phản Light mode ở `detailHelpers.tsx` & `MangaHeroHeader.tsx`, hạ `ui-debt-baseline.json`, và mở rộng `manga-detail-mutations.spec.ts` (14/14) & `appearance-and-motion.spec.ts`. | Huy1411 | ✅ Đã hoàn thành |
| **v0.24.1** | 31/12/2026 | Semantic Bulk AI Audit Export, Keyboard Opt-In Hardening & MangaDetail / Contrast Fixes | 🐛 Fixed | Hoàn tất rà soát toàn hệ thống và khắc phục các lỗi tồn đọng: (1) **Semantic Bulk AI Audit Export**: thêm `GET /api/semantic/pages/summary-by-manga`, `backend/services/semantic/export/progress.py`, nâng cấp `audit_pdf.py` & `record_assembler.py`, expose CORS `Content-Disposition`/`Content-Length`, UI `MangaBulkAuditExportDialog.tsx`, `ExportLiveProgressCard.tsx`, `useExportOperationProgress.ts`, `downloadWithProgress.ts` và tải có thanh tiến trình ở `LiveActivityDrawer` / `PipelinePhaseInspector`. (2) **Keyboard Safety & A11y**: mặc định `singleKeyShortcuts: false` (WCAG 2.1.4 cho bộ gõ tiếng Việt), khóa cứng phím tắt không-modifier bên trong `ReviewEditor`, thêm công tắc bật/tắt ngay trong `ShortcutHelp`, căn phải phím tắt trong `CommandPalette`/`ThemeToggle`/`SettingsPage`. (3) **MangaDetail, Exit Guard & Contrast**: sửa toàn bộ 5 điểm gọi `PUT /api/manga/{id}` về contract `FormData("metadata")` (`useMangaDetailActions`, `useMangaEditForm`, `useAltTitlesEditor` khôi phục `lang|title`, `useInsightActions`), đồng bộ `?review=new|<id>` ở breadcrumb & hợp nhất hộp thoại thoát 3 lựa chọn có trả focus (`ReviewEditor.tsx`, `useDraft.ts`, `navigation.ts`, `MangaDetailPage.tsx`), tự hạ nhẹ độ sáng cho tag màu bão hòa trung bình (`tagContrast.ts`, ví dụ `#ef4444` *Mature* → chữ trắng `>= 5.0:1` WCAG AA) & nâng tương phản dark mode cho `detailHelpers.tsx`, bổ sung `role="dialog"`/`Escape` cho các modal, portal lightbox, giải tên tag ở `LogsActivityTab`, hạ `ui-debt-baseline.json`, và thêm `manga-detail-mutations.spec.ts`. | Huy1411 | ✅ Đã hoàn thành |
| **v0.24.0** | 30/12/2026 | Tierlist Studio & Static Manga Lists (WP0–WP7) | 🚀 Release | Triển khai trọn bộ **Tierlist Studio** và **Danh sách Manga tĩnh** (giữ nguyên tương thích ngược `creator_tierlists` / `/api/tierlists`): (1) **Engine `TierBoard` (`WP0–WP2`)**: nâng cấp kéo thả đa chọn sang `@dnd-kit/react@0.5.4`, hàng tự xuống dòng không cuộn ngang, khóa chiều cao khi kéo, `useBoardHistory` (100 bước undo/redo), `useAutosave` (debounce 1s, single-flight, backoff, `localStorage` draft, 409 conflict & `useBlocker`), chuyển `CreatorTierlistWorkspace` sang `TierBoard` và xóa 3 component cũ (`TierRow`/`TierItemCard`/`UnrankedMangaPool`). (2) **Static Manga Lists & Query Builder (`WP3`)**: tách `manga_query.py`, thêm `pool_filter_service.py` (khoảng UTC nửa mở theo múi giờ + `audit_logs`, `tzdata`), API `/api/manga-lists` (CRUD, clone, resolve lines/JSON/CSV với khớp mơ hồ bắt buộc chọn tay, export JSON/CSV chống formula injection), `$pull` cleanup khi xóa manga, migration đảo chiều `m_20261230_manga_lists_tierboards.py`. (3) **General Tierboards API (`WP4`)**: thêm `/api/tierboards` (pool-preview, CRUD, clone, auto-seed chỉ xếp pool, import-preview/import chống trùng, sync-preview/sync bảo vệ mục thêm tay & đã ẩn), optimistic locking 409 và bảo vệ ảnh bìa stream-safe qua `CoverGuardMiddleware`. (4) **Lists & Studio UI (`WP5–WP7`)**: trang `/lists`, `/lists/:id`, `/tierlists`, `/tierlists/new` (xem trước 300ms, ẩn bìa trước khi tạo, cảnh báo Completed thiếu ngày), `/tierlists/:id` (Import/Sync/Sửa bộ lọc, Xếp nhanh phím `1–9`/`→`/`←`, xuất PNG tự scale giới hạn canvas `16384` + Markdown/JSON, tôn trọng stream-safe), `periodRange.ts` (giờ địa phương, tuần từ Thứ 2), `TriStateTagPicker`, nút `"Lưu kết quả lọc vào list"` / `"Thêm vào list…"`, route nav `g i` / `g r`, và bộ E2E `tierboard.spec.ts` đạt WCAG AA (Desktop & Mobile). | Huy1411 | ✅ Đã hoàn thành |
| **v0.23.0** | 30/12/2026 | Comprehensive UX/UI Upgrade (Phases 0–3): Keyboard Engine, 5-Palette Appearance & Motion, Data Router & Vietnamese Polish | 🚀 Release | Hoàn tất nâng cấp UX/UI toàn diện trên nhánh `feat/ux-upgrade` (tag `ux-phase-0..3`): (1) **An toàn & Nền tảng (Phase 0)**: bộ lọc phím tắt 7 bước chống gõ IME/modifier/repeat/modal, `useDraft.ts` tự lưu/khôi phục bản nháp review, `MangaTabRedirect` (`/manga/:id/:tab` → `?tab=`), modal `AlertDialog` bẫy & trả focus (`native_dialog` `1→0`), tìm kiếm tiếng Việt không dấu (`vietnameseText.ts`), giữ `.animate-spin` khi giảm chuyển động, công tắc thông báo desktop opt-in. (2) **Kiến trúc bàn phím (Phase 1)**: tách `MangaDetailPage.tsx` (6,365 → ~500 dòng) thành module trong `features/manga-detail/`, registry phím tắt tập trung + `ShortcutProvider` 1 listener duy nhất + scope stack (`reader`), hộp thoại trợ giúp `?` (`ShortcutHelp.tsx`), chuỗi phím `g <key>` kèm hint 400ms, ARIA `Tabs` (`1–7`), roving tabindex cho lưới thư viện, nâng cấp `CommandPalette` (gần đây, lệnh theo trang, chế độ `>`), stack `Escape` 1 lớp (đã sửa lỗi lightbox tự chặn `Escape`) và công tắc phím đơn ký tự. (3) **Giao diện & Chuyển động (Phase 2)**: `useAppearance` (`appearance.v1`, đồng bộ hệ thống & đa tab, pre-paint script), 5 bảng màu (`editorial`, `paper`, `sakura`, `screentone`, `contrast` trong `themes.css`), 4 mức motion (`system`/`full`/`subtle`/`off`), hiệu ứng reveal tròn (`applyWithReveal.ts`), Settings Giao diện đầy đủ, `Shift+T` xem trước theme trực tiếp, shimmer AI & stagger grid; kiểm định 10/10 tổ hợp palette × light/dark đạt WCAG 2.1 AA qua `@axe-core/playwright`. (4) **Hoàn thiện & Dọn dẹp (Phase 3)**: Việt hoá UI, gom nhóm hành động `MangaHeroHeader`, hợp nhất toast trên `sonner`, chip lọc/3 empty states/khôi phục cuộn thư viện, nâng cấp reader (preload 2 trang, thanh tiến độ, tự ẩn HUD, lưu tuỳ chọn theo truyện, thẻ chapter kế tiếp, `overflow-x-hidden` trên mobile), Data Router (`createBrowserRouter` + `useBlocker` 3 lựa chọn + View Transition ảnh bìa), micro-effects tuỳ chọn (KPI count-up, AI paragraph reveal, 3D cover tilt, lazy `SakuraPetals`), cờ SVG offline (`CountryFlag.tsx` thay `flagcdn.com`), xoá `MangaReader.tsx` & `tailwind.config.js` cũ. (5) **Chốt nợ UI & Kiểm thử**: hạ `frontend/ui-debt-baseline.json` (`raw_button -37`, `raw_img -21`, `legacy_token_class -94`, `raw_palette_class -129`, `native_dialog 1→0`, `max_file_lines 6383→4542`), sửa mốc `SNAP_DATE` động trong `insightsArrowFixtures.ts`. | Huy1411 | ✅ Đã hoàn thành |
| **v0.22.0** | 27/12/2026 | Stream-Safe Covers, Continuous Blur Studio (0–100%), Safe Cover Zoom & Settings Redesign | 🆕 Added | Triển khai trọn bộ che bìa an toàn cho livestream và tier list (Phase 0 + Phase 1 + Phase 2 + O5 + `preview_covers.py`): (1) **Backend & I5**: `cover_abstraction.py` (lưới nhỏ trước k-means CIELAB với 4 kiểu `mesh`/`cutout`/`mosaic`/`bands`, hỗ trợ cả mức 0–4 và độ mờ liên tục `strength` 0–100%, `ALGO_VERSION="3"`, dùng `KDTree`), `cover_guard.py` (`CoverGuardMiddleware` thuần ASGI đặt trước `CORSMiddleware`, fail-closed, rewrite JSON/SSE, bỏ `If-None-Match`, thêm `Cache-Control: no-store`), `safe_cover_service.py` (cache WebP `safe-covers/v3/...`, kẹp `level` 1..4 / `strength` 1..100), `cover_guard_wiring.py`, `/api/stream-mode` & `/api/covers/safe` (`no-store`), bảo vệ `cover-image` (`?safe=1`) & `cover-proxy`, miễn trừ `safe-covers/` khỏi `optimize_minio_storage.py`, bổ sung `tag_ids` cho tierlist, `scripts/preview_covers.py`, và **O5** truyền `content_rating`/`tag_ids` cho recommendations. (2) **Frontend Studio & Safe Zoom**: `lib/coverSafety.ts` (`getZoomableCoverUrl`), `api/streamMode.ts`, `useMangaBlur.ts` (`BroadcastChannel("manga-stream-mode")` + `visibilitychange` reload, fail-closed `last_enabled`), rewrite URL trong `api/client.ts`, `BlurredCover.tsx`, chỉ báo header `Layout.tsx`, thiết kế lại `StreamModeSettingsFields.tsx` (Studio 2 cột + sticky Live Preview, thanh kéo chung 0–100% lưu thật, 5 nút preset 1 hàng, 4 thanh phân loại, thẻ/nhóm thẻ, cảnh báo ghi đè), mở rộng `GlobalSettingsDialog.tsx` (`sm:max-w-4xl lg:max-w-5xl`, ghim header/footer, chỉ `PUT base-path` khi đổi), cho phép zoom ảnh đã làm mờ + `Esc` trên 4 trang (`MangaListPage`, `MangaDetailPage`, `CoverArtGallery`, `AuthorDetailPage`), và chỉnh token light-mode đạt WCAG 2.2 AA. (3) **Kiểm thử & Tài liệu**: 98 test backend (`test_cover_*.py`, `test_safe_cover_service.py`, `test_stream_mode_api.py`), 12 Playwright E2E (`stream-safe-covers.spec.ts`), đồng bộ `api-routes.md`. | Huy1411 | ✅ Đã hoàn thành |
| **v0.21.1** | 25/12/2026 | Backend Graceful SSE Shutdown, Windows Worker Tree Stop & Frontend Timeout Resilience | 🐛 Fixed | Xử lý dứt điểm lỗi treo `uvicorn --reload` trên các kết nối SSE dài, tiến trình worker mồ côi trên Windows và skeleton treo vô hạn trên frontend: (1) **Graceful SSE Shutdown**: thêm [`backend/core/shutdown.py`](../backend/core/shutdown.py) (cờ shutdown thread-safe, chain/restore signal handler, `wait_for_queue_or_shutdown`), gắn vào lifespan & `timeout_graceful_shutdown=5` trong `backend/main.py`, và cập nhật SSE streams (`semantic`, `vision`, `external_reviews`) thoát ngay khi server tắt hoặc client ngắt kết nối. (2) **Windows Worker & Launcher**: `SemanticWorkerManager.stop()` dùng `taskkill /PID <pid> /T /F` trên Windows cho `subprocess.Popen` thật (giữ `_REAL_POPEN` tương thích unit test) để không sót worker con `arq` dưới shim `uv`; thêm `--timeout-graceful-shutdown 5` vào `scripts/start_app.ps1`/`start_app.sh`/`docs/development.md`; sửa `start_app.ps1` chạy Vite trực tiếp qua `node` (fallback `cmd.exe /c pnpm.cmd`, tránh lỗi `%1 is not a valid Win32 application`) và bổ sung `cmd` vào `$AllowedProcessRegex`. (3) **Frontend Resilience & Vite Watcher**: thêm timeout rõ ràng cho GET đọc/poll (`MangaListPage.tsx` 15s/10s, `semantic.ts` 8s/10s, `useDownload.tsx` 10s), thông báo lỗi tiếng Việt `TIMEOUT` trong `client.ts`, và thêm `server.watch.ignored` (`dist`, `playwright-report`, `test-results`) trong `frontend/vite.config.ts`. (4) **Tests & Docs**: thêm TDD suite `backend/tests/test_sse_shutdown_and_worker_stop.py` (5 test, tổng 46/46 pass) và đồng bộ `docs/reference/api-routes.md` (360 routes). | Huy1411 | ✅ Đã hoàn thành |
| **v0.21.0** | 25/12/2026 | Semantic Audit v4 (`NX-01..NX-10`): DQ Gate v2, Golden Eval Kit, OCR/SFX Polish, Multi-Title Sweep & GPU Profile | 🚀 Release | Triển khai toàn bộ `ref/plan/semantic-audit-v4`: (1) **DQ Gate v2 (`NX-05`)**: nâng `data_quality_report.py` lên `DQ-01..DQ-20` + `DQ-09b` + `--baseline` diff, tự động đính kèm `baseline_export_id`/`baseline_diff` trong `sf_exports` và hiển thị `"Δ so với export trước"` ở `ExportDqReportPanel.tsx`. (2) **Golden CSV Eval Kit (`NX-03`)**: thêm `make_gold_template.py`, `score_gold.py`, collection #23 `sf_eval_runs` (+ migration `m_20261225_semantic_eval_runs_indexes.py`), `gold_csv_service.py` + 3 API `/api/semantic/qa/gold/*`, chặn `gold*/`/`*.gold.csv` trong `.gitignore`, cùng `GoldCsvImportCard.tsx` ở Tab 6. (3) **OCR Latin & SFX (`NX-01`/`NX-02`)**: nâng `txt.ocr` `v1.2.0` (Viterbi tách từ theo ranh giới rút gọn `wordninja._WORDCOST`, luật sửa lỗi phông truyện tranh có phiên bản & `config_hash`, bảo vệ tiếng Việt/CJK, gom dòng theo bóng thoại + JA dọc RTL, thử xoay/lật ảnh khi `low_plausibility`), phân loại cảm thán/onomatopoeia sang `role="sfx"` / `text_validity="valid_sfx"` (`txt.sfx` `v1.1.0`, `rag.page_doc` `v1.2.0`, sửa bug trang chỉ có SFX bị rơi vào fallback `[DIALOGUE]`) — đạt **`21/21 PASS (0 WARN, 0 FAIL)`** trên *Mushroom Bamboo Shoot* (`DQ-18: 0.09→0.00`, `DQ-19: 0.03→0.00`, `DQ-07: 0.03→0.01`, `valid_sfx=8`, `0` rò rỉ thoại). (4) **Calibration & UI Guard (`NX-04`/`NX-10`)**: thêm `MulticlassTemperaturePriorScaler`, `fit_calibration.py` (`--dry-run` trung thực `0` nhãn thật), đồng bộ `TAG_TO_MANPU_MAP` 15 mục và thu gọn nhãn cảm xúc `experimental`/`T0_UNCALIBRATED` trong `<details>` ở `LibraryPageInspector.tsx`. (5) **Multi-Title (`NX-06`), GPU (`NX-09`), Calibration (`NX-07`) & App Shell v2 ADR (`NX-08`)**: chạy `full_local_gpu` trên 4 chương thật (98 trang; peak `5,729 MiB` / `6,144 MiB`, giải phóng về `1,033 MiB`, `0` tiến trình mồ côi), ghi nhận waiver thể loại *Psyren* `DQ-09=angry 0.45` và phát hiện PP-OCR Latin mất dấu tiếng Việt ở *Chainsaw Man* `vi`, thêm `docs/adr-003-app-shell-v2.md` và sửa lỗi tràn ngang `28px` / ép hẹp tiêu đề ở `768px` tablet trong `PageHeader.tsx` phát hiện qua kiểm tra responsive `/insights`. | Huy1411 | ✅ Đã hoàn thành |
| **v0.20.0** | 23/12/2026 | Insight Studio (`/insights`) v1.1→v2.1: Data-Driven Metadata Intelligence, Zero-CLI UI Pipeline & Dynamic Chart Customizer | 🚀 Release | Tách và nâng cấp **Medallion OLAP Lab** thành **Insight Studio** (`/insights`, 10 view; Perspective WASM chuyển sang lazy chunk `/insights?view=explorer`, redirect từ `/analytics?tab=olap-lab` và `/analytics-lab`). Tầng dữ liệu nâng từ 21 Silver / 9 Gold lên **23 Silver / 13 Gold** (`slv_manga_links`, `slv_manga_metadata_rich`, `gld_insight_feed`, `gld_manga_insight_profile`, `gld_fit_backtest`, `gld_ecosystem_and_format_profile`), mô hình Taste-Fit 5 thành phần Exact LOO (`ρ=0.4623`, `MAE +15.05%`), Smart Actions Hub 5 nhiệm vụ có kiểm tra xung đột dữ liệu sống & đồng bộ MangaDex 1-click, cùng guard chặn export URL thô/prose. Bổ sung **Zero-CLI UI Automation** (`AnalyticsPipelineService` `shell=False` + ẩn URI/path log, 4 API mới nâng tổng lên **357 endpoints**, `ReleaseFreshnessBanner` cập nhật/tính lại nhanh/hủy/rollback SHA-256 1-click) và **Dynamic Cohort & Custom Binning Engine** (`dynamicChartEngine.ts`, `GlobalInsightFilters` lọc đối tượng toàn cục, `BinningConfigBar` chia mốc trục X tùy ý, tính lại trực tiếp Taste/Synergy/Creators/Consensus). | Huy1411 | ✅ Đã hoàn thành |
| **v0.19.0** | 21/12/2026 | Semantic Audit v3 Real-Data Quality Overhaul (`RD-01..RD-12`) & DQ Gate | 🚀 Release | Nâng cấp toàn diện chất lượng trích xuất dữ liệu thật (`15/15 PASS`, `0 WARN`, `0 FAIL` trên 30 trang *"Mushroom Bamboo Shoot"* `exp-1d77f43f5ca8` vs `9 FAIL / 5 WARN` trước đó): ưu tiên `manga109_yolo` ONNX ở `cur.t2_layout`/`bun.layout` (`v1.1.0`, bóng thoại xác thực theo chữ, `SPLASH_PAGE` `27% -> 0%`), nối `rag.page_doc` (`v1.1.0`) với `txt.ocr`/`ctx.tags`/`txt.sfx`, định tuyến OCR 2 pha theo từng vùng + tách từ Latin `wordninja` + cổng `plausibility` + `benchmark_ocr.py`, softmax hiệu chỉnh `bun.links` (`OFFPANEL`/`NARRATION`, nhãn trung thực `proximity_v1`), nhận diện nét đứt pháp tuyến tuần hoàn ở `txt.bubble_type` (`v1.2.0`), trừ nền SigLIP2 & `unknown` ở `chr.emotion_manpu`, suy luận góc máy từ `ctx.tags`/depth ở `cin.shot_angle`, export `compact=true` mặc định (`87.7 KB` median, `-72.5%`) + đủ `provenance.models`, sửa `seq.reid` trùng ID cục bộ & `sequence_executor` provenance (`0` stale), hợp đồng I/O kiểm AST cho toàn bộ 41 stage (`io_contracts.py` + 30 fixture hình dạng thật đã tẩy bản quyền), và cổng kiểm định chất lượng dữ liệu CLI/API/UI (`data_quality_report.py`, `POST/GET /api/semantic/exports/{export_id}/dq-report`, `ExportDqReportPanel.tsx`, `docs/semantic/data-quality-baseline.md`). | Huy1411 | ✅ Đã hoàn thành |
| **v0.19.0** | 21/12/2026 | UI Shell v2, Design System v2 & CI UI Debt Ratchet Guard | 🎨 Style | Tái cấu trúc app shell và Design System v2: `Layout.tsx` + `navigation.ts`, `CommandPalette` (`Ctrl+K`), `GlobalSettingsDialog`, trang `/settings` (`SettingsPage.tsx`), `/design-system` (`DesignSystemPage.tsx`), `NotFoundPage`, mở rộng thư viện `shadcn/ui` primitives (`accordion`, `alert`, `breadcrumb`, `command`, `dropdown-menu`, `hover-card`, `input-group`, `kbd`, `label`, `radio-group`, `sheet`, `slider`, `sonner`, `switch`, `table`, `textarea`, `toggle`, `toggle-group`) và `components/patterns/`; tích hợp cổng khóa nợ UI tự động trong CI (`scripts/ci/check_ui_debt.py`, `frontend/ui-debt-baseline.json`, `test_ui_debt_guard.py`, `app-shell-v2.spec.ts`). | Huy1411 | ✅ Đã hoàn thành |
| **v0.18.3** | 19/12/2026 | Semantic Tab 7 Exports UX/Notes Overhaul & `seq.*`/`cin.depth` Hardening | 🔧 Changed | Nâng cấp toàn diện Tab 7 (`7. Xuất dữ liệu`, tách `ExportCard.tsx` và `ExportToolbar.tsx`): thêm badge `Mới nhất`, trạng thái thực tế (`Thành công` / `Một phần` / `Thất bại` / `Đã hết hạn`), thời gian tạo/hạn lưu chuẩn `vi-VN`, dung lượng dễ đọc (`formatBytes`), nguồn & tên truyện tự làm giàu cho cả bản ghi cũ (`_enrich_export_docs`), ghi chú tùy chọn khi tạo (`POST /api/semantic/exports`), sửa/xóa ghi chú inline (`PATCH /api/semantic/exports/{export_id}`), ghi chú tự động từ Auto-Pipeline Phase 4, tìm kiếm/lọc/sắp xếp (mặc định mới nhất trước); sửa lỗi thực thi `seq.reid`/`seq.*` với single-page payload (`normalize_stage_page_map`); bổ sung retry FP32 & lọc `np.isfinite` cho `cin.depth` (`depth_anything_v2_small`) khi tràn số FP16; sửa 7 chẩn đoán Pyrefly trong `scripts/semantic/pilot_vlm.py`. | Huy1411 | ✅ Đã hoàn thành |
| **v0.18.2** | 14/12/2026 | Semantic Audit v2 (`BF-01..BF-08`, `UX-01..UX-14`, `P-01..P-11`) & Live Telemetry | 🔧 Changed | Hoàn thiện kiểm toán v2 (bộ sưu tập `sf_*` lên 22 collections gồm `sf_ops_tasks`): lưu trữ secret tách khỏi MongoDB (`adr-secret-storage.md`), drawer theo dõi tiến trình trực tiếp (`LiveActivityPill`), ngân sách UX tĩnh (`ux_budget.json`, `check_ux_static.py --strict`, `semantic-ux-audit.spec.ts`), GC định kỳ cho `sf_exports` hết hạn, bulk HITL resolve, và script `start_app.sh`/`stop_app.sh` cho Linux/WSL2. | Huy1411 | ✅ Đã hoàn thành |
| **v0.18.1** | 07/12/2026 | UX/UI Overhaul, Cursor Affordances & Automated Geometry Audit | 🎨 Style | Chuẩn hóa cursor tương tác (`pointer` / `not-allowed` / `default`) toàn hệ thống; sửa containment cho `ScrollArea` (hết tràn đè footer ở `MangaSearchPicker`), `Popover`, `Dialog`, `Select`; bổ sung nút thu gọn sidebar desktop (`Layout.tsx`); cải tổ bố cục `Semantic Lab` (lưới `PageGrid` tính cột động kèm mật độ `To`/`Vừa`/`Gọn`, filter chip trạng thái, banner quét nhanh `PENDING`, Zoom Trước/Sau, ẩn/hiện panel hai bên ở Tab 2, mở rộng log/search ở Auto-Pipeline, Extract, Runs, Library, zoom ảnh `CurationList`, scroll `SemanticGuideTour`); sửa tràn ngang mobile `375px` & guard `entity_id` ở `AuditLogsPage.tsx`; bật scroll ngang bảng rộng (`ChapterStorageManager`, `MetadataComparisonDrawer`); xây dựng bộ test bất biến hình học Playwright (`uxInvariants.ts`, `ux-audit-semantic.spec.ts`, `ux-audit-pages.spec.ts`, `pnpm --dir frontend run test:ux-audit`) và nâng cấp `scripts/visual_responsive_check.py` (`--all-routes`, `1024x768`, `1440x900`, `--html-report`). | Huy1411 | ✅ Đã hoàn thành |
| **v0.18.0** | 07/12/2026 | Semantic Auto-Pipeline Orchestrator, Guided Tour & GUI Control Plane | 🆕 Added | Bổ sung bộ điều phối **Auto-Pipeline** 4 pha chạy ngầm qua ARQ (`pipeline_service.py`, collection `sf_pipeline_runs` — nâng tổng lên 21 collection `sf_*`, migration `m_20261207_semantic_pipeline_indexes.py`, `AutoPipelineDialog`, `PipelineRunsPanel` kèm stepper, log chi tiết từng pha và cổng dừng/tiếp tục `REVIEW`), bộ chọn truyện tìm kiếm toàn thư viện `MangaSearchPicker` & lối tắt từ `MangaDetailPage`, cơ chế bật/tắt hướng dẫn trực tiếp (`Gợi ý` `HelpPin` + `Tour hướng dẫn` 14 bước có mũi tên), Tab 8 `Cài đặt & Vận hành` GUI Control Plane + script `start_app`/`stop_app`, cùng nâng cấp UI `AnalyticsPage`, `DownloadsPage`, `SyncManagerPage` (`ui-ux-overhaul.spec.ts`). | Huy1411 | ✅ Đã hoàn thành |
| **v0.17.2** | 05–06/12/2026 | Semantic Hardening (AF-01..AF-17) & GPU Runtime Pool (UP-01..UP-11) | 🔧 Changed | Hoàn thiện 17 hạng mục kiểm toán `AF-01..AF-17` (atomic reclaim, `SemanticGpuLock` heartbeat & tôn trọng translation GPU, chuẩn hóa `sf_stage_runs.state`, `qa.vlm_consistency`, ONNX `yolo_layout` + offline `manga_ocr`, lane test MongoDB 7 thực, failure-injection matrix) và `UP-01..UP-11` (inference GPU thực 8 checkpoint permissive, `sf-runtime/2` warm session pool, HITL undo `U`, metrics/alert banner, CI consistency guard & readiness artifact). | Huy1411 | ✅ Đã hoàn thành |
| **v0.17.1** | 03/12/2026 | MangaDex Cover Proxy, Sync Error Handling & Recommendation Cover Fallbacks | 🔧 Changed | Bổ sung `GET /api/mangadex/cover-proxy` với kiểm soát URL an toàn (`uploads.mangadex.org/covers/`), chuẩn hóa lỗi `MangaDexSyncError` (HTTP 502) khi đồng bộ metadata, fallback ảnh bìa cục bộ trong `RecommendationService` & `RecommendationsPanel.tsx`, cùng kiểm thử hồi quy `test_mangadex_sync_regressions.py` và `test_recommendations_covers.py`. | Huy1411 | ✅ Đã hoàn thành |
| **v0.17.0** | 03/12/2026 | Semantic Feature Extraction System (Phases 0–7) | 🚀 Release | Triển khai toàn diện phân hệ **Semantic Feature Extraction** (`SF-000`–`SF-702`, mặc định tắt `SEMANTIC_ENABLED=false`, không làm biến đổi thư viện `pages/*`): nền tảng 41 stages + `services/semantic-runtime` ONNX/PyTorch tách biệt, LanceDB + MongoDB `sf_*` + MinIO `semantic/*` 6-step WAP idempotent, tinh tuyển đa tầng (`cur.*`), chọn trang đa-manga & Page Sets, Page Bundle v1 + trích xuất CPU (`vis.tone_motion`, `cin.*`, `txt.*`), ONNX GPU (`ctx.tags` WD-SwinV2 v3, `chr.pose` DWPose 133-kpt), VLM privacy opt-in 2 lớp + `qa.vlm_consistency` + `qa.grounding` + QA Gate (CRC, PSI drift lock `>=0.25`, HITL, Golden Set, LURE), chuỗi tự sự (`seq.reid` `experimental`, `seq.scene`, `seq.mnkg`, `seq.coref`, `seq.flashback`, `seq.memory`), `cin.depth` (Apache-2.0 Small + NC gate), `cin.transition` McCloud 6 lớp, Hybrid RRF + MNKG search, OpenLineage JSONL + Parquet export, PCA/SQ8 compression, UI `/semantic-lab` 7 tab & lớp phủ đọc truyện mặc định tắt `ReaderSemanticOverlay`. | Huy1411 | ✅ Đã hoàn thành |
| **v0.16.0** | 28/11/2026 | Medallion Analytics Lakehouse & Native OLAP Tab | 🆕 Added | Xây dựng pipeline phân tích ngoại tuyến `analytics/` (Bronze Parquet -> DuckDB/dbt 21 Silver & 9 Gold marts -> PyArrow IPC stream với privacy guard và immutable manifest), bổ sung `/api/analytics-lab/*` read-only serving (`analytics_lab.py`, `analytics_lab_service.py`) và tích hợp **Perspective WASM** bản địa thành tab riêng **Medallion OLAP Lab** (`/analytics?tab=olap-lab`) trong `AnalyticsPage.tsx` (1 sidebar `Analytics` duy nhất, không ảnh hưởng các tab cũ). | Huy1411 | ✅ Đã hoàn thành |
| **v0.15.0** | 25/11/2026 | Remove Embedded Manga Reader Subsystem | 🔧 Changed | Gỡ bỏ hoàn toàn phân hệ đọc truyện nhúng `manga-reader/` (backend FastAPI/PostgreSQL, Web SPA, Android Kotlin/Java, Docker stack `mr_*`) khỏi repository; hệ thống đọc truyện tách độc lập và tiêu thụ dữ liệu qua External Source Connector. Dọn `.gitignore` và cập nhật tài liệu hệ thống. | Huy1411 | ✅ Đã hoàn thành |
| **v0.15.0** | 25/11/2026 | External Source Connector & ngrok Gateway | 🆕 Added | Bổ sung ASGI gateway độc lập (`backend/connector_app.py`, cổng `8001`) cùng `/api/connector/v1/*` phục vụ gói `manga-reader-package:2.0`, proxy media Zero-Copy từ MinIO, CDC webhooks (HMAC-SHA256) & pull feed, `ConnectorExposureMiddleware`, UI `ConnectorGatewayModal` trên `/datalake-pool`, và script `scripts/start_connector_ngrok.ps1`. | Huy1411 | ✅ Đã hoàn thành |
| **v0.14.0** | 13/11/2026 | Analytics Speed Optimization ($facet, Redis & Indexes) | ⚡ Perf | Hợp nhất pipeline MongoDB `$facet` + `asyncio.gather()` trong `AnalyticsService`, cache-aside Redis (`analytics:*`, TTL 180s) + invalidation hooks trên toàn bộ mutation, đánh compound ESR index (`m_20261113_analytics_indexes.py`), tối ưu Frontend `AnalyticsPage` (`requestAnimationFrame`, `AbortController`, client cache 60s, `React.memo`, tắt Recharts SVG animation nặng) kèm suite `test_analytics_performance.py`. | Huy1411 | ✅ Đã hoàn thành |
| **v0.14.0** | 13/11/2026 | UX/UI Motion Overhaul (Main Web, Reader Web & Android) | 🎨 Style | Nâng cấp hệ thống animation chuyển layout/tab/dialog (`MotionPrimitives`, custom confirm dialogs thay native confirm), hoàn thiện switcher grid/list + Reader HUD mượt mà đồng bộ trên Web SPA, `manga-reader/web` và `MangaReader-Android`. | Huy1411 | ✅ Đã hoàn thành |
| **v0.13.5** | 04/11/2026 | Manga Reader System v2.0 (Web, Java Android & Data Lake ETL) | 🚀 Release | Tái cấu trúc `manga-reader/backend`, bổ sung Web SPA (`manga-reader/web`), native Java Android app (`MangaReader-Android`), Data Lake Pool -> Manga Reader ETL connector (UC-2.3), CDC webhook & seed demo accounts. | Huy1411 | ✅ Đã hoàn thành |
| **v0.13.0** | 18/10/2026 | ELK Observability Stack & Structured Logging | 🆕 Added | Kiến trúc ELK Stack hoàn chỉnh: ecs-logging, structured logging với dynamic secret redaction & request tracing (`X-Trace-Id`), Elasticsearch sync worker, 3-tab Observability Center trên `/audit-logs` với Native ECS Log Viewer và Kibana Embed. | Huy1411 | ✅ Đã hoàn thành |
| **v0.13.0** | 18/10/2026 | Real MangaTranslator Engine Integration | 🚀 Release | Tích hợp engine MangaTranslator thực tế trên GPU GTX 1660 Ti (CUDA), YOLOv8 speech bubble detector, Gemini 2.5 Flash Lite dialogue translator, isolated Python runtime runner, và dynamic hardware/engine readiness probing. | Huy1411 | ✅ Đã hoàn thành |
| **v0.13.0** | 18/10/2026 | Manga Reader Performance & Progressive Streaming | ⚡ Perf | Non-blocking progressive image streaming (trang tải xong hiển thị tức thì, ưu tiên tuyệt đối cho `?page=x`), hàng đợi nạp trước thông minh (`useMangaPreloadQueue`), Skeleton shimmer giữ chỗ theo đúng tỷ lệ gốc (`aspectRatio: width / height`). | Huy1411 | ✅ Đã hoàn thành |
| **v0.13.0** | 18/10/2026 | Reader Boundary Navigation & Panel Detector Modal | 🐛 Fixed | Điều hướng cross-chapter liền mạch: lùi chapter chuyển về trang cuối cùng (`?page=last`), chạm giới hạn 2 đầu tự động thoát về Manga Details. Kết nối và hiển thị `PanelDetailModal` khi click nút "Chi tiết" trong Panel Words Detector. | Huy1411 | ✅ Đã hoàn thành |
| **v0.12.0** | 14/10/2026 | Creator Tier List Maker | 🆕 Added | Thiết kế models, database indexes, migration cho Creator Tierlists. Implement `TierlistService` + REST router endpoints (CRUD, reorder, snapshot, restore) kèm unit tests. Xây dựng frontend components (`TierlistMaker`, `TierRow`, `TierPoolArea`, `TierlistFeedbackModal`), tích hợp tab Creator Tierlist vào `AuthorDetailPage`, resizable 2-column split layout, custom feedback modals thay thế native alert/confirm. | Huy1411 | ✅ Đã hoàn thành |
| **v0.12.0** | 14/10/2026 | Typography & Font Rendering | 🎨 Style | Tối ưu hiển thị font tiếng Việt với Be Vietnam Pro và Inter, cải thiện Vietnamese diacritics rendering trên toàn hệ thống. | Huy1411 | ✅ Đã hoàn thành |
| **v0.11.0** | 12–13/10/2026 | Multi-Source Ingestion Architecture (PR00–PR08) | 🚀 Release | Kiến trúc multi-source hoàn chỉnh qua 9 PR tuần tự: ADR & MangaFire live spike → contracts & registry → identity schema & migration → media staging & download plan → lifecycle epoch fencing & slot reconciliation → MangaFire provider adapter & download pipeline → metadata enrichment & merge preview & field locks → slot-based reader navigation & ReleaseSwitcher → acceptance matrix verification & documentation sync. | Huy1411 | ✅ Đã hoàn thành |
| **v0.11.0** | 13/10/2026 | Storage & Downloader UX | 🔧 Changed | Khôi phục rich MangaDex downloader UX, 3-column chapter card grid, spacious multi-source dialog layout. Sửa 409 Conflict bằng source linkage & auto_link trong download plans. Thêm deselect-all chapters action, detailed URL resolution progress pipeline. | Huy1411 | ✅ Đã hoàn thành |
| **v0.11.0** | 13/10/2026 | Chapter Storage Manager | 🆕 Added | Chapter metadata editing inline, live progress bars, scalable language filter, và UI overhaul toàn diện cho Storage Manager. | Huy1411 | ✅ Đã hoàn thành |
| **v0.11.0** | 13/10/2026 | CI/CD Fixes | 🐛 Fixed | Unit tests cho multisource download plan trở nên hermetic, mock MinIO staging để test không phụ thuộc hạ tầng. | Huy1411 | ✅ Đã hoàn thành |
| **v0.10.0** | 09/10/2026 | Multi-Format Chapter Export | 🆕 Added | Xuất chapter đã tải thành PDF, ZIP, CBZ hoặc thư mục ảnh. Real-time SSE progress bar, tích hợp mở thư mục trực tiếp trong Windows Explorer. | Huy1411 | ✅ Đã hoàn thành |
| **v0.10.0** | 09/10/2026 | Review Editor Enhancements | 🔧 Changed | Thêm nút & shortcut Clear Formatting (`Ctrl+\`), sticky word count dock không chồng lấp, sửa layout header bị co, thêm bullet clearing, khôi phục smooth width preset animation trên review canvas. | Huy1411 | ✅ Đã hoàn thành |
| **v0.9.0** | 05/10/2026 | Translation Studio & Reader Translation | 🆕 Added | Tích hợp Manga Reader Translation Studio: isolated runtime envelope, reader split-view comparison (clip-path slider), dedicated studio workspace (`/translation`) với 7-tab console, pure-canvas Pillow re-rendering (Zero LLM), legacy fonts scan, profile typesetting font selector. ErrorBoundary cho crash safety. | Huy1411 | ✅ Đã hoàn thành |
| **v0.9.0** | 05/10/2026 | Translation Pipeline Fixes | 🐛 Fixed | Persist `page_uid` trong `chapter_service`, backfill pages, `page_number` fallback trong `job_service`. In-process execution fallback, update parent job state, sửa MinIO client initialization. Resolve static import error cho `probe_compatibility` via service delegation. | Huy1411 | ✅ Đã hoàn thành |
| **v0.8.0** | 04–05/10/2026 | Analytics Overhaul & KPI Deck | 🆕 Added | Tái cấu trúc Analytics tabs, thêm Reviews Management tab, AI corpus export. Storytelling KPI deck, multi-view read status card. Sửa focus outline, clipping trong rating tiers và bar distribution. Mở rộng page containers full width toàn bộ main tabs. | Huy1411 | ✅ Đã hoàn thành |
| **v0.8.0** | 04/10/2026 | CI/CD Pipeline Hardening | 🐛 Fixed | Chỉ định pnpm version, thêm Redis service container cho backend tests. Thêm `@tiptap/core` vào dependencies cho strict pnpm resolution. | Huy1411 | ✅ Đã hoàn thành |
| **v0.7.0** | 01–02/10/2026 | AI Tooling & Developer Experience | 🏗️ Infra | Cấu hình CodeGraph MCP knowledge graph, agent governance rules. Tích hợp ast-grep, repomix, ruff, biome tooling ecosystem. Migrate frontend từ npm → pnpm, backend từ pip → uv. Thiết lập autonomous agent skills system (TDD, Architecture Guard, DB Migration Safety, UI/UX Design, CI/CD Guardian). | Huy1411 | ✅ Đã hoàn thành |
| **v0.7.0** | 02/10/2026 | Redis Caching & ARQ Workers | 🆕 Added | Tích hợp Redis caching layer (`manga:detail`, `reviews:manga`) với auto-fallback khi Redis offline. ARQ async worker cho OCR tasks (`process_manga_panel_ocr`). Docker Compose cho Redis Alpine. | Huy1411 | ✅ Đã hoàn thành |
| **v0.7.0** | 02/10/2026 | shadcn/ui Design System | 🚀 Release | Khởi tạo shadcn/ui design system (`radix-nova`), visual test runner, UI/UX skill governance. Thay thế ad-hoc styling bằng semantic Tailwind tokens (`bg-background`, `text-foreground`, `brand-orange`, `brand-coral`). | Huy1411 | ✅ Đã hoàn thành |
| **v0.7.0** | 02/10/2026 | Vision Pipeline V3 | 🆕 Added | Kiến trúc Vision Pipeline V3: evaluation metrics, regression suite, panel detail inspector modal, technical AI report generator. Embed raw original page images trước extracted panels trong audit reports. | Huy1411 | ✅ Đã hoàn thành |
| **v0.7.0** | 02/10/2026 | CI/CD Pipeline | 🏗️ Infra | Implement GitHub Actions CI/CD pipeline với aggregate `ci-gate`. CI Guardian skill. Gitleaks CLI với allowlist. Playwright visual testing. Automated CodeGraph memory sync qua post-commit hook. | Huy1411 | ✅ Đã hoàn thành |
| **v0.7.0** | 02/10/2026 | Documentation & AI Readiness | 📝 Docs | Triển khai remote AI context architecture (`docs/ai-context.md`, `docs/architecture.md`, `docs/code-map.md`), Mermaid diagrams (ERD, sequence diagrams), anti-drift tooling (`check_docs.py`, `generate_api_routes.py --check`). | Huy1411 | ✅ Đã hoàn thành |
| **v0.7.0** | 01/10/2026 | OCR Pipeline Enhancements | 🔧 Changed | Nâng cấp manga panel words detector: bilingual support (EN/JP), bubble extraction mode. System-wide panel scanner, enhanced concurrency. MangaOCRService post-processing. Sửa spacy wheel timeout, implement scan cancel mechanism. | Huy1411 | ✅ Đã hoàn thành |
| **v0.6.0** | 29–30/09/2026 | Manga Reader & Chapter Storage | 🆕 Added | Backend: chapter storage models, service, folder importer, reader APIs, downloader integration. Frontend: MangaReader (Webtoon/Single/Double page modes), ChapterStorageManager với Drive-like explorer. Revamp tabs layout, dedicated reader page, multi-group translation merge. | Huy1411 | ✅ Đã hoàn thành |
| **v0.6.0** | 30/09/2026 | Vision & Dialogue Pipeline | 🆕 Added | Implement AI vision & dialogue extraction pipeline: RapidOCR (PP-OCRv4), spaCy NLP lemmatization, cascading constraints. Panel & Dialogue Lexis tab, visual search, interactive dictionary popover, golden focus frame. Library-wide Panel Words Detector sidebar tab với global search. | Huy1411 | ✅ Đã hoàn thành |
| **v0.6.0** | 30/09/2026 | Download & Storage Optimization | ⚡ Perf | Tối ưu batch downloads, ngăn backend freeze. Multi-language download filtering, manga reader language sequencing. Advanced chapter pagination (custom page sizes, smart navigation, quick jumper). Preserve MangaDex volume và rich metadata. | Huy1411 | ✅ Đã hoàn thành |
| **v0.6.0** | 30/09/2026 | Real-time Progress Dashboard | 🆕 Added | Comprehensive real-time progress dashboard cho folder import, storage, và feed operations. SSE stream tracking. | Huy1411 | ✅ Đã hoàn thành |
| **v0.6.0** | 30/09/2026 | Reader UX Fixes | 🐛 Fixed | Sửa reader overlap, double page mode, zoom controls, chapter image preview lightbox, checkbox fix, volume grouping, batch deselect. Stabilize panel search, API media URLs, mobile navigation. | Huy1411 | ✅ Đã hoàn thành |
| **v0.6.0** | 30/09/2026 | GitHub Preparation | 📝 Docs | Chuẩn bị project cho GitHub: comprehensive README, `.env.example`, clean `.gitignore`, responsive SVG banner. | Huy1411 | ✅ Đã hoàn thành |
| **v0.5.0** | 29/09/2026 | Audit Logs & Data Protection | 🆕 Added | Centralized audit log service, dedicated audit explorer UI, manual manga filter API. Prevent duplicate review creation, protect library manga data. | Huy1411 | ✅ Đã hoàn thành |
| **v0.5.0** | 29/09/2026 | Metadata & Localization | 🔧 Changed | Russian language support, redesign Edit Metadata modal với auto-resizing synopsis. Preserve `cover_url` khi update metadata không thay đổi. | Huy1411 | ✅ Đã hoàn thành |
| **v0.4.0** | 17–18/09/2026 | External Tracker Integration | 🆕 Added | Tích hợp metadata từ AniList và MyAnimeList (external tracker enrichment). Sửa type mapping trong SyncManagerPage. | Huy1411 | ✅ Đã hoàn thành |
| **v0.3.3** | 26/06/2026 | Stability & Windows Fixes | 🐛 Fixed | Sửa creator filtering, cover image recovery, Windows file path download errors. Giải quyết các vấn đề tương thích trên môi trường Windows. | Huy1411 | ✅ Đã hoàn thành |
| **v0.3.2** | 09–11/06/2026 | Advanced Analytics & Visualizations | 🆕 Added | Tag distributions & rating score visualizations. Enhanced tooltips contrast, rankings indices, percentages. Rank badges & pool percentage cho Score Averages và Creator Distributions. Timestamp sorting, real-time import progress stream UI, refined creator biography layout. | Huy1411 | ✅ Đã hoàn thành |
| **v0.3.2** | 08/06/2026 | Sync Manager Dashboard | 🆕 Added | Sync manager dashboard, active background abort controls, cover gallery sync, recommendations contrast/filter fixes, auto-sync on import. | Huy1411 | ✅ Đã hoàn thành |
| **v0.3.2** | 09/06/2026 | Manual Manga & Tags | 🔧 Changed | Nâng cấp form thêm manga thủ công: original language, demographic, content rating, volumes, chapters. Resolve duplicate Romance tags, tag counts via aggregation, tag statistics UI. | Huy1411 | ✅ Đã hoàn thành |
| **v0.3.1** | 04–07/06/2026 | Timeline & Authentication | 🆕 Added | Completed manga completion timeline chart, date range filters, timeline range controls, data grouping, date picker validation. OAuth2 fallback cho MangaDex API. `mangadex_access.txt` fallback configuration. | Huy1411 | ✅ Đã hoàn thành |
| **v0.3.1** | 08/06/2026 | Backend Security | 🐛 Fixed | Escape regex metacharacters trong search queries và creator name lookup để ngăn ReDoS injection. | Huy1411 | ✅ Đã hoàn thành |
| **v0.3.0** | 29–31/05/2026 | Rich Review Editor (TipTap) | 🆕 Added | Enhance review editor: resizable images, tables, YouTube embed, video/audio uploads, file attachments. Sticky action bar, dynamic formatting toolbar stacking. Image cropping, table bubble menu, BubbleMenu integration. | Huy1411 | ✅ Đã hoàn thành |
| **v0.3.0** | 29/05/2026 | Metadata CRUD | 🔧 Changed | Mở rộng manga metadata CRUD, sửa review images MinIO bucket policy. | Huy1411 | ✅ Đã hoàn thành |
| **v0.3.0** | 30–31/05/2026 | Library Filtering & Navigation | 🔧 Changed | Multi-selection read status filters (includes/excludes). Percentage labels trên pie charts. Fix grid/card view click navigation. MangaListPage navigation sync filter state to URL. | Huy1411 | ✅ Đã hoàn thành |
| **v0.3.0** | 31/05/2026 | Livestream Mode | 🆕 Added | Hide rating option trong livestream settings, blur scores trong frontend views. | Huy1411 | ✅ Đã hoàn thành |
| **v0.2.1** | 28/05/2026 | Publication Year Analytics | 🆕 Added | Publication year distribution chart, multi translation groups download support. Template quick-fill cho year epoch custom ranges. Read status breakdown mode, zoom in/out controls trên chart. | Huy1411 | ✅ Đã hoàn thành |
| **v0.2.0** | 27/05/2026 | Download Manager Robustness | 🔧 Changed | Task recovery, skip-completed optimization, manual resume, idle polling optimization. Real-time progress updates và progress bar UI cho duplicate image scanning. | Huy1411 | ✅ Đã hoàn thành |
| **v0.2.0** | 26/05/2026 | Livestream Mode & Interactive Detail | 🆕 Added | Implement Livestream Mode (Cover Blur) settings & rendering, interactive status/rating selects trên detail page. | Huy1411 | ✅ Đã hoàn thành |
| **v0.2.0** | 26/05/2026 | Tags & Import System | 🔧 Changed | GroupedTagSelector with search filter, CreatorLiveSearchInput suggestions cho add manga manually/import. Alt titles CRUD UI, merge alt titles during MangaDex sync. Content Rating Distribution pie chart thay thế Language Origin chart. | Huy1411 | ✅ Đã hoàn thành |
| **v0.2.0** | 26/05/2026 | Downloads Tracking UI | 🆕 Added | Global background download tracking UI, persistent widget, dedicated Downloads Manager page. Path verification button, backend validation route. | Huy1411 | ✅ Đã hoàn thành |
| **v0.1.1** | 25/05/2026 | MangaDex Anti-Block & Networking | 🔧 Changed | User-Agent rotation, proxy support, sync Playwright fallback cho MangaDex. Ngrok tunneling support (allow all hosts, API proxying). Bypass hotlinking checks bằng no-referrer policies trên MangaDex covers. | Huy1411 | ✅ Đã hoàn thành |
| **v0.1.1** | 25/05/2026 | Markdown & Styling | 🆕 Added | Markdown table parsing support cho manga description. Điều chỉnh table header/cells text colors cho optimal contrast. | Huy1411 | ✅ Đã hoàn thành |
| **v0.1.0** | 24/05/2026 | Initial Baseline | 🚀 Release | Khởi tạo project: FastAPI backend + React frontend SPA. Core library management (MangaDex sync, manga CRUD), download system (configurable base path, folder sanitization, title quick-append, feasibility check, download path database sync). Customizable page size selector, sticky toolbar. | Huy1411 | ✅ Đã hoàn thành |
| **v0.1.0** | 24/05/2026 | Image Tools | 🆕 Added | Duplicate scanner & format converter tools với multi-threading backend service. Full-screen zoomable lightbox, group-level Clean Mode selection, group-level Delete Selected. | Huy1411 | ✅ Đã hoàn thành |

---

## Chi tiết từng phiên bản (Detailed Version History)

### v0.25.0 — Display Layout Styles, Anti-Overlap Floating UI & Global Pointer Affordances *(31/12/2026)*

**Tổng quan**: Nâng cấp trải nghiệm thẩm mỹ với 4 kiểu hiển thị bố cục trang chi tiết manga (bao gồm kiểu banner ảnh bìa mờ giống MangaDex), tách biệt vị trí toàn bộ widget/toast nổi để không bao giờ chồng lấp, và bắt buộc con trỏ `pointer` trên mọi control có thể bấm.

| Thay đổi | Chi tiết |
|---|---|
| 🖼️ 4 Kiểu hiển thị & `HeroBackdrop` Stream-Safe | Thêm `AppearanceLayout` (`classic`/`mangadex`/`cinematic`/`compact`) vào `appearance.v1` (`useAppearance.tsx`, pre-paint `data-layout` ở `frontend/index.html`, `themes.css`), component `HeroBackdrop.tsx` (fallback gradient an toàn khi NSFW blur hoặc Stream Mode placeholder), 4 biến thể trong `MangaHeroHeader.tsx`, và đồng bộ bộ chọn ở `GlobalSettingsDialog.tsx`, `SettingsPage.tsx` (4 thẻ wireframe preview), `ThemeToggle.tsx`, `CommandPalette.tsx` (`Shift+T`) |
| 📐 Chống chồng lấp Floating UI | Di chuyển `SteamNotification.tsx` lên góc trên phải (`top-[4.5rem] right-4 sm:right-6`), chuyển Sonner `Toaster` (`App.tsx`) lên `top-center` (`offset: 64px`), thu gọn panel mở rộng `DownloadWidget.tsx` (`w-[min(calc(100vw-2rem),24rem)]`), và tự ẩn `ScrollToTopButton.tsx` khi `DownloadWidget` đang mở |
| 🖱️ Pointer Cursor & Light-Mode Contrast | Thay `cursor-default` bằng `cursor-pointer` / `data-disabled:cursor-not-allowed` cho 4 item primitives trong `dropdown-menu.tsx`, thêm `cursor-pointer` cho `switch`, `radio-group`, `slider`, `accordion`, `toggle`, mở rộng `@layer base` trong `index.css`; nâng tương phản Light mode ở `detailHelpers.tsx` và `MangaHeroHeader.tsx`; hạ `frontend/ui-debt-baseline.json` (`legacy_token_class -3`, `raw_palette_class -11`); mở rộng `manga-detail-mutations.spec.ts` (14/14) và `appearance-and-motion.spec.ts` |

---

### v0.24.1 — Semantic Bulk AI Audit Export, Keyboard Opt-In Hardening & MangaDetail / Contrast Fixes *(31/12/2026)*

**Tổng quan**: Đợt rà soát toàn diện sau `v0.23.0`–`v0.24.0` nhằm vá các lỗi hợp đồng API, bảo vệ tiến trình viết review, chuẩn hóa tương phản WCAG AA trên dark mode và bổ sung xuất gói kiểm định AI hàng loạt kèm tiến trình trực tiếp.

| Thay đổi | Chi tiết |
|---|---|
| 📦 Semantic Bulk AI Audit Export & Progress | `GET /api/semantic/pages/summary-by-manga`, `backend/services/semantic/export/progress.py`, nâng cấp `audit_pdf.py` & `record_assembler.py`, mở CORS `Content-Disposition`/`Content-Length`, UI `MangaBulkAuditExportDialog.tsx`, `ExportLiveProgressCard.tsx`, `useExportOperationProgress.ts`, `downloadWithProgress.ts`, cập nhật `LiveActivityDrawer` & `PipelinePhaseInspector` (nút tải có tiến trình) |
| ⌨️ Keyboard Safety Opt-In & Polish | Chuyển mặc định `DEFAULT_APPEARANCE.singleKeyShortcuts` sang `false` (WCAG 2.1.4), khóa mọi phím tắt không-modifier khi `ReviewEditor` đang mở (`registry.ts`, `useShortcuts.tsx`), thêm công tắc bật/tắt ngay trong `ShortcutHelp.tsx`, căn phải & ẩn phím tắt đơn khi tắt ở `CommandPalette.tsx`, `ThemeToggle.tsx`, `SettingsPage.tsx` |
| 🛠️ MangaDetail FormData, Exit Guard & Contrast | Sửa cả 5 điểm gọi `PUT /api/manga/{id}` sang `FormData` key `"metadata"` (giữ `cover_url` & định dạng `lang|title`), đồng bộ `?review=new|<id>` ở `navigation.ts` / `MangaDetailPage.tsx`, hợp nhất `AlertDialog` 3 lựa chọn khi thoát review chưa lưu có khôi phục focus về nút kích hoạt (`ReviewEditor.tsx`, `useDraft.ts`), nâng cấp `tagContrast.ts` (tự hạ độ sáng màu bão hòa trung gian như `#ef4444` *Mature* đạt `>= 5.0:1` chữ trắng) và dark overrides trong `detailHelpers.tsx`, portal lightbox, `role="dialog"` + `Escape` modal, map tên tag ở `LogsActivityTab.tsx`, cập nhật `manga-detail-mutations.spec.ts` và hạ `frontend/ui-debt-baseline.json` |

---

### v0.23.0 — Comprehensive UX/UI Upgrade: Keyboard Engine, 5-Palette Appearance & Motion, Data Router & Vietnamese Polish *(30/12/2026)*

**Tổng quan**: Triển khai toàn bộ lộ trình nâng cấp UX/UI 4 giai đoạn (Phase 0 → Phase 3) với các tag mốc `checkpoint/pre-ux-upgrade`, `ux-phase-0`, `ux-phase-1`, `ux-phase-2`, `ux-phase-3`.

| Thay đổi | Chi tiết |
|---|---|
| ⌨️ Kiến trúc bàn phím & An toàn bản nháp | `lib/shortcuts/registry.ts` (8-step guard, fallback `e.code` không dấu) + `hooks/useShortcuts.tsx` (`ShortcutProvider` 1 listener, scope stack, chord `g <key>` + hint 400ms), `ShortcutHelp.tsx` (`?`), ARIA `Tabs` (`1–7`), roving tabindex thư viện, `useDraft.ts` tự lưu/khôi phục review, `AlertDialog` bẫy/trả focus (`useConfirm`/`useAlert`), `Escape` 1 lớp bao gồm cover lightbox |
| 🎨 5 Bảng màu, Chuyển động & Hiệu ứng tuỳ chọn | `useAppearance.tsx` (`appearance.v1`, migrate `theme`, đồng bộ `matchMedia`/đa tab, pre-paint), `themes.css` (`editorial`/`paper`/`sakura`/`screentone`/`contrast`), `applyWithReveal.ts`, `Shift+T` live-preview theme picker, `ShimmerStatusText`, KPI count-up (`useCountUp.ts`), AI paragraph reveal, 3D cover tilt/glare & lazy `SakuraPetals.tsx` |
| 🧭 Data Router, Thư viện, Trình đọc & Dọn dẹp | Tách `MangaDetailPage.tsx` (6,365 → ~500 dòng) vào `features/manga-detail/`; Việt hoá copy, gom nhóm nút `MangaHeroHeader`, toast `sonner`, chip lọc/3 empty states; reader preload/progress/next-chapter/mobile `overflow-x-hidden`; Data Router (`createBrowserRouter` + `useBlocker` 3 lựa chọn + View Transition bìa); cờ SVG offline (`CountryFlag.tsx` thay `flagcdn.com`); xoá `MangaReader.tsx` & `tailwind.config.js` |
| ✅ Kiểm thử & Khoá nợ UI | Hạ `frontend/ui-debt-baseline.json` (`raw_button 767→730`, `raw_img 55→34`, `legacy_token_class 4770→4676`, `raw_palette_class 2295→2166`, `native_dialog 1→0`, `max_file_lines 6383→4542`), bổ sung `keyboard.spec.ts`, `review-draft.spec.ts`, `appearance-and-motion.spec.ts` (10/10 WCAG 2.1 AA qua `@axe-core/playwright`), sửa mốc ngày động trong `insightsArrowFixtures.ts` |

---

### v0.22.0 — Stream-Safe Covers, Continuous Blur Studio & Safe Zoom *(27/12/2026)*

**Tổng quan**: Xây dựng lớp bảo vệ ảnh bìa server-side không thể hoàn ngược cho livestream, xuất PNG tier list an toàn, tùy chỉnh độ mờ liên tục `0% – 100%`, zoom an toàn kèm phím `Esc`, và thiết kế lại hộp thoại cài đặt dạng Studio 2 cột.

| Thay đổi | Chi tiết |
|---|---|
| 🛡️ Backend Guard & Abstraction (`I1–I5`) | `cover_abstraction.py` (`ALGO_VERSION="3"`, `KDTree`, lưới nhỏ trước k-means CIELAB, `strength` 1–99 từ `56×84` → `4×6`, `100` = `bands`, `mute_skin`), `cover_guard.py` (`CoverGuardMiddleware` thuần ASGI đặt trước `CORSMiddleware`, rewrite JSON/SSE, `Cache-Control: no-store`), `safe_cover_service.py` (cache WebP `safe-covers/v3/...`, kẹp `level` 1..4 & `strength` 1..100), `cover_guard_wiring.py`, `/api/stream-mode` (`no-store`) & `/api/covers/safe`, bảo vệ `cover-image` (`?safe=1`) & `cover-proxy`, miễn trừ `safe-covers/` khỏi `optimize_minio_storage.py`, và **O5** truyền `content_rating`/`tag_ids` cho recommendations |
| 🎨 Settings Studio 2 cột & Safe Cover Zoom (`I6–I7`) | Thiết kế lại `StreamModeSettingsFields.tsx` (cột trái: 2 công tắc, thanh kéo chung 0–100% lưu thật + 5 nút preset 1 hàng, 4 thanh phân loại, thẻ/nhóm thẻ + cảnh báo ghi đè; cột phải: sticky Live Preview), bỏ hẳn thanh kéo xem thử giả; mở rộng `GlobalSettingsDialog.tsx` (`sm:max-w-4xl lg:max-w-5xl`, ghim header/footer, chỉ `PUT base-path` khi đổi, đồng bộ `streamLoaded`), `MangaEditCoverPreview.tsx`, `useMangaBlur.ts` (`BroadcastChannel` + `visibilitychange`), và `getZoomableCoverUrl` cho phép zoom đúng ảnh `/api/covers/safe` + phím `Esc` trên `MangaListPage`, `MangaDetailPage`, `CoverArtGallery`, `AuthorDetailPage` |
| ✅ Kiểm thử & Tài liệu | 98 test backend (`test_cover_*.py`, `test_safe_cover_service.py`, `test_stream_mode_api.py`), 12 test Playwright E2E (`stream-safe-covers.spec.ts`), `app-shell-v2.spec.ts` (WCAG 2.2 AA & kiểm tra hình học dialog Desktop/Mobile), đồng bộ `api-routes.md`, `code-map.md`, `ai-context.md`, `architecture.md`, `development.md`, `README.md`, `llms.txt` |

---

### v0.20.0 — Insight Studio (`/insights`), Data-Driven v2.0 & Zero-CLI Automation v2.1 *(23/12/2026)*

**Tổng quan**: Nâng cấp phân hệ Medallion OLAP từ một tab Perspective đơn thuần thành **Insight Studio** đầy đủ (`/insights`), tự động hóa 100% pipeline lên giao diện (không cần lệnh CLI) và hỗ trợ lọc nhóm đối tượng / chia khoảng trục X tùy ý trên toàn bộ biểu đồ.

| Thay đổi | Chi tiết |
|---|---|
| 🚀 Route & Kiến trúc `/insights` | Tách menu **"Phân tích"** thành `/analytics` (live MongoDB) và `/insights` (**Phân Tích Chuyên Sâu**, 10 view: Overview, Ecosystem, Taste, Synergy, Journey, Creators, Consensus, Quality, Actions, OLAP Explorer); giải mã Arrow qua `apache-arrow` (`arrowLoader.ts`), Perspective WASM chỉ nạp khi mở `?view=explorer`; redirect tương thích từ `/analytics?tab=olap-lab` và `/analytics-lab` |
| 🆕 Medallion Data v2.0 (23 Silver, 13 Gold) | Thêm `slv_manga_links` (chỉ giữ domain/title, cấm URL thô), `slv_manga_metadata_rich`, `gld_ecosystem_and_format_profile`, `gld_insight_feed` (22 loại insight, FDR), `gld_manga_insight_profile`, `gld_fit_backtest` (7 biến thể, `full_model` `ρ=0.4623`, `r=0.4906`, `MAE=0.9365` vs `1.1024` = **+15.05%**, top-quintile **80.0%**) |
| 🆕 Zero-CLI UI Pipeline Runner (`v2.1`) | Thêm `backend/services/analytics_pipeline_service.py` (single-flight subprocess `shell=False`, ẩn URI/đường dẫn khỏi log) + 4 endpoint mới (`GET /pipeline/status`, `POST /pipeline/run`, `POST /pipeline/cancel`, `POST /releases/{id}/activate` kiểm SHA-256); `ReleaseFreshnessBanner.tsx` cung cấp nút 1-click cập nhật, tính lại nhanh, hủy, thử lại và đổi phiên bản chính |
| 🆕 Lọc Cohort & Custom X-Axis Binning | `dynamicChartEngine.ts`, `GlobalInsightFilters.tsx` (`Nhóm đối tượng đang xét` + `Sheet` mobile), `BinningConfigBar.tsx`, `ChartControlBar.tsx` + nâng cấp `ChartTableToggle.tsx` (CSV/Fullscreen/Search); tính trực tiếp lại Taste, Synergy, Creators và Consensus (thêm chế độ scatter `Gap`) |
| ✅ Kiểm thử & Cổng chất lượng | `analytics/tests/` (gồm `test_phase6_insights_marts.py`), `backend/tests/test_analytics_lab.py` (thêm 5 test pipeline/rollback), `frontend/tests/insights-studio.spec.ts` (**16/16 PASS** Desktop & Mobile + axe WCAG AA), `check_ui_debt.py` (`+0` delta toàn bộ 13 chỉ số) |

---

### v0.19.0 — Semantic Real-Data Quality Overhaul (`RD-01..RD-12`) & UI Shell v2 *(21/12/2026)*

**Tổng quan**: Khắc phục toàn diện khoảng trống chất lượng trên dữ liệu truyện thật (từ `9 FAIL / 5 WARN / 1 PASS` lên **`15 PASS / 0 WARN / 0 FAIL`** trên 30 trang thật), đưa cổng kiểm định chất lượng `DQ-01..DQ-15` và hợp đồng I/O 41 stage vào pipeline, đồng thời chuẩn hóa UI Shell v2 + Design System v2 kèm cổng khóa nợ UI trên CI.

| Thay đổi | Chi tiết |
|---|---|
| 🚀 Real-Data Layout & Curation (`RD-01`, `RD-12`) | `yolo_onnx.py`, `cur.t2_layout` (`v1.1.0`) & `bun.layout` (`v1.1.0`) ưu tiên `manga109_yolo`, lọc bóng thoại xác thực theo chữ (`DQ-01=5.0`, `DQ-02 p95=10`, `DQ-03=1.0`, `DQ-04 SPLASH 27% -> 0%`) |
| 🔧 `rag.page_doc` & OCR Routing (`RD-02..RD-04`) | `rag.page_doc` (`v1.1.0`) đọc đúng `txt.ocr`/`ctx.tags`/`txt.sfx` (`DQ-08=1.0`); `txt.ocr` (`v1.1.0`) định tuyến 2 pha theo từng vùng, tách từ Latin `wordninja`, phóng đại chữ nhỏ 2× + `compute_ocr_plausibility()` (`DQ-05=1.0`, `DQ-06=0.0`, `DQ-07=0.03`), bổ sung `benchmark_ocr.py` |
| 🔧 Feature Quality (`RD-05..RD-08`) | `bun.links` (`v1.1.0`) calibrated softmax + `OFFPANEL`/`NARRATION` (`DQ-15=0.09`); `txt.bubble_type` (`v1.2.0`) periodic normal-sampled dash detector (`DQ-10 NORMAL=0.42`); `chr.emotion_manpu` (`v1.1.0`) blank+batch prior subtraction (`DQ-09=0.28`, `unknown=33`); `cin.shot_angle` (`v1.1.0`) `ctx.tags`/depth inference (`DQ-11` 3 góc) |
| ⚡ Compact Export, Provenance & Re-ID (`RD-09`, `DQ-14`) | Mặc định `compact=true` (`DQ-12=87.7 KB` median, `-72.5%`), đầy đủ `provenance.models` (`DQ-13=0/28`), sửa `sequence_executor.py` provenance và phân tách ID cục bộ liên trang ở `seq.reid` (`v1.1.0`, `DQ-14=0` stale) |
| 🆕 Machine-Checked I/O & DQ Gate (`RD-10`, `RD-11`) | `io_contracts.py` kiểm AST 41 stage + 30 fixture hình dạng thật tẩy bản quyền (`extract_real_shapes.py`); CLI `data_quality_report.py`, API `POST/GET /api/semantic/exports/{export_id}/dq-report`, UI `ExportDqReportPanel.tsx`, báo cáo `docs/semantic/data-quality-baseline.md` |
| 🎨 UI Shell v2 & Debt Ratchet Guard | `Layout.tsx`, `CommandPalette`, `GlobalSettingsDialog`, `/settings`, `/design-system`, `NotFoundPage`, `components/patterns/`, 18 primitives `shadcn/ui` mới, `scripts/ci/check_ui_debt.py` + `frontend/ui-debt-baseline.json` + CI gate |

---

### v0.18.1 — UX/UI Overhaul, Cursor Affordances & Automated Geometry Audit *(07/12/2026)*

**Tổng quan**: Giải quyết triệt để lỗi UX/UI bố cục chật hẹp, tràn `ScrollArea`, thiếu phản hồi con trỏ và bổ sung bộ kiểm thử hình học tự động toàn trang.

| Thay đổi | Chi tiết |
|---|---|
| 🎨 Cursor Affordances | Áp dụng `cursor-pointer` cho nút/control bật, `cursor-not-allowed` cho trạng thái disabled, `cursor-default` cho text/thành phần tĩnh trên toàn hệ thống |
| 🎨 Primitive & Shell Fixes | Sửa viewport containment cho `ScrollArea` (`MangaSearchPicker` cuộn 60/2.874 bộ không tràn đè footer), `Popover`, `Dialog`, `Select`; thêm nút thu gọn sidebar desktop (`Layout.tsx`) |
| 🔧 Semantic Lab Workspace | `PageGrid` tính số cột động theo mật độ (`To`/`Vừa`/`Gọn`), filter chip trạng thái, banner quét `PENDING`, zoom Trước/Sau; ẩn/hiện panel hai bên Tab 2; search/filter cho `ExtractTab`, `RunsTab`, `LibraryTab`, `AutoPipelineDialog`, `PipelineRunsPanel` (120 logs) |
| 🐛 Audit Logs & Tables | Sửa tràn ngang mobile `375px` & guard `entity_id` trong `AuditLogsPage.tsx`; bật scroll ngang bảng rộng ở `ChapterStorageManager` & `MetadataComparisonDrawer` |
| 🆕 UX Geometry Audit Suite | `frontend/tests/helpers/uxInvariants.ts`, `ux-audit-semantic.spec.ts`, `ux-audit-pages.spec.ts` (`pnpm --dir frontend run test:ux-audit`), nâng cấp `scripts/visual_responsive_check.py` (`--all-routes`, `1024x768`, `1440x900`, `--html-report`) |

---

### v0.18.0 — Semantic Auto-Pipeline Orchestrator, Guided Tour & GUI Control Plane *(07/12/2026)*

**Tổng quan**: Cho phép vận hành **Phòng đặc trưng** (`Semantic Lab`) hoàn toàn qua GUI từ thiết lập tới chạy tự động 4 pha, kèm hướng dẫn trực quan có mũi tên.

| Thay đổi | Chi tiết |
|---|---|
| 🚀 ARQ Auto-Pipeline | `pipeline_service.py` + `sf_pipeline_runs` (`21` collections) + `AutoPipelineDialog` + `PipelineRunsPanel`: chạy liền mạch 4 pha (`Curation -> Select -> Extract -> Export`), log từng pha và cổng tạm dừng/tiếp tục `REVIEW` |
| 🆕 Manga Picker & Shortcut | `MangaSearchPicker` tìm kiếm toàn bộ thư viện hoặc dán ID; nút mở thẳng `/semantic-lab` từ `MangaDetailPage` |
| 🆕 Toggleable Guided Tour | Nút `Gợi ý` (`HelpPin` + banner 8 bước) & `Tour hướng dẫn` 14 bước có mũi tên, Back/Next/Jump/Esc tự do, tắt mặc định |
| 🆕 GUI Control Plane (Tab 8) | Quản trị env, worker ARQ, 14 model AI, chính sách QA, bảo trì (GC/reconcile/backfill/BSON backup), bật 1-click từ Global Settings và `pnpm run app:start`/`app:stop` |

---

### v0.13.0 — Observability Stack, Real MangaTranslator, & Reader Performance *(18/10/2026)*

**Tổng quan**: Nâng cấp toàn diện hạ tầng quan sát hệ thống (ELK Stack & ECS logging), tích hợp engine dịch thuật MangaTranslator thực tế (CUDA GPU + Gemini Pro fallback), tối ưu hóa triệt để tốc độ nạp trang truyện (progressive non-blocking streaming & smart preloader queue), sửa lỗi điều hướng ranh giới chapter liền mạch và kết nối modal chi tiết từ vựng/panel.

| Thay đổi | Chi tiết |
|---|---|
| 🆕 ELK Observability Stack | Elasticsearch & Kibana Docker Compose, ecs-logging JSON formatter, dynamic query API, sanitization & secret redaction |
| 🆕 Observability Center UI | 3-tab console tại `/audit-logs` với Native ECS Log Viewer, LogQL search, log detail modal, và Kibana Embed tab |
| 🚀 Real MangaTranslator Engine | Kết nối isolated runner với CUDA GTX 1660 Ti, YOLOv8 speech bubble detector, Gemini 2.5 Flash Lite translation, hardware & engine readiness probe |
| ⚡ Reader Progressive Streaming | Tải và hiển thị độc lập từng trang truyện, ưu tiên độ trễ thấp nhất cho `?page=x` (`fetchPriority="high"`, `loading="eager"`), Skeleton shimmer chuẩn tỷ lệ gốc (`aspectRatio`) |
| ⚡ Smart Image Preloader Queue | Hook `useMangaPreloadQueue` tự động nạp trước các trang kế tiếp vào Browser Cache ngầm với concurrency control |
| 🐛 Seamless Boundary Navigation | Lùi chapter nhảy về trang cuối cùng (`?page=last`), chạm giới hạn 2 đầu tự động thoát về Manga Details, đồng bộ URL `?page` mượt mà |
| 🐛 Panel Detail Modal Integration | Kết nối `PanelDetailModal` vào `PanelWordsDetectorPage` khi bấm nút "Chi tiết" |

---

### v0.12.0 — Creator Tier List Maker & Typography *(14/10/2026)*

**Tổng quan**: Hệ thống Creator Tier List cho phép xếp hạng tác giả/họa sĩ manga theo các tier tùy chỉnh, tích hợp trực tiếp vào trang chi tiết Author. Kèm theo nâng cấp typography hệ thống.

**Commits tiêu biểu**: `a8219a7`, `b30ad3e`, `9e7ad8b`, `9b32994`, `5843e91`, `3333baf`, `b7e44c5`

| Thay đổi | Chi tiết |
|---|---|
| 🆕 Tierlist Models & Migration | Định nghĩa Pydantic models, database indexes trong `backend/database/indexes.py`, migration script |
| 🆕 TierlistService & REST API | CRUD endpoints, reorder tiers, snapshot/restore, unit tests với pytest |
| 🆕 Frontend Tierlist Components | `TierlistMaker`, `TierRow`, `TierPoolArea`, `TierlistFeedbackModal` |
| 🔧 Resizable 2-Column Layout | Split layout với drag handle, giải quyết popover clipping |
| 🔧 Custom Feedback Modals | Thay thế native `alert()` và `confirm()` bằng dialog components shadcn |
| 🎨 Vietnamese Font Optimization | Be Vietnam Pro + Inter font stack, cải thiện Vietnamese diacritics |

---

### v0.11.0 — Multi-Source Ingestion & Chapter Slot Architecture *(12–13/10/2026)*

**Tổng quan**: Kiến trúc multi-source hoàn chỉnh cho phép download và đọc manga từ nhiều nguồn (MangaDex, MangaFire) với source-scoped identity, logical slot coverage, safe metadata merging và user field locks. Triển khai qua 9 Pull Request tuần tự (PR00–PR08).

**Commits tiêu biểu**: `ac65c84`, `c95cc02`..`11854cd`, `5ac9bee`..`e547ad4`, `6925f89`

| PR | Thay đổi | Chi tiết |
|---|---|---|
| PR00 | 🆕 Baseline & Spike | Verification infrastructure, MangaFire live spike, ADR documentation, multi-source fixtures |
| PR01 | 🆕 Contracts & Registry | Provider contracts (`SourceProvider`), URL normalization, MangaDex adapter conversion |
| PR02 | 🆕 Identity & Schema | Source-scoped chapter identity, MongoDB schema migration, logical slot coverage |
| PR03 | 🆕 Media Staging | MinIO staging, download plan service, CAS recovery mechanism |
| PR04 | 🆕 Lifecycle Fencing | Epoch fencing, slot reconciliation, translation source integrity guards |
| PR05 | 🆕 MangaFire Provider | MangaFire adapter, download pipeline integration, multi-source dialog UI |
| PR06 | 🆕 Metadata Enrichment | Merge preview, field locks, comparison drawer cho metadata conflict resolution |
| PR07 | 🆕 Slot-Based Reader | Reader navigation theo slot, `ReleaseSwitcher`, source badges, storage grouping |
| PR08 | 📝 Acceptance & Docs | Acceptance matrix verification, documentation sync, rollout readiness |
| — | 🔧 Downloader UX | Restore rich MangaDex downloader, 3-column grid, deselect-all, URL resolution progress |
| — | 🐛 CI Fixes | Hermetic unit tests, mock MinIO staging |

---

### v0.10.0 — Chapter Export & Editor Polish *(09/10/2026)*

**Commits tiêu biểu**: `e17c917`, `928b4e4`, `fef7a70`, `c92125e`, `001148a`, `48d3102`

| Thay đổi | Chi tiết |
|---|---|
| 🆕 Multi-Format Export | PDF, ZIP, CBZ, Folder export với real-time SSE progress bar |
| 🆕 Explorer Integration | Mở thư mục output trực tiếp trong Windows Explorer sau khi export |
| 🐛 Export Service Fixes | Sửa chapter ID filtering và dict mapping trong `chapter_export_service` |
| 🔧 Clear Formatting | Nút & shortcut `Ctrl+\`, bullet clearing |
| 🔧 Sticky Word Count | Non-overlapping sticky header counter, xóa duplicate bottom dock |
| 🐛 Canvas Animation | Khôi phục smooth width preset animation trên review canvas |

---

### v0.9.0 — Translation Studio & Isolated Runtime *(05/10/2026)*

**Commits tiêu biểu**: `e346b4c`, `a2c0d1a`, `2f3f3ea`, `205a9e6`, `e67163f`, `badcc5b`

| Thay đổi | Chi tiết |
|---|---|
| 🆕 Translation Studio | Dedicated `/translation` route, 7-tab console, job orchestration |
| 🆕 Reader Split-View | Interactive clip-path slider so sánh original vs translated page |
| 🆕 Isolated Runtime | Subprocess JSONL envelope cho heavy ML dependencies isolation |
| 🆕 Pure-Canvas Rendering | Pillow-based renderer (Zero LLM token cost) cho font/alignment tweaks |
| 🆕 Font Management | Legacy fonts scan, profile typesetting font selector |
| 🐛 Pipeline Stability | Page UID persistence, backfill, MinIO init, ErrorBoundary, static import fixes |

---

### v0.8.0 — Analytics Restructuring & KPI Storytelling *(04–05/10/2026)*

**Commits tiêu biểu**: `d359b6d`, `ea4dd08`, `48afcab`, `3001ec4`, `0fb3896`, `0ee0c4f`

| Thay đổi | Chi tiết |
|---|---|
| 🆕 Reviews Management Tab | Quản lý reviews trực tiếp từ Analytics dashboard |
| 🆕 AI Corpus Export | Xuất corpus cho AI training/analysis |
| 🆕 KPI Storytelling Deck | Visual storytelling cards cho reading statistics |
| 🔧 Multi-View Read Status | Card với nhiều chế độ hiển thị read status |
| 🐛 CI Hardening | pnpm version pinning, Redis service container, @tiptap/core resolution |
| 🎨 Full-Width Layouts | Mở rộng page containers full width toàn bộ main tabs |

---

### v0.7.0 — Infrastructure Modernization & AI Tooling *(01–02/10/2026)*

**Tổng quan**: Milestone quan trọng nhất về hạ tầng — chuyển đổi toàn bộ toolchain, thiết lập AI agent governance, CI/CD, caching layer, và design system.

**Commits tiêu biểu**: `d767cd3`..`969c2c6`

| Thay đổi | Chi tiết |
|---|---|
| 🏗️ CodeGraph MCP | Knowledge graph cho code intelligence, AST-based impact analysis |
| 🏗️ Tooling Ecosystem | ast-grep, repomix, ruff (Python linter/formatter), biome (TS/TSX) |
| ⚠️ npm → pnpm | Frontend package manager migration, lockfile conversion |
| ⚠️ pip → uv | Backend dependency management migration |
| 🏗️ Agent Skills System | TDD workflow, Architecture Guard, DB Migration Safety, UI/UX Design, CI/CD Guardian |
| 🆕 Redis Cache Layer | `manga:detail`, `reviews:manga` với auto-fallback, Docker Compose Redis Alpine |
| 🆕 ARQ Workers | Background OCR queue (`process_manga_panel_ocr`) |
| 🚀 shadcn/ui Design System | Radix Nova theme, semantic Tailwind tokens, visual test runner |
| 🆕 Vision V3 Architecture | Evaluation metrics, regression suite, audit reports với raw page images |
| 🏗️ GitHub Actions CI/CD | Aggregate `ci-gate`, gitleaks, Playwright visual testing |
| 📝 AI Context Architecture | `ai-context.md`, `architecture.md`, `code-map.md`, Mermaid diagrams |
| 🔧 OCR Enhancements | Bilingual EN/JP, bubble extraction, MangaOCRService, scan cancel |

---

### v0.6.0 — Manga Reader, Vision Pipeline & Storage System *(29–30/09/2026)*

**Tổng quan**: Ra mắt các tính năng core: Manga Reader đa chế độ, AI Vision pipeline, Chapter Storage Manager, và chuẩn bị project cho GitHub.

**Commits tiêu biểu**: `006c551`..`83aac13`

| Thay đổi | Chi tiết |
|---|---|
| 🆕 Manga Reader | Webtoon (long strip), Single Page, Double Page (LTR/RTL), 30–300% zoom, keyboard navigation |
| 🆕 Chapter Storage Manager | Drive-like explorer, folder importer, reader APIs, downloader integration |
| 🆕 Vision & Dialogue Pipeline | RapidOCR + spaCy + OpenCV: panel segmentation, OCR, NLP lemmatization |
| 🆕 Panel Words Detector | Library-wide search, interactive dictionary popover, golden focus frame |
| 🆕 Progress Dashboard | Real-time SSE progress cho folder import, storage, feed operations |
| ⚡ Download Optimization | Anti-freeze batch downloads, multi-language filtering, advanced pagination |
| 🐛 Reader UX Fixes | Overlap, zoom, lightbox, checkbox, volume grouping, mobile navigation |
| 📝 GitHub Preparation | README, `.env.example`, `.gitignore`, SVG banner |

---

### v0.5.0 — Audit Logs & Data Integrity *(29/09/2026)*

**Commits tiêu biểu**: `006c551`, `e835a54`, `abff8cf`, `4dbddc7`

| Thay đổi | Chi tiết |
|---|---|
| 🆕 Audit Log Service | Centralized audit logging cho tất cả library operations |
| 🆕 Audit Explorer UI | Dedicated audit explorer page với activity history timeline |
| 🆕 Manual Manga Filter | API lọc manga được thêm thủ công (non-MangaDex) |
| 🐛 Duplicate Prevention | Ngăn tạo review trùng lặp, bảo vệ library manga data |
| 🔧 Russian Language | Thêm hỗ trợ tiếng Nga, redesign Edit Metadata modal |

---

### v0.4.0 — External Tracker Metadata *(17–18/09/2026)*

**Commits tiêu biểu**: `afa01d4`, `88f6e32`, `3048576`, `fd02684`

| Thay đổi | Chi tiết |
|---|---|
| 🆕 AniList Integration | Đồng bộ metadata từ AniList (scores, popularity, genres) |
| 🆕 MyAnimeList Integration | Đồng bộ metadata từ MAL (scores, ranked, members) |
| 🐛 Type Fixes | Sửa stray interface declaration, type mapping cho SyncManagerPage |

---

### v0.3.3 — Windows Stability Patch *(26/06/2026)*

**Commit**: `1761db2`

| Thay đổi | Chi tiết |
|---|---|
| 🐛 Windows Path Fixes | Sửa Windows file path errors trong download process |
| 🐛 Creator Filtering | Sửa lỗi lọc creator trên frontend |
| 🐛 Cover Recovery | Khôi phục cover images bị mất |

---

### v0.3.2 — Advanced Analytics & Sync Manager *(08–11/06/2026)*

**Commits tiêu biểu**: `9a39355`..`3052743`

| Thay đổi | Chi tiết |
|---|---|
| 🆕 Sync Manager Dashboard | Active background abort controls, cover gallery sync, auto-sync on import |
| 🆕 Tag Distributions | Detailed tag distributions, rating score visualizations |
| 🔧 Enhanced Analytics | Rankings indices, percentages, rank badges, pool percentages |
| 🔧 Manual Manga Form | Original language, demographic, content rating, volumes, chapters fields |
| 🆕 Import Progress Stream | Real-time import progress UI, refined creator biography layout |
| 🐛 ReDoS Prevention | Escape regex metacharacters trong search queries |

---

### v0.3.1 — Timeline Analytics & MangaDex Auth *(04–07/06/2026)*

**Commits tiêu biểu**: `2325d7d`..`2577a36`

| Thay đổi | Chi tiết |
|---|---|
| 🆕 Completion Timeline | Manga completion timeline chart với date range filters |
| 🔧 Timeline Controls | Range controls, data grouping, date picker validation |
| 🆕 OAuth2 Fallback | Authenticated OAuth2 fallback cho MangaDex API |
| 🆕 Access Config | `mangadex_access.txt` fallback configuration cho AuthManager |

---

### v0.3.0 — Rich Review Editor & Library Filtering *(29–31/05/2026)*

**Tổng quan**: Nâng cấp lớn cho review editor với TipTap WYSIWYG và cải thiện đáng kể trải nghiệm lọc/tìm kiếm thư viện.

**Commits tiêu biểu**: `c48c37b`..`62e6859`

| Thay đổi | Chi tiết |
|---|---|
| 🆕 TipTap Rich Editor | Resizable images, tables, YouTube embed, video/audio uploads, file attachments |
| 🆕 Image Cropping | In-editor image crop tool |
| 🆕 Table Bubble Menu | Contextual table editing menu |
| 🔧 Sticky Toolbar | Action bar sticky, dynamic formatting toolbar stacking |
| 🔧 Multi-Selection Filters | Read status includes/excludes filtering cho library và analytics |
| 🆕 Pie Chart Labels | Percentage labels với show/hide toggle, CSS opacity optimization |
| 🆕 Livestream Blur | Hide rating option, blur scores trong frontend views |
| 🐛 Editor Stability | 11 bug fixes cho BubbleMenu, image undo, click-to-select, tippyOptions |

---

### v0.2.1 — Publication Year Analytics *(28/05/2026)*

**Commits tiêu biểu**: `3aee75e`..`dd6bb03`

| Thay đổi | Chi tiết |
|---|---|
| 🆕 Year Distribution Chart | Publication year distribution visualization |
| 🆕 Multi-Group Downloads | Hỗ trợ download chapters từ nhiều translation groups |
| 🔧 Template Quick-Fill | Year epoch custom ranges với auto-clamping |
| 🆕 Read Status Breakdown | Read status mode trên publication year chart |
| 🆕 Chart Zoom Controls | Zoom in/out cho publication year distribution |

---

### v0.2.0 — Downloads Manager & Tag System *(26–27/05/2026)*

**Tổng quan**: Hệ thống download tracking toàn diện, cải thiện tag management, và Livestream Mode.

**Commits tiêu biểu**: `4a09289`..`bce0bdc`

| Thay đổi | Chi tiết |
|---|---|
| 🆕 Download Tracking Widget | Global floating widget, persistent download status |
| 🆕 Downloads Manager Page | Dedicated page quản lý tất cả downloads |
| 🔧 Task Recovery | Skip-completed optimization, manual resume, idle polling |
| 🆕 Livestream Mode | Cover Blur settings, interactive status/rating selects |
| 🔧 Tag Management | GroupedTagSelector, CreatorLiveSearchInput, alt titles CRUD |
| 🆕 Content Rating Chart | Content Rating Distribution pie chart (thay thế Language Origin) |
| 🆕 Duplicate Progress | Real-time progress bar cho duplicate image scanning |

---

### v0.1.1 — MangaDex Resilience & Networking *(25/05/2026)*

**Commits tiêu biểu**: `2e2ff3f`..`2c03f8f`

| Thay đổi | Chi tiết |
|---|---|
| 🔧 Anti-Block Measures | User-Agent rotation, proxy support, Playwright headless fallback |
| 🔧 Ngrok Tunneling | Allow all hosts, API proxying cho remote access |
| 🔧 Anti-Hotlinking | No-referrer policies cho MangaDex cover images |
| 🆕 Markdown Tables | Manga description markdown table parsing & rendering |

---

### v0.1.0 — Project Genesis *(24/05/2026)*

**Tổng quan**: Khởi tạo toàn bộ nền tảng hệ thống. Baseline commit bao gồm nhiều phase phát triển trước đó (Phase 17, Phase 18 được ghi nhận), cho thấy project đã trải qua quá trình phát triển đáng kể trước khi commit đầu tiên lên Git.

**Commits tiêu biểu**: `93f61b4`..`380bfc2`

| Thay đổi | Chi tiết |
|---|---|
| 🚀 Initial Baseline | FastAPI backend + React 19 SPA, MangaDex API integration |
| 🆕 Library Management | Manga CRUD, MangaDex metadata sync, cover art management |
| 🆕 Download System | Configurable base path, folder sanitization, title quick-append, path validation |
| 🆕 Image Tools | Duplicate scanner (multi-threading), format converter, full-screen lightbox |
| 🔧 UX Polish | Customizable page size selector (Phase 17), sticky toolbar, search clear button |
| 🆕 Duplicate Detection | Group-level Clean Mode, Delete Selected, group rendering preservation |

---

## Hành trình phát triển (Development Journey)

```mermaid
gantt
    title Manga Reviews Management — Development Timeline
    dateFormat  YYYY-MM-DD
    axisFormat  %d/%m

    section Foundation
    v0.1.0 Genesis & Baseline          :done, v010, 2026-05-24, 1d
    v0.1.1 MangaDex Resilience         :done, v011, 2026-05-25, 1d

    section Core Features
    v0.2.0 Downloads & Tags            :done, v020, 2026-05-26, 2d
    v0.2.1 Year Analytics              :done, v021, 2026-05-28, 1d
    v0.3.0 Rich Editor & Filters       :done, v030, 2026-05-29, 3d

    section Analytics & Auth
    v0.3.1 Timeline & OAuth            :done, v031, 2026-06-04, 4d
    v0.3.2 Analytics & Sync Manager    :done, v032, 2026-06-08, 4d
    v0.3.3 Windows Stability           :done, v033, 2026-06-26, 1d

    section Enrichment
    v0.4.0 External Trackers           :done, v040, 2026-09-17, 2d
    v0.5.0 Audit Logs                  :done, v050, 2026-09-29, 1d

    section Major Systems
    v0.6.0 Reader & Vision Pipeline    :done, v060, 2026-09-29, 2d
    v0.7.0 Infra Modernization         :done, v070, 2026-10-01, 2d

    section Advanced Features
    v0.8.0 Analytics Overhaul          :done, v080, 2026-10-04, 2d
    v0.9.0 Translation Studio          :done, v090, 2026-10-05, 1d
    v0.10.0 Export & Editor            :done, v100, 2026-10-09, 1d

    section Multi-Source & Tierlist
    v0.11.0 Multi-Source Architecture  :done, v110, 2026-10-12, 2d
    v0.12.0 Creator Tierlist           :done, v120, 2026-10-14, 1d
```

---

## Thống kê tổng hợp (Summary Statistics)

| Chỉ số | Giá trị |
|---|---|
| **Tổng commits** | 179 |
| **Contributor** | Huy1411 (solo developer) |
| **Giai đoạn phát triển** | 24/05/2026 → 14/10/2026 (~144 ngày) |
| **Số phiên bản** | 15 milestones (v0.1.0 → v0.12.0) |
| **Backend framework** | FastAPI (Python 3.12) |
| **Frontend framework** | React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui |
| **Database** | MongoDB 6.0+ |
| **Object Storage** | MinIO S3 (`manga-library` bucket) |
| **Cache & Queue** | Redis 7+ Alpine, ARQ Workers |
| **AI/ML Stack** | RapidOCR, spaCy, OpenCV, Google Gemini |
| **CI/CD** | GitHub Actions (`ci-gate`) |
| **Package Managers** | pnpm (frontend), uv (backend) |

---

> **Ghi chú**: Phiên bản (version) trong tài liệu này được tái cấu trúc (retroactively assigned) dựa trên phân tích git log và nhóm tính năng theo milestone logic. Project hiện chưa sử dụng git tags chính thức.
