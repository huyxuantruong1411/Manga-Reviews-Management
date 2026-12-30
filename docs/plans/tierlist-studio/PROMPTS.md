# Prompt cho Antigravity

Dán lần lượt, mỗi lần một gói. Chỉ sang gói sau khi bạn đã xem kết quả.

## Mở đầu (dán một lần cho mỗi phiên mới)

```
Đọc AGENTS.md, GEMINI.md, .antigravity/skills/ và toàn bộ docs/plans/tierlist-studio/.
Tuân thủ mục 5 trong README của bộ spec. Code thực tế là nguồn sự thật: nếu spec sai
hoặc thiếu, nêu rõ file/dòng và hỏi tôi trước khi đổi thiết kế. Chưa sửa code.
Hãy tóm tắt trong 10 dòng bạn hiểu gì và liệt kê điểm spec lệch với code (nếu có).
```

## WP0
```
Thực hiện WP0 trong 04-WORK-PACKAGES.md. Ghi kết quả baseline. Dựng prototype kéo thả
theo 03-FRONTEND-DND-SPEC.md mục 2 và 5, cho tôi URL để tự thử. Dừng lại sau khi xong.
```

## WP1
```
Thực hiện WP1. Viết test cho model.ts trước. Đối chiếu từng dòng bảng tiêu chí ở
03 mục 5 và báo đạt / chưa đạt kèm cách bạn kiểm tra. Dừng lại sau khi xong.
```

## WP2
```
Thực hiện WP2. Không đổi schema hay API của creator_tierlists. Kiểm tra bằng trình duyệt
trên một tier list tác giả có sẵn dữ liệu (dùng bản clone, không sửa bản gốc của tôi).
Dừng lại sau khi xong.
```

## WP3
```
Thực hiện WP3 theo 02-BACKEND-SPEC.md, TDD. Trước khi tách manga_query.py phải có test
chốt hành vi get_mangas. Chạy migration trên database thử, không chạy trên dữ liệu thật
khi chưa được tôi đồng ý. Dừng lại sau khi xong.
```

## WP4
```
Thực hiện WP4, TDD theo 02 mục 8. Chú ý biên ngày theo múi giờ và audit log.
Dừng lại sau khi xong.
```

## WP5
```
Thực hiện WP5 theo 01-PRODUCT-UX-SPEC.md mục 2 và 6. Đủ 4 trạng thái UI, 375px và 1440px.
Dừng lại sau khi xong.
```

## WP6
```
Thực hiện WP6 theo 01 mục 3–9. Chạy 4 kịch bản nghiệm thu và báo kết quả kèm ảnh chụp.
Dừng lại sau khi xong.
```

## WP7
```
Thực hiện WP7. Chạy toàn bộ kiểm tra chung, so với baseline WP0, báo trung thực phần
nào chưa đạt hoặc chưa kiểm được.
```

## Khi kéo thả vẫn chưa mượt
```
Đối chiếu 03 mục 4 và 5. Quay lại lỗi bằng test Playwright dùng page.mouse hoặc mô tả
bước tái hiện, tìm nguyên nhân gốc rồi mới sửa. Không thêm setTimeout để che lỗi.
```
