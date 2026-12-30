# 02. Backend Spec

## 1. File mới / sửa

```
backend/models/manga_list.py          (mới)
backend/models/tierboard.py           (mới; import lại TierRowModel, TierItemEntry, HydratedTierRow, HydratedTierItem từ tierlist.py)
backend/services/manga_query.py       (mới; tách phần dựng clause từ manga_service.get_mangas)
backend/services/pool_filter_service.py
backend/services/manga_list_service.py
backend/services/tierboard_service.py
backend/routers/manga_lists.py
backend/routers/tierboards.py
backend/database/migrations/m_<YYYYMMDD>_manga_lists_tierboards.py   (upgrade/downgrade)
backend/database/indexes.py           (khai báo index)
backend/services/manga_service.py     (delete_manga: dọn tham chiếu)
backend/main.py                       (include_router)
backend/pyproject.toml                (thêm tzdata; cập nhật uv.lock)
```

Tiền tố API: `/api/manga-lists`, `/api/tierboards`. **Không** dùng `/api/tierlists`, tiền tố đó thuộc tier list tác giả.

## 2. PoolFilter

```python
ActivityKind = Literal["completed", "reading", "re_reading", "dropped", "on_hold"]

class PeriodSpec(BaseModel):
    preset: str = "custom"            # chỉ để hiển thị lại
    date_from: date | None = None     # tính cả ngày này
    date_to: date | None = None       # tính cả ngày này
    timezone: str = "Asia/Saigon"     # IANA, kiểm tra bằng ZoneInfo, sai -> 422

class PoolFilter(BaseModel):
    period: PeriodSpec
    activities: list[ActivityKind] = ["completed"]     # min_length=1
    include_tags: list[str] = []
    include_tag_mode: Literal["any", "all"] = "any"
    exclude_tags: list[str] = []
    content_ratings: list[str] = []
    demographics: list[str] = []
    original_languages: list[str] = []
    publication_statuses: list[str] = []
    year_start: str | None = None
    year_end: str | None = None
    rating_min: float | None = None
    rating_max: float | None = None
    include_list_ids: list[str] = []
    exclude_list_ids: list[str] = []
```

Trình duyệt đổi preset thành `date_from`/`date_to`; server không tự diễn giải preset.

### Quy tắc khớp

1. Đổi ngày địa phương thành khoảng UTC nửa mở: `[00:00 date_from, 00:00 (date_to + 1))`.
2. Một truyện khớp hoạt động `k` nếu **một trong hai** đúng:
   - `mangas.{k}_at` nằm trong khoảng;
   - có `audit_logs` với `entity_type="manga"`, `action="update_status"`, `field="read_status"`, `new_value` khớp `(^|\.)k$` (không phân biệt hoa thường), `timestamp` trong khoảng. Cách này giữ được lần đọc cũ đã bị ghi đè.
3. Không xét `read_status` hiện tại (đã Completed trong kỳ thì vẫn tính dù sau đó đổi trạng thái).
4. Không có cả hai đầu ngày (Tất cả): khớp nếu `read_status` thuộc `activities` hoặc `{k}_at` khác null hoặc có log.
5. Các điều kiện metadata `AND` với điều kiện hoạt động. Dùng lại `manga_query.py` cho tag/rating/demographic/ngôn ngữ/năm để hành vi giống trang thư viện.

`manga_query.py` là refactor **không đổi hành vi**: viết test chốt hành vi của `get_mangas` trước khi tách.

Index cần có trên `audit_logs`: `(entity_type, action, timestamp)`.

## 3. Collection `manga_lists`

```json
{ "_id": "...", "name": "1..120", "name_normalized": "...", "description": "0..500",
  "items": [{ "manga_id": "str", "added_at": "utc", "source": "manual|filter|paste|file|list" }],
  "revision": 1, "created_at": "utc", "updated_at": "utc" }
```
Tối đa 5000 item. `manga_id` không trùng trong một list. Index: `updated_at`, `name_normalized`, `items.manga_id`.

## 4. Collection `tierboards`

```json
{ "_id": "...", "title": "...", "description": null,
  "filter": { "...PoolFilter" },
  "members": [{ "manga_id": "str", "origin": "filter|manual|list|paste|file", "added_at": "utc" }],
  "excluded_ids": ["str"],
  "tiers": [ "TierRowModel (giống creator_tierlists)" ],
  "settings": { "card_aspect": "portrait", "card_size": "normal", "show_title": false, "show_rating": false },
  "revision": 1, "last_synced_at": "utc|null", "created_at": "utc", "updated_at": "utc" }
```
`filter` là `null` với bảng tạo từ list hoặc bảng trống. Index: `updated_at`, `members.manga_id`.

**Bất biến** (kiểm tra ở service, vi phạm thì 422):
- Mỗi `manga_id` trong `tiers` thuộc `members` và chỉ xuất hiện một lần.
- `excluded_ids ⊆ members` và không giao với `tiers`.
- pool = members − ranked − excluded (tính ra, không lưu).
- Tối đa 2000 member.

"Xóa khỏi bảng" đối với người dùng nghĩa là đưa vào `excluded_ids`, nên đồng bộ không thêm lại.

## 5. API

### Manga lists
| Method | Path | Ghi chú |
|---|---|---|
| GET / POST | `/api/manga-lists` | tóm tắt: số lượng + 4 bìa / tạo |
| GET / PATCH / DELETE | `/api/manga-lists/{id}` | |
| POST | `/api/manga-lists/{id}/clone` | |
| POST | `/api/manga-lists/{id}/items` | `{manga_ids, source}` → `{added, skipped_duplicates, missing}` |
| POST | `/api/manga-lists/{id}/items/remove` | `{manga_ids}` |
| POST | `/api/manga-lists/{id}/items/from-filter` | `{pool_filter}` **hoặc** `{library_query}` (cùng tham số với `GET /api/manga`) |
| POST | `/api/manga-lists/resolve` | phân giải văn bản/file, không ghi DB |
| GET | `/api/manga-lists/{id}/export?format=json\|csv` | |

### Tierboards
| Method | Path | Ghi chú |
|---|---|---|
| POST | `/api/tierboards/pool-preview` | `{filter}` → `{total, items, undated_completed_count}` |
| GET / POST | `/api/tierboards` | tạo: `{title, filter?, list_ids?, excluded_ids?}` |
| GET / PUT / DELETE | `/api/tierboards/{id}` | |
| POST | `/api/tierboards/{id}/clone` | |
| POST | `/api/tierboards/{id}/auto-seed` | chỉ xếp truyện đang ở pool; dùng cùng ngưỡng điểm với tier list tác giả |
| POST | `/api/tierboards/{id}/import-preview` | `{manga_ids}` → `{new, already (kèm row_id), excluded, missing}` |
| POST | `/api/tierboards/{id}/import` | `{add_ids, restore_ids, origin, expected_revision}` |
| POST | `/api/tierboards/{id}/sync-preview` | `{filter?}` (để trống = bộ lọc đang lưu) → `{to_add, no_longer_matching}` |
| POST | `/api/tierboards/{id}/sync` | `{filter?, add_ids, exclude_ids, remove_ids, expected_revision}` |

`GET`/`PUT` trả đúng hình dạng `TierlistDetail` mà frontend đang dùng (`tiers`, `unranked_pool`, `excluded_pool`, `analytics`, `revision`), thay `creator_name` bằng `filter`, và thêm `last_read_at` cho mỗi item.

`PUT` nhận `{title?, description?, settings?, tiers?, excluded_ids?, expected_revision}`. `members` chỉ đổi qua import/sync.

**Đồng thời:** mọi thao tác ghi dùng một lệnh update có điều kiện `{_id, revision: expected}` rồi `$inc revision`. Không khớp → 409. Không đọc rồi ghi đè.

`no_longer_matching` chỉ gồm member có `origin="filter"`. `remove_ids` gỡ khỏi `members`, `tiers`, `excluded_ids`.

## 6. Resolve (nhập)

Theo thứ tự cho mỗi dòng: UUID/link MangaDex → `mangadex_id`; link `/manga/<id>` hoặc ObjectId → `_id`; tên khớp đúng `title`/`alt_titles` sau chuẩn hóa (NFC, casefold, gộp khoảng trắng) và chỉ có 1 kết quả → khớp; còn lại dùng `search_ranking_service` trả tối đa 5 ứng viên. **Không bao giờ tự chọn kết quả mờ.**

File JSON:
```json
{ "format": "mangalist.v1", "name": "…",
  "items": [{ "manga_id": "…", "mangadex_id": "…", "title": "…" }] }
```
Khớp theo `manga_id` → `mangadex_id` → `title`. CSV cùng 3 cột, đọc được UTF-8 có BOM. Khi xuất CSV, ô bắt đầu bằng `= + - @` phải thêm `'` phía trước. Giới hạn 2 MB và 5000 dòng.

## 7. Bìa, stream-safe, dọn dữ liệu

- DTO dùng đúng tên trường `cover_url`, `default_cover_url`, `content_rating`, `tag_ids` để `CoverGuardMiddleware` che được.
- Chỉ lưu `selected_minio_key`, không lưu URL. Khi client gửi key, kiểm tra bằng `validate_and_resolve_cover_key`.
- Endpoint ảnh cho PNG và lựa chọn bìa: dùng lại `/api/tierlists/manga/{id}/cover-image` và `/cover-options`.
- Hydrate bằng **một** truy vấn `$in` có projection, không truy vấn từng truyện.
- `delete_manga`: `$pull` khỏi `manga_lists.items`, `tierboards.members`, `excluded_ids`, `tiers.items`, tăng `revision`. Hydrate vẫn bỏ qua id mồ côi.

## 8. Test bắt buộc (viết trước)

`backend/tests/test_pool_filter.py`, `test_manga_lists.py`, `test_tierboards.py`:

- Biên ngày theo giờ Việt Nam: `completed_at = 2025-12-31T17:00Z` thuộc ngày 01/01/2026; `16:59:59Z` không thuộc.
- Truyện Completed năm 2025 rồi đọc lại và Completed năm 2026: lọc 2025 vẫn thấy (qua audit log).
- `new_value` dạng `ReadStatus.COMPLETED` vẫn khớp.
- include any/all, exclude thắng include.
- Import: trùng, đang ẩn, id không tồn tại.
- Sync không đụng truyện thêm tay, không đổi thứ hạng, không thêm lại truyện đã ẩn.
- 409 khi revision cũ. Xóa manga dọn tham chiếu.
- Stream mode bật: response tierboard không chứa URL bìa gốc của truyện nhạy cảm.

Mock Mongo hiện có trong `test_creator_tierlists.py` không hỗ trợ đủ toán tử `$or`/khoảng ngày. Dùng fixture real Mongo như nhóm test semantic (marker `real_mongo`) cho phần truy vấn, hoặc mở rộng mock có test riêng.
