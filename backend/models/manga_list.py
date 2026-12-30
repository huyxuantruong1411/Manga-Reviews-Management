"""Models for static Manga Lists (/api/manga-lists)."""

from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.models.pyobjectid import PyObjectId
from backend.models.tierboard import PoolFilter

ListItemSource = Literal["manual", "filter", "paste", "file", "list"]

MAX_LIST_ITEMS = 5000
MAX_RESOLVE_BYTES = 2 * 1024 * 1024
MAX_RESOLVE_LINES = 5000


class MangaListItemEntry(BaseModel):
    model_config = ConfigDict(extra="ignore")

    manga_id: str = Field(..., min_length=1)
    added_at: datetime
    source: ListItemSource = "manual"


class MangaListHydratedItem(BaseModel):
    model_config = ConfigDict(extra="ignore")

    manga_id: str
    mangadex_id: Optional[str] = None
    title: str = ""
    cover_url: Optional[str] = None
    default_cover_url: Optional[str] = None
    personal_rating: Optional[float] = None
    read_status: str = "unread"
    year: Optional[str] = None
    status: Optional[str] = None
    content_rating: Optional[str] = None
    tag_ids: List[str] = Field(default_factory=list)
    added_at: datetime
    source: ListItemSource = "manual"


class MangaListCoverPreview(BaseModel):
    model_config = ConfigDict(extra="ignore")

    manga_id: str
    title: str
    cover_url: Optional[str] = None
    default_cover_url: Optional[str] = None
    content_rating: Optional[str] = None
    tag_ids: List[str] = Field(default_factory=list)


class MangaListSummary(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    id: PyObjectId = Field(alias="_id")
    name: str
    description: Optional[str] = None
    item_count: int = 0
    cover_previews: List[MangaListCoverPreview] = Field(default_factory=list)
    revision: int = 1
    created_at: datetime
    updated_at: datetime


class MangaListDetail(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    id: PyObjectId = Field(alias="_id")
    name: str
    description: Optional[str] = None
    items: List[MangaListHydratedItem] = Field(default_factory=list)
    item_count: int = 0
    revision: int = 1
    created_at: datetime
    updated_at: datetime


class MangaListCreateRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str = Field(..., min_length=1, max_length=120)
    description: Optional[str] = Field(default=None, max_length=500)
    initial_manga_ids: List[str] = Field(default_factory=list)
    source: ListItemSource = "manual"

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("List name must not be blank")
        return cleaned


class MangaListUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    description: Optional[str] = Field(default=None, max_length=500)
    expected_revision: Optional[int] = Field(default=None, ge=1)

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("List name must not be blank")
        return cleaned


class MangaListCloneRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    new_name: Optional[str] = Field(default=None, min_length=1, max_length=120)


class MangaListAddItemsRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    manga_ids: List[str] = Field(default_factory=list)
    source: ListItemSource = "manual"
    expected_revision: Optional[int] = Field(default=None, ge=1)


class MangaListAddItemsResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")

    added: int
    skipped_duplicates: int
    missing: List[str] = Field(default_factory=list)
    revision: int
    item_count: int


class MangaListRemoveItemsRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    manga_ids: List[str] = Field(default_factory=list)
    expected_revision: Optional[int] = Field(default=None, ge=1)


class MangaListRemoveItemsResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")

    removed: int
    revision: int
    item_count: int


class LibraryQueryParams(BaseModel):
    """Same filter parameters accepted by GET /api/manga (minus pagination)."""

    model_config = ConfigDict(extra="ignore")

    search: Optional[str] = None
    read_status: Optional[str] = None
    read_statuses: Optional[List[str]] = None
    exclude_read_statuses: Optional[List[str]] = None
    tags: Optional[List[str]] = None
    exclude_tags: Optional[List[str]] = None
    tag_mode: str = "all"
    content_ratings: Optional[List[str]] = None
    demographics: Optional[List[str]] = None
    statuses: Optional[List[str]] = None
    original_languages: Optional[List[str]] = None
    author: Optional[str] = None
    artist: Optional[str] = None
    authors: Optional[List[str]] = None
    artists: Optional[List[str]] = None
    creator_id: Optional[str] = None
    rating_min: Optional[float] = None
    rating_max: Optional[float] = None
    year: Optional[str] = None
    year_start: Optional[str] = None
    year_end: Optional[str] = None
    is_manual: Optional[bool] = None


class MangaListAddFromFilterRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    pool_filter: Optional[PoolFilter] = None
    library_query: Optional[LibraryQueryParams] = None
    expected_revision: Optional[int] = Field(default=None, ge=1)


class ResolveCandidate(BaseModel):
    model_config = ConfigDict(extra="ignore")

    manga_id: str
    mangadex_id: Optional[str] = None
    title: str
    cover_url: Optional[str] = None
    default_cover_url: Optional[str] = None
    content_rating: Optional[str] = None
    tag_ids: List[str] = Field(default_factory=list)
    year: Optional[str] = None
    personal_rating: Optional[float] = None


class ResolveAmbiguousEntry(BaseModel):
    model_config = ConfigDict(extra="ignore")

    raw: str
    candidates: List[ResolveCandidate] = Field(default_factory=list)


class MangaListResolveRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    text: Optional[str] = None
    lines: Optional[List[str]] = None
    format: Literal["lines", "json", "csv"] = "lines"
    content: Optional[str] = None


class MangaListResolveResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")

    matched: List[ResolveCandidate] = Field(default_factory=list)
    ambiguous: List[ResolveAmbiguousEntry] = Field(default_factory=list)
    not_found: List[str] = Field(default_factory=list)
    duplicate_inputs: List[str] = Field(default_factory=list)
