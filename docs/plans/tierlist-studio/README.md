# Tierlist Studio: List manga + Tier list theo thời gian đọc

Bộ spec cho AI agent (Antigravity). Đặt thư mục này tại `docs/plans/tierlist-studio/`.

| File | Nội dung |
|---|---|
| `01-PRODUCT-UX-SPEC.md` | Người dùng thấy gì, thao tác thế nào |
| `02-BACKEND-SPEC.md` | Collection, model, API, quy tắc lọc |
| `03-FRONTEND-DND-SPEC.md` | Engine kéo thả, animation, state, autosave |
| `04-WORK-PACKAGES.md` | Thứ tự làm, tiêu chí nghiệm thu |
| `PROMPTS.md` | Câu lệnh dán vào Antigravity cho từng gói việc |

## 1. Mục tiêu

1. Lập tier list từ những truyện đã đọc trong một khoảng thời gian tùy ý, lọc thêm/loại trừ theo thể loại và metadata, rồi chỉnh tay.
2. Quản lý **List** manga riêng, nhập vào tier list có kiểm tra trùng.
3. Kéo thả mượt như tiermaker.com: ảnh khác **nhích ra** khi chen vào giữa.

## 2. Quyết định đã chốt với chủ dự án

| # | Quyết định |
|---|---|
| D1 | "Đã đọc trong kỳ" mặc định theo ngày **Completed**; tick thêm được Reading, Re-reading, Dropped, On hold |
| D2 | Pool không tự đổi. Bấm **Đồng bộ**, xem trước, rồi mới áp dụng |
| D3 | List là **tĩnh**; có "lưu từ bộ lọc". Không làm Smart List |
| D4 | Nhập từ: list trong app, dán tên/link MangaDex, file JSON/CSV. Chỉ khớp truyện **đã có** trong thư viện |
| D5 | Trùng: **bỏ qua**, giữ vị trí cũ, có báo cáo trước khi xác nhận |
| D6 | Tier list theo tác giả **dùng chung** bảng kéo thả mới; dữ liệu `creator_tierlists` giữ nguyên |
| D7 | **Tự động lưu** + Undo/Redo |
| D8 | Ưu tiên máy tính; cảm ứng phải dùng được |

## 3. Mặc định do người viết spec chọn (chủ dự án có thể đổi)

- Lọc thể loại mặc định "có **một trong** các thẻ đã chọn" (đổi được sang "có tất cả"). Thẻ loại trừ: dính một thẻ là loại.
- Tuần bắt đầu thứ Hai. Múi giờ lấy từ trình duyệt (hiện là `Asia/Saigon`).
- Preset "tuần trước", "30 ngày qua"... được **đổi thành ngày cố định** lúc tạo bảng.
- Hàng mặc định: S, A, B, C, D (giống preset `standard` hiện tại). Tự xếp theo `personal_rating` là nút tùy chọn, không tự chạy.
- Thẻ trong bảng mặc định chỉ có ảnh bìa (bật được tên và điểm).
- Ngoài phạm vi: Smart List, tự tải truyện mới từ MangaDex khi nhập, chia sẻ công khai, nhiều người dùng.

## 4. Hiện trạng đã khảo sát (đối chiếu lại trước khi sửa)

| Sự thật | Ở đâu |
|---|---|
| Thả ảnh luôn `push` vào cuối hàng, nên không chèn giữa được | `handleDropManga` trong `frontend/src/components/tierlist/CreatorTierlistWorkspace.tsx` |
| Kéo thả dùng HTML5 DnD gốc: không có placeholder, không cảm ứng | `TierRow.tsx`, `TierItemCard.tsx`, `UnrankedMangaPool.tsx` |
| Card phóng to khi hover và có lớp phủ nút đè lên ảnh | `TierItemCard.tsx` |
| `{status}_at` bị **ghi đè** mỗi lần đổi trạng thái | `backend/services/manga_service.py` (phần update) |
| Lịch sử đổi trạng thái nằm ở `audit_logs` (`action="update_status"`, `field="read_status"`); `new_value` có thể là `completed` hoặc `ReadStatus.COMPLETED` | `manga_service.py`, `database/indexes.py` |
| Chưa có collection list nào; tier list chỉ gắn với tác giả | `backend/routers/tierlists.py` |
| `backend/pyproject.toml` chưa có `tzdata` | cần cho `zoneinfo` trên Windows |
| Frontend trên máy chủ dự án **mới hơn GitHub** (router `createBrowserRouter`, `useShortcuts`, `useAppearance`, `themes.css`) | làm trên bản local, commit trước khi bắt đầu |

## 5. Quy tắc bắt buộc cho agent

- Tuân thủ `AGENTS.md` và `.antigravity/skills/` (TDD, architecture guard, migration up/down, UI/UX, a11y, CI).
- Logic mới nằm trong service, không nằm trong router.
- Không refactor phần không liên quan. Không đổi schema `creator_tierlists`.
- Làm **từng gói việc**, chạy kiểm tra, báo kết quả rồi dừng.
- Khi spec khác code thực tế: code là sự thật; ghi lại khác biệt và hỏi trước khi đổi thiết kế.
- Ngoại lệ cho luật "không inline style": `transform`/`transition` và kích thước do engine kéo thả hoặc thanh đổi cỡ sinh ra lúc chạy.

## 6. Tham khảo ui-ux-pro-max (tùy chọn)

Repo: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill. Cài cho Antigravity bằng `npx ui-ux-pro-max-cli init --ai antigravity`, xem diff trước khi giữ lại. Khi mâu thuẫn, `.antigravity/skills/ui-ux-design.md` của dự án thắng.

Các guideline từ repo đó đã đưa vào spec: luôn có cách thay thế cho kéo thả (WCAG 2.5.7), chỉ animate `transform`/`opacity`, tôn trọng reduced motion, không để mất thay đổi chưa lưu.
