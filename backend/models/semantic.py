"""Pydantic v2 DTOs and enums for the Semantic Feature Extraction subsystem."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

StageScope = Literal["page", "panel", "character", "panel_pair", "sequence", "library"]
StageRuntime = Literal["inline", "subprocess", "remote"]
HardwareProfile = Literal["cpu", "gpu6", "gpu12", "gpu24", "external_or_gpu24"]
LicenseClass = Literal["none", "permissive", "verify", "noncommercial", "excluded", "external"]
ReadinessStatus = Literal["ready", "degraded", "unavailable", "disabled_by_policy", "not_implemented"]

CurationStatus = Literal[
    "PENDING",
    "ELIGIBLE",
    "REVIEW",
    "EXCLUDED_CORRUPT",
    "EXCLUDED_TOO_SMALL",
    "EXCLUDED_BLANK",
    "EXCLUDED_LOW_INFO",
    "EXCLUDED_JUNK_CREDIT",
    "EXCLUDED_JUNK_TL_NOTE",
    "EXCLUDED_NON_NARRATIVE_COVER",
    "EXCLUDED_FANART_MEME",
    "EXCLUDED_DUPLICATE",
    "EXCLUDED_UNSUPPORTED_FORMAT",
    "EXCLUDED_MANUAL",
]

JobState = Literal[
    "queued",
    "planning",
    "running",
    "paused",
    "completed",
    "partial",
    "failed",
    "cancelled",
    "failed_precondition",
]

QaGateTier = Literal[
    "T0",
    "T0_UNCALIBRATED",
    "T1A",
    "T1B",
    "T2_HITL",
    "HELD",
    "HUMAN",
]

ConfStatus = Literal["calibrated", "uncalibrated", "heuristic"]


class QualityBlock(BaseModel):
    """Per-element quality contract (`07D §1`)."""

    raw_conf: float = Field(ge=0.0, le=1.0)
    calibrated_conf: float | None = Field(default=None, ge=0.0, le=1.0)
    conf_status: ConfStatus = "uncalibrated"
    calibration_table: str | None = None
    u_aleatoric: float = Field(default=0.0, ge=0.0, le=1.0)
    u_epistemic: float | None = Field(default=None, ge=0.0, le=1.0)
    qa_gate_tier: QaGateTier = "T0_UNCALIBRATED"
    cross_modal_flags: list[str] = Field(default_factory=list)
    human_verified: bool = False


class ReasonDTO(BaseModel):
    code: str
    source: str
    detail: str = ""


class OverrideDTO(BaseModel):
    mode: Literal["force_include", "force_exclude"] | None = None
    by: str = "local_user"
    at: datetime | None = None
    note: str = ""


class CurationPageDTO(BaseModel):
    page_uid: str
    manga_id: str
    chapter_id: str
    page_number: int = Field(ge=1)
    status: CurationStatus
    effective_status: CurationStatus
    effective_eligible: bool = False
    eligibility_source: Literal["computed", "override"] = "computed"
    flags: list[str] = Field(default_factory=list)
    reasons: list[ReasonDTO] = Field(default_factory=list)
    override: OverrideDTO | None = None
    thumb_url: str | None = None
    is_stale: bool = False
    stale_reason: str | None = None
    content_sha256: str | None = None
    curation_version: str = "1.0.0"
    fusion_score: float | None = None
    updated_at: datetime | None = None


class CurationSummaryDTO(BaseModel):
    total: int = Field(ge=0)
    curated: int = Field(ge=0)
    by_status: dict[str, int] = Field(default_factory=dict)
    by_flag: dict[str, int] = Field(default_factory=dict)
    stale: int = Field(ge=0)
    pending: int = Field(ge=0)


class CurationPagesResponseDTO(BaseModel):
    items: list[CurationPageDTO] = Field(default_factory=list)
    next_cursor: str | None = None
    total: int = Field(ge=0)


class CurationReviewQueueResponseDTO(BaseModel):
    items: list[CurationPageDTO] = Field(default_factory=list)
    total_review: int = Field(ge=0)
    labels_count: int = Field(ge=0)


class CurationThresholdsResponseDTO(BaseModel):
    thresholds: dict[str, Any]
    config_hash: str
    curation_version: str
    stale_marked: int | None = None


class PageSetDTO(BaseModel):
    set_id: str
    name: str
    description: str = ""
    kind: Literal["static", "dynamic"] = "static"
    frozen: bool = False
    counts: dict[str, int] = Field(default_factory=dict)
    spec: dict[str, Any] | None = None
    tags: list[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class StagePlanDTO(BaseModel):
    key: str
    reason: Literal["requested", "required_by", "optional"]
    mode: str | None = None
    units_total: int = Field(ge=0)
    units_reused: int = Field(ge=0)
    units_to_compute: int = Field(ge=0)
    est_seconds: float | None = None
    est_confidence: Literal["high", "medium", "low"] = "low"


class JobDTO(BaseModel):
    job_id: str
    name: str = ""
    state: JobState
    options: dict[str, Any] = Field(default_factory=dict)
    totals: dict[str, Any] = Field(default_factory=dict)
    progress: dict[str, Any] = Field(default_factory=dict)
    stages_planned: list[StagePlanDTO] = Field(default_factory=list)
    created_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None
    error: dict[str, Any] | None = None


class FeatureHeadDTO(BaseModel):
    stage_key: str
    feature_id: str
    mode: str
    stage_version: str
    is_stale: bool = False
    stale_reason: str | None = None
    q_summary: dict[str, Any] = Field(default_factory=dict)
    produced_at: datetime


class ModelStatusDTO(BaseModel):
    model_key: str
    hf_id: str | None = None
    license: str
    license_class: LicenseClass
    status: Literal["not_installed", "installed", "verified", "failed", "builtin"] = "not_installed"
    vram_mb_fp16: int = Field(default=0, ge=0)


class CapabilityStageDTO(BaseModel):
    key: str
    title: str
    phase: int = Field(ge=1, le=7)
    scope: StageScope
    runtime: StageRuntime
    status: ReadinessStatus
    mode: str | None = None
    reasons: list[str] = Field(default_factory=list)
    license_class: LicenseClass
    min_profile: HardwareProfile
    requires: list[str] = Field(default_factory=list)
    uses: list[str] = Field(default_factory=list)
    requires_ok: bool = True
    models: list[ModelStatusDTO] = Field(default_factory=list)


class CapabilitiesResponseDTO(BaseModel):
    profile: HardwareProfile
    probe: dict[str, Any] = Field(default_factory=dict)
    stages: list[CapabilityStageDTO] = Field(default_factory=list)
    policy: dict[str, Any] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)


class StageCatalogItemDTO(BaseModel):
    key: str
    version: str
    title: str
    scope: StageScope
    phase: int = Field(ge=1, le=7)
    runtime: StageRuntime
    min_profile: HardwareProfile
    requires: list[str] = Field(default_factory=list)
    uses: list[str] = Field(default_factory=list)
    license_class: LicenseClass
    modes: list[str] = Field(default_factory=list)
    model_keys: list[str] = Field(default_factory=list)
    context_keys: list[str] = Field(default_factory=list)


class StrictRequestModel(BaseModel):
    """Base for incoming semantic write/query request DTOs."""

    model_config = ConfigDict(extra="forbid")


class CurationScanRequest(StrictRequestModel):
    manga_ids: list[str] | None = None
    chapter_ids: list[str] | None = None
    page_uids: list[str] | None = Field(default=None, max_length=50000)
    force: bool = False
    what_if: bool = False
    thresholds: dict[str, Any] | None = None


class CurationOverrideRequest(StrictRequestModel):
    mode: Literal["force_include", "force_exclude"] | None = None
    note: str = Field(default="", max_length=500)


class CurationLabelRequest(StrictRequestModel):
    page_uid: str = Field(min_length=1, max_length=128)
    label: Literal["keep", "junk"]
    junk_kind: str | None = Field(default=None, max_length=64)
    note: str = Field(default="", max_length=500)
    apply_override: bool = True


class CurationThresholdsUpdateRequest(StrictRequestModel):
    thresholds: dict[str, Any]


class CurationCalibrateRequest(StrictRequestModel):
    manga_ids: list[str] | None = None
    sample_n: int = Field(default=300, ge=10, le=3000)


class SelectionPreviewRequest(StrictRequestModel):
    spec: dict[str, Any]
    stages: list[str] | None = None


class PageSetCreateRequest(StrictRequestModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=1000)
    kind: Literal["static", "dynamic"] = "static"
    spec: dict[str, Any] | None = None
    page_uids: list[str] | None = Field(default=None, max_length=50000)
    freeze: bool = False
    tags: list[str] = Field(default_factory=list, max_length=20)


class PageSetUpdateRequest(StrictRequestModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=1000)
    add_page_uids: list[str] | None = Field(default=None, max_length=50000)
    remove_page_uids: list[str] | None = Field(default=None, max_length=50000)


class PageSetDuplicateRequest(StrictRequestModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)


class PageSetCombineRequest(StrictRequestModel):
    op: Literal["union", "intersect", "diff"]
    other_set_id: str = Field(min_length=1, max_length=128)
    name: str = Field(min_length=1, max_length=200)


class JobCreateRequest(StrictRequestModel):
    name: str = Field(default="", max_length=200)
    selection_spec: dict[str, Any]
    stages: list[str] = Field(min_length=1, max_length=64)
    options: dict[str, Any] = Field(default_factory=dict)


CoordMode = Literal["normalized", "pixel", "lmm_1000"]
ExportFormat = Literal["jsonl", "jsonl+npy", "parquet", "audit_pdf"]


class FeatureInvalidateRequest(StrictRequestModel):
    page_uids: list[str] | None = Field(default=None, max_length=50000)
    set_id: str | None = Field(default=None, max_length=128)
    stage_keys: list[str] = Field(min_length=1, max_length=64)
    reason: str = Field(default="manual_invalidated", min_length=1, max_length=300)


class ExportCreateRequest(StrictRequestModel):
    set_id: str | None = Field(default=None, max_length=128)
    job_id: str | None = Field(default=None, max_length=128)
    manga_id: str | None = Field(default=None, max_length=128)
    chapter_ids: list[str] | None = Field(default=None, max_length=500)
    page_uids: list[str] | None = Field(default=None, max_length=2000)
    format: ExportFormat = "jsonl"
    stages: list[str] | None = Field(default=None, max_length=64)
    coords: CoordMode = "normalized"
    include_vectors: bool = False
    compact: bool = True
    note: str | None = Field(default=None, max_length=500)
    include_layers: bool = True
    include_original: bool = True
    include_page_images: bool = True
    include_pdf: bool = True
    overlay_layers: list[str] | None = Field(default=None, max_length=10)
    pdf_max_pages: int = Field(default=120, ge=1, le=300)
    operation_id: str | None = Field(default=None, max_length=128)


class ExportAuditPdfRequest(StrictRequestModel):
    include_layers: bool = True
    include_original: bool = True
    include_page_images: bool = True
    include_pdf: bool = True
    overlay_layers: list[str] | None = Field(default=None, max_length=10)
    pdf_max_pages: int = Field(default=120, ge=1, le=300)
    force: bool = False
    operation_id: str | None = Field(default=None, max_length=128)


class ExportUpdateRequest(StrictRequestModel):
    note: str | None = Field(default=None, max_length=500)


SearchMode = Literal["vector_similar", "text", "tags", "hybrid"]


class SearchScopeFilter(StrictRequestModel):
    manga_ids: list[str] | None = Field(default=None, max_length=200)
    chapter_ids: list[str] | None = Field(default=None, max_length=1000)


class SemanticSearchRequest(StrictRequestModel):
    mode: SearchMode = "vector_similar"
    page_uid: str | None = Field(default=None, min_length=1, max_length=128)
    slot: str | None = Field(default=None, max_length=64)
    vector_stage: str | None = Field(default=None, max_length=64)
    text: str | None = Field(default=None, max_length=1000)
    tags: list[str] | None = Field(default=None, max_length=50)
    scope: SearchScopeFilter = Field(default_factory=SearchScopeFilter)
    k: int = Field(default=12, ge=1, le=100)
    filters: dict[str, Any] = Field(default_factory=dict)


class SemanticSearchHitDTO(BaseModel):
    page_uid: str
    manga_id: str = ""
    manga_title: str = ""
    chapter_id: str = ""
    chapter_number: str = ""
    page_number: int = 0
    panel: str | None = None
    score: float
    why: list[str] = Field(default_factory=list)
    matched_tags: list[str] = Field(default_factory=list)
    snippet: str | None = None
    thumb_url: str | None = None


class SemanticSearchResponse(BaseModel):
    mode: SearchMode
    vector_table: str | None = None
    total: int
    hits: list[SemanticSearchHitDTO] = Field(default_factory=list)


class HitlResolveRequest(StrictRequestModel):
    decision: Literal["accept", "edit", "reject"]
    edited_claims: list[dict[str, Any]] | None = Field(default=None, max_length=200)
    edited_speaker_links: list[dict[str, Any]] | None = Field(default=None, max_length=200)
    note: str = Field(default="", max_length=1000)
    actor: str = Field(default="reviewer", min_length=1, max_length=128)
    split: Literal["calibration", "evaluation"] = "calibration"


class HitlUndoRequest(StrictRequestModel):
    reason: str = Field(default="", max_length=1000)
    actor: str = Field(default="reviewer", min_length=1, max_length=128)


class HitlBulkResolveRequest(StrictRequestModel):
    reason: str = Field(min_length=1, max_length=256)
    decision: Literal["accept", "reject"]
    note: str = Field(default="", max_length=1000)
    actor: str = Field(default="reviewer", min_length=1, max_length=128)
    limit: int = Field(default=50, ge=1, le=500)


class AdminDryRunRequest(StrictRequestModel):
    dry_run: bool = True
    include_vectors: bool = True


class AdminBackfillRequest(StrictRequestModel):
    stage_key: str = Field(min_length=1, max_length=64)
    manga_id: str | None = Field(default=None, max_length=128)
    dry_run: bool = True


class CalibrationFitRequest(StrictRequestModel):
    stage_key: str = Field(min_length=1, max_length=64)
    field_name: str = Field(default="raw_conf", min_length=1, max_length=64)
    method: Literal["temperature", "platt", "isotonic"] = "temperature"
    scores: list[float] | None = Field(default=None, max_length=20000)
    labels: list[int] | None = Field(default=None, max_length=20000)


class DriftCheckRequest(StrictRequestModel):
    stage_key: str = Field(min_length=1, max_length=64)
    baseline_scores: list[float] | None = Field(default=None, min_length=10, max_length=50000)
    current_scores: list[float] | None = Field(default=None, min_length=10, max_length=50000)
    bins: int = Field(default=10, ge=2, le=50)


class PublishHoldRequest(StrictRequestModel):
    action: Literal["lock", "override"]
    reason: str = Field(min_length=3, max_length=1000)
    actor: str = Field(default="qa-admin", min_length=1, max_length=128)


class GoldenBuildRequest(StrictRequestModel):
    target_n: int | None = Field(default=None, ge=1, le=5000)
    unseen_author_ratio: float = Field(default=0.25, ge=0.05, le=0.5)
    seed: int = Field(default=42, ge=0)
    dry_run: bool = False


class GoldenLabelRequest(StrictRequestModel):
    page_uid: str = Field(min_length=1, max_length=128)
    manga_id: str = Field(default="", max_length=128)
    label_level: Literal["L1", "L2", "L3"] = "L2"
    stage_key: str = Field(default="cur.fusion", min_length=1, max_length=64)
    annotator: str = Field(default="annotator-1", min_length=1, max_length=128)
    split: Literal["calibration", "evaluation"] = "evaluation"
    payload: dict[str, Any] = Field(default_factory=dict)


class SemanticSettingsUpdateRequest(StrictRequestModel):
    enabled: bool | None = None
    profile: Literal["auto", "cpu", "gpu6", "gpu12", "gpu24", "external_or_gpu24"] | None = None
    runtime_python_path: str | None = Field(default=None, max_length=512)
    runtime_keep_warm: bool | None = None
    runtime_idle_ttl_s: float | None = Field(default=None, ge=5.0, le=3600.0)
    auto_start_worker: bool | None = None
    models_dir: str | None = Field(default=None, min_length=1, max_length=512)
    lance_dir: str | None = Field(default=None, min_length=1, max_length=512)
    artifact_prefix: str | None = Field(default=None, min_length=1, max_length=128)
    allow_noncommercial_models: bool | None = None
    allow_cpu_slow: bool | None = None
    vlm_backend: Literal["off", "gemini", "ollama", "openai_compat"] | None = None
    vlm_allow_external_upload: bool | None = None
    vlm_max_pages_per_job: int | None = Field(default=None, ge=1, le=5000)
    vlm_gemini_model: str | None = Field(default=None, min_length=1, max_length=128)
    vlm_ollama_url: str | None = Field(default=None, max_length=512)
    vlm_ollama_model: str | None = Field(default=None, min_length=1, max_length=128)
    vlm_openai_base_url: str | None = Field(default=None, min_length=1, max_length=512)
    vlm_openai_model: str | None = Field(default=None, min_length=1, max_length=128)
    gemini_api_key: str | None = Field(default=None, max_length=512)
    vlm_openai_api_key: str | None = Field(default=None, max_length=512)
    max_pages_per_job: int | None = Field(default=None, ge=1, le=50000)
    max_pages_per_set: int | None = Field(default=None, ge=1, le=50000)
    confirm_pages: int | None = Field(default=None, ge=1, le=50000)
    gpu_concurrency: int | None = Field(default=None, ge=1, le=8)
    gpu_lock_timeout_s: float | None = Field(default=None, ge=0.1, le=600.0)
    cpu_concurrency: int | None = Field(default=None, ge=0, le=64)
    respect_translation_gpu: bool | None = None
    lease_seconds_cpu: int | None = Field(default=None, ge=15, le=3600)
    lease_seconds_gpu: int | None = Field(default=None, ge=30, le=3600)
    staged_ttl_min: int | None = Field(default=None, ge=5, le=10080)
    artifact_warn_gb: int | None = Field(default=None, ge=1, le=2000)
    auto_curate_on_import: bool | None = None
    hitl_max_open: int | None = Field(default=None, ge=1, le=5000)
    thresholds_file: str | None = Field(default=None, min_length=1, max_length=256)
    qa_policy_file: str | None = Field(default=None, min_length=1, max_length=256)
    export_ttl_days: int | None = Field(default=None, ge=1, le=365)
    qa_enabled: bool | None = None
    psi_lock_enabled: bool | None = None
    persist_to_env: bool = True
    actor: str = Field(default="ui-user", min_length=1, max_length=128)


class SemanticSettingsResetRequest(StrictRequestModel):
    persist_to_env: bool = True
    actor: str = Field(default="ui-user", min_length=1, max_length=128)


class QaPolicyUpdateRequest(StrictRequestModel):
    config: dict[str, Any]
    actor: str = Field(default="ui-user", min_length=1, max_length=128)


class ModelPlanRequest(StrictRequestModel):
    model_keys: list[str] | None = Field(default=None, max_length=32)
    acknowledge_license: bool = False


class ModelInstallRequest(StrictRequestModel):
    acknowledge_license: bool = False


class ModelVerifyRequest(StrictRequestModel):
    verify_file_hashes: bool = True


class OpsTaskCreateRequest(StrictRequestModel):
    kind: str = Field(min_length=1, max_length=64)
    params: dict[str, Any] = Field(default_factory=dict)


class BackupMetadataRequest(StrictRequestModel):
    directory: str = Field(min_length=1, max_length=512)
    writers_paused: bool = False


PipelinePreset = Literal["fast_cpu", "full_local_gpu", "full_with_vlm", "bundle_only", "custom"]
PipelineReviewPolicy = Literal["eligible_only", "include_review", "pause_if_review"]


class PipelineCreateRequest(StrictRequestModel):
    name: str | None = Field(default=None, max_length=200)
    manga_id: str | None = Field(default=None, min_length=1, max_length=128)
    manga_title: str | None = Field(default=None, max_length=300)
    chapter_ids: list[str] = Field(default_factory=list, max_length=2000)
    preset: PipelinePreset = "fast_cpu"
    stages: list[str] = Field(default_factory=list, max_length=64)
    run_curation: bool = True
    force_curation: bool = False
    review_policy: PipelineReviewPolicy = "eligible_only"
    review_pause_threshold: int = Field(default=1, ge=1, le=50000)
    save_page_set: bool = True
    page_set_name: str | None = Field(default=None, max_length=200)
    freeze_page_set: bool = False
    context_policy: Literal["none", "window", "full_chapter"] = "none"
    force_extract: bool = False
    vlm_backend: Literal["off", "ollama", "openai_compat", "gemini"] = "off"
    external_upload_confirmed: bool = False
    auto_batch_vlm: bool = True
    auto_export: bool = False
    export_format: ExportFormat = "jsonl"
    export_coords: CoordMode = "normalized"
    include_vectors: bool = False
    auto_start_worker: bool = True


class PipelineResumeRequest(StrictRequestModel):
    include_review: bool | None = None


class PipelineRecoverRequest(StrictRequestModel):
    restart: bool = True


GoldLabelType = Literal["gold_panels", "gold_text", "gold_emotion", "gold_speaker"]


class GoldCsvImportRequest(StrictRequestModel):
    label_type: GoldLabelType
    csv_text: str = Field(min_length=1, max_length=2_000_000)
    split: Literal["calibration", "evaluation"] = "evaluation"
    annotator: str = Field(default="user", min_length=1, max_length=128)


class GoldScoreRequest(StrictRequestModel):
    export_id: str = Field(min_length=1, max_length=128)
    split: Literal["calibration", "evaluation"] = "evaluation"
