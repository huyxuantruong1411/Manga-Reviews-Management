# API Routes Reference

> **Generated Statically**: Do not edit manually.
> Run `python scripts/generate_api_routes.py` to regenerate.

Total Endpoints Discovered: **391**

| Method | Path | Handler | Tags | Source File | In Schema |
|:---|:---|:---|:---|:---|:---:|
| `POST` | `/api/ai/generate` | `generate_ai_content` | AI | [`ai.py:90`](../../backend/routers/ai.py#L90) | Yes |
| `POST` | `/api/ai/preview` | `preview_ai_request` | AI | [`ai.py:47`](../../backend/routers/ai.py#L47) | Yes |
| `GET` | `/api/analytics` | `get_all_analytics` | Analytics | [`analytics.py:93`](../../backend/routers/analytics.py#L93) | Yes |
| `GET` | `/api/analytics-lab/health` | `get_analytics_lab_health` | Analytics Lab | [`analytics_lab.py:92`](../../backend/routers/analytics_lab.py#L92) | Yes |
| `GET` | `/api/analytics-lab/manifest` | `get_active_manifest` | Analytics Lab | [`analytics_lab.py:97`](../../backend/routers/analytics_lab.py#L97) | Yes |
| `POST` | `/api/analytics-lab/pipeline/cancel` | `cancel_analytics_pipeline_run` | Analytics Lab | [`analytics_lab.py:149`](../../backend/routers/analytics_lab.py#L149) | Yes |
| `POST` | `/api/analytics-lab/pipeline/run` | `trigger_analytics_pipeline_run` | Analytics Lab | [`analytics_lab.py:134`](../../backend/routers/analytics_lab.py#L134) | Yes |
| `GET` | `/api/analytics-lab/pipeline/status` | `get_analytics_pipeline_status` | Analytics Lab | [`analytics_lab.py:125`](../../backend/routers/analytics_lab.py#L125) | Yes |
| `GET` | `/api/analytics-lab/releases` | `list_analytics_lab_releases` | Analytics Lab | [`analytics_lab.py:105`](../../backend/routers/analytics_lab.py#L105) | Yes |
| `POST` | `/api/analytics-lab/releases/{release_id}/activate` | `activate_analytics_lab_release` | Analytics Lab | [`analytics_lab.py:115`](../../backend/routers/analytics_lab.py#L115) | Yes |
| `GET` | `/api/analytics-lab/releases/{release_id}/datasets/{dataset_name}.arrow` | `get_dataset_arrow_stream` | Analytics Lab | [`analytics_lab.py:162`](../../backend/routers/analytics_lab.py#L162) | Yes |
| `GET` | `/api/analytics-lab/releases/{release_id}/manifest` | `get_release_manifest` | Analytics Lab | [`analytics_lab.py:154`](../../backend/routers/analytics_lab.py#L154) | Yes |
| `GET` | `/api/analytics/completed-timeline` | `get_completed_timeline` | Analytics | [`analytics.py:418`](../../backend/routers/analytics.py#L418) | Yes |
| `GET` | `/api/analytics/creators-details` | `get_creators_details` | Analytics | [`analytics.py:522`](../../backend/routers/analytics.py#L522) | Yes |
| `GET` | `/api/analytics/manga-timeline` | `get_manga_timeline` | Analytics | [`analytics.py:309`](../../backend/routers/analytics.py#L309) | Yes |
| `GET` | `/api/analytics/overview` | `get_overview` | Analytics | [`analytics.py:165`](../../backend/routers/analytics.py#L165) | Yes |
| `GET` | `/api/analytics/review-corpus/download` | `download_review_corpus` | Analytics | [`analytics.py:593`](../../backend/routers/analytics.py#L593) | Yes |
| `POST` | `/api/analytics/review-corpus/export` | `export_review_corpus` | Analytics | [`analytics.py:580`](../../backend/routers/analytics.py#L580) | Yes |
| `GET` | `/api/analytics/review-corpus/summary` | `get_review_corpus_summary` | Analytics | [`analytics.py:570`](../../backend/routers/analytics.py#L570) | Yes |
| `GET` | `/api/analytics/review-timeline` | `get_review_timeline` | Analytics | [`analytics.py:362`](../../backend/routers/analytics.py#L362) | Yes |
| `GET` | `/api/analytics/reviews-management` | `get_reviews_management` | Analytics | [`analytics.py:657`](../../backend/routers/analytics.py#L657) | Yes |
| `GET` | `/api/analytics/score-distribution` | `get_score_distribution` | Analytics | [`analytics.py:213`](../../backend/routers/analytics.py#L213) | Yes |
| `GET` | `/api/analytics/tags-details` | `get_tags_details` | Analytics | [`analytics.py:474`](../../backend/routers/analytics.py#L474) | Yes |
| `GET` | `/api/analytics/top-tags` | `get_top_tags` | Analytics | [`analytics.py:261`](../../backend/routers/analytics.py#L261) | Yes |
| `GET` | `/api/audit-logs` | `list_audit_logs` | audit-logs | [`audit_logs.py:28`](../../backend/routers/audit_logs.py#L28) | Yes |
| `GET` | `/api/audit-logs/actions` | `get_audit_actions` | audit-logs | [`audit_logs.py:63`](../../backend/routers/audit_logs.py#L63) | Yes |
| `GET` | `/api/audit-logs/stats` | `get_audit_stats` | audit-logs | [`audit_logs.py:69`](../../backend/routers/audit_logs.py#L69) | Yes |
| `GET` | `/api/audit-logs/{log_id}` | `get_audit_log_by_id` | audit-logs | [`audit_logs.py:75`](../../backend/routers/audit_logs.py#L75) | Yes |
| `PUT` | `/api/chapter-slots/{slot_id}/preferred` | `set_preferred_slot_release` | Chapters & Reader | [`chapters.py:101`](../../backend/routers/chapters.py#L101) | Yes |
| `DELETE` | `/api/chapters/{chapter_id}` | `delete_chapter` | Chapters & Reader | [`chapters.py:136`](../../backend/routers/chapters.py#L136) | Yes |
| `GET` | `/api/chapters/{chapter_id}` | `get_chapter` | Chapters & Reader | [`chapters.py:121`](../../backend/routers/chapters.py#L121) | Yes |
| `PATCH` | `/api/chapters/{chapter_id}` | `update_single_chapter_metadata` | Chapters & Reader | [`chapters.py:155`](../../backend/routers/chapters.py#L155) | Yes |
| `POST` | `/api/chapters/{chapter_id}/delete-pages` | `delete_chapter_pages` | Chapters & Reader | [`chapters.py:202`](../../backend/routers/chapters.py#L202) | Yes |
| `GET` | `/api/connector/v1/catalog` | `list_connector_catalog` | External Source Connector | [`connector.py:50`](../../backend/routers/connector.py#L50) | Yes |
| `GET` | `/api/connector/v1/cdc/deliveries` | `list_cdc_deliveries` | External Source Connector | [`connector.py:292`](../../backend/routers/connector.py#L292) | Yes |
| `POST` | `/api/connector/v1/cdc/deliveries/{delivery_id}/retry` | `retry_cdc_delivery` | External Source Connector | [`connector.py:308`](../../backend/routers/connector.py#L308) | Yes |
| `GET` | `/api/connector/v1/cdc/events` | `poll_cdc_events` | External Source Connector | [`connector.py:274`](../../backend/routers/connector.py#L274) | Yes |
| `GET` | `/api/connector/v1/cdc/subscriptions` | `list_cdc_subscriptions` | External Source Connector | [`connector.py:222`](../../backend/routers/connector.py#L222) | Yes |
| `POST` | `/api/connector/v1/cdc/subscriptions` | `create_cdc_subscription` | External Source Connector | [`connector.py:205`](../../backend/routers/connector.py#L205) | Yes |
| `DELETE` | `/api/connector/v1/cdc/subscriptions/{subscription_key}` | `cancel_cdc_subscription` | External Source Connector | [`connector.py:250`](../../backend/routers/connector.py#L250) | Yes |
| `GET` | `/api/connector/v1/cdc/subscriptions/{subscription_key}` | `get_cdc_subscription` | External Source Connector | [`connector.py:238`](../../backend/routers/connector.py#L238) | Yes |
| `POST` | `/api/connector/v1/cdc/subscriptions/{subscription_key}/test` | `test_cdc_subscription` | External Source Connector | [`connector.py:262`](../../backend/routers/connector.py#L262) | Yes |
| `GET` | `/api/connector/v1/contract/schema` | `get_connector_contract_schema` | External Source Connector | [`connector.py:44`](../../backend/routers/connector.py#L44) | Yes |
| `GET` | `/api/connector/v1/info` | `get_connector_info` | External Source Connector | [`connector.py:38`](../../backend/routers/connector.py#L38) | Yes |
| `GET` | `/api/connector/v1/media/{bucket}/{object_key:path}` | `download_connector_media` | External Source Connector | [`connector.py:143`](../../backend/routers/connector.py#L143) | Yes |
| `HEAD` | `/api/connector/v1/media/{bucket}/{object_key:path}` | `head_connector_media` | External Source Connector | [`connector.py:173`](../../backend/routers/connector.py#L173) | Yes |
| `GET` | `/api/connector/v1/packages/{pool_manga_id}` | `fetch_connector_package` | External Source Connector | [`connector.py:74`](../../backend/routers/connector.py#L74) | Yes |
| `GET` | `/api/connector/v1/packages/{pool_manga_id}/chapters/{pool_chapter_id}` | `fetch_connector_chapter` | External Source Connector | [`connector.py:118`](../../backend/routers/connector.py#L118) | Yes |
| `GET` | `/api/covers/safe` | `safe_cover` | Stream Mode | [`stream_mode.py:77`](../../backend/routers/stream_mode.py#L77) | Yes |
| `GET` | `/api/creators/suggestions` | `get_suggestions` | Creators | [`creators.py:12`](../../backend/routers/creators.py#L12) | Yes |
| `GET` | `/api/creators/{creator_id}/{slug}` | `get_creator_with_slug` | Creators | [`creators.py:36`](../../backend/routers/creators.py#L36) | Yes |
| `GET` | `/api/creators/{creator_name}/tierlists` | `list_creator_tierlists` | Creator Tierlists | [`tierlists.py:130`](../../backend/routers/tierlists.py#L130) | Yes |
| `POST` | `/api/creators/{creator_name}/tierlists` | `create_creator_tierlist` | Creator Tierlists | [`tierlists.py:144`](../../backend/routers/tierlists.py#L144) | Yes |
| `GET` | `/api/creators/{creator_name}/tierlists/compare` | `compare_creator_tierlists` | Creator Tierlists | [`tierlists.py:109`](../../backend/routers/tierlists.py#L109) | Yes |
| `GET` | `/api/creators/{identifier}` | `get_creator` | Creators | [`creators.py:22`](../../backend/routers/creators.py#L22) | Yes |
| `GET` | `/api/datalake-pool/candidates` | `list_candidates` | Data Lake & Storage Pool | [`datalake_pool.py:79`](../../backend/routers/datalake_pool.py#L79) | Yes |
| `DELETE` | `/api/datalake-pool/chapters/{pool_chapter_id}` | `delete_pool_chapter` | Data Lake & Storage Pool | [`datalake_pool.py:215`](../../backend/routers/datalake_pool.py#L215) | Yes |
| `GET` | `/api/datalake-pool/chapters/{pool_chapter_id}` | `get_pool_chapter_detail` | Data Lake & Storage Pool | [`datalake_pool.py:195`](../../backend/routers/datalake_pool.py#L195) | Yes |
| `PATCH` | `/api/datalake-pool/chapters/{pool_chapter_id}` | `update_pool_chapter_metadata` | Data Lake & Storage Pool | [`datalake_pool.py:204`](../../backend/routers/datalake_pool.py#L204) | Yes |
| `POST` | `/api/datalake-pool/chapters/{pool_chapter_id}/delete-pages` | `delete_pool_chapter_pages` | Data Lake & Storage Pool | [`datalake_pool.py:224`](../../backend/routers/datalake_pool.py#L224) | Yes |
| `GET` | `/api/datalake-pool/connector/deliveries` | `list_connector_admin_deliveries` | Data Lake & Storage Pool | [`datalake_pool.py:323`](../../backend/routers/datalake_pool.py#L323) | Yes |
| `POST` | `/api/datalake-pool/connector/deliveries/{delivery_id}/retry` | `retry_connector_admin_delivery` | Data Lake & Storage Pool | [`datalake_pool.py:339`](../../backend/routers/datalake_pool.py#L339) | Yes |
| `GET` | `/api/datalake-pool/connector/events` | `list_connector_admin_events` | Data Lake & Storage Pool | [`datalake_pool.py:309`](../../backend/routers/datalake_pool.py#L309) | Yes |
| `GET` | `/api/datalake-pool/connector/status` | `get_connector_admin_status` | Data Lake & Storage Pool | [`datalake_pool.py:271`](../../backend/routers/datalake_pool.py#L271) | Yes |
| `GET` | `/api/datalake-pool/connector/subscriptions` | `list_connector_admin_subscriptions` | Data Lake & Storage Pool | [`datalake_pool.py:277`](../../backend/routers/datalake_pool.py#L277) | Yes |
| `DELETE` | `/api/datalake-pool/connector/subscriptions/{subscription_key}` | `revoke_connector_admin_subscription` | Data Lake & Storage Pool | [`datalake_pool.py:291`](../../backend/routers/datalake_pool.py#L291) | Yes |
| `POST` | `/api/datalake-pool/connector/subscriptions/{subscription_key}/test` | `test_connector_admin_subscription` | Data Lake & Storage Pool | [`datalake_pool.py:300`](../../backend/routers/datalake_pool.py#L300) | Yes |
| `GET` | `/api/datalake-pool/contract/template` | `get_contract_template` | Data Lake & Storage Pool | [`datalake_pool.py:38`](../../backend/routers/datalake_pool.py#L38) | Yes |
| `GET` | `/api/datalake-pool/creators` | `list_pool_creators` | Data Lake & Storage Pool | [`datalake_pool.py:54`](../../backend/routers/datalake_pool.py#L54) | Yes |
| `GET` | `/api/datalake-pool/creators/{creator_id}` | `get_pool_creator_detail` | Data Lake & Storage Pool | [`datalake_pool.py:70`](../../backend/routers/datalake_pool.py#L70) | Yes |
| `GET` | `/api/datalake-pool/mangas` | `list_pool_mangas` | Data Lake & Storage Pool | [`datalake_pool.py:106`](../../backend/routers/datalake_pool.py#L106) | Yes |
| `DELETE` | `/api/datalake-pool/mangas/{pool_manga_id}` | `remove_manga_from_pool` | Data Lake & Storage Pool | [`datalake_pool.py:170`](../../backend/routers/datalake_pool.py#L170) | Yes |
| `GET` | `/api/datalake-pool/mangas/{pool_manga_id}` | `get_pool_manga_detail` | Data Lake & Storage Pool | [`datalake_pool.py:132`](../../backend/routers/datalake_pool.py#L132) | Yes |
| `PATCH` | `/api/datalake-pool/mangas/{pool_manga_id}` | `update_pool_manga` | Data Lake & Storage Pool | [`datalake_pool.py:141`](../../backend/routers/datalake_pool.py#L141) | Yes |
| `GET` | `/api/datalake-pool/mangas/{pool_manga_id}/chapters` | `get_pool_manga_chapters` | Data Lake & Storage Pool | [`datalake_pool.py:182`](../../backend/routers/datalake_pool.py#L182) | Yes |
| `POST` | `/api/datalake-pool/mangas/{pool_manga_id}/chapters/batch-metadata` | `batch_update_pool_chapters` | Data Lake & Storage Pool | [`datalake_pool.py:188`](../../backend/routers/datalake_pool.py#L188) | Yes |
| `GET` | `/api/datalake-pool/mangas/{pool_manga_id}/duplicates` | `scan_pool_duplicates` | Data Lake & Storage Pool | [`datalake_pool.py:236`](../../backend/routers/datalake_pool.py#L236) | Yes |
| `POST` | `/api/datalake-pool/mangas/{pool_manga_id}/duplicates/cleanup` | `cleanup_pool_duplicates` | Data Lake & Storage Pool | [`datalake_pool.py:242`](../../backend/routers/datalake_pool.py#L242) | Yes |
| `GET` | `/api/datalake-pool/mangas/{pool_manga_id}/etl-manifest` | `export_etl_manifest` | Data Lake & Storage Pool | [`datalake_pool.py:257`](../../backend/routers/datalake_pool.py#L257) | Yes |
| `POST` | `/api/datalake-pool/mangas/{pool_manga_id}/sync` | `sync_pool_manga` | Data Lake & Storage Pool | [`datalake_pool.py:153`](../../backend/routers/datalake_pool.py#L153) | Yes |
| `GET` | `/api/datalake-pool/mangas/{pool_manga_id}/verify` | `verify_pool_manga_integrity` | Data Lake & Storage Pool | [`datalake_pool.py:251`](../../backend/routers/datalake_pool.py#L251) | Yes |
| `POST` | `/api/datalake-pool/publish` | `publish_to_pool` | Data Lake & Storage Pool | [`datalake_pool.py:97`](../../backend/routers/datalake_pool.py#L97) | Yes |
| `GET` | `/api/datalake-pool/stats` | `get_pool_stats` | Data Lake & Storage Pool | [`datalake_pool.py:48`](../../backend/routers/datalake_pool.py#L48) | Yes |
| `GET` | `/api/datasources` | `list_datasources` | Datasources | [`datasources.py:30`](../../backend/routers/datasources.py#L30) | Yes |
| `POST` | `/api/datasources/resolve` | `resolve_source_work` | Datasources | [`datasources.py:39`](../../backend/routers/datasources.py#L39) | Yes |
| `GET` | `/api/datasources/{provider_name}/releases/{work_id}` | `list_source_releases` | Datasources | [`datasources.py:75`](../../backend/routers/datasources.py#L75) | Yes |
| `POST` | `/api/datasources/{provider_name}/warmup-session` | `warmup_provider_session` | Datasources | [`datasources.py:106`](../../backend/routers/datasources.py#L106) | Yes |
| `GET` | `/api/dictionary/define/{word}` | `define_word` | vision | [`vision.py:517`](../../backend/routers/vision.py#L517) | Yes |
| `GET` | `/api/download-plans/{plan_id}` | `get_download_plan` | Downloads | [`downloads.py:338`](../../backend/routers/downloads.py#L338) | Yes |
| `POST` | `/api/download-plans/{plan_id}/execute` | `execute_download_plan` | Downloads | [`downloads.py:349`](../../backend/routers/downloads.py#L349) | Yes |
| `GET` | `/api/downloads/base-path` | `get_base_path` | Downloads | [`downloads.py:29`](../../backend/routers/downloads.py#L29) | Yes |
| `PUT` | `/api/downloads/base-path` | `update_base_path` | Downloads | [`downloads.py:42`](../../backend/routers/downloads.py#L42) | Yes |
| `GET` | `/api/downloads/tasks` | `list_download_tasks` | Downloads | [`downloads.py:260`](../../backend/routers/downloads.py#L260) | Yes |
| `DELETE` | `/api/downloads/tasks/{task_id}` | `delete_download_task` | Downloads | [`downloads.py:293`](../../backend/routers/downloads.py#L293) | Yes |
| `GET` | `/api/downloads/tasks/{task_id}` | `get_download_task` | Downloads | [`downloads.py:266`](../../backend/routers/downloads.py#L266) | Yes |
| `POST` | `/api/downloads/tasks/{task_id}/cancel` | `cancel_download_task` | Downloads | [`downloads.py:275`](../../backend/routers/downloads.py#L275) | Yes |
| `POST` | `/api/downloads/tasks/{task_id}/resume` | `resume_download_task` | Downloads | [`downloads.py:284`](../../backend/routers/downloads.py#L284) | Yes |
| `POST` | `/api/downloads/verify-path` | `verify_download_path` | Downloads | [`downloads.py:74`](../../backend/routers/downloads.py#L74) | Yes |
| `POST` | `/api/image-tools/convert-format` | `convert_format` | Image Tools | [`image_tools.py:119`](../../backend/routers/image_tools.py#L119) | Yes |
| `POST` | `/api/image-tools/delete-duplicates` | `delete_duplicates` | Image Tools | [`image_tools.py:102`](../../backend/routers/image_tools.py#L102) | Yes |
| `GET` | `/api/image-tools/file` | `get_local_image_file` | Image Tools | [`image_tools.py:153`](../../backend/routers/image_tools.py#L153) | Yes |
| `GET` | `/api/image-tools/manga/{manga_id}/download-path` | `get_manga_download_path` | Image Tools | [`image_tools.py:127`](../../backend/routers/image_tools.py#L127) | Yes |
| `POST` | `/api/image-tools/scan-duplicates` | `scan_duplicates` | Image Tools | [`image_tools.py:93`](../../backend/routers/image_tools.py#L93) | Yes |
| `POST` | `/api/image-tools/scan-format` | `scan_format` | Image Tools | [`image_tools.py:110`](../../backend/routers/image_tools.py#L110) | Yes |
| `GET` | `/api/image-tools/scan-progress` | `get_scan_progress` | Image Tools | [`image_tools.py:87`](../../backend/routers/image_tools.py#L87) | Yes |
| `GET` | `/api/manga` | `list_mangas` | Manga | [`manga.py:41`](../../backend/routers/manga.py#L41) | Yes |
| `GET` | `/api/manga` | `list_mangas` | Manga | [`manga.py:41`](../../backend/routers/manga.py#L41) | No (Alias) |
| `GET` | `/api/manga-lists` | `list_manga_lists` | Manga Lists | [`manga_lists.py:34`](../../backend/routers/manga_lists.py#L34) | Yes |
| `POST` | `/api/manga-lists` | `create_manga_list` | Manga Lists | [`manga_lists.py:40`](../../backend/routers/manga_lists.py#L40) | Yes |
| `POST` | `/api/manga-lists/resolve` | `resolve_manga_list_inputs` | Manga Lists | [`manga_lists.py:49`](../../backend/routers/manga_lists.py#L49) | Yes |
| `DELETE` | `/api/manga-lists/{list_id}` | `delete_manga_list` | Manga Lists | [`manga_lists.py:78`](../../backend/routers/manga_lists.py#L78) | Yes |
| `GET` | `/api/manga-lists/{list_id}` | `get_manga_list` | Manga Lists | [`manga_lists.py:58`](../../backend/routers/manga_lists.py#L58) | Yes |
| `PATCH` | `/api/manga-lists/{list_id}` | `update_manga_list` | Manga Lists | [`manga_lists.py:67`](../../backend/routers/manga_lists.py#L67) | Yes |
| `POST` | `/api/manga-lists/{list_id}/clone` | `clone_manga_list` | Manga Lists | [`manga_lists.py:88`](../../backend/routers/manga_lists.py#L88) | Yes |
| `GET` | `/api/manga-lists/{list_id}/export` | `export_manga_list` | Manga Lists | [`manga_lists.py:143`](../../backend/routers/manga_lists.py#L143) | Yes |
| `POST` | `/api/manga-lists/{list_id}/items` | `add_manga_list_items` | Manga Lists | [`manga_lists.py:97`](../../backend/routers/manga_lists.py#L97) | Yes |
| `POST` | `/api/manga-lists/{list_id}/items/from-filter` | `add_manga_list_items_from_filter` | Manga Lists | [`manga_lists.py:130`](../../backend/routers/manga_lists.py#L130) | Yes |
| `POST` | `/api/manga-lists/{list_id}/items/remove` | `remove_manga_list_items` | Manga Lists | [`manga_lists.py:115`](../../backend/routers/manga_lists.py#L115) | Yes |
| `POST` | `/api/manga/dex` | `add_manga_from_dex` | Manga | [`manga.py:130`](../../backend/routers/manga.py#L130) | Yes |
| `POST` | `/api/manga/import-from-recommendation` | `import_manga_from_rec` | Recommendations | [`recommendations.py:51`](../../backend/routers/recommendations.py#L51) | Yes |
| `POST` | `/api/manga/manual` | `add_manga_manually` | Manga | [`manga.py:167`](../../backend/routers/manga.py#L167) | Yes |
| `GET` | `/api/manga/resolve-reference/{identifier}` | `resolve_manga_reference` | Manga | [`manga.py:121`](../../backend/routers/manga.py#L121) | Yes |
| `DELETE` | `/api/manga/{manga_id}` | `delete_manga` | Manga | [`manga.py:214`](../../backend/routers/manga.py#L214) | Yes |
| `GET` | `/api/manga/{manga_id}` | `get_manga` | Manga | [`manga.py:112`](../../backend/routers/manga.py#L112) | Yes |
| `PUT` | `/api/manga/{manga_id}` | `update_manga` | Manga | [`manga.py:187`](../../backend/routers/manga.py#L187) | Yes |
| `GET` | `/api/manga/{manga_id}/chapter-slots` | `get_manga_chapter_slots` | Chapters & Reader | [`chapters.py:76`](../../backend/routers/chapters.py#L76) | Yes |
| `GET` | `/api/manga/{manga_id}/chapter-slots/coverage` | `get_manga_chapter_slots_coverage` | Chapters & Reader | [`chapters.py:89`](../../backend/routers/chapters.py#L89) | Yes |
| `GET` | `/api/manga/{manga_id}/chapters` | `get_manga_chapters` | Chapters & Reader | [`chapters.py:63`](../../backend/routers/chapters.py#L63) | Yes |
| `POST` | `/api/manga/{manga_id}/chapters/batch-metadata` | `batch_update_chapters_metadata` | Chapters & Reader | [`chapters.py:171`](../../backend/routers/chapters.py#L171) | Yes |
| `POST` | `/api/manga/{manga_id}/chapters/sync-metadata` | `sync_manga_chapters_metadata` | Chapters & Reader | [`chapters.py:191`](../../backend/routers/chapters.py#L191) | Yes |
| `POST` | `/api/manga/{manga_id}/cleanup-latest-chapter` | `cleanup_latest_chapter` | Chapters & Reader | [`chapters.py:317`](../../backend/routers/chapters.py#L317) | Yes |
| `DELETE` | `/api/manga/{manga_id}/covers` | `delete_manga_covers` | Cover Arts | [`cover_arts.py:33`](../../backend/routers/cover_arts.py#L33) | Yes |
| `GET` | `/api/manga/{manga_id}/covers` | `get_manga_covers` | Cover Arts | [`cover_arts.py:9`](../../backend/routers/cover_arts.py#L9) | Yes |
| `POST` | `/api/manga/{manga_id}/covers/sync` | `sync_manga_covers` | Cover Arts | [`cover_arts.py:21`](../../backend/routers/cover_arts.py#L21) | Yes |
| `POST` | `/api/manga/{manga_id}/download` | `download_manga_chapters` | Downloads | [`downloads.py:157`](../../backend/routers/downloads.py#L157) | Yes |
| `POST` | `/api/manga/{manga_id}/download-plans` | `create_manga_download_plan` | Downloads | [`downloads.py:307`](../../backend/routers/downloads.py#L307) | Yes |
| `POST` | `/api/manga/{manga_id}/enrich-trackers` | `enrich_manga_tracker_metadata` | Manga | [`manga.py:240`](../../backend/routers/manga.py#L240) | Yes |
| `GET` | `/api/manga/{manga_id}/export/download/{export_id}` | `download_manga_export` | Chapters & Reader | [`chapters.py:348`](../../backend/routers/chapters.py#L348) | Yes |
| `POST` | `/api/manga/{manga_id}/export/open-folder` | `open_export_folder_in_explorer` | Chapters & Reader | [`chapters.py:362`](../../backend/routers/chapters.py#L362) | Yes |
| `POST` | `/api/manga/{manga_id}/export/stream` | `export_manga_chapters_stream` | Chapters & Reader | [`chapters.py:334`](../../backend/routers/chapters.py#L334) | Yes |
| `DELETE` | `/api/manga/{manga_id}/external-reviews` | `clear_manga_external_reviews` | External Reviews | [`external_reviews.py:139`](../../backend/routers/external_reviews.py#L139) | Yes |
| `GET` | `/api/manga/{manga_id}/external-reviews` | `list_external_reviews` | External Reviews | [`external_reviews.py:22`](../../backend/routers/external_reviews.py#L22) | Yes |
| `POST` | `/api/manga/{manga_id}/external-reviews/sync` | `trigger_external_review_sync` | External Reviews | [`external_reviews.py:53`](../../backend/routers/external_reviews.py#L53) | Yes |
| `GET` | `/api/manga/{manga_id}/external-reviews/sync-status` | `get_sync_status` | External Reviews | [`external_reviews.py:65`](../../backend/routers/external_reviews.py#L65) | Yes |
| `GET` | `/api/manga/{manga_id}/external-reviews/sync-stream` | `stream_sync_progress` | External Reviews | [`external_reviews.py:73`](../../backend/routers/external_reviews.py#L73) | Yes |
| `POST` | `/api/manga/{manga_id}/external-reviews/sync/cancel` | `cancel_sync` | External Reviews | [`external_reviews.py:113`](../../backend/routers/external_reviews.py#L113) | Yes |
| `DELETE` | `/api/manga/{manga_id}/external-reviews/{review_id}` | `delete_external_review` | External Reviews | [`external_reviews.py:125`](../../backend/routers/external_reviews.py#L125) | Yes |
| `GET` | `/api/manga/{manga_id}/history` | `get_manga_history` | Manga | [`manga.py:252`](../../backend/routers/manga.py#L252) | Yes |
| `POST` | `/api/manga/{manga_id}/import-folder` | `import_local_folder` | Chapters & Reader | [`chapters.py:226`](../../backend/routers/chapters.py#L226) | Yes |
| `POST` | `/api/manga/{manga_id}/import-folder-stream` | `import_local_folder_stream` | Chapters & Reader | [`chapters.py:246`](../../backend/routers/chapters.py#L246) | Yes |
| `POST` | `/api/manga/{manga_id}/metadata/apply` | `apply_metadata_merge` | Metadata | [`metadata.py:61`](../../backend/routers/metadata.py#L61) | Yes |
| `GET` | `/api/manga/{manga_id}/metadata/locks` | `get_metadata_locks` | Metadata | [`metadata.py:93`](../../backend/routers/metadata.py#L93) | Yes |
| `PUT` | `/api/manga/{manga_id}/metadata/locks` | `update_metadata_locks` | Metadata | [`metadata.py:114`](../../backend/routers/metadata.py#L114) | Yes |
| `POST` | `/api/manga/{manga_id}/metadata/preview` | `preview_metadata_merge` | Metadata | [`metadata.py:33`](../../backend/routers/metadata.py#L33) | Yes |
| `DELETE` | `/api/manga/{manga_id}/panels` | `delete_manga_panels` | vision | [`vision.py:240`](../../backend/routers/vision.py#L240) | Yes |
| `GET` | `/api/manga/{manga_id}/panels/report` | `generate_manga_panels_report` | vision | [`vision.py:335`](../../backend/routers/vision.py#L335) | Yes |
| `GET` | `/api/manga/{manga_id}/panels/search` | `search_manga_panels` | vision | [`vision.py:294`](../../backend/routers/vision.py#L294) | Yes |
| `GET` | `/api/manga/{manga_id}/panels/stats` | `get_manga_panels_stats` | vision | [`vision.py:324`](../../backend/routers/vision.py#L324) | Yes |
| `GET` | `/api/manga/{manga_id}/reading-progress` | `get_reading_progress` | Chapters & Reader | [`chapters.py:286`](../../backend/routers/chapters.py#L286) | Yes |
| `POST` | `/api/manga/{manga_id}/reading-progress` | `save_reading_progress` | Chapters & Reader | [`chapters.py:296`](../../backend/routers/chapters.py#L296) | Yes |
| `GET` | `/api/manga/{manga_id}/recommendations` | `get_recommendations` | Recommendations | [`recommendations.py:15`](../../backend/routers/recommendations.py#L15) | Yes |
| `POST` | `/api/manga/{manga_id}/recommendations/sync` | `force_sync_recommendations` | Recommendations | [`recommendations.py:27`](../../backend/routers/recommendations.py#L27) | Yes |
| `GET` | `/api/manga/{manga_id}/reviews` | `list_reviews` | Reviews | [`reviews.py:59`](../../backend/routers/reviews.py#L59) | Yes |
| `POST` | `/api/manga/{manga_id}/reviews` | `create_review` | Reviews | [`reviews.py:79`](../../backend/routers/reviews.py#L79) | Yes |
| `GET` | `/api/manga/{manga_id}/reviews/media/{bucket}/{filename:path}` | `get_review_media` | Reviews | [`reviews.py:276`](../../backend/routers/reviews.py#L276) | Yes |
| `POST` | `/api/manga/{manga_id}/reviews/upload-image` | `upload_review_image` | Reviews | [`reviews.py:285`](../../backend/routers/reviews.py#L285) | Yes |
| `POST` | `/api/manga/{manga_id}/reviews/upload-image-url` | `upload_image_from_url` | Reviews | [`reviews.py:323`](../../backend/routers/reviews.py#L323) | Yes |
| `POST` | `/api/manga/{manga_id}/reviews/upload-media` | `upload_review_media` | Reviews | [`reviews.py:443`](../../backend/routers/reviews.py#L443) | Yes |
| `POST` | `/api/manga/{manga_id}/reviews/upload-video` | `upload_review_video` | Reviews | [`reviews.py:373`](../../backend/routers/reviews.py#L373) | Yes |
| `DELETE` | `/api/manga/{manga_id}/reviews/{review_id}` | `delete_review` | Reviews | [`reviews.py:167`](../../backend/routers/reviews.py#L167) | Yes |
| `PUT` | `/api/manga/{manga_id}/reviews/{review_id}` | `update_review` | Reviews | [`reviews.py:119`](../../backend/routers/reviews.py#L119) | Yes |
| `POST` | `/api/manga/{manga_id}/reviews/{review_id}/cleanup` | `cleanup_review_tabs` | Reviews | [`reviews.py:201`](../../backend/routers/reviews.py#L201) | Yes |
| `POST` | `/api/manga/{manga_id}/reviews/{review_id}/finalize` | `finalize_review` | Reviews | [`reviews.py:535`](../../backend/routers/reviews.py#L535) | Yes |
| `POST` | `/api/manga/{manga_id}/scan-folder` | `scan_local_folder` | Chapters & Reader | [`chapters.py:215`](../../backend/routers/chapters.py#L215) | Yes |
| `POST` | `/api/manga/{manga_id}/scan-panels` | `trigger_manga_scan` | vision | [`vision.py:198`](../../backend/routers/vision.py#L198) | Yes |
| `POST` | `/api/manga/{manga_id}/scan-panels/cancel` | `cancel_manga_panels_scan` | vision | [`vision.py:230`](../../backend/routers/vision.py#L230) | Yes |
| `GET` | `/api/manga/{manga_id}/scan-progress` | `stream_scan_progress` | vision | [`vision.py:260`](../../backend/routers/vision.py#L260) | Yes |
| `GET` | `/api/manga/{manga_id}/scan-status` | `get_scan_status` | vision | [`vision.py:254`](../../backend/routers/vision.py#L254) | Yes |
| `POST` | `/api/manga/{manga_id}/scan/cancel` | `cancel_manga_panels_scan` | vision | [`vision.py:230`](../../backend/routers/vision.py#L230) | Yes |
| `GET` | `/api/manga/{manga_id}/sources` | `get_manga_sources` | Manga | [`manga.py:259`](../../backend/routers/manga.py#L259) | Yes |
| `POST` | `/api/manga/{manga_id}/sources` | `link_manga_source` | Manga | [`manga.py:265`](../../backend/routers/manga.py#L265) | Yes |
| `DELETE` | `/api/manga/{manga_id}/sources/{source}` | `unlink_manga_source` | Manga | [`manga.py:285`](../../backend/routers/manga.py#L285) | Yes |
| `GET` | `/api/manga/{manga_id}/storage-duplicates` | `get_storage_duplicates` | Chapters & Reader | [`chapters.py:264`](../../backend/routers/chapters.py#L264) | Yes |
| `POST` | `/api/manga/{manga_id}/storage-duplicates/cleanup` | `cleanup_storage_duplicates` | Chapters & Reader | [`chapters.py:275`](../../backend/routers/chapters.py#L275) | Yes |
| `POST` | `/api/manga/{manga_id}/sync` | `sync_manga_metadata` | Manga | [`manga.py:228`](../../backend/routers/manga.py#L228) | Yes |
| `GET` | `/api/mangadex/cover-proxy` | `proxy_mangadex_cover` | MangaDex Proxy | [`mangadex.py:53`](../../backend/routers/mangadex.py#L53) | Yes |
| `GET` | `/api/mangadex/manga/{mangadex_id}/basic-info` | `get_external_manga_basic_info` | Recommendations | [`recommendations.py:39`](../../backend/routers/recommendations.py#L39) | Yes |
| `GET` | `/api/mangadex/manga/{mangadex_id}/chapters` | `get_manga_chapters` | MangaDex Proxy | [`mangadex.py:33`](../../backend/routers/mangadex.py#L33) | Yes |
| `GET` | `/api/mangadex/manga/{mangadex_id}/languages` | `get_manga_languages` | MangaDex Proxy | [`mangadex.py:23`](../../backend/routers/mangadex.py#L23) | Yes |
| `GET` | `/api/mangadex/search` | `search_mangadex` | MangaDex Proxy | [`mangadex.py:13`](../../backend/routers/mangadex.py#L13) | Yes |
| `DELETE` | `/api/panels/all` | `delete_all_panels` | vision | [`vision.py:134`](../../backend/routers/vision.py#L134) | Yes |
| `GET` | `/api/panels/mangas` | `get_scanned_manga_list` | vision | [`vision.py:98`](../../backend/routers/vision.py#L98) | Yes |
| `POST` | `/api/panels/scan` | `trigger_global_library_scan` | vision | [`vision.py:108`](../../backend/routers/vision.py#L108) | Yes |
| `GET` | `/api/panels/scan-progress` | `stream_global_scan_progress` | vision | [`vision.py:161`](../../backend/routers/vision.py#L161) | Yes |
| `GET` | `/api/panels/scan-status` | `get_global_scan_status` | vision | [`vision.py:155`](../../backend/routers/vision.py#L155) | Yes |
| `POST` | `/api/panels/scan/cancel` | `cancel_global_library_scan` | vision | [`vision.py:145`](../../backend/routers/vision.py#L145) | Yes |
| `GET` | `/api/panels/search` | `search_all_panels` | vision | [`vision.py:57`](../../backend/routers/vision.py#L57) | Yes |
| `GET` | `/api/panels/stats` | `get_global_panels_stats` | vision | [`vision.py:87`](../../backend/routers/vision.py#L87) | Yes |
| `GET` | `/api/panels/{panel_id}` | `get_panel_detail` | vision | [`vision.py:383`](../../backend/routers/vision.py#L383) | Yes |
| `GET` | `/api/panels/{panel_id}/crop` | `get_panel_crop` | vision | [`vision.py:428`](../../backend/routers/vision.py#L428) | Yes |
| `POST` | `/api/panels/{panel_id}/narrate` | `narrate_panel` | vision | [`vision.py:533`](../../backend/routers/vision.py#L533) | Yes |
| `POST` | `/api/panels/{panel_id}/ocr-async` | `enqueue_panel_ocr_by_id` | Tasks | [`tasks.py:172`](../../backend/routers/tasks.py#L172) | Yes |
| `GET` | `/api/panels/{panel_id}/page-image` | `get_panel_page_raw` | vision | [`vision.py:478`](../../backend/routers/vision.py#L478) | Yes |
| `GET` | `/api/semantic/activity/snapshot` | `get_semantic_activity_snapshot` | semantic | [`semantic.py:895`](../../backend/routers/semantic.py#L895) | Yes |
| `GET` | `/api/semantic/activity/stream` | `stream_semantic_activity` | semantic | [`semantic.py:903`](../../backend/routers/semantic.py#L903) | Yes |
| `POST` | `/api/semantic/admin/backfill` | `run_semantic_backfill` | semantic | [`semantic.py:1408`](../../backend/routers/semantic.py#L1408) | Yes |
| `POST` | `/api/semantic/admin/backup` | `run_semantic_backup` | semantic | [`semantic.py:1418`](../../backend/routers/semantic.py#L1418) | Yes |
| `POST` | `/api/semantic/admin/backup/verify` | `verify_semantic_backup` | semantic | [`semantic.py:1429`](../../backend/routers/semantic.py#L1429) | Yes |
| `POST` | `/api/semantic/admin/gc` | `run_semantic_gc` | semantic | [`semantic.py:1396`](../../backend/routers/semantic.py#L1396) | Yes |
| `POST` | `/api/semantic/admin/reconcile` | `run_semantic_reconcile` | semantic | [`semantic.py:1402`](../../backend/routers/semantic.py#L1402) | Yes |
| `GET` | `/api/semantic/capabilities` | `get_semantic_capabilities` | semantic | [`semantic.py:216`](../../backend/routers/semantic.py#L216) | Yes |
| `POST` | `/api/semantic/curation/calibrate` | `start_curation_calibration` | semantic | [`semantic.py:419`](../../backend/routers/semantic.py#L419) | Yes |
| `GET` | `/api/semantic/curation/calibrate/{run_id}` | `get_curation_calibration_report` | semantic | [`semantic.py:455`](../../backend/routers/semantic.py#L455) | Yes |
| `POST` | `/api/semantic/curation/labels` | `create_curation_label` | semantic | [`semantic.py:378`](../../backend/routers/semantic.py#L378) | Yes |
| `GET` | `/api/semantic/curation/pages` | `list_curation_pages` | semantic | [`semantic.py:329`](../../backend/routers/semantic.py#L329) | Yes |
| `PATCH` | `/api/semantic/curation/pages/{page_uid}/override` | `override_curation_page` | semantic | [`semantic.py:353`](../../backend/routers/semantic.py#L353) | Yes |
| `GET` | `/api/semantic/curation/review-queue` | `get_curation_review_queue` | semantic | [`semantic.py:366`](../../backend/routers/semantic.py#L366) | Yes |
| `GET` | `/api/semantic/curation/runs/{run_id}` | `get_curation_run` | semantic | [`semantic.py:311`](../../backend/routers/semantic.py#L311) | Yes |
| `POST` | `/api/semantic/curation/scan` | `start_curation_scan` | semantic | [`semantic.py:247`](../../backend/routers/semantic.py#L247) | Yes |
| `GET` | `/api/semantic/curation/summary` | `get_curation_summary` | semantic | [`semantic.py:321`](../../backend/routers/semantic.py#L321) | Yes |
| `GET` | `/api/semantic/curation/thresholds` | `get_curation_thresholds` | semantic | [`semantic.py:394`](../../backend/routers/semantic.py#L394) | Yes |
| `PUT` | `/api/semantic/curation/thresholds` | `update_curation_thresholds` | semantic | [`semantic.py:407`](../../backend/routers/semantic.py#L407) | Yes |
| `GET` | `/api/semantic/exports` | `list_semantic_exports` | semantic | [`semantic.py:1203`](../../backend/routers/semantic.py#L1203) | Yes |
| `POST` | `/api/semantic/exports` | `create_semantic_export` | semantic | [`semantic.py:1134`](../../backend/routers/semantic.py#L1134) | Yes |
| `GET` | `/api/semantic/exports/operations/{operation_id}` | `get_semantic_export_operation_status` | semantic | [`semantic.py:1164`](../../backend/routers/semantic.py#L1164) | Yes |
| `GET` | `/api/semantic/exports/{export_id}` | `get_semantic_export` | semantic | [`semantic.py:1209`](../../backend/routers/semantic.py#L1209) | Yes |
| `PATCH` | `/api/semantic/exports/{export_id}` | `update_semantic_export_note` | semantic | [`semantic.py:1218`](../../backend/routers/semantic.py#L1218) | Yes |
| `POST` | `/api/semantic/exports/{export_id}/audit-pdf` | `generate_semantic_export_audit_pdf` | semantic | [`semantic.py:1179`](../../backend/routers/semantic.py#L1179) | Yes |
| `GET` | `/api/semantic/exports/{export_id}/download/{file_name:path}` | `download_semantic_export_file` | semantic | [`semantic.py:1249`](../../backend/routers/semantic.py#L1249) | Yes |
| `GET` | `/api/semantic/exports/{export_id}/dq-report` | `get_semantic_export_dq_report` | semantic | [`semantic.py:1238`](../../backend/routers/semantic.py#L1238) | Yes |
| `POST` | `/api/semantic/exports/{export_id}/dq-report` | `run_semantic_export_dq_report` | semantic | [`semantic.py:1227`](../../backend/routers/semantic.py#L1227) | Yes |
| `POST` | `/api/semantic/features/invalidate` | `invalidate_semantic_features` | semantic | [`semantic.py:1120`](../../backend/routers/semantic.py#L1120) | Yes |
| `GET` | `/api/semantic/features/{feature_id}` | `get_semantic_feature_by_id` | semantic | [`semantic.py:988`](../../backend/routers/semantic.py#L988) | Yes |
| `GET` | `/api/semantic/graph/characters` | `list_graph_characters` | semantic | [`semantic.py:1845`](../../backend/routers/semantic.py#L1845) | Yes |
| `GET` | `/api/semantic/graph/neighbors` | `get_graph_neighbors` | semantic | [`semantic.py:1855`](../../backend/routers/semantic.py#L1855) | Yes |
| `POST` | `/api/semantic/invalidate` | `invalidate_semantic_features` | semantic | [`semantic.py:1120`](../../backend/routers/semantic.py#L1120) | Yes |
| `GET` | `/api/semantic/jobs` | `list_semantic_jobs` | semantic | [`semantic.py:684`](../../backend/routers/semantic.py#L684) | Yes |
| `POST` | `/api/semantic/jobs` | `create_semantic_job` | semantic | [`semantic.py:636`](../../backend/routers/semantic.py#L636) | Yes |
| `GET` | `/api/semantic/jobs/{job_id}` | `get_semantic_job` | semantic | [`semantic.py:694`](../../backend/routers/semantic.py#L694) | Yes |
| `POST` | `/api/semantic/jobs/{job_id}/cancel` | `cancel_semantic_job` | semantic | [`semantic.py:751`](../../backend/routers/semantic.py#L751) | Yes |
| `GET` | `/api/semantic/jobs/{job_id}/events` | `stream_semantic_job_events` | semantic | [`semantic.py:703`](../../backend/routers/semantic.py#L703) | Yes |
| `POST` | `/api/semantic/jobs/{job_id}/pause` | `pause_semantic_job` | semantic | [`semantic.py:726`](../../backend/routers/semantic.py#L726) | Yes |
| `POST` | `/api/semantic/jobs/{job_id}/resume` | `resume_semantic_job` | semantic | [`semantic.py:738`](../../backend/routers/semantic.py#L738) | Yes |
| `POST` | `/api/semantic/jobs/{job_id}/retry` | `retry_semantic_job` | semantic | [`semantic.py:761`](../../backend/routers/semantic.py#L761) | Yes |
| `GET` | `/api/semantic/metrics/stages` | `get_semantic_stage_metrics` | semantic | [`semantic.py:776`](../../backend/routers/semantic.py#L776) | Yes |
| `GET` | `/api/semantic/models` | `list_semantic_models` | semantic | [`semantic.py:1492`](../../backend/routers/semantic.py#L1492) | Yes |
| `POST` | `/api/semantic/models/plan` | `plan_semantic_models` | semantic | [`semantic.py:1500`](../../backend/routers/semantic.py#L1500) | Yes |
| `DELETE` | `/api/semantic/models/{model_key}` | `uninstall_semantic_model` | semantic | [`semantic.py:1570`](../../backend/routers/semantic.py#L1570) | Yes |
| `POST` | `/api/semantic/models/{model_key}/install` | `install_semantic_model_task` | semantic | [`semantic.py:1527`](../../backend/routers/semantic.py#L1527) | Yes |
| `POST` | `/api/semantic/models/{model_key}/verify` | `verify_semantic_model_task` | semantic | [`semantic.py:1551`](../../backend/routers/semantic.py#L1551) | Yes |
| `GET` | `/api/semantic/ops/tasks` | `list_semantic_ops_tasks` | semantic | [`semantic.py:1604`](../../backend/routers/semantic.py#L1604) | Yes |
| `POST` | `/api/semantic/ops/tasks` | `create_semantic_ops_task` | semantic | [`semantic.py:1611`](../../backend/routers/semantic.py#L1611) | Yes |
| `GET` | `/api/semantic/ops/tasks/{task_id}` | `get_semantic_ops_task` | semantic | [`semantic.py:1629`](../../backend/routers/semantic.py#L1629) | Yes |
| `POST` | `/api/semantic/ops/tasks/{task_id}/cancel` | `cancel_semantic_ops_task` | semantic | [`semantic.py:1638`](../../backend/routers/semantic.py#L1638) | Yes |
| `POST` | `/api/semantic/ops/tasks/{task_id}/resume` | `resume_semantic_ops_task` | semantic | [`semantic.py:1649`](../../backend/routers/semantic.py#L1649) | Yes |
| `GET` | `/api/semantic/page-sets` | `list_page_sets` | semantic | [`semantic.py:515`](../../backend/routers/semantic.py#L515) | Yes |
| `POST` | `/api/semantic/page-sets` | `create_page_set` | semantic | [`semantic.py:497`](../../backend/routers/semantic.py#L497) | Yes |
| `DELETE` | `/api/semantic/page-sets/{set_id}` | `delete_page_set` | semantic | [`semantic.py:597`](../../backend/routers/semantic.py#L597) | Yes |
| `GET` | `/api/semantic/page-sets/{set_id}` | `get_page_set` | semantic | [`semantic.py:522`](../../backend/routers/semantic.py#L522) | Yes |
| `PUT` | `/api/semantic/page-sets/{set_id}` | `update_page_set` | semantic | [`semantic.py:544`](../../backend/routers/semantic.py#L544) | Yes |
| `POST` | `/api/semantic/page-sets/{set_id}/combine` | `combine_page_sets` | semantic | [`semantic.py:582`](../../backend/routers/semantic.py#L582) | Yes |
| `POST` | `/api/semantic/page-sets/{set_id}/duplicate` | `duplicate_page_set` | semantic | [`semantic.py:569`](../../backend/routers/semantic.py#L569) | Yes |
| `GET` | `/api/semantic/page-sets/{set_id}/export` | `export_page_set` | semantic | [`semantic.py:606`](../../backend/routers/semantic.py#L606) | Yes |
| `POST` | `/api/semantic/page-sets/{set_id}/freeze` | `freeze_page_set` | semantic | [`semantic.py:560`](../../backend/routers/semantic.py#L560) | Yes |
| `GET` | `/api/semantic/page-sets/{set_id}/items` | `get_page_set_items` | semantic | [`semantic.py:531`](../../backend/routers/semantic.py#L531) | Yes |
| `GET` | `/api/semantic/pages` | `list_extracted_semantic_pages` | semantic | [`semantic.py:935`](../../backend/routers/semantic.py#L935) | Yes |
| `GET` | `/api/semantic/pages/summary-by-manga` | `list_extracted_mangas_summary` | semantic | [`semantic.py:929`](../../backend/routers/semantic.py#L929) | Yes |
| `GET` | `/api/semantic/pages/{page_uid}/audit-bundle.zip` | `get_semantic_page_audit_bundle_zip` | semantic | [`semantic.py:1084`](../../backend/routers/semantic.py#L1084) | Yes |
| `GET` | `/api/semantic/pages/{page_uid}/audit.pdf` | `get_semantic_page_audit_pdf` | semantic | [`semantic.py:1049`](../../backend/routers/semantic.py#L1049) | Yes |
| `GET` | `/api/semantic/pages/{page_uid}/bundle` | `get_semantic_page_bundle` | semantic | [`semantic.py:997`](../../backend/routers/semantic.py#L997) | Yes |
| `GET` | `/api/semantic/pages/{page_uid}/features` | `get_semantic_page_features` | semantic | [`semantic.py:979`](../../backend/routers/semantic.py#L979) | Yes |
| `GET` | `/api/semantic/pages/{page_uid}/image` | `stream_semantic_page_image` | semantic | [`semantic.py:1009`](../../backend/routers/semantic.py#L1009) | Yes |
| `GET` | `/api/semantic/pages/{page_uid}/layers/{layer_kind}` | `stream_semantic_page_layer` | semantic | [`semantic.py:1023`](../../backend/routers/semantic.py#L1023) | Yes |
| `GET` | `/api/semantic/pages/{page_uid}/overlay.png` | `get_semantic_page_overlay_png` | semantic | [`semantic.py:1035`](../../backend/routers/semantic.py#L1035) | Yes |
| `GET` | `/api/semantic/pages/{page_uid}/record` | `get_semantic_page_record` | semantic | [`semantic.py:957`](../../backend/routers/semantic.py#L957) | Yes |
| `GET` | `/api/semantic/pipelines` | `list_semantic_pipelines` | semantic | [`semantic.py:808`](../../backend/routers/semantic.py#L808) | Yes |
| `POST` | `/api/semantic/pipelines` | `create_semantic_pipeline` | semantic | [`semantic.py:799`](../../backend/routers/semantic.py#L799) | Yes |
| `GET` | `/api/semantic/pipelines/{pipeline_id}` | `get_semantic_pipeline` | semantic | [`semantic.py:818`](../../backend/routers/semantic.py#L818) | Yes |
| `POST` | `/api/semantic/pipelines/{pipeline_id}/cancel` | `cancel_semantic_pipeline` | semantic | [`semantic.py:851`](../../backend/routers/semantic.py#L851) | Yes |
| `POST` | `/api/semantic/pipelines/{pipeline_id}/pause` | `pause_semantic_pipeline` | semantic | [`semantic.py:827`](../../backend/routers/semantic.py#L827) | Yes |
| `POST` | `/api/semantic/pipelines/{pipeline_id}/recover` | `recover_semantic_pipeline` | semantic | [`semantic.py:869`](../../backend/routers/semantic.py#L869) | Yes |
| `POST` | `/api/semantic/pipelines/{pipeline_id}/resume` | `resume_semantic_pipeline` | semantic | [`semantic.py:836`](../../backend/routers/semantic.py#L836) | Yes |
| `POST` | `/api/semantic/pipelines/{pipeline_id}/retry` | `retry_semantic_pipeline` | semantic | [`semantic.py:860`](../../backend/routers/semantic.py#L860) | Yes |
| `GET` | `/api/semantic/qa/calibration` | `list_qa_calibration` | semantic | [`semantic.py:1672`](../../backend/routers/semantic.py#L1672) | Yes |
| `POST` | `/api/semantic/qa/calibration/fit` | `fit_qa_calibration` | semantic | [`semantic.py:1678`](../../backend/routers/semantic.py#L1678) | Yes |
| `GET` | `/api/semantic/qa/drift` | `get_qa_drift` | semantic | [`semantic.py:1693`](../../backend/routers/semantic.py#L1693) | Yes |
| `POST` | `/api/semantic/qa/drift/check` | `check_qa_drift` | semantic | [`semantic.py:1710`](../../backend/routers/semantic.py#L1710) | Yes |
| `GET` | `/api/semantic/qa/gold/eval-runs` | `list_gold_eval_runs` | semantic | [`semantic.py:1828`](../../backend/routers/semantic.py#L1828) | Yes |
| `POST` | `/api/semantic/qa/gold/import-csv` | `import_gold_csv` | semantic | [`semantic.py:1803`](../../backend/routers/semantic.py#L1803) | Yes |
| `POST` | `/api/semantic/qa/gold/score` | `score_gold_export` | semantic | [`semantic.py:1817`](../../backend/routers/semantic.py#L1817) | Yes |
| `GET` | `/api/semantic/qa/golden` | `get_golden_summary` | semantic | [`semantic.py:1750`](../../backend/routers/semantic.py#L1750) | Yes |
| `POST` | `/api/semantic/qa/golden/build` | `build_golden_set` | semantic | [`semantic.py:1756`](../../backend/routers/semantic.py#L1756) | Yes |
| `GET` | `/api/semantic/qa/golden/labels` | `list_golden_labels` | semantic | [`semantic.py:1767`](../../backend/routers/semantic.py#L1767) | Yes |
| `POST` | `/api/semantic/qa/golden/labels` | `add_golden_label` | semantic | [`semantic.py:1778`](../../backend/routers/semantic.py#L1778) | Yes |
| `GET` | `/api/semantic/qa/hitl` | `list_hitl_items` | semantic | [`semantic.py:1330`](../../backend/routers/semantic.py#L1330) | Yes |
| `POST` | `/api/semantic/qa/hitl/bulk-resolve` | `bulk_resolve_hitl_items` | semantic | [`semantic.py:1342`](../../backend/routers/semantic.py#L1342) | Yes |
| `GET` | `/api/semantic/qa/hitl/{item_id}` | `get_hitl_item` | semantic | [`semantic.py:1354`](../../backend/routers/semantic.py#L1354) | Yes |
| `POST` | `/api/semantic/qa/hitl/{item_id}/resolve` | `resolve_hitl_item` | semantic | [`semantic.py:1363`](../../backend/routers/semantic.py#L1363) | Yes |
| `POST` | `/api/semantic/qa/hitl/{item_id}/undo` | `undo_hitl_item` | semantic | [`semantic.py:1382`](../../backend/routers/semantic.py#L1382) | Yes |
| `GET` | `/api/semantic/qa/policy` | `get_qa_policy` | semantic | [`semantic.py:1580`](../../backend/routers/semantic.py#L1580) | Yes |
| `PUT` | `/api/semantic/qa/policy` | `update_qa_policy` | semantic | [`semantic.py:1587`](../../backend/routers/semantic.py#L1587) | Yes |
| `POST` | `/api/semantic/qa/policy/reset` | `reset_qa_policy` | semantic | [`semantic.py:1597`](../../backend/routers/semantic.py#L1597) | Yes |
| `POST` | `/api/semantic/qa/publish-hold` | `manage_qa_publish_hold` | semantic | [`semantic.py:1729`](../../backend/routers/semantic.py#L1729) | Yes |
| `GET` | `/api/semantic/qa/summary` | `get_qa_summary` | semantic | [`semantic.py:1324`](../../backend/routers/semantic.py#L1324) | Yes |
| `POST` | `/api/semantic/search` | `semantic_search` | semantic | [`semantic.py:1279`](../../backend/routers/semantic.py#L1279) | Yes |
| `GET` | `/api/semantic/selection/pages` | `list_selection_grid_pages` | semantic | [`semantic.py:476`](../../backend/routers/semantic.py#L476) | Yes |
| `POST` | `/api/semantic/selection/preview` | `preview_selection` | semantic | [`semantic.py:465`](../../backend/routers/semantic.py#L465) | Yes |
| `GET` | `/api/semantic/stages` | `list_semantic_stages` | semantic | [`semantic.py:223`](../../backend/routers/semantic.py#L223) | Yes |
| `POST` | `/api/semantic/worker/release-gpu` | `release_semantic_warm_gpu` | semantic | [`semantic.py:1475`](../../backend/routers/semantic.py#L1475) | Yes |
| `POST` | `/api/semantic/worker/restart` | `restart_semantic_worker` | semantic | [`semantic.py:1464`](../../backend/routers/semantic.py#L1464) | Yes |
| `POST` | `/api/semantic/worker/start` | `start_semantic_worker` | semantic | [`semantic.py:1447`](../../backend/routers/semantic.py#L1447) | Yes |
| `GET` | `/api/semantic/worker/status` | `get_semantic_worker_status` | semantic | [`semantic.py:1438`](../../backend/routers/semantic.py#L1438) | Yes |
| `POST` | `/api/semantic/worker/stop` | `stop_semantic_worker` | semantic | [`semantic.py:1458`](../../backend/routers/semantic.py#L1458) | Yes |
| `GET` | `/api/stream-mode` | `read_stream_mode` | Stream Mode | [`stream_mode.py:36`](../../backend/routers/stream_mode.py#L36) | Yes |
| `PUT` | `/api/stream-mode` | `write_stream_mode` | Stream Mode | [`stream_mode.py:43`](../../backend/routers/stream_mode.py#L43) | Yes |
| `POST` | `/api/sync/abort-active` | `abort_active_syncs` | Sync Manager | [`sync_manager.py:212`](../../backend/routers/sync_manager.py#L212) | Yes |
| `POST` | `/api/sync/batch` | `sync_batch` | Sync Manager | [`sync_manager.py:203`](../../backend/routers/sync_manager.py#L203) | Yes |
| `GET` | `/api/sync/logs` | `get_logs` | Sync Manager | [`sync_manager.py:222`](../../backend/routers/sync_manager.py#L222) | Yes |
| `GET` | `/api/sync/pools` | `get_pools` | Sync Manager | [`sync_manager.py:106`](../../backend/routers/sync_manager.py#L106) | Yes |
| `POST` | `/api/sync/pools` | `create_pool` | Sync Manager | [`sync_manager.py:115`](../../backend/routers/sync_manager.py#L115) | Yes |
| `DELETE` | `/api/sync/pools/{pool_id}` | `delete_pool` | Sync Manager | [`sync_manager.py:158`](../../backend/routers/sync_manager.py#L158) | Yes |
| `GET` | `/api/sync/pools/{pool_id}` | `get_pool` | Sync Manager | [`sync_manager.py:126`](../../backend/routers/sync_manager.py#L126) | Yes |
| `PUT` | `/api/sync/pools/{pool_id}` | `update_pool` | Sync Manager | [`sync_manager.py:142`](../../backend/routers/sync_manager.py#L142) | Yes |
| `POST` | `/api/sync/pools/{pool_id}/execute` | `execute_pool` | Sync Manager | [`sync_manager.py:179`](../../backend/routers/sync_manager.py#L179) | Yes |
| `POST` | `/api/sync/pools/{pool_id}/preview` | `preview_pool` | Sync Manager | [`sync_manager.py:170`](../../backend/routers/sync_manager.py#L170) | Yes |
| `GET` | `/api/sync/runs` | `get_sync_runs` | Sync Manager | [`sync_manager.py:293`](../../backend/routers/sync_manager.py#L293) | Yes |
| `POST` | `/api/sync/runs` | `create_sync_run` | Sync Manager | [`sync_manager.py:240`](../../backend/routers/sync_manager.py#L240) | Yes |
| `PUT` | `/api/sync/runs/{run_id}` | `update_sync_run` | Sync Manager | [`sync_manager.py:265`](../../backend/routers/sync_manager.py#L265) | Yes |
| `GET` | `/api/sync/settings` | `get_system_settings` | Sync Manager | [`sync_manager.py:77`](../../backend/routers/sync_manager.py#L77) | Yes |
| `PUT` | `/api/sync/settings` | `update_system_settings` | Sync Manager | [`sync_manager.py:90`](../../backend/routers/sync_manager.py#L90) | Yes |
| `POST` | `/api/sync/single` | `sync_single` | Sync Manager | [`sync_manager.py:189`](../../backend/routers/sync_manager.py#L189) | Yes |
| `GET` | `/api/sync/stats` | `get_stats` | Sync Manager | [`sync_manager.py:231`](../../backend/routers/sync_manager.py#L231) | Yes |
| `GET` | `/api/system-logs` | `get_system_logs` | System Logs | [`system_logs.py:20`](../../backend/routers/system_logs.py#L20) | Yes |
| `GET` | `/api/system-logs/elk-status` | `get_elk_status` | System Logs | [`system_logs.py:56`](../../backend/routers/system_logs.py#L56) | Yes |
| `GET` | `/api/system-logs/stats` | `get_system_log_stats` | System Logs | [`system_logs.py:50`](../../backend/routers/system_logs.py#L50) | Yes |
| `GET` | `/api/tags` | `list_tags` | Tags | [`tags.py:16`](../../backend/routers/tags.py#L16) | Yes |
| `POST` | `/api/tags` | `create_custom_tag` | Tags | [`tags.py:45`](../../backend/routers/tags.py#L45) | Yes |
| `DELETE` | `/api/tags/{tag_id}` | `delete_custom_tag` | Tags | [`tags.py:76`](../../backend/routers/tags.py#L76) | Yes |
| `PUT` | `/api/tags/{tag_id}` | `update_tag` | Tags | [`tags.py:98`](../../backend/routers/tags.py#L98) | Yes |
| `POST` | `/api/tasks/ocr` | `enqueue_ocr_task` | Tasks | [`tasks.py:128`](../../backend/routers/tasks.py#L128) | No (Alias) |
| `GET` | `/api/tasks/{task_id}` | `get_task_status` | Tasks | [`tasks.py:110`](../../backend/routers/tasks.py#L110) | No (Alias) |
| `GET` | `/api/tierboards` | `list_tierboards` | Tierboards | [`tierboards.py:42`](../../backend/routers/tierboards.py#L42) | Yes |
| `POST` | `/api/tierboards` | `create_tierboard` | Tierboards | [`tierboards.py:48`](../../backend/routers/tierboards.py#L48) | Yes |
| `POST` | `/api/tierboards/pool-preview` | `preview_tierboard_pool` | Tierboards | [`tierboards.py:36`](../../backend/routers/tierboards.py#L36) | Yes |
| `DELETE` | `/api/tierboards/{board_id}` | `delete_tierboard` | Tierboards | [`tierboards.py:81`](../../backend/routers/tierboards.py#L81) | Yes |
| `GET` | `/api/tierboards/{board_id}` | `get_tierboard` | Tierboards | [`tierboards.py:57`](../../backend/routers/tierboards.py#L57) | Yes |
| `PUT` | `/api/tierboards/{board_id}` | `update_tierboard` | Tierboards | [`tierboards.py:66`](../../backend/routers/tierboards.py#L66) | Yes |
| `POST` | `/api/tierboards/{board_id}/auto-seed` | `auto_seed_tierboard` | Tierboards | [`tierboards.py:100`](../../backend/routers/tierboards.py#L100) | Yes |
| `POST` | `/api/tierboards/{board_id}/clone` | `clone_tierboard` | Tierboards | [`tierboards.py:91`](../../backend/routers/tierboards.py#L91) | Yes |
| `POST` | `/api/tierboards/{board_id}/import` | `import_tierboard_items` | Tierboards | [`tierboards.py:118`](../../backend/routers/tierboards.py#L118) | Yes |
| `POST` | `/api/tierboards/{board_id}/import-preview` | `preview_tierboard_import` | Tierboards | [`tierboards.py:109`](../../backend/routers/tierboards.py#L109) | Yes |
| `POST` | `/api/tierboards/{board_id}/sync` | `sync_tierboard` | Tierboards | [`tierboards.py:142`](../../backend/routers/tierboards.py#L142) | Yes |
| `POST` | `/api/tierboards/{board_id}/sync-preview` | `preview_tierboard_sync` | Tierboards | [`tierboards.py:131`](../../backend/routers/tierboards.py#L131) | Yes |
| `GET` | `/api/tierlists/manga/{manga_id}/cover-image` | `stream_cover_image` | Creator Tierlists | [`tierlists.py:49`](../../backend/routers/tierlists.py#L49) | Yes |
| `GET` | `/api/tierlists/manga/{manga_id}/cover-options` | `get_manga_cover_options` | Creator Tierlists | [`tierlists.py:37`](../../backend/routers/tierlists.py#L37) | Yes |
| `DELETE` | `/api/tierlists/{tierlist_id}` | `delete_tierlist` | Creator Tierlists | [`tierlists.py:225`](../../backend/routers/tierlists.py#L225) | Yes |
| `GET` | `/api/tierlists/{tierlist_id}` | `get_tierlist` | Creator Tierlists | [`tierlists.py:162`](../../backend/routers/tierlists.py#L162) | Yes |
| `PUT` | `/api/tierlists/{tierlist_id}` | `update_tierlist` | Creator Tierlists | [`tierlists.py:174`](../../backend/routers/tierlists.py#L174) | Yes |
| `POST` | `/api/tierlists/{tierlist_id}/auto-seed` | `auto_seed_tierlist` | Creator Tierlists | [`tierlists.py:213`](../../backend/routers/tierlists.py#L213) | Yes |
| `POST` | `/api/tierlists/{tierlist_id}/clone` | `clone_tierlist` | Creator Tierlists | [`tierlists.py:195`](../../backend/routers/tierlists.py#L195) | Yes |
| `POST` | `/api/translation/assets/cleanup` | `preview_or_run_cleanup` | Translation Studio | [`translation.py:240`](../../backend/routers/translation.py#L240) | Yes |
| `GET` | `/api/translation/assets/resolve-url` | `resolve_asset_url` | Translation Studio | [`translation.py:260`](../../backend/routers/translation.py#L260) | Yes |
| `POST` | `/api/translation/assets/upload-demo` | `upload_demo_asset` | Translation Studio | [`translation.py:246`](../../backend/routers/translation.py#L246) | Yes |
| `GET` | `/api/translation/assets/usage` | `get_storage_usage` | Translation Studio | [`translation.py:234`](../../backend/routers/translation.py#L234) | Yes |
| `GET` | `/api/translation/bindings/{chapter_id}` | `get_chapter_bindings` | Translation Studio | [`translation.py:270`](../../backend/routers/translation.py#L270) | Yes |
| `GET` | `/api/translation/capabilities` | `get_capabilities` | Translation Studio | [`translation.py:51`](../../backend/routers/translation.py#L51) | Yes |
| `GET` | `/api/translation/export/{chapter_id}` | `export_chapter_translation` | Translation Studio | [`translation.py:406`](../../backend/routers/translation.py#L406) | Yes |
| `GET` | `/api/translation/fonts` | `list_fonts` | Translation Studio | [`translation.py:193`](../../backend/routers/translation.py#L193) | Yes |
| `POST` | `/api/translation/fonts` | `upload_font` | Translation Studio | [`translation.py:199`](../../backend/routers/translation.py#L199) | Yes |
| `POST` | `/api/translation/fonts/import-local` | `import_local_fonts` | Translation Studio | [`translation.py:218`](../../backend/routers/translation.py#L218) | Yes |
| `GET` | `/api/translation/jobs` | `list_jobs` | Translation Studio | [`translation.py:63`](../../backend/routers/translation.py#L63) | Yes |
| `POST` | `/api/translation/jobs` | `create_translation_job` | Translation Studio | [`translation.py:57`](../../backend/routers/translation.py#L57) | Yes |
| `GET` | `/api/translation/jobs/{job_id}` | `get_job_status` | Translation Studio | [`translation.py:76`](../../backend/routers/translation.py#L76) | Yes |
| `POST` | `/api/translation/jobs/{job_id}/cancel` | `cancel_translation_job` | Translation Studio | [`translation.py:91`](../../backend/routers/translation.py#L91) | Yes |
| `GET` | `/api/translation/jobs/{job_id}/pages` | `get_job_pages` | Translation Studio | [`translation.py:85`](../../backend/routers/translation.py#L85) | Yes |
| `POST` | `/api/translation/jobs/{job_id}/retry` | `retry_translation_job` | Translation Studio | [`translation.py:97`](../../backend/routers/translation.py#L97) | Yes |
| `GET` | `/api/translation/profiles` | `list_profiles` | Translation Studio | [`translation.py:106`](../../backend/routers/translation.py#L106) | Yes |
| `POST` | `/api/translation/profiles` | `create_profile` | Translation Studio | [`translation.py:116`](../../backend/routers/translation.py#L116) | Yes |
| `GET` | `/api/translation/profiles/{profile_id}` | `get_profile` | Translation Studio | [`translation.py:122`](../../backend/routers/translation.py#L122) | Yes |
| `PUT` | `/api/translation/profiles/{profile_id}` | `update_profile` | Translation Studio | [`translation.py:131`](../../backend/routers/translation.py#L131) | Yes |
| `GET` | `/api/translation/profiles/{profile_id}/diff` | `diff_profile_revisions` | Translation Studio | [`translation.py:156`](../../backend/routers/translation.py#L156) | Yes |
| `GET` | `/api/translation/profiles/{profile_id}/export` | `export_profile` | Translation Studio | [`translation.py:169`](../../backend/routers/translation.py#L169) | Yes |
| `GET` | `/api/translation/profiles/{profile_id}/revisions` | `get_profile_revisions` | Translation Studio | [`translation.py:150`](../../backend/routers/translation.py#L150) | Yes |
| `GET` | `/api/translation/providers` | `list_providers` | Translation Studio | [`translation.py:184`](../../backend/routers/translation.py#L184) | Yes |
| `GET` | `/api/translation/results/{result_id}` | `get_translation_result` | Translation Studio | [`translation.py:323`](../../backend/routers/translation.py#L323) | Yes |
| `POST` | `/api/translation/results/{result_id}/publish` | `publish_result` | Translation Studio | [`translation.py:385`](../../backend/routers/translation.py#L385) | Yes |
| `POST` | `/api/translation/results/{result_id}/regions` | `update_result_regions` | Translation Studio | [`translation.py:343`](../../backend/routers/translation.py#L343) | Yes |
| `POST` | `/api/translation/results/{result_id}/rerender` | `rerender_result` | Translation Studio | [`translation.py:362`](../../backend/routers/translation.py#L362) | Yes |
| `GET` | `/health` | `health_check` | - | [`main.py:211`](../../backend/main.py#L211) | Yes |
| `POST` | `/tasks/ocr` | `enqueue_ocr_task` | Tasks | [`tasks.py:128`](../../backend/routers/tasks.py#L128) | Yes |
| `GET` | `/tasks/{task_id}` | `get_task_status` | Tasks | [`tasks.py:110`](../../backend/routers/tasks.py#L110) | Yes |
