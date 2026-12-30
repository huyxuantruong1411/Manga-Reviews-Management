"""Models for PoolFilter, PeriodSpec, and general Tierboards (/api/tierboards)."""

from datetime import date, datetime
from typing import List, Literal, Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from backend.models.pyobjectid import PyObjectId
from backend.models.tierlist import (
    CardAspectRatio,
    CardSize,
    HydratedTierItem,
    PresetKind,
    TierColorKey,
    TierRowModel,
)

ActivityKind = Literal["completed", "reading", "re_reading", "dropped", "on_hold"]
MemberOrigin = Literal["filter", "manual", "list", "paste", "file"]


class PeriodSpec(BaseModel):
    model_config = ConfigDict(extra="ignore")

    preset: str = Field(default="custom", max_length=64)
    date_from: Optional[date] = None
    date_to: Optional[date] = None
    timezone: str = Field(default="Asia/Saigon", min_length=1, max_length=64)

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, KeyError, ValueError) as exc:
            raise ValueError(f"Invalid IANA timezone: {value}") from exc
        return value

    @model_validator(mode="after")
    def validate_date_order(self) -> "PeriodSpec":
        if self.date_from is not None and self.date_to is not None and self.date_from > self.date_to:
            raise ValueError("date_from must be less than or equal to date_to")
        return self


class PoolFilter(BaseModel):
    model_config = ConfigDict(extra="ignore")

    period: PeriodSpec = Field(default_factory=PeriodSpec)
    activities: List[ActivityKind] = Field(default_factory=lambda: ["completed"], min_length=1)
    include_tags: List[str] = Field(default_factory=list)
    include_tag_mode: Literal["any", "all"] = "any"
    exclude_tags: List[str] = Field(default_factory=list)
    content_ratings: List[str] = Field(default_factory=list)
    demographics: List[str] = Field(default_factory=list)
    original_languages: List[str] = Field(default_factory=list)
    publication_statuses: List[str] = Field(default_factory=list)
    year_start: Optional[str] = None
    year_end: Optional[str] = None
    rating_min: Optional[float] = Field(default=None, ge=0, le=10)
    rating_max: Optional[float] = Field(default=None, ge=0, le=10)
    include_list_ids: List[str] = Field(default_factory=list)
    exclude_list_ids: List[str] = Field(default_factory=list)


class TierboardSettings(BaseModel):
    """Display settings specific to general Tierboards (distinct from creator tierlists)."""

    model_config = ConfigDict(extra="ignore")

    card_aspect: CardAspectRatio = Field(default="portrait")
    card_size: CardSize = Field(default="normal")
    show_title: bool = Field(default=False)
    show_rating: bool = Field(default=False)


class TierboardMember(BaseModel):
    model_config = ConfigDict(extra="ignore")

    manga_id: str = Field(..., min_length=1)
    origin: MemberOrigin = "manual"
    added_at: datetime


class TierboardHydratedItem(HydratedTierItem):
    """Hydrated tierboard item with stream-safe cover fields and last_read_at."""

    last_read_at: Optional[datetime] = None


class TierboardHydratedRow(BaseModel):
    """Hydrated tierboard row with stream-safe items and row statistics."""

    model_config = ConfigDict(extra="ignore")

    row_id: str
    label: str
    color_key: TierColorKey = "crimson"
    description: Optional[str] = None
    items: List[TierboardHydratedItem] = Field(default_factory=list)
    item_count: int = 0
    average_rating: Optional[float] = None


class TierboardAnalyticsSummary(BaseModel):
    model_config = ConfigDict(extra="ignore")

    total_members: int = 0
    ranked_count: int = 0
    unranked_count: int = 0
    excluded_count: int = 0
    completion_pct: float = 0.0
    overall_ranked_avg_rating: Optional[float] = None


class TierboardCoverPreview(BaseModel):
    model_config = ConfigDict(extra="ignore")

    manga_id: str
    title: str
    cover_url: Optional[str] = None
    default_cover_url: Optional[str] = None
    content_rating: Optional[str] = None
    tag_ids: List[str] = Field(default_factory=list)


class TierboardSummaryItem(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    id: PyObjectId = Field(alias="_id")
    title: str
    description: Optional[str] = None
    has_filter: bool = False
    filter: Optional[PoolFilter] = None
    member_count: int = 0
    ranked_count: int = 0
    tier_count: int = 0
    cover_previews: List[TierboardCoverPreview] = Field(default_factory=list)
    revision: int = 1
    last_synced_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class TierboardDetailResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    id: PyObjectId = Field(alias="_id")
    title: str
    description: Optional[str] = None
    filter: Optional[PoolFilter] = None
    revision: int = 1
    settings: TierboardSettings = Field(default_factory=TierboardSettings)
    tiers: List[TierboardHydratedRow] = Field(default_factory=list)
    unranked_pool: List[TierboardHydratedItem] = Field(default_factory=list)
    excluded_pool: List[TierboardHydratedItem] = Field(default_factory=list)
    analytics: TierboardAnalyticsSummary = Field(default_factory=TierboardAnalyticsSummary)
    last_synced_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class TierboardPoolPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    filter: PoolFilter


class TierboardPoolPreviewResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")

    total: int
    items: List[TierboardHydratedItem]
    undated_completed_count: int = 0


class TierboardCreateRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    title: str = Field(..., min_length=1, max_length=120)
    description: Optional[str] = Field(default=None, max_length=500)
    filter: Optional[PoolFilter] = None
    list_ids: List[str] = Field(default_factory=list)
    excluded_ids: List[str] = Field(default_factory=list)
    preset: PresetKind = "standard"
    settings: Optional[TierboardSettings] = None


class TierboardUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    title: Optional[str] = Field(default=None, min_length=1, max_length=120)
    description: Optional[str] = Field(default=None, max_length=500)
    settings: Optional[TierboardSettings] = None
    tiers: Optional[List[TierRowModel]] = None
    excluded_ids: Optional[List[str]] = None
    expected_revision: int = Field(..., ge=1)


class TierboardCloneRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    new_title: Optional[str] = Field(default=None, min_length=1, max_length=120)


class TierboardImportPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    manga_ids: List[str] = Field(default_factory=list)


class TierboardImportAlreadyItem(BaseModel):
    model_config = ConfigDict(extra="ignore")

    item: TierboardHydratedItem
    row_id: Optional[str] = None
    row_label: Optional[str] = None


class TierboardImportPreviewResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")

    new: List[TierboardHydratedItem] = Field(default_factory=list)
    already: List[TierboardImportAlreadyItem] = Field(default_factory=list)
    excluded: List[TierboardHydratedItem] = Field(default_factory=list)
    missing: List[str] = Field(default_factory=list)


class TierboardImportRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    add_ids: List[str] = Field(default_factory=list)
    restore_ids: List[str] = Field(default_factory=list)
    origin: MemberOrigin = "manual"
    expected_revision: int = Field(..., ge=1)


class TierboardSyncPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    filter: Optional[PoolFilter] = None


class TierboardSyncPreviewResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")

    to_add: List[TierboardHydratedItem] = Field(default_factory=list)
    no_longer_matching: List[TierboardHydratedItem] = Field(default_factory=list)
    undated_completed_count: int = 0


class TierboardSyncRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    filter: Optional[PoolFilter] = None
    add_ids: List[str] = Field(default_factory=list)
    exclude_ids: List[str] = Field(default_factory=list)
    remove_ids: List[str] = Field(default_factory=list)
    expected_revision: int = Field(..., ge=1)


# Re-export TierColorKey for convenient imports
__all__ = [
    "ActivityKind",
    "MemberOrigin",
    "PeriodSpec",
    "PoolFilter",
    "TierColorKey",
    "TierboardAnalyticsSummary",
    "TierboardCloneRequest",
    "TierboardCoverPreview",
    "TierboardCreateRequest",
    "TierboardDetailResponse",
    "TierboardHydratedItem",
    "TierboardHydratedRow",
    "TierboardImportAlreadyItem",
    "TierboardImportPreviewRequest",
    "TierboardImportPreviewResponse",
    "TierboardImportRequest",
    "TierboardMember",
    "TierboardPoolPreviewRequest",
    "TierboardPoolPreviewResponse",
    "TierboardSettings",
    "TierboardSummaryItem",
    "TierboardSyncPreviewRequest",
    "TierboardSyncPreviewResponse",
    "TierboardSyncRequest",
    "TierboardUpdateRequest",
]
