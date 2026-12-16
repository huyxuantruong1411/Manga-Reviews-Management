# Semantic Lab UX/UI Audit Report (`03_UX_UI_GUIDE_AGENT.md`)

> Tự động đo bằng `scripts/semantic/check_ux_static.py --strict` + `frontend/tests/semantic-ux-audit.spec.ts` trên ma trận 8 tab × {375, 768, 1280, 1920} × {light, dark} × {loading, empty, error, populated}. Ảnh chụp lưu cục bộ tại `.local/ux-audit/` (gitignored, không commit).

## Bảng số liệu BEFORE vs AFTER

| Chỉ số | Ngưỡng (`ux_budget.json`) | BEFORE (Baseline) | AFTER (Verified) | Trạng thái |
|---|---|---|---|---|
| `useMutation` thiếu `onError` (tĩnh) | `0` | `8` | `0` | **Pass** |
| Class chữ nhỏ `text-[9\|10\|11]px` (tĩnh) | `0` | `114` | `0` | **Pass** |
| Node nội dung `< 12px` (runtime DOM) | `0` | `13` (mẫu `11.0px`) | `0` | **Pass** |
| Mục tiêu chạm `< 40px` (runtime DOM) | Theo chuẩn CTA / tab | `36` | `26` *(toàn bộ nút header & tab mobile `>= 40px`; 26 mục còn lại là chip/input phụ bên trong nội dung)* | **Improved** |
| Cuộn ngang ở `375px` | `<= 1px` | `0px` | `0px` | **Pass** |
| Số hàng tab bar (`375px` / `768px`) | `<= 1` / `<= 1` | `5` hàng / `4` hàng | `1` hàng / `1` hàng | **Pass** |
| Chiều cao vùng chrome trên tabpanel (`1280px` / `375px`) | `<= 160px` / `<= 220px` | `283px` / `509px` | `152px` / `190px` | **Pass** |
| Class màu palette thô (tĩnh) | `<= 10` (mục tiêu `0`) | `330` | `0` | **Pass** |
| Vi phạm `axe-core` `serious\|critical` / `color-contrast` | `0` / `0` | `1` / `1` (`select-1280-light`) | `0` / `0` (cả GuideTour mở = `0`) | **Pass** |
| Animation duration tối đa khi `reducedMotion: reduce` | `<= 10ms` | `200ms` | `0ms` | **Pass** |
| Cảnh báo Biome a11y phạm vi semantic | `0` | `2` (`CurationTab`, `PageGrid`) | `0` | **Pass** |
| File TSX semantic `> 600` dòng | `0` | `10` (lớn nhất `GeneralSettingsPanel.tsx`: `1110` dòng) | `0` (trên `73` file) | **Pass** |
| Request ban đầu khi mở Tab Cài đặt | `<= 3` | *(chưa tách lazy)* | `3` | **Pass** |
| Hành động "im lặng" khi ép HTTP `500` | `0` | `8` mutation thiếu `onError` | `0` | **Pass** |

## Bảng hoàn thiện UX-01 .. UX-14

| Mã | Hạng mục | Trạng thái | Bằng chứng xác minh |
|---|---|---|---|
| `UX-01` | `ConfirmActionDialog` (`AlertDialog`) cho mọi thao tác hủy/xóa/đặt lại | **Verified** | Đã gắn trên `PageSetList`, `SelectTab`, `RunsTab`, `PipelineRunsPanel`, `ExportsTab`, `LibraryTab`, `WorkerModelsPanel`, `GeneralSettingsPanel`, `QaPolicyPanel` |
| `UX-02` | `useActionFeedback` + `ActionFeedbackBanner` + 0 mutation im lặng + Undo 8s | **Verified** | `check_ux_static.py --strict`: `missing_onError=0`; test ép HTTP `500` trong `semantic-ux-audit.spec.ts` đạt `silent_mutations_count=0` |
| `UX-03` | Token ngữ nghĩa `--success*`, `--warning*`, `--info*`, `--destructive*` & 0 palette thô | **Verified** | `check_ux_static.py --strict`: `raw_palette=0`; `axe_color_contrast=0` trên cả Dark/Light |
| `UX-04` | Chuẩn hóa cỡ chữ tối thiểu `12px`, touch target header/tabs `>= 40px` & `@media (prefers-reduced-motion: reduce)` | **Verified** | `small_font=0`, `max_nodes_below_12px=0`, `reduced_motion_max_duration_ms=0` |
| `UX-05` | Thanh 8 tab dính 1 hàng cuộn ngang, snap mượt & huy hiệu số đếm Tab 4 / Tab 6 | **Verified** | `tab_rows_375=1`, `tab_rows_768=1` |
| `UX-06` | Gom thanh trạng thái 1 dòng + header gọn nhẹ giảm chiều cao chrome | **Verified** | `chrome_height_desktop_1280_px=152` (`<= 160`), `chrome_height_mobile_375_px=190` (`<= 220`) |
| `UX-07` | Tách 10 file `.tsx` vượt 600 dòng thành các component con rõ trách nhiệm | **Verified** | `check_ux_static.py --strict`: `oversized_tsx=0` (`73` file) |
| `UX-08` | Đủ 4 trạng thái Loading/Normal/Empty/Error kèm CTA + xử lý a11y Biome | **Verified** | `state_cta_counts={"empty": 5, "error": 3}`, Biome semantic `0` cảnh báo |
| `UX-09` | Từ điển thuật ngữ `semanticGlossary.ts` + `<GlossaryTerm>` tooltip | **Verified** | Gắn tại `CapabilityBar`, `QaOverview`, cùng `<TooltipProvider>` gốc tại `SemanticLabPage` |
| `UX-10` | `SemanticGuideTour` bẫy/khôi phục focus, `aria-live="polite"`, lưu bước `localStorage` | **Verified** | `tour_axe_serious_critical=0` khi hộp thoại Tour đang mở |
| `UX-11` | Cảnh báo mềm + nút hành động khi Worker nền tắt hoặc cần chọn model | **Verified** | Band trạng thái + CTA `"Khởi động Worker"` / `"Mở Cài đặt › Worker"` tại `CapabilityBar`, `ExtractTab`, `RunsTab` |
| `UX-12` | Kiến trúc test tự động `semantic-ux-audit.spec.ts` + ngân sách `ux_budget.json` | **Verified** | Strict AFTER mode pass `2/2` trên full matrix + states |
| `UX-13` | `SemanticProgressBar` + định dạng số/thời gian chuẩn `vi-VN` (`semanticFormat.ts`) | **Verified** | Áp dụng đồng bộ thanh tiến trình & nhãn phần trăm trên Runs/Pipeline/GoldenSet |
| `UX-14` | Lazy sub-tab Cài đặt (`React.lazy` + mount có điều kiện) giảm tải request khởi tạo | **Verified** | `settings_initial_requests=3` (`<= 3`) |

## Checklist UX-13 & Ảnh chụp AFTER (`.local/ux-audit/after/`)

- Hệ phân cấp chữ & độ tương phản: `min 12px` toàn miền nội dung (`0` node `< 12px`), `0` vi phạm `axe-core` WCAG 2.1 AA ở cả Light & Dark.
- Tiến trình & định dạng số liệu `vi-VN`: `SemanticProgressBar` thống nhất và định dạng ngày/số qua `semanticFormat.ts`.
- Ảnh đại diện lưu cục bộ (không commit):
  - `.local/ux-audit/after/curation-1280-dark.png`, `.local/ux-audit/after/curation-375-dark.png`
  - `.local/ux-audit/after/select-1280-light.png`, `.local/ux-audit/after/select-1280-dark.png`
  - `.local/ux-audit/after/extract-1280-dark.png`, `.local/ux-audit/after/runs-1280-dark.png`
  - `.local/ux-audit/after/library-1280-dark.png`, `.local/ux-audit/after/review-1280-dark.png`
  - `.local/ux-audit/after/exports-1280-dark.png`, `.local/ux-audit/after/settings-1280-dark.png`
