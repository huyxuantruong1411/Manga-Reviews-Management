# 04. Work Packages & Nghiệm thu

Làm theo thứ tự. Mỗi gói: một nhánh hoặc một commit riêng, đạt kiểm tra, báo cáo, dừng chờ xác nhận. WP2 cho giá trị ngay (sửa lỗi kéo thả đang gặp).

## Kiểm tra chung sau mỗi gói

```bash
uv run --project backend python scripts/ci/check_python.py
uv run --project backend python -m pytest backend/tests services/translator-runtime/tests
pnpm --dir frontend run check
pnpm --dir frontend run typecheck
pnpm --dir frontend run build
pnpm --dir frontend run test:e2e
python scripts/check_docs.py
python scripts/generate_api_routes.py --check
```
Ghi lại kết quả **trước khi sửa** (WP0) để phân biệt lỗi cũ và lỗi mới.

## WP0: Chuẩn bị và prototype
- Commit/stash thay đổi local; tạo nhánh `feat/tierlist-studio`; chạy baseline.
- Prototype kéo thả (mục 2 của spec 03).
- **Đạt khi:** chủ dự án tự kéo thử và đồng ý cảm giác; phiên bản thư viện đã ghim.

## WP1: Engine bảng
- `model.ts`, history, selection, `TierBoard`, row, pool, card, phím tắt.
- **Đạt khi:** test model xanh; mọi dòng ở mục 5 spec 03 đạt trên trang thử.

## WP2: Thay bảng trong tier list tác giả
- Adapter, autosave, xóa code kéo thả cũ, gỡ trang thử.
- **Đạt khi:** dữ liệu tier list cũ mở đúng; kéo vào giữa ảnh 2 và 3 thì các ảnh sau nhích ra khi chưa thả, thả xong nằm đúng vị trí 3, tải lại trang vẫn đúng; clone/so sánh/auto-seed/export chạy; `test_creator_tierlists.py` xanh không phải sửa.

## WP3: Backend List
- `manga_query.py` (test chốt hành vi trước), model, service, router, resolve, export, migration up/down, index, dọn khi xóa manga, `tzdata`.
- **Đạt khi:** test xanh; chạy migration up, up lần nữa, down không lỗi.

## WP4: Backend Tierboard
- PoolFilter, tierboard CRUD, import, sync, auto-seed.
- **Đạt khi:** toàn bộ test mục 8 spec 02 xanh.

## WP5: Giao diện List
- `/lists`, `/lists/:id`, dialog thêm/nhập, nút ở thư viện và chi tiết manga, navigation.
- **Đạt khi:** dán 10 dòng (link, tên đúng, tên sai, trùng) phân nhóm đúng; lọc thư viện ra 57 truyện thì list nhận đủ 57.

## WP6: Giao diện Tier list
- `/tierlists`, trang tạo, bàn xếp hạng, đồng bộ, nhập, xuất.
- **Đạt khi các kịch bản sau chạy được:**
  1. Chọn "Năm nay" + Completed, loại trừ một thể loại, bỏ tay 2 truyện → tạo bảng; pool đúng số lượng, 2 truyện nằm ở "Đã ẩn".
  2. Nhập một list có 5 truyện trùng, 3 truyện mới → báo đúng 3/5, vị trí cũ không đổi.
  3. Đánh dấu Completed thêm một truyện → Đồng bộ gợi ý đúng truyện đó.
  4. Bật stream-safe → bìa nhạy cảm bị che ở preview, bảng, overlay, PNG.

## WP7: Hoàn thiện
- Xếp nhanh; e2e `frontend/tests/tierboard.spec.ts` (mock API như `app-shell-v2.spec.ts`; kéo bằng `page.mouse` nhiều bước; cả desktop và mobile); cập nhật `docs/code-map.md`, `docs/reference/api-routes.md`, `CHANGELOG`.
- **Đạt khi:** kiểm tra chung xanh; chỉ báo "remote verified" khi `ci-gate` xanh.

## Checklist chủ dự án tự thử

- [ ] Chen ảnh vào giữa hàng, thấy ảnh khác nhích ra
- [ ] Hàng dài 2–3 dòng kéo vẫn mượt, không rung
- [ ] Chọn nhiều ảnh rồi kéo một lần
- [ ] Xếp bằng phím số
- [ ] Undo sau khi thả nhầm
- [ ] Đóng tab rồi mở lại, không mất gì
- [ ] Tạo tier list tuần trước, tháng này, năm 2026
- [ ] Thử trên điện thoại: nhấn giữ để kéo, vuốt để cuộn

## Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| `@dnd-kit/react` chưa 1.0 | Ghim phiên bản, cổng WP0, model độc lập thư viện |
| Truyện đọc từ trước nhưng mới đánh dấu trong 2026 bị tính vào 2026 | Đây là giới hạn dữ liệu; ghi chú trên trang tạo, cho bỏ tay |
| Truyện Completed thiếu `completed_at` | Đếm và cảnh báo; không tự bịa ngày |
| Refactor bộ lọc làm đổi trang thư viện | Test chốt hành vi trước |
| Autosave ghi đè giữa 2 tab | `revision` + 409 |
