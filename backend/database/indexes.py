import logging
from datetime import datetime

from backend.database.connection import get_db

logger = logging.getLogger(__name__)

# Existing fields used by deletion ownership and dependency lookups.
DELETION_REFERENCE_INDEXES = (
    ("chapters", "pages.object_key", "deletion_page_object_key"),
    ("mangas", "minio_cover_key", "deletion_manga_cover_key"),
    ("cover_arts", "minio_key", "deletion_cover_art_key"),
    ("panel_scan_pages", "chapter_id", "deletion_scan_chapter"),
    ("panel_scan_pages", "manga_id", "deletion_scan_manga"),
    ("translation_jobs", "source_manifest.chapter_id", "deletion_job_chapter"),
    ("translation_jobs", "source_manifest.manga_id", "deletion_job_manga"),
    ("external_reviews", "manga_id", "deletion_external_reviews_manga"),
)


# Analytics query acceleration indexes (ESR order for audit velocity & metadata aggregations).
ANALYTICS_INDEXES = (
    (
        "audit_logs",
        [
            ("entity_type", 1),
            ("action", 1),
            ("field", 1),
            ("new_value", 1),
            ("entity_id", 1),
            ("timestamp", -1),
        ],
        "analytics_audit_completion_velocity",
        {},
    ),
    (
        "reviews",
        [("is_deleted", 1), ("manga_id", 1), ("created_at", -1)],
        "analytics_reviews_manga_created",
        {},
    ),
    (
        "mangas",
        [("original_language", 1), ("year", 1)],
        "analytics_mangas_lang_year",
        {},
    ),
    ("mangas", "status", "analytics_mangas_pub_status", {}),
    ("mangas", "publication_demographic", "analytics_mangas_demographic", {"sparse": True}),
    ("mangas", "content_rating", "analytics_mangas_content_rating", {"sparse": True}),
    ("mangas", "author", "analytics_mangas_author", {"sparse": True}),
    ("mangas", "artist", "analytics_mangas_artist", {"sparse": True}),
)


# Semantic Feature Extraction core collection indexes (`03 §3.1-3.8`).
SEMANTIC_CORE_INDEXES = (
    # sf_page_curation
    ("sf_page_curation", [("page_uid", 1)], "sf_curation_page_uid_uniq", {"unique": True}),
    ("sf_page_curation", [("manga_id", 1), ("chapter_id", 1), ("page_number", 1)], "sf_curation_manga_chap_page", {}),
    ("sf_page_curation", [("effective_status", 1), ("manga_id", 1), ("chapter_id", 1)], "sf_curation_eff_status", {}),
    ("sf_page_curation", [("content_sha256", 1)], "sf_curation_content_sha256", {}),
    ("sf_page_curation", [("dedup.near_cluster_id", 1)], "sf_curation_near_cluster", {"sparse": True}),
    ("sf_page_curation", [("chapter_id", 1), ("effective_eligible", 1)], "sf_curation_chap_eligible", {}),
    ("sf_page_curation", [("is_stale", 1), ("updated_at", -1)], "sf_curation_stale_updated", {}),
    ("sf_page_curation", [("updated_at", -1)], "sf_curation_updated", {}),
    # sf_page_bundles
    ("sf_page_bundles", [("idempotency_key", 1)], "sf_bundles_idem_uniq", {"unique": True}),
    ("sf_page_bundles", [("page_uid", 1)], "sf_bundles_page_uid", {}),
    ("sf_page_bundles", [("content_sha256", 1)], "sf_bundles_content_sha256", {}),
    # sf_features
    (
        "sf_features",
        [("subject_digest", 1), ("stage_key", 1), ("idempotency_key", 1)],
        "sf_features_idem_uniq",
        {"unique": True},
    ),
    ("sf_features", [("page_uid", 1), ("stage_key", 1), ("publish_state", 1)], "sf_features_page_stage_pub", {}),
    ("sf_features", [("manga_id", 1), ("stage_key", 1), ("publish_state", 1)], "sf_features_manga_stage_pub", {}),
    ("sf_features", [("chapter_id", 1), ("stage_key", 1)], "sf_features_chap_stage", {}),
    ("sf_features", [("run.job_id", 1)], "sf_features_run_job", {"sparse": True}),
    ("sf_features", [("publish_state", 1), ("produced_at", -1)], "sf_features_pub_produced", {}),
    ("sf_features", [("orphaned_at", 1)], "sf_features_orphaned", {"sparse": True}),
    # sf_feature_heads
    (
        "sf_feature_heads",
        [("subject_type", 1), ("subject_id", 1), ("stage_key", 1)],
        "sf_heads_subject_stage_uniq",
        {"unique": True},
    ),
    ("sf_feature_heads", [("feature_id", 1)], "sf_heads_feature_id", {}),
    # sf_stage_runs
    (
        "sf_stage_runs",
        [("unit_id", 1), ("stage_key", 1), ("idempotency_key", 1)],
        "sf_stage_runs_idem_uniq",
        {"unique": True},
    ),
    ("sf_stage_runs", [("state", 1), ("lease_until", 1)], "sf_stage_runs_state_lease", {}),
    ("sf_stage_runs", [("job_id", 1), ("stage_key", 1), ("state", 1)], "sf_stage_runs_job_stage_state", {}),
    # sf_jobs
    ("sf_jobs", [("job_id", 1)], "sf_jobs_job_id_uniq", {"unique": True}),
    ("sf_jobs", [("state", 1), ("created_at", -1)], "sf_jobs_state_created", {}),
    ("sf_jobs", [("set_id", 1)], "sf_jobs_set_id", {"sparse": True}),
    # sf_job_pages
    ("sf_job_pages", [("job_id", 1), ("page_uid", 1)], "sf_job_pages_job_page_uniq", {"unique": True}),
    ("sf_job_pages", [("job_id", 1), ("state", 1)], "sf_job_pages_job_state", {}),
    ("sf_job_pages", [("page_uid", 1)], "sf_job_pages_page_uid", {}),
    # sf_job_chunks
    ("sf_job_chunks", [("job_id", 1), ("chunk_id", 1)], "sf_job_chunks_job_chunk_uniq", {"unique": True}),
    ("sf_job_chunks", [("state", 1), ("lease_until", 1)], "sf_job_chunks_state_lease", {}),
    # sf_page_sets
    ("sf_page_sets", [("set_id", 1)], "sf_page_sets_id_uniq", {"unique": True}),
    ("sf_page_sets", [("name", 1)], "sf_page_sets_name", {}),
    ("sf_page_sets", [("updated_at", -1)], "sf_page_sets_updated", {}),
    # sf_page_set_items
    ("sf_page_set_items", [("set_id", 1), ("page_uid", 1)], "sf_set_items_set_page_uniq", {"unique": True}),
    ("sf_page_set_items", [("set_id", 1), ("order", 1)], "sf_set_items_set_order", {}),
    ("sf_page_set_items", [("page_uid", 1)], "sf_set_items_page_uid", {}),
    # sf_labels
    ("sf_labels", [("label_id", 1)], "sf_labels_id_uniq", {"unique": True}),
    ("sf_labels", [("page_uid", 1), ("label_type", 1)], "sf_labels_page_type", {}),
    ("sf_labels", [("label_type", 1), ("at", -1)], "sf_labels_type_at", {}),
    # sf_model_registry
    ("sf_model_registry", [("model_key", 1)], "sf_model_registry_key_uniq", {"unique": True}),
    # sf_artifacts
    ("sf_artifacts", [("key", 1)], "sf_artifacts_key_uniq", {"unique": True}),
    ("sf_artifacts", [("sha256", 1)], "sf_artifacts_sha256", {}),
    # sf_curation_runs
    ("sf_curation_runs", [("run_id", 1)], "sf_curation_runs_id_uniq", {"unique": True}),
    ("sf_curation_runs", [("started_at", -1)], "sf_curation_runs_started", {}),
    # sf_exports
    ("sf_exports", [("export_id", 1)], "sf_exports_id_uniq", {"unique": True}),
    ("sf_exports", [("created_at", -1)], "sf_exports_created", {}),
    ("sf_exports", [("expires_at", 1)], "sf_exports_expires_at", {}),
)

# Semantic QA, HITL & Drift collections (`07D`, `SF-403`).
SEMANTIC_QA_INDEXES = (
    # sf_hitl_items
    ("sf_hitl_items", [("status", 1), ("priority", 1), ("created_at", 1)], "sf_hitl_status_prio_created", {}),
    ("sf_hitl_items", [("page_uid", 1), ("status", 1)], "sf_hitl_page_status", {}),
    ("sf_hitl_items", [("manga_id", 1), ("status", 1)], "sf_hitl_manga_status", {}),
    # sf_drift_snapshots
    ("sf_drift_snapshots", [("stage_key", 1), ("window_end", -1)], "sf_drift_stage_window", {}),
    ("sf_drift_snapshots", [("psi", -1)], "sf_drift_psi", {}),
    # sf_golden_labels
    ("sf_golden_labels", [("page_uid", 1), ("label_level", 1), ("created_at", -1)], "sf_golden_page_level_created", {}),
    ("sf_golden_labels", [("manga_id", 1), ("label_level", 1)], "sf_golden_manga_level", {}),
)

# Calibration vs evaluation split isolation indexes (`AF-12`).
SEMANTIC_LABEL_SPLIT_INDEXES = (
    ("sf_labels", [("label_type", 1), ("split", 1)], "sf_labels_type_split", {}),
    ("sf_golden_labels", [("stage_key", 1), ("split", 1)], "sf_golden_stage_split", {}),
)

# Semantic Narrative Graph (MNKG) collections (`SF-503`).
SEMANTIC_GRAPH_INDEXES = (
    # sf_graph_nodes
    ("sf_graph_nodes", [("node_id", 1)], "sf_graph_nodes_id_uniq", {"unique": True}),
    ("sf_graph_nodes", [("manga_id", 1), ("node_type", 1)], "sf_graph_nodes_manga_type", {}),
    ("sf_graph_nodes", [("chapter_id", 1), ("node_type", 1)], "sf_graph_nodes_chapter_type", {}),
    ("sf_graph_nodes", [("page_uid", 1)], "sf_graph_nodes_page", {}),
    # sf_graph_edges
    ("sf_graph_edges", [("edge_id", 1)], "sf_graph_edges_id_uniq", {"unique": True}),
    ("sf_graph_edges", [("src_id", 1), ("relation", 1), ("order_index", 1)], "sf_graph_edges_src_rel", {}),
    ("sf_graph_edges", [("dst_id", 1), ("relation", 1)], "sf_graph_edges_dst_rel", {}),
    ("sf_graph_edges", [("chapter_id", 1), ("order_index", 1)], "sf_graph_edges_chapter_order", {}),
)

# Semantic Auto-Pipeline orchestration runs (`sf_pipeline_runs`).
SEMANTIC_PIPELINE_INDEXES = (
    ("sf_pipeline_runs", [("pipeline_id", 1)], "sf_pipeline_runs_id_uniq", {"unique": True}),
    ("sf_pipeline_runs", [("state", 1), ("created_at", -1)], "sf_pipeline_runs_state_created", {}),
    ("sf_pipeline_runs", [("manga_id", 1), ("created_at", -1)], "sf_pipeline_runs_manga_created", {}),
    ("sf_pipeline_runs", [("created_at", -1)], "sf_pipeline_runs_created", {}),
)

# Durable GUI administrative/ops tasks (`sf_ops_tasks`, BF-07).
SEMANTIC_OPS_INDEXES = (
    ("sf_ops_tasks", [("task_id", 1)], "sf_ops_tasks_id_uniq", {"unique": True}),
    ("sf_ops_tasks", [("state", 1), ("created_at", -1)], "sf_ops_tasks_state_created", {}),
    ("sf_ops_tasks", [("kind", 1), ("state", 1)], "sf_ops_tasks_kind_state", {}),
    ("sf_ops_tasks", [("created_at", -1)], "sf_ops_tasks_created", {}),
)

# Golden evaluation runs (`sf_eval_runs`, NX-03).
SEMANTIC_EVAL_INDEXES = (
    ("sf_eval_runs", [("eval_id", 1)], "sf_eval_runs_id_uniq", {"unique": True}),
    ("sf_eval_runs", [("export_id", 1), ("created_at", -1)], "sf_eval_runs_export_created", {}),
    ("sf_eval_runs", [("manga_id", 1), ("created_at", -1)], "sf_eval_runs_manga_created", {"sparse": True}),
    ("sf_eval_runs", [("created_at", -1)], "sf_eval_runs_created", {}),
)

# Tierlist Studio indexes (manga_lists, tierboards, and audit_logs period acceleration).
MANGA_LISTS_TIERBOARDS_INDEXES = (
    ("manga_lists", [("updated_at", -1)], "manga_lists_updated_at", {}),
    ("manga_lists", [("name_normalized", 1)], "manga_lists_name_normalized", {}),
    ("manga_lists", "items.manga_id", "manga_lists_item_manga_id", {}),
    ("tierboards", [("updated_at", -1)], "tierboards_updated_at", {}),
    ("tierboards", "members.manga_id", "tierboards_member_manga_id", {}),
    ("tierboards", "tiers.items.manga_id", "tierboards_tier_item_manga_id", {}),
    ("audit_logs", [("entity_type", 1), ("action", 1), ("timestamp", -1)], "audit_logs_entity_action_ts", {}),
)


async def ensure_manga_lists_tierboards_indexes(db):
    for collection, keys, name, kwargs in MANGA_LISTS_TIERBOARDS_INDEXES:
        await db[collection].create_index(keys, name=name, **kwargs)


async def ensure_semantic_indexes(db):
    all_semantic = (
        SEMANTIC_CORE_INDEXES
        + SEMANTIC_QA_INDEXES
        + SEMANTIC_GRAPH_INDEXES
        + SEMANTIC_LABEL_SPLIT_INDEXES
        + SEMANTIC_PIPELINE_INDEXES
        + SEMANTIC_OPS_INDEXES
        + SEMANTIC_EVAL_INDEXES
    )
    for collection, keys, name, kwargs in all_semantic:
        await db[collection].create_index(keys, name=name, **kwargs)


async def ensure_deletion_reference_indexes(db):
    for collection, field, name in DELETION_REFERENCE_INDEXES:
        await db[collection].create_index(field, name=name)


async def ensure_analytics_indexes(db):
    for collection, keys, name, kwargs in ANALYTICS_INDEXES:
        await db[collection].create_index(keys, name=name, **kwargs)


async def backfill_manga_status_timestamps(dry_run: bool = True) -> dict:
    logger.info(f"Checking manga read status timestamps (dry_run={dry_run})...")
    db = get_db()
    report = {
        "dry_run": dry_run,
        "total_candidates": 0,
        "applied": 0,
        "conflicts": [],
        "changes": [],
    }
    valid_statuses = {"unread", "reading", "completed", "dropped", "on_hold", "plan_to_read", "re_reading"}
    try:
        cursor = db.mangas.find(
            {
                "$or": [
                    {"unread_at": {"$exists": False}},
                    {"reading_at": {"$exists": False}},
                    {"completed_at": {"$exists": False}},
                    {"dropped_at": {"$exists": False}},
                    {"on_hold_at": {"$exists": False}},
                    {"plan_to_read_at": {"$exists": False}},
                    {"re_reading_at": {"$exists": False}},
                ]
            }
        )

        async for manga in cursor:
            report["total_candidates"] += 1
            manga_id_str = str(manga["_id"])
            logs_cursor = db.audit_logs.find({"entity_type": "manga", "entity_id": manga_id_str}).sort("timestamp", 1)

            timestamps = {
                "unread_at": None,
                "reading_at": None,
                "completed_at": None,
                "dropped_at": None,
                "on_hold_at": None,
                "plan_to_read_at": None,
                "re_reading_at": None,
            }

            async for log in logs_cursor:
                action = log.get("action")
                timestamp = log.get("timestamp")
                if not isinstance(timestamp, datetime):
                    continue

                if action == "create":
                    init_status = manga.get("read_status", "unread")
                    if isinstance(init_status, str):
                        init_status_clean = init_status.lower()
                        if init_status_clean.startswith("readstatus."):
                            init_status_clean = init_status_clean.split(".", 1)[1]
                        if init_status_clean == "unread":
                            timestamps["unread_at"] = timestamp
                elif action == "update_status" and log.get("field") == "read_status":
                    new_val = log.get("new_value")
                    if isinstance(new_val, str):
                        new_val_clean = new_val.lower()
                        if new_val_clean.startswith("readstatus."):
                            new_val_clean = new_val_clean.split(".", 1)[1]
                        if new_val_clean in valid_statuses:
                            key = f"{new_val_clean}_at"
                            if key in timestamps:
                                timestamps[key] = timestamp

            report["changes"].append(
                {
                    "manga_id": manga_id_str,
                    "fields": timestamps,
                }
            )

            fields_to_set = {k: v for k, v in timestamps.items() if manga.get(k) is None}

            if not dry_run and fields_to_set:
                query = {"_id": manga["_id"]}
                if "read_status" in manga:
                    query["read_status"] = manga["read_status"]
                if "updated_at" in manga:
                    query["updated_at"] = manga["updated_at"]
                else:
                    query["updated_at"] = {"$exists": False}

                for field in fields_to_set:
                    query[field] = {"$exists": False}

                res = await db.mangas.update_one(query, {"$set": fields_to_set})
                if getattr(res, "matched_count", 0) > 0:
                    report["applied"] += 1
                else:
                    report["conflicts"].append(manga_id_str)

        return report
    except Exception as e:
        logger.error(f"Error backfilling manga status timestamps: {e}")
        return report


async def init_db_indexes():
    logger.info("Initializing database indexes...")
    db = get_db()
    try:
        # mangas
        await db.mangas.create_index("mangadex_id", sparse=True)
        await db.mangas.create_index("read_status")
        await db.mangas.create_index("tag_ids")
        await db.mangas.create_index("creators.creator_id", sparse=True)
        await db.mangas.create_index("creators.mangadex_id", sparse=True)
        await db.mangas.create_index("added_at")
        await db.mangas.create_index("personal_rating", sparse=True)
        await db.mangas.create_index("unread_at", sparse=True)
        await db.mangas.create_index("reading_at", sparse=True)
        await db.mangas.create_index("completed_at", sparse=True)
        await db.mangas.create_index("dropped_at", sparse=True)
        await db.mangas.create_index("on_hold_at", sparse=True)
        await db.mangas.create_index("plan_to_read_at", sparse=True)
        await db.mangas.create_index("re_reading_at", sparse=True)
        await db.mangas.create_index("updated_at")

        # reviews
        await db.reviews.create_index("manga_id")
        await db.reviews.create_index("created_at")
        await db.reviews.create_index([("is_deleted", 1), ("created_at", -1)])

        # audit_logs
        await db.audit_logs.create_index([("entity_id", 1), ("timestamp", -1)])
        await db.audit_logs.create_index([("timestamp", -1)])
        await db.audit_logs.create_index([("entity_type", 1), ("timestamp", -1)])
        await db.audit_logs.create_index([("action", 1), ("timestamp", -1)])
        await db.audit_logs.create_index([("actor", 1), ("timestamp", -1)])

        # tags
        await db.tags.create_index("mangadex_id", sparse=True)
        await db.tags.create_index("source")

        # creators
        await db.creators.create_index("creator_id", unique=True, sparse=True)
        await db.creators.create_index("mangadex_id", sparse=True)
        await db.creators.create_index("slug", sparse=True)
        await db.creators.create_index("name")

        # cover_arts
        await db.cover_arts.create_index([("manga_id", 1), ("mangadex_cover_id", 1)])
        await db.cover_arts.create_index("mangadex_manga_id")

        # manga_recommendations
        await db.manga_recommendations.create_index("manga_id", unique=True)
        await db.manga_recommendations.create_index("expires_at")

        # sync_configs
        await db.sync_configs.create_index("enabled")

        # sync_logs
        await db.sync_logs.create_index([("manga_id", 1), ("started_at", -1)])
        await db.sync_logs.create_index("sync_config_id")

        # sync_runs
        await db.sync_runs.create_index([("started_at", -1)])
        # download_plans
        await db.download_plans.create_index([("manga_id", 1), ("created_at", -1)])
        await db.download_plans.create_index("expires_at")

        # manga_sources
        await db.manga_sources.create_index([("source", 1), ("source_work_id", 1)], unique=True)
        await db.manga_sources.create_index([("manga_id", 1), ("source", 1)])

        # chapter_slots
        await db.chapter_slots.create_index(
            [("manga_id", 1), ("language", 1), ("numbering_scope_id", 1), ("unit_kind", 1), ("chapter_key", 1)],
            unique=True,
        )
        await db.chapter_slots.create_index([("manga_id", 1), ("preferred_chapter_id", 1)])

        # chapters
        await db.chapters.create_index([("manga_id", 1), ("chapter_numeric", 1)])
        await db.chapters.create_index([("manga_id", 1), ("chapter_number", 1)])
        await db.chapters.create_index([("manga_id", 1), ("language", 1)])
        await db.chapters.create_index([("logical_chapter_id", 1), ("state", 1)])
        await db.chapters.create_index([("manga_id", 1), ("language", 1), ("state", 1)])
        await db.chapters.create_index(
            [("manga_id", 1), ("source", 1), ("source_id", 1), ("language", 1)],
            unique=True,
            partialFilterExpression={"source_id": {"$type": "string"}},
        )
        await db.chapters.create_index([("manga_id", 1), ("volume", 1)])
        await db.chapters.create_index("created_at")

        # reading_progress
        await db.reading_progress.create_index("manga_id", unique=True)

        # manga_panels
        await db.manga_panels.create_index([("manga_id", 1), ("chapter_id", 1), ("page_number", 1)])
        await db.manga_panels.create_index([("chapter_id", 1)])
        await db.manga_panels.create_index([("manga_id", 1)])
        await db.manga_panels.create_index([("language", 1)])
        await db.manga_panels.create_index([("scan_mode", 1)])
        await db.manga_panels.create_index([("lemmas", 1)])

        # vision_page_analyses (Vision Pipeline V3)
        await db.vision_page_analyses.create_index([("manga_id", 1), ("chapter_id", 1), ("page_number", 1)])
        await db.vision_page_analyses.create_index([("chapter_id", 1)])
        await db.vision_page_analyses.create_index([("page_hash", 1)])
        await db.vision_page_analyses.create_index([("created_at", -1)])

        # vision_regions (Vision Pipeline V3)
        await db.vision_regions.create_index([("page_analysis_id", 1), ("region_type", 1)])
        await db.vision_regions.create_index([("panel_region_id", 1)])
        await db.vision_regions.create_index([("balloon_region_id", 1)])
        await db.vision_regions.create_index([("tokens.lemma", 1)])

        # translation_profiles
        await db.translation_profiles.create_index([("scope", 1), ("profile_id", 1)], unique=True)
        await db.translation_profiles.create_index([("scope", 1), ("created_at", -1)])

        # translation_profile_revisions
        await db.translation_profile_revisions.create_index(
            [("scope", 1), ("profile_id", 1), ("revision", 1)], unique=True
        )
        await db.translation_profile_revisions.create_index([("scope", 1), ("config_hash", 1)])

        # translation_providers
        await db.translation_providers.create_index("provider_id", unique=True)

        # translation_assets
        await db.translation_assets.create_index("asset_id", unique=True)
        await db.translation_assets.create_index([("scope", 1), ("kind", 1), ("state", 1), ("created_at", -1)])
        await db.translation_assets.create_index([("scope", 1), ("sha256", 1)])

        # translation_font_packs
        await db.translation_font_packs.create_index([("scope", 1), ("font_pack_id", 1), ("revision", 1)], unique=True)

        # translation_jobs
        await db.translation_jobs.create_index("job_id", unique=True)
        await db.translation_jobs.create_index([("scope", 1), ("created_at", -1)])
        await db.translation_jobs.create_index([("state", 1), ("created_at", 1)])

        # translation_job_pages
        await db.translation_job_pages.create_index([("job_id", 1), ("page_identity", 1)], unique=True)
        await db.translation_job_pages.create_index([("job_id", 1), ("ordinal", 1)])
        await db.translation_job_pages.create_index([("state", 1), ("lease_until", 1)])

        # translation_results
        await db.translation_results.create_index([("scope", 1), ("fingerprint", 1)], unique=True)
        await db.translation_results.create_index(
            [("scope", 1), ("chapter_id", 1), ("page_uid", 1), ("target_language", 1)]
        )

        # translation_page_bindings
        await db.translation_page_bindings.create_index(
            [("scope", 1), ("chapter_id", 1), ("page_uid", 1), ("target_language", 1)], unique=True
        )

        # source_metadata_snapshots
        await db.source_metadata_snapshots.create_index([("manga_id", 1), ("source", 1), ("fetched_at", -1)])
        await db.source_metadata_snapshots.create_index([("source", 1), ("source_work_id", 1)])
        await db.source_metadata_snapshots.create_index([("manga_id", 1), ("snapshot_hash", 1)])

        # creator_tierlists
        await db.creator_tierlists.create_index(
            [("creator_name_normalized", 1), ("is_default", -1), ("updated_at", -1)],
            name="tierlist_creator_default_updated",
        )
        await db.creator_tierlists.create_index(
            [("creator_name_normalized", 1), ("created_at", -1)],
            name="tierlist_creator_created",
        )
        await db.creator_tierlists.create_index(
            "tiers.items.manga_id",
            name="tierlist_item_manga_id",
        )

        # external_reviews
        await db.external_reviews.create_index(
            [("manga_id", 1), ("source", 1), ("source_review_id", 1)],
            unique=True,
            name="ext_reviews_unique_source_review",
        )
        await db.external_reviews.create_index(
            [("manga_id", 1), ("source", 1), ("posted_at", -1)],
            name="ext_reviews_manga_source_posted",
        )
        await db.external_reviews.create_index(
            [("manga_id", 1), ("recommendation_status", 1)],
            name="ext_reviews_manga_recommendation",
        )
        await db.external_reviews.create_index(
            [("manga_id", 1), ("is_spoiler", 1), ("is_preliminary", 1)],
            name="ext_reviews_manga_flags",
        )
        await db.external_reviews.create_index(
            [("manga_id", 1), ("reactions.total", -1)],
            name="ext_reviews_manga_reactions",
        )

        await ensure_deletion_reference_indexes(db)
        await ensure_analytics_indexes(db)
        await ensure_semantic_indexes(db)
        await init_pool_db_indexes()

        logger.info("Database indexes initialized successfully.")
    except Exception as e:
        logger.error(f"Error initializing indexes: {e}")


async def init_pool_db_indexes():
    """Initialize indexes on the data lake pool database."""
    logger.info("Initializing pool database indexes...")
    try:
        from backend.database.migrations.m_20261024_datalake_pool_indexes import upgrade as upgrade_pool_indexes
        from backend.database.migrations.m_20261120_connector_cdc_indexes import (
            upgrade as upgrade_connector_cdc_indexes,
        )

        await upgrade_pool_indexes()
        await upgrade_connector_cdc_indexes()
        logger.info("Pool database indexes initialized successfully.")
    except Exception as e:
        logger.error(f"Error initializing pool database indexes: {e}")
