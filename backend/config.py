import os
from typing import Literal, Optional

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    mongodb_uri: str = Field(default="mongodb://localhost:27017")
    database_name: str = Field(default="manga_library")
    pool_database_name: str = Field(default="manga_datalake_pool")

    minio_endpoint: str = Field(default="localhost:9000")
    minio_access_key: str = Field(default="admin")
    minio_secret_key: str = Field(default="password")
    minio_bucket: str = Field(default="manga-library")
    minio_bucket_name: str = Field(default="manga-library")
    minio_secure: bool = Field(default=False)
    redis_url: str = Field(default="redis://127.0.0.1:6379/0")

    gemini_api_key: str = Field(default="")
    translator_python_path: Optional[str] = Field(default=None)

    download_dir: str = Field(default="d:/Projects/Manga/Manga-Reviews-Management/downloads")

    mangadex_proxy: Optional[str] = Field(default=None)
    mangadex_client_id: Optional[str] = Field(default=None)
    mangadex_client_secret: Optional[str] = Field(default=None)
    mangadex_username: Optional[str] = Field(default=None)
    mangadex_password: Optional[str] = Field(default=None)

    port: int = 8000
    host: str = "127.0.0.1"

    # Structured Logging (ECS)
    log_level: str = Field(default="INFO")
    log_format: str = Field(default="console")  # "console" | "json"
    log_file_enabled: bool = Field(default=False)
    log_dir: str = Field(default="logs")
    log_skip_paths: list[str] = Field(default=["/health"])
    service_environment: str = Field(default="dev")

    # Elasticsearch & Kibana (used from Phase 5+)
    es_enabled: bool = Field(default=False)
    es_url: str = Field(default="http://127.0.0.1:9200")
    es_username: str = Field(default="manga_app")
    es_password: str = Field(default="")
    es_request_timeout_s: int = Field(default=3)
    audit_es_sync_enabled: bool = Field(default=False)
    audit_es_search_enabled: bool = Field(default=False)
    audit_es_index: str = Field(default="manga-audit")
    kibana_url: str = Field(default="http://127.0.0.1:5601")
    kibana_dashboard_id: str = Field(default="manga-system-overview")

    # Comix Datasource & Anti-Bot / Local AI CAPTCHA Configuration
    datasource_comix_enabled: bool = Field(default=True)
    datasource_comix_base_url: str = Field(default="https://comix.to")
    datasource_comix_transport: str = Field(
        default="stealth_auto"
    )  # "http_impersonate" | "stealth_browser" | "stealth_auto"
    datasource_comix_max_concurrent_chapters: int = Field(default=1)
    datasource_comix_max_concurrent_pages: int = Field(default=2)
    datasource_comix_rate_limit_rpm: int = Field(default=30)

    # Local AI CAPTCHA & Session Bypass
    datasource_captcha_auto_solve_enabled: bool = Field(default=True)
    datasource_captcha_max_attempts: int = Field(default=3)
    datasource_captcha_vlm_provider: str = Field(
        default="local_or_gemini"
    )  # "none" | "ollama" | "gemini" | "local_or_gemini"
    datasource_captcha_ollama_url: str = Field(default="http://127.0.0.1:11434")
    datasource_captcha_ollama_model: str = Field(default="qwen2.5-vl:7b")
    datasource_captcha_sidecar_url: Optional[str] = Field(default=None)
    datasource_session_dir: str = Field(default="backend/data/datasource-sessions")

    # External Source Connector (ETL v2.0 + Zero-Copy Media Proxy + CDC Webhooks / ngrok)
    connector_enabled: bool = Field(default=True)
    connector_source_system: str = Field(default="manga-datalake-pool")
    connector_host: str = Field(default="127.0.0.1")
    connector_port: int = Field(default=8001)
    connector_api_key: str = Field(default="")
    connector_webhook_secret: str = Field(default="")
    connector_allow_unauthenticated_local: bool = Field(default=False)
    connector_enforce_tunnel_path_guard: bool = Field(default=True)
    connector_public_base_url: Optional[str] = Field(default=None)
    connector_ngrok_api_url: str = Field(default="http://127.0.0.1:4040/api/tunnels")
    connector_allowed_origins: str = Field(default="")
    connector_webhook_timeout_s: float = Field(default=10.0)
    connector_webhook_max_retries: int = Field(default=3)
    connector_webhook_allow_private_urls: bool = Field(default=True)

    # Manga Deep Analytics Lab (Medallion OLAP Arrow Serving)
    analytics_home: str = Field(default=".local/analytics")
    analytics_lab_allowed_origins: str = Field(default="")

    # Semantic Feature Extraction Subsystem
    semantic_enabled: bool = Field(default=False)
    semantic_profile: Literal["auto", "cpu", "gpu6", "gpu12", "gpu24", "external_or_gpu24"] = Field(default="auto")
    semantic_runtime_python_path: str = Field(default="")
    semantic_runtime_keep_warm: bool = Field(default=True)
    semantic_runtime_idle_ttl_s: float = Field(default=120.0, ge=5.0, le=3600.0)
    semantic_auto_start_worker: bool = Field(default=False)
    semantic_models_dir: str = Field(default="./semantic_models")
    semantic_lance_dir: str = Field(default="./lance_data")
    semantic_artifact_prefix: str = Field(default="semantic/")
    semantic_allow_noncommercial_models: bool = Field(default=False)
    semantic_allow_cpu_slow: bool = Field(default=False)
    semantic_vlm_backend: Literal["off", "gemini", "ollama", "openai_compat"] = Field(default="off")
    semantic_vlm_allow_external_upload: bool = Field(default=False)
    semantic_vlm_max_pages_per_job: int = Field(default=200, ge=1, le=5000)
    semantic_vlm_gemini_model: str = Field(default="gemini-2.5-flash")
    semantic_vlm_ollama_url: str = Field(default="")
    semantic_vlm_ollama_model: str = Field(default="qwen2.5-vl:7b")
    semantic_vlm_openai_base_url: str = Field(default="http://127.0.0.1:8001/v1")
    semantic_vlm_openai_model: str = Field(default="Qwen/Qwen2.5-VL-7B-Instruct")
    semantic_vlm_openai_api_key: str = Field(default="")
    semantic_max_pages_per_job: int = Field(default=5000, ge=1, le=50000)
    semantic_max_pages_per_set: int = Field(default=50000, ge=1, le=50000)
    semantic_confirm_pages: int = Field(default=1000, ge=1, le=50000)
    semantic_gpu_concurrency: int = Field(default=1, ge=1, le=8)
    semantic_gpu_lock_timeout_s: float = Field(default=30.0, ge=0.1, le=600.0)
    semantic_cpu_concurrency: int = Field(default=0, ge=0, le=64)
    semantic_respect_translation_gpu: bool = Field(default=True)
    semantic_lease_seconds_cpu: int = Field(default=90, ge=15, le=3600)
    semantic_lease_seconds_gpu: int = Field(default=180, ge=30, le=3600)
    semantic_staged_ttl_min: int = Field(default=60, ge=5, le=10080)
    semantic_artifact_warn_gb: int = Field(default=20, ge=1, le=2000)
    semantic_auto_curate_on_import: bool = Field(default=False)
    semantic_hitl_max_open: int = Field(default=50, ge=1, le=5000)
    semantic_thresholds_file: str = Field(default="backend/semantic_thresholds.local.yaml")
    semantic_qa_policy_file: str = Field(default="backend/semantic_qa_policy.local.yaml")
    semantic_export_ttl_days: int = Field(default=14, ge=1, le=365)
    semantic_qa_enabled: bool = Field(default=True)
    semantic_psi_lock_enabled: bool = Field(default=True)

    model_config = SettingsConfigDict(
        env_file=os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
