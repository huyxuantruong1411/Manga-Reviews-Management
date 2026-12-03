import logging
from datetime import datetime
from typing import Any, Dict, List

from bson import ObjectId

from backend.core.redis import delete_cache, delete_cache_pattern
from backend.database.connection import get_db
from backend.services.content_deletion_service import source_object_is_shared
from backend.services.manga_service import serialize_doc
from backend.services.mangadex_service import mangadex_service
from backend.services.minio_service import minio_service

logger = logging.getLogger(__name__)


def _select_latest_cover_key(synced_covers: List[Dict[str, Any]]) -> str | None:
    """Pick the highest-volume synced cover key as fallback when MangaDex details lack cover_id."""
    if not synced_covers:
        return None

    def _sort_key(item: Dict[str, Any]) -> tuple[int, float, str]:
        vol = item.get("volume")
        vol_rank = 0
        vol_num = -1.0
        if vol is not None and str(vol).strip() != "":
            try:
                vol_num = float(str(vol).strip())
                vol_rank = 1
            except ValueError:
                pass
        ts = str(item.get("updated_at") or item.get("created_at") or "")
        return (vol_rank, vol_num, ts)

    best = max(synced_covers, key=_sort_key)
    return best.get("minio_key")


class CoverArtService:
    async def sync_covers_for_manga(self, manga_id: str) -> Dict[str, Any]:
        """
        Sync all cover arts for a manga from MangaDex.
        Downloads the files, uploads them to MinIO, and saves metadata in MongoDB.
        """
        db = get_db()
        if not ObjectId.is_valid(manga_id):
            raise ValueError(f"Invalid manga ID format: {manga_id}")

        manga = await db.mangas.find_one({"_id": ObjectId(manga_id)})
        if not manga:
            raise ValueError(f"Manga with ID {manga_id} not found")

        mangadex_id = manga.get("mangadex_id")
        if not mangadex_id:
            logger.warning(f"Manga {manga_id} does not have a MangaDex ID. Skipping cover sync.")
            return {"covers_synced": 0, "covers_failed": 0, "errors": ["No MangaDex ID"]}

        # Retrieve cover art resolution settings (defaulting to original)
        settings_doc = await db.settings.find_one({"key": "system_settings"})
        resolution = "original"
        if settings_doc and "value" in settings_doc:
            resolution = settings_doc["value"].get("cover_resolution", "original")

        logger.info(f"Syncing cover arts for manga '{manga.get('title')}' ({manga_id}) with resolution: {resolution}")

        try:
            covers_metadata = await mangadex_service.get_manga_covers(mangadex_id)
        except Exception as e:
            logger.error(f"Error fetching covers from MangaDex for {mangadex_id}: {e}")
            return {"covers_synced": 0, "covers_failed": 0, "errors": [str(e)]}

        synced_count = 0
        failed_count = 0
        errors = []
        synced_covers: List[Dict[str, Any]] = []
        synced_keys: set[str] = set()

        for cover in covers_metadata:
            try:
                file_name = cover["file_name"]
                cover_id = cover["mangadex_cover_id"]

                # Determine source URL according to resolution setting
                if resolution == "512":
                    source_url = f"https://uploads.mangadex.org/covers/{mangadex_id}/{file_name}.512.jpg"
                elif resolution == "256":
                    source_url = f"https://uploads.mangadex.org/covers/{mangadex_id}/{file_name}.256.jpg"
                else:
                    source_url = f"https://uploads.mangadex.org/covers/{mangadex_id}/{file_name}"

                minio_key = f"cover-arts/{mangadex_id}/{cover_id}.jpg"

                # Download image
                image_bytes = await mangadex_service.download_image_bytes(source_url)

                # If chosen resolution is not found, fallback to original as a safety measure
                if not image_bytes and resolution in ["512", "256"]:
                    logger.warning(f"Failed to fetch {resolution} cover. Falling back to original resolution.")
                    source_url = f"https://uploads.mangadex.org/covers/{mangadex_id}/{file_name}"
                    image_bytes = await mangadex_service.download_image_bytes(source_url)

                if not image_bytes:
                    raise ValueError(f"Failed to download image bytes from {source_url}")

                # Upload to MinIO
                minio_service.upload_cover(minio_key, image_bytes)

                # Save cover art document in MongoDB
                created_dt = None
                if cover.get("created_at"):
                    try:
                        created_dt = datetime.fromisoformat(cover["created_at"].replace("Z", "+00:00"))
                    except Exception:
                        created_dt = datetime.utcnow()
                else:
                    created_dt = datetime.utcnow()

                updated_dt = None
                if cover.get("updated_at"):
                    try:
                        updated_dt = datetime.fromisoformat(cover["updated_at"].replace("Z", "+00:00"))
                    except Exception:
                        updated_dt = datetime.utcnow()
                else:
                    updated_dt = datetime.utcnow()

                cover_doc = {
                    "manga_id": manga_id,
                    "mangadex_manga_id": mangadex_id,
                    "mangadex_cover_id": cover_id,
                    "volume": cover["volume"],
                    "description": cover["description"],
                    "locale": cover["locale"],
                    "file_name": file_name,
                    "minio_key": minio_key,
                    "source_url": source_url,
                    "version": cover["version"],
                    "created_at": created_dt,
                    "updated_at": updated_dt,
                    "synced_at": datetime.utcnow(),
                }

                await db.cover_arts.update_one(
                    {"manga_id": manga_id, "mangadex_cover_id": cover_id}, {"$set": cover_doc}, upsert=True
                )
                synced_keys.add(minio_key)
                synced_covers.append(cover_doc)
                synced_count += 1
            except Exception as e:
                logger.error(f"Failed to sync cover {cover.get('mangadex_cover_id')} for manga {manga_id}: {e}")
                failed_count += 1
                errors.append(f"Cover {cover.get('mangadex_cover_id')}: {str(e)}")

        # Keep primary manga cover synced to MangaDex's latest primary cover art unless locked
        locks = manga.get("metadata_locks") or {}
        cover_locked = bool(locks.get("minio_cover_key", False) or locks.get("cover_url", False))
        current_cover_key = manga.get("minio_cover_key")
        primary_cover_updated = False

        if not cover_locked:
            primary_cover_key = None
            try:
                details = await mangadex_service.get_manga_details(mangadex_id)
            except Exception as detail_err:
                logger.warning(f"Failed fetching MangaDex details during cover sync for {manga_id}: {detail_err}")
                details = None

            if details and details.get("cover_id"):
                candidate_key = f"cover-arts/{mangadex_id}/{details['cover_id']}.jpg"
                if candidate_key in synced_keys or minio_service.object_exists(candidate_key):
                    primary_cover_key = candidate_key
                elif details.get("cover_url"):
                    fallback_bytes = await mangadex_service.download_cover_with_fallback(details["cover_url"])
                    if fallback_bytes:
                        minio_service.upload_cover(candidate_key, fallback_bytes)
                        primary_cover_key = candidate_key

            if not primary_cover_key and synced_covers:
                primary_cover_key = _select_latest_cover_key(synced_covers)

            if primary_cover_key and primary_cover_key != current_cover_key:
                await db.mangas.update_one(
                    {"_id": ObjectId(manga_id)},
                    {"$set": {"minio_cover_key": primary_cover_key, "updated_at": datetime.utcnow()}},
                )
                await delete_cache(f"manga:detail:{manga_id}")
                await delete_cache_pattern("analytics:*")
                current_cover_key = primary_cover_key
                primary_cover_updated = True

        return {
            "covers_synced": synced_count,
            "covers_failed": failed_count,
            "errors": errors,
            "primary_cover_updated": primary_cover_updated,
            "minio_cover_key": current_cover_key,
            "cover_url": minio_service.get_presigned_url(current_cover_key) if current_cover_key else None,
        }

    async def get_covers_for_manga(self, manga_id: str) -> List[Dict[str, Any]]:
        """
        Retrieve all synced covers for a manga, generating presigned URLs for each.
        """
        db = get_db()
        cursor = db.cover_arts.find({"manga_id": manga_id})
        covers = []
        async for doc in cursor:
            if doc.get("minio_key"):
                doc["cover_url"] = minio_service.get_presigned_url(doc["minio_key"])
            covers.append(serialize_doc(doc))

        # Sort covers by volume number (using float-compatible sorting if possible)
        def get_volume_sort_key(c):
            vol = c.get("volume")
            if not vol:
                return 999999.0
            try:
                return float(vol)
            except ValueError:
                return 999998.0

        covers.sort(key=get_volume_sort_key)
        return covers

    async def delete_covers_for_manga(self, manga_id: str) -> bool:
        """
        Deletes all cover art files in MinIO (unless shared as a primary/pool cover)
        and metadata documents in MongoDB.
        """
        db = get_db()
        cursor = db.cover_arts.find({"manga_id": manga_id})
        docs = [doc async for doc in cursor]
        await db.cover_arts.delete_many({"manga_id": manga_id})
        for doc in docs:
            key = doc.get("minio_key")
            if key and not await source_object_is_shared(db, key):
                minio_service.delete_cover(key)
        return True


cover_art_service = CoverArtService()
