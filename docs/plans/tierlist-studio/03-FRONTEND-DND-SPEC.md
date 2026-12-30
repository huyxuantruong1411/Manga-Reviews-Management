# 03. Frontend & Drag-and-Drop Spec

## 1. Cấu trúc

```
frontend/src/features/tierboard/
  model.ts              # thuần TS, không React: BoardState + các phép biến đổi
  useBoardHistory.ts    # undo/redo
  useAutosave.ts
  useSelection.ts
  adapters.ts           # TierlistDetail/TierboardDetail <-> BoardState
  TierBoard.tsx         # DragDropProvider, điều phối kéo thả
  TierRow.tsx  PoolDock.tsx  SortableCard.tsx  CardView.tsx  CardMenu.tsx
frontend/src/features/manga-lists/
frontend/src/pages/{ListsPage,ListDetailPage,TierlistsPage,TierlistNewPage,TierlistBoardPage}.tsx
frontend/src/api/{mangaLists,tierboards}.ts
```

`TierBoard` không gọi API. Nó nhận state + callback, dùng được cho cả tier list tác giả và tierboard.

`App.tsx` bản local dùng `createBrowserRouter`: thêm route vào mảng con của `Layout`, lazy load như các trang khác.

## 2. Thư viện kéo thả

Dùng **`@dnd-kit/react`** + `@dnd-kit/helpers` (+ `@dnd-kit/dom` nếu cần cấu hình sensor).

- Các gói này còn **dưới 1.0**: ghim **phiên bản chính xác** (không `^`), kiểm tra bản mới nhất bằng `pnpm view`.
- Đọc tài liệu hiện hành (https://dndkit.com/react/…) trước khi viết. **Không** chép ví dụ `DndContext`/`SortableContext`, đó là API legacy.
- Cài bằng `pnpm --dir frontend add -E`.

**Cổng kiểm tra (WP0):** làm prototype 3 hàng flex-wrap, 200 ảnh, kéo nhiều ảnh, cảm ứng. Đạt hết tiêu chí ở mục 5 thì đi tiếp. Nếu có lỗi không khắc phục được (nhảy vị trí khi xuống dòng, React 19 lỗi DOM), chuyển sang `@dnd-kit/core` + `@dnd-kit/sortable` (bản legacy, ổn định nhưng không còn ra bản mới) và báo chủ dự án. `model.ts` không được phụ thuộc thư viện để việc đổi này rẻ.

Không dùng HTML5 `draggable`/`dataTransfer` nữa.

## 3. Model

```ts
type ContainerId = string;               // row_id | "pool" | "excluded"
interface BoardRow { id: string; label: string; colorKey: TierColorKey; description: string | null; itemIds: string[] }
interface BoardState { rows: BoardRow[]; poolIds: string[]; excludedIds: string[] }
// metadata (bìa, tên, điểm) nằm ở Map riêng: itemsById
```

Phép biến đổi thuần: `moveItems(state, ids, toContainer, index?)`, `addRow`, `removeRow` (truyện về pool), `moveRow`, `updateRow`, `clearRow`.
Bất biến sau mọi phép: mỗi id ở đúng một container; không mất, không nhân đôi. Không đổi gì thì trả lại cùng reference (để không tạo history rỗng).

Test bằng runner Playwright sẵn có (`frontend/tests/tierboard-model.spec.ts`, không dùng `page`), gồm chèn đầu/giữa/cuối, di chuyển cùng hàng về phía sau (không lệch 1), kéo nhóm từ nhiều hàng.

## 4. Vòng đời một lần kéo

1. **Bắt đầu:** chụp snapshot state; `previewState = committed`.
2. **Đang kéo:** khi qua vị trí mới, chỉ cập nhật `previewState` (helper `move` của thư viện). Không ghi history, không autosave.
3. **Thả:** `commit(previewState)` đúng **một** lần.
4. **Hủy** (`Esc`, `event.canceled`, thả ngoài): khôi phục snapshot.

Kéo nhóm: overlay hiện card đang nắm + huy hiệu số lượng; các card còn lại làm mờ; khi thả chèn cả nhóm liền nhau theo thứ tự nhìn thấy trên bảng.

## 5. Yêu cầu chuyển động và cảm giác (tiêu chí nghiệm thu)

| Hạng mục | Yêu cầu |
|---|---|
| Nhích chỗ | Card lân cận trượt tới vị trí mới **trong khi đang kéo**, ~200 ms, `cubic-bezier(0.2, 0, 0, 1)` |
| Xuống dòng | Card bị đẩy sang dòng dưới cũng trượt, không nhảy |
| Chỗ trống | Placeholder đúng kích thước card tại vị trí sẽ rơi |
| Overlay | `DragOverlay` bám con trỏ, scale ≤ 1.05, có bóng; không bị cắt bởi vùng cuộn |
| Thả | Overlay bay vào ô trống ~180 ms |
| Không rung | Con trỏ đứng yên thì bảng đứng yên (kể cả khi hàng đổi chiều cao) |
| Kích hoạt | Chuột: di chuyển ≥ 4 px (để click vẫn chọn được). Cảm ứng: giữ 200 ms, dung sai 8 px |
| Cuộn tự động | Kéo gần mép trên/dưới của trang hoặc pool thì cuộn |
| Vùng thả | Toàn bộ hàng gồm nhãn và khoảng trống; hàng rỗng vẫn nhận |
| Reduced motion | Theo `useAppearance().motion` và `prefers-reduced-motion`: bỏ hiệu ứng trượt, giữ placeholder |
| Hiệu năng | 300 card: không giật thấy được, không long task > 50 ms lặp lại khi kéo (đo bằng DevTools Performance) |

Chỉ animate `transform`/`opacity`.

Kỹ thuật:
- `CardView` thuần hiển thị, `memo`; `SortableCard` bọc ngoài. Overlay chỉ render `CardView` (render lại sortable trong overlay gây trùng id).
- `<img draggable={false} loading="lazy" decoding="async">`, khung cố định tỉ lệ để không giãn layout khi ảnh tải.
- Container `select-none`. Không đặt `touch-action: none` lên cả pool (sẽ mất cuộn).
- Bìa đi qua `BlurredCover`, cả trong overlay.
- Chưa virtualize (xung đột với sortable). Pool > 500 thì render theo lô "Hiện thêm".
- Không gắn animation `layout` của `motion` lên các card sortable (hai hệ animation đánh nhau).

## 6. A11y và phím tắt

- Giữ cảm biến bàn phím của thư viện; thông báo aria-live dùng **tên truyện và tên hàng**, không đọc id thô.
- Luôn có đường không cần kéo: menu "Chuyển tới hàng", chọn rồi bấm nhãn, phím số.
- Sau khi di chuyển, focus theo card.
- Thêm scope `"tierboard"` vào `ShortcutScope` (`lib/shortcuts/registry.ts`) và `SCOPE_ORDER` (`hooks/useShortcuts.tsx`); đăng ký bằng `useShortcutScope` + `useRegisterShortcuts`; đặt `writesData: true`.
- Không nuốt `Ctrl+Z` khi đang gõ trong ô nhập.

## 7. History và autosave

- History chứa `BoardState` (chỉ id) + cài đặt hàng, tối đa 100 bước. Sau import/sync thì đặt lại history và nói rõ trong dialog trước khi áp dụng.
- Autosave: debounce 1000 ms; **chỉ một request bay cùng lúc**; thay đổi mới trong lúc đang lưu được gộp và gửi tiếp với `revision` mới.
- Response lưu chỉ cập nhật `revision` và thống kê; **không** ghi đè state đang hiển thị (tránh card nhảy lui khi vừa kéo tiếp).
- Lỗi mạng: thử lại theo backoff, giữ bản nháp trong `localStorage` (bọc try/catch), khi mở lại hỏi khôi phục.
- 409: dừng autosave, dialog "Tải bản mới" / "Ghi đè bằng bản của tôi".
- Rời trang khi còn thay đổi chưa lưu: flush; nếu không kịp thì chặn bằng `useBlocker` và `beforeunload` (xem `useDraft.ts`, `ReviewEditor.tsx`). Chỉ có một blocker hoạt động tại một thời điểm.

## 8. Áp dụng cho tier list tác giả (D6)

- `CreatorTierlistWorkspace.tsx` (~2000 dòng) giữ phần chọn phiên bản, clone, so sánh, auto-seed, export. Thay phần bảng + pool + undo/redo + save bằng `TierBoard` và các hook mới.
- Giữ nguyên API và dữ liệu. Giữ bộ lọc vai trò Tác giả/Họa sĩ trong pool qua prop.
- Ẩn/hiện dùng `settings.excluded_manga_ids` như cũ (adapter lo việc này).
- `AuthorDetailPage`: cờ `isTierlistDirty` đổi nghĩa thành "còn đang lưu".
- Trước khi đổi phiên bản hoặc auto-seed: flush autosave.
- Xóa các component cũ sau khi không còn nơi import.

## 9. Bộ lọc và URL

- `TriStateTagPicker` mới (không sửa hành vi `GroupedTagSelector` đang dùng nơi khác).
- `lib/periodRange.ts`: preset → `date_from`/`date_to` theo giờ địa phương, tuần bắt đầu thứ Hai; test biên đầu năm, cuối tháng 2.
- Không dùng `toISOString()` để lấy ngày địa phương (lệch ngày ở UTC+7).
- Dùng semantic token; kiểm tra các palette trong `themes.css`, cả sáng và tối, ở 375 px và 1440 px.
