# ADR — Semantic API Secret Storage (`BF-03`)

## Decision (Option A: Env-Only Secrets, Masked Metadata in MongoDB)

API keys used by Semantic Lab (`GEMINI_API_KEY`, `SEMANTIC_VLM_OPENAI_API_KEY`) MUST NEVER be persisted in plaintext inside MongoDB or BSON backups:

1. **Write Path (`SemanticConfigService.update_settings`)**:
   - Secret fields are written atomically to `backend/.env` (when `persist_to_env=True`) and applied in-process to `app_settings`.
   - MongoDB `settings._id = "semantic_config"` stores only non-secret fields in `values`, masked status hints (`has_secret`, `••••XXXX`) in `secret_meta`, and runs `$unset: {"secrets": ""}`.
   - Audit logs record only `secret_keys_touched` (field names, never values).

2. **Worker Synchronization (`sync_semantic_settings_from_db`)**:
   - Reads non-secret configuration from MongoDB `settings` and reads allowlisted secret keys strictly from `backend/.env` (fallback `os.environ`).

3. **Backup & Legacy Scrubbing**:
   - `scripts/backup_metadata.py` strips `settings.secrets` before encoding BSON archives and records `excluded_secret_fields: ["settings.secrets"]` in `manifest.json`.
   - `backend/database/migrations/m_20261214_semantic_scrub_secrets.py` removes any pre-existing `settings.secrets` from upgraded databases.
