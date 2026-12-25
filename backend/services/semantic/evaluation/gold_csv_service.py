"""Gold CSV import and export scoring service (`sf_labels` + `sf_eval_runs`, `NX-03`)."""

from __future__ import annotations

import csv
import hashlib
import io
from datetime import datetime, timezone
from typing import Any, Literal
from uuid import uuid4

from backend.services.semantic.evaluation.splits import normalize_label_split
from backend.services.semantic.export.dq_report import parse_jsonl_records
from backend.services.semantic.export.record_assembler import PageRecordAndExportService
from backend.services.semantic.store.artifact_store import get_collection
from scripts.semantic.score_gold import score_gold_datasets

GoldLabelType = Literal["gold_panels", "gold_text", "gold_emotion", "gold_speaker"]

VALID_GOLD_LABEL_TYPES: tuple[GoldLabelType, ...] = (
    "gold_panels",
    "gold_text",
    "gold_emotion",
    "gold_speaker",
)

_REQUIRED_KEY_COLS: dict[GoldLabelType, tuple[str, ...]] = {
    "gold_panels": ("page_uid",),
    "gold_text": ("page_uid", "text_id"),
    "gold_emotion": ("page_uid", "entity_id"),
    "gold_speaker": ("page_uid", "text_id"),
}

_GOLD_COL_PREFIX: dict[GoldLabelType, str] = {
    "gold_panels": "gold_panels",
    "gold_text": "gold_text",
    "gold_emotion": "gold_emotion",
    "gold_speaker": "gold_speaker",
}


def _find_col(fieldnames: list[str], prefix: str) -> str | None:
    if prefix in fieldnames:
        return prefix
    for name in fieldnames:
        if name.startswith(prefix):
            return name
    return None


def _clean_doc(doc: dict[str, Any]) -> dict[str, Any]:
    out = dict(doc)
    out.pop("_id", None)
    for k, v in list(out.items()):
        if isinstance(v, datetime):
            out[k] = v.isoformat()
    return out


class GoldCsvService:
    """Imports human-annotated CSV gold labels into `sf_labels` and persists scoring runs to `sf_eval_runs`."""

    def __init__(self, *, db: Any, minio: Any = None, sem_settings: Any = None) -> None:
        self.db = db
        self.minio = minio
        self.sem_settings = sem_settings

    async def import_csv(
        self,
        *,
        label_type: GoldLabelType,
        csv_text: str,
        split: Literal["calibration", "evaluation"] = "evaluation",
        annotator: str = "user",
    ) -> dict[str, Any]:
        if label_type not in VALID_GOLD_LABEL_TYPES:
            raise ValueError(f"Unsupported label_type '{label_type}'")
        split_norm = normalize_label_split(split, default="evaluation")

        cleaned_csv = csv_text.lstrip("\ufeff")
        reader = csv.DictReader(io.StringIO(cleaned_csv))
        fieldnames = [str(f).strip() for f in (reader.fieldnames or []) if f]
        if not fieldnames:
            raise ValueError("Tệp CSV không có dòng tiêu đề (header).")

        for req_col in _REQUIRED_KEY_COLS[label_type]:
            if req_col not in fieldnames:
                raise ValueError(f"Thiếu cột bắt buộc '{req_col}' cho {label_type}.")

        gold_col = _find_col(fieldnames, _GOLD_COL_PREFIX[label_type])
        if gold_col is None:
            raise ValueError(f"Thiếu cột nhãn bắt đầu bằng '{_GOLD_COL_PREFIX[label_type]}' cho {label_type}.")

        labels_col = get_collection(self.db, "sf_labels")
        if labels_col is None:
            raise RuntimeError("sf_labels collection unavailable")

        now = datetime.now(timezone.utc)
        imported = 0
        updated = 0
        skipped_empty = 0

        for raw_row in reader:
            row = {str(k).strip(): (str(v).strip() if v is not None else "") for k, v in raw_row.items() if k}
            page_uid = row.get("page_uid", "")
            gold_val = row.get(gold_col, "")
            if not page_uid or not gold_val:
                skipped_empty += 1
                continue

            if label_type == "gold_panels":
                if not gold_val.isdigit():
                    raise ValueError(f"Giá trị gold_panels không hợp lệ cho trang {page_uid}: '{gold_val}'")
                item_key = "page"
                payload: dict[str, Any] = {
                    "page_number": row.get("page_number", ""),
                    "predicted_panels": row.get("predicted_panels", ""),
                    "gold_panels": gold_val,
                    "notes": row.get("notes", ""),
                }
            elif label_type == "gold_text":
                item_key = row.get("text_id", "")
                if not item_key:
                    skipped_empty += 1
                    continue
                payload = {
                    "page_number": row.get("page_number", ""),
                    "text_id": item_key,
                    "bbox_norm": row.get("bbox_norm", ""),
                    "predicted_text": row.get("predicted_text", ""),
                    "gold_text": gold_val,
                    "gold_is_not_text": row.get("gold_is_not_text(1)") or row.get("gold_is_not_text") or "",
                }
            elif label_type == "gold_emotion":
                item_key = row.get("entity_id", "")
                if not item_key:
                    skipped_empty += 1
                    continue
                payload = {
                    "page_number": row.get("page_number", ""),
                    "entity_id": item_key,
                    "bbox_norm": row.get("bbox_norm", ""),
                    "predicted_top_class": row.get("predicted_top_class", ""),
                    "gold_emotion": gold_val.lower(),
                }
            else:
                item_key = row.get("text_id", "")
                if not item_key:
                    skipped_empty += 1
                    continue
                payload = {
                    "page_number": row.get("page_number", ""),
                    "text_id": item_key,
                    "predicted_top1": row.get("predicted_top1", ""),
                    "candidates_top3": row.get("candidates_top3", ""),
                    "gold_speaker": gold_val,
                }

            digest = hashlib.sha256(f"{label_type}|{split_norm}|{page_uid}|{item_key}".encode("utf-8")).hexdigest()[:12]
            label_id = f"gold-{label_type}-{digest}"
            existing = await labels_col.find_one({"label_id": label_id})
            doc = {
                "label_id": label_id,
                "label_type": label_type,
                "split": split_norm,
                "page_uid": page_uid,
                "item_key": item_key,
                "payload": payload,
                "annotator": annotator.strip() or "user",
                "at": now,
            }
            if existing is not None:
                await labels_col.update_one({"label_id": label_id}, {"$set": doc})
                updated += 1
            else:
                await labels_col.insert_one(doc)
                imported += 1

        total_for_type = await labels_col.count_documents({"label_type": label_type, "split": split_norm})
        return {
            "label_type": label_type,
            "split": split_norm,
            "imported": imported,
            "updated": updated,
            "skipped_empty": skipped_empty,
            "total_for_type": int(total_for_type),
        }

    async def score_export(
        self,
        *,
        export_id: str,
        split: Literal["calibration", "evaluation"] = "evaluation",
        records: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        split_norm = normalize_label_split(split, default="evaluation")
        exports_col = get_collection(self.db, "sf_exports")
        labels_col = get_collection(self.db, "sf_labels")
        eval_col = get_collection(self.db, "sf_eval_runs")

        manga_id: str | None = None
        if records is None:
            svc = PageRecordAndExportService(db=self.db, minio=self.minio, sem_settings=self.sem_settings)
            raw_bytes, _, _ = await svc.download_export_file(export_id, "records.jsonl")
            records = parse_jsonl_records(raw_bytes)
        if exports_col is not None:
            exp_doc = await exports_col.find_one({"export_id": export_id})
            if isinstance(exp_doc, dict):
                m_ids = (exp_doc.get("source") or {}).get("manga_ids") or []
                if isinstance(m_ids, list) and m_ids:
                    manga_id = str(m_ids[0])
                elif (exp_doc.get("source") or {}).get("manga_id"):
                    manga_id = str(exp_doc["source"]["manga_id"])

        gold_tables: dict[str, list[dict[str, Any]]] = {lt: [] for lt in VALID_GOLD_LABEL_TYPES}
        if labels_col is not None:
            docs = await labels_col.find(
                {"label_type": {"$in": list(VALID_GOLD_LABEL_TYPES)}, "split": split_norm}
            ).to_list(50000)
            for d in docs:
                lt = str(d.get("label_type") or "")
                if lt in gold_tables:
                    row = dict(d.get("payload") or {})
                    row["page_uid"] = str(d.get("page_uid") or "")
                    gold_tables[lt].append(row)

        sample_counts = {lt: len(rows) for lt, rows in gold_tables.items()}
        metrics = score_gold_datasets(records or [], gold_tables)
        now = datetime.now(timezone.utc)
        run_doc: dict[str, Any] = {
            "eval_id": f"eval-{uuid4().hex[:10]}",
            "export_id": export_id,
            "manga_id": manga_id,
            "split": split_norm,
            "sample_counts": sample_counts,
            "metrics": metrics,
            "created_at": now,
        }
        if eval_col is not None:
            await eval_col.insert_one(dict(run_doc))
        return _clean_doc(run_doc)

    async def list_eval_runs(self, *, export_id: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        eval_col = get_collection(self.db, "sf_eval_runs")
        if eval_col is None:
            return []
        filt: dict[str, Any] = {"export_id": export_id} if export_id else {}
        docs = await eval_col.find(filt).sort("created_at", -1).limit(limit).to_list(limit)
        return [_clean_doc(d) for d in docs]
