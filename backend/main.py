import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.config import settings
from backend.core.connector_security import ConnectorExposureMiddleware
from backend.core.logging_config import setup_logging
from backend.core.request_logging import RequestLoggingMiddleware
from backend.core.shutdown import (
    install_shutdown_signal_hooks,
    mark_shutting_down,
    reset_shutdown_signal,
    restore_shutdown_signal_hooks,
)
from backend.database.connection import close_mongo_connection, connect_to_mongo, get_db
from backend.database.indexes import init_db_indexes
from backend.routers import (
    ai,
    analytics,
    analytics_lab,
    audit_logs,
    chapters,
    connector,
    cover_arts,
    creators,
    datalake_pool,
    datasources,
    downloads,
    external_reviews,
    image_tools,
    manga,
    manga_lists,
    mangadex,
    metadata,
    recommendations,
    reviews,
    semantic,
    stream_mode,
    sync_manager,
    system_logs,
    tags,
    tasks,
    tierboards,
    tierlists,
    translation,
    vision,
)
from backend.services.cover_guard import CoverGuardMiddleware

# Configure Centralized Structured Logging (ECS)
setup_logging("api", replace_uvicorn_access=True)
logger = logging.getLogger("backend")


@asynccontextmanager
async def lifespan(app: FastAPI):
    reset_shutdown_signal()
    install_shutdown_signal_hooks()
    # Startup: connect to Mongo, init indexes, connect to Redis
    try:
        await connect_to_mongo()
        await init_db_indexes()

        # Initialize Redis connection pool (graceful fallback if offline)
        from backend.core.redis import init_redis_pool

        await init_redis_pool()

        # Initialize Elasticsearch client (graceful fallback if offline/disabled)
        from backend.core.elasticsearch import close_es_client, init_es_client

        await init_es_client()

        # Auto-resume stuck or pending downloads
        from backend.services.download_service import download_service

        await download_service.auto_resume_tasks()

        # Sync GUI-persisted Semantic Lab overrides and optionally auto-start worker
        try:
            from backend.services.semantic.config_service import sync_semantic_settings_from_db
            from backend.services.semantic.ops_service import semantic_ops_runner
            from backend.services.semantic.worker_manager import WorkerAlreadyRunningError, semantic_worker_manager

            await sync_semantic_settings_from_db(get_db())
            await semantic_ops_runner.recover_interrupted_tasks(db=get_db(), process_role="api")
            if (
                settings.semantic_enabled
                and settings.semantic_auto_start_worker
                and not os.environ.get("PYTEST_CURRENT_TEST")
            ):
                try:
                    await semantic_worker_manager.start_checked()
                except WorkerAlreadyRunningError as dup_exc:
                    logger.info(f"Semantic worker auto-start skipped (already active): {dup_exc}")
        except Exception as sem_exc:
            logger.warning(f"Semantic Lab startup sync skipped: {sem_exc}")
    except Exception as e:
        logger.critical(f"Failed to start database connections: {e}")
        await close_mongo_connection()
        raise
    yield
    # Shutdown: signal long-lived SSE streams to exit, stop managed semantic worker, close ES, Redis & Mongo
    mark_shutting_down()
    try:
        try:
            from backend.services.semantic.worker_manager import semantic_worker_manager

            semantic_worker_manager.stop()
        except Exception:
            pass
        from backend.core.elasticsearch import close_es_client
        from backend.core.redis import close_arq_pool, close_redis_pool

        await close_es_client()
        await close_arq_pool()
        await close_redis_pool()
        await close_mongo_connection()
    finally:
        restore_shutdown_signal_hooks()


app = FastAPI(
    title="Manga Library API",
    description="Backend services for Manga Reviews & Library Management",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS setup
# Allow local React frontend (usually port 5173 or 3000) + configured connector consumer origins
origins = [
    "http://localhost:5173",
    "http://localhost:3000",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:3000",
]
for _extra_origin in (settings.connector_allowed_origins or "").split(","):
    _clean_origin = _extra_origin.strip()
    if _clean_origin and _clean_origin not in origins:
        origins.append(_clean_origin)
for _lab_origin in (settings.analytics_lab_allowed_origins or "").split(","):
    _clean_lab_origin = _lab_origin.strip()
    if _clean_lab_origin and _clean_lab_origin not in origins:
        origins.append(_clean_lab_origin)

# Place CoverGuardMiddleware BEFORE CORSMiddleware so it sits innermost (closest to routers).
app.add_middleware(CoverGuardMiddleware, guard=stream_mode.cover_guard)

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=[
        "ETag",
        "X-Request-ID",
        "X-Contract-Name",
        "X-Contract-Version",
        "X-Payload-SHA256",
        "X-Manifest-SHA256",
        "X-Pool-Revision",
        "X-Pages-Revision",
        "X-Content-SHA256",
        "X-Media-Bucket",
        "Content-Disposition",
        "Content-Length",
    ],
)
app.add_middleware(RequestLoggingMiddleware)
app.add_middleware(ConnectorExposureMiddleware)

# Include Routers
app.include_router(manga.router)
app.include_router(reviews.router)
app.include_router(tags.router)
app.include_router(mangadex.router)
app.include_router(downloads.router)
app.include_router(analytics.router)
app.include_router(analytics_lab.router)
app.include_router(tierlists.router)
app.include_router(tierboards.router)
app.include_router(manga_lists.router)
app.include_router(creators.router)
app.include_router(external_reviews.router)
app.include_router(ai.router)
app.include_router(image_tools.router)
app.include_router(cover_arts.router)
app.include_router(recommendations.router)
app.include_router(sync_manager.router)
app.include_router(audit_logs.router)
app.include_router(chapters.router)
app.include_router(datalake_pool.router)
app.include_router(connector.router)
app.include_router(vision.router)
app.include_router(tasks.router)
app.include_router(translation.router)
app.include_router(datasources.router)
app.include_router(metadata.router)
app.include_router(system_logs.router)
app.include_router(semantic.config_router)
app.include_router(semantic.router)
app.include_router(stream_mode.router)


@app.get("/health")
async def health_check():
    from backend.core.elasticsearch import check_es_health
    from backend.core.redis import check_redis_health

    redis_stat = await check_redis_health()
    es_stat = await check_es_health()
    return {
        "status": "ok",
        "service": "manga-library-backend",
        "redis": redis_stat,
        "elasticsearch": es_stat,
    }


if __name__ == "__main__":
    import uvicorn

    logger.info(f"Starting server on {settings.host}:{settings.port}...")
    uvicorn.run("backend.main:app", host=settings.host, port=settings.port, reload=True, timeout_graceful_shutdown=5)
