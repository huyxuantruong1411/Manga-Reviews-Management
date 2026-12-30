# 01. Product & UX Spec

## 1. Điều hướng

Thêm vào nhóm "Thư viện" trong `frontend/src/config/navigation.ts` (kèm breadcrumb, command palette, `goKey` chưa ai dùng):

| Route | Màn hình |
|---|---|
| `/lists` | Danh sách các List |
| `/lists/:id` | Chi tiết một List |
| `/tierlists` | Danh sách tier list |
| `/tierlists/new` | Tạo tier list |
| `/tierlists/:id` | Bàn xếp hạng |

## 2. List manga

**`/lists`**: card gồm tên, số truyện, 4 bìa đầu, ngày sửa. Hành động: Tạo, Đổi tên, Nhân bản, Xóa (có xác nhận), Xuất JSON/CSV, "Tạo tier list từ list này".

**`/lists/:id`**: lưới bìa, tìm trong list, chọn nhiều để gỡ. Nút **Thêm truyện** mở dialog 3 tab:

1. **Tìm trong thư viện**: gõ tên, chọn nhiều, truyện đã có trong list hiện dấu tích và không chọn lại được.
2. **Từ bộ lọc**: cùng bộ lọc như mục 3, xem số lượng rồi thêm.
3. **Nhập**: chọn list khác, dán văn bản, hoặc tải file (xem mục 6).

**Lối vào nhanh:**
- Trang thư viện: nút "Lưu kết quả lọc vào list" (list mới hoặc list sẵn có), áp dụng cho **toàn bộ** kết quả lọc, không chỉ trang đang xem.
- Trang chi tiết manga: "Thêm vào list…".

## 3. Tạo tier list (`/tierlists/new`)

Một trang, không chia nhiều bước. Trái là bộ lọc, phải là **xem trước trực tiếp** (số truyện + lưới bìa nhỏ, debounce 300 ms).

**Nguồn:** "Theo thời gian đọc" (mặc định) · "Từ list" · "Bảng trống".

**Khoảng thời gian** (chip bấm một lần): Tuần này · Tuần trước · 7 ngày qua · Tháng này · Tháng trước · 30 ngày qua · Năm nay · Năm ngoái · Tất cả · Tùy chọn (từ ngày – đến ngày, tính cả hai đầu).
Dưới chip luôn hiện ngày thực, ví dụ `01/01/2026 – 31/12/2026`.

**Hoạt động tính là đã đọc:** ☑ Completed ☐ Reading ☐ Re-reading ☐ Dropped ☐ On hold.

**Thể loại:** ô tìm thẻ, nhóm theo `group` (genre/theme/format/custom). Mỗi thẻ có 3 trạng thái bấm xoay vòng: bỏ qua → **Bao gồm (+)** → **Loại trừ (−)**. Phân biệt bằng cả ký hiệu và màu. Công tắc "Có một trong / Có tất cả".

**Lọc nâng cao** (thu gọn): content rating, demographic, ngôn ngữ gốc, tình trạng phát hành, năm xuất bản, khoảng điểm cá nhân, "chỉ lấy trong list…", "bỏ truyện trong list…".

**Tên:** tự gợi ý (`Tier list 2026`, `Tier list tuần 28/12 – 03/01`), sửa được.

**Chỉnh tay trước khi tạo:** bấm vào bìa trong xem trước để bỏ/chọn lại. Truyện bị bỏ được lưu dạng "Đã ẩn".

Nếu có truyện Completed nhưng thiếu `completed_at`, hiện cảnh báo nhỏ kèm số lượng (các truyện này không thể xếp vào kỳ nào).

## 4. Bàn xếp hạng (`/tierlists/:id`)

```
[Tên bảng]   Đã lưu ✓   [↶][↷]  [+ Thêm] [Đồng bộ] [Xuất] [⋯]
┌──────┬───────────────────────────────────────┬────┐
│  S   │ ▇ ▇ ▇ ▇                               │ ⚙↕ │
│  A   │ ▇ ▇ ▇ ▇ ▇ ▇ ▇ ▇ ▇ ▇ ▇ ▇             │ ⚙↕ │
│ ...  │                                       │    │
└──────┴───────────────────────────────────────┴────┘
══ POOL dính đáy, kéo mép để đổi chiều cao ══════════
[Chưa xếp 143] [Đã ẩn 4]  [tìm] [sắp xếp] [cỡ S M L]
▇ ▇ ▇ ▇ ▇ ▇ ▇ ▇ ▇ ▇ ▇ ▇ ▇ ▇ ▇
```

- Hàng tự xuống dòng và cao thêm, **không cuộn ngang**.
- Card mặc định chỉ có bìa (2:3, cỡ M khoảng 88×132). Tên đầy đủ ở tooltip. Bật thêm tên/điểm trong cài đặt.
- **Không** phóng to khi hover, không lớp phủ che ảnh. Hành động phụ nằm ở menu chuột phải / nhấn giữ / nút `⋯` nhỏ ở góc: đổi bìa volume, ghi chú, mở trang truyện, chuyển tới hàng, ẩn.
- Pool sắp theo: ngày đọc mới nhất (mặc định), điểm, tên, năm. Tìm kiếm chỉ lọc hiển thị.
- Thêm/xóa/đổi tên/đổi màu/đổi thứ tự hàng như tier list hiện tại.
- Trạng thái lưu: `Đang lưu…` / `Đã lưu` / `Lưu lỗi – Thử lại`.

## 5. Thao tác

| Thao tác | Kết quả |
|---|---|
| Kéo card | Card nổi theo con trỏ, chỗ sẽ rơi mở **khoảng trống**, các card sau nhích ra ngay khi đang kéo, kể cả khi xuống dòng |
| Thả lên nhãn hàng / vùng trống của hàng | Vào cuối hàng |
| Thả ngoài vùng hợp lệ / `Esc` | Trở về chỗ cũ |
| Click | Chọn card |
| `Ctrl`+click, `Shift`+click | Chọn nhiều; kéo một card là kéo cả nhóm, giữ thứ tự |
| Đã chọn rồi bấm nhãn hàng | Chuyển tới hàng đó (không cần kéo) |
| Rê chuột lên card + phím `1`–`9` | Gửi vào hàng thứ 1–9 |
| `0` | Trả về pool |
| `X` | Ẩn khỏi bảng |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / Redo |
| Bàn phím: focus card, `Space`, mũi tên, `Space` | Nhặt, di chuyển, thả |
| Cảm ứng: nhấn giữ ~200 ms rồi kéo | Kéo thả; vuốt thường vẫn cuộn trang |

Phím đơn phải tôn trọng cài đặt `singleKeyShortcuts` và xuất hiện trong bảng trợ giúp phím tắt.

**Xếp nhanh** (làm ở gói cuối): nút "Xếp nhanh" hiện từng bìa lớn trong pool; bấm `1`–`9` để xếp, `→` bỏ qua, `←` quay lại. Hữu ích khi pool có hàng trăm truyện.

## 6. Nhập và kiểm tra trùng

**Đầu vào:**
- List trong app (chọn nhiều list).
- Dán văn bản, mỗi dòng một mục: link `mangadex.org/title/<uuid>`, UUID, link `/manga/<id>` trong app, hoặc tên truyện.
- File JSON/CSV.

**Luôn có bước xem trước** với các nhóm:

| Nhóm | Xử lý |
|---|---|
| Mới | Sẽ thêm (tick sẵn) |
| Đã có | Bỏ qua, ghi rõ đang ở hàng nào |
| Đang ẩn | Bỏ qua; có ô "Khôi phục" (không tick sẵn) |
| Trùng trong chính dữ liệu nhập | Gộp còn một |
| Không chắc | Hiện ứng viên để chọn; không tự chọn |
| Không tìm thấy | Liệt kê nguyên dòng, có nút sao chép |

## 7. Đồng bộ

Nút chỉ có ở bảng có bộ lọc. Dialog gồm:
- **Truyện mới khớp bộ lọc** (tick sẵn). Truyện bỏ tick có thể chọn "Ẩn luôn" để không bị gợi ý lại.
- **Không còn khớp** (không tick sẵn). Chỉ xét truyện do bộ lọc đưa vào, không xét truyện thêm tay/nhập.

Sửa bộ lọc của bảng dùng cùng dialog này. Đồng bộ không bao giờ tự đổi thứ hạng.

## 8. Trạng thái bắt buộc

Mọi màn hình đủ 4 trạng thái Loading (skeleton đúng hình) / Normal / Empty (có CTA) / Error (có Thử lại).
Bộ lọc ra 0 truyện: nêu gợi ý cụ thể (nới ngày, tick thêm trạng thái, bỏ thẻ loại trừ) và không cho tạo bảng theo bộ lọc.
Chế độ stream-safe: bìa phải bị che đúng quy tắc ở mọi màn hình mới, kể cả ảnh đang kéo (overlay) và PNG xuất ra.

## 9. Xuất

PNG (dùng lại `TierlistExportService`, tổng quát hóa để không phụ thuộc `creator_name`), JSON, Markdown. PNG không kèm pool. Bảng quá cao so với giới hạn canvas thì giảm scale, không cắt mất hàng.
