"""Golden Set builder (Stratified + Cluster + Unseen-Author holdout) & L1-L3 label manager (`07D §8`, `SF-407`)."""

from __future__ import annotations

import hashlib
import json
import random
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any, Literal
from uuid import uuid4

from backend.services.semantic.evaluation.metrics import compute_cohens_kappa
from backend.services.semantic.evaluation.sampling import cochran_sample_size, neyman_allocation
from backend.services.semantic.evaluation.splits import normalize_label_split
from backend.services.semantic.store.artifact_store import get_collection


class GoldenService:
    """Manages L1-L3 Golden Set splits (`Unseen-Author`) and double-annotation reliability."""

    def __init__(self, *, db: Any) -> None:
        self.db = db

    async def build_golden_set(
        self,
        *,
        target_n: int | None = None,
        unseen_author_ratio: float = 0.25,
        seed: int = 42,
        persist: bool = True,
    ) -> dict[str, Any]:
        """Build stratified + manga-clustered + Unseen-Author golden split from eligible pages."""
        curation = get_collection(self.db, "sf_page_curation")
        mangas_col = get_collection(self.db, "mangas")
        splits_col = get_collection(self.db, "sf_golden_splits")

        pages = await curation.find({"effective_eligible": True}).to_list(50000) if curation is not None else []
        mangas = await mangas_col.find({}).to_list(10000) if mangas_col is not None else []
        manga_meta = {str(m.get("_id")): m for m in mangas}

        total_pop = len(pages)
        effective_n = (
            target_n if target_n is not None else min(total_pop, cochran_sample_size(population=max(1, total_pop)))
        )
        effective_n = min(total_pop, max(0, effective_n))

        rng = random.Random(seed)
        # Cluster by author for strict Unseen-Author split
        by_author: dict[str, list[str]] = defaultdict(list)
        for p in pages:
            mid = str(p.get("manga_id") or "")
            author = str((manga_meta.get(mid) or {}).get("author") or mid or "unknown")
            if mid not in by_author[author]:
                by_author[author].append(mid)

        authors = sorted(by_author.keys())
        rng.shuffle(authors)
        n_unseen_auth = max(1, int(round(len(authors) * unseen_author_ratio))) if len(authors) > 1 else 0
        unseen_authors = sorted(authors[:n_unseen_auth])
        unseen_mangas = sorted({mid for a in unseen_authors for mid in by_author[a]})
        train_mangas = sorted({str(p.get("manga_id") or "") for p in pages} - set(unseen_mangas))

        # Stratified Neyman selection across `stratum`
        by_stratum: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for p in pages:
            stratum = str(p.get("stratum") or "default")
            by_stratum[stratum].append(p)

        strata_keys = sorted(by_stratum.keys())
        sizes = [len(by_stratum[sk]) for sk in strata_keys]
        allocs = neyman_allocation(total_n=effective_n, strata_sizes=sizes, strata_stds=[1.0 for _ in strata_keys])

        selected: list[dict[str, Any]] = []
        for sk, cnt in zip(strata_keys, allocs, strict=True):
            pool = list(by_stratum[sk])
            rng.shuffle(pool)
            for row in pool[:cnt]:
                mid = str(row.get("manga_id") or "")
                selected.append(
                    {
                        "page_uid": str(row.get("page_uid") or ""),
                        "manga_id": mid,
                        "chapter_id": str(row.get("chapter_id") or ""),
                        "stratum": sk,
                        "split": "unseen_author" if mid in unseen_mangas else "dev_cal",
                    }
                )

        now = datetime.now(timezone.utc)
        split_doc = {
            "split_id": f"gold-{uuid4().hex[:10]}",
            "population_size": total_pop,
            "target_n": effective_n,
            "selected_pages": selected,
            "unseen_authors": unseen_authors,
            "unseen_manga_ids": unseen_mangas,
            "train_manga_ids": train_mangas,
            "seed": seed,
            "created_at": now,
        }
        if splits_col is not None and persist:
            await splits_col.insert_one(dict(split_doc))
        split_doc["persisted"] = bool(persist and splits_col is not None)
        split_doc["created_at"] = now.isoformat()
        return split_doc

    async def add_label(
        self,
        *,
        page_uid: str,
        manga_id: str = "",
        label_level: Literal["L1", "L2", "L3"] = "L2",
        stage_key: str = "cur.fusion",
        annotator: str = "annotator-1",
        split: Literal["calibration", "evaluation"] = "evaluation",
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        split_norm = normalize_label_split(split, default="evaluation")
        col = get_collection(self.db, "sf_golden_labels")
        now = datetime.now(timezone.utc)
        doc = {
            "label_id": f"gl-{uuid4().hex[:10]}",
            "page_uid": page_uid,
            "manga_id": manga_id,
            "label_level": label_level,
            "stage_key": stage_key,
            "annotator": annotator,
            "split": split_norm,
            "payload": dict(payload or {}),
            "canonical_hash": hashlib.sha256(
                json.dumps(payload or {}, sort_keys=True, ensure_ascii=False).encode("utf-8")
            ).hexdigest()[:16],
            "created_at": now,
        }
        if col is not None:
            await col.insert_one(dict(doc))
        doc["created_at"] = now.isoformat()
        return doc

    async def get_summary(self) -> dict[str, Any]:
        labels_col = get_collection(self.db, "sf_golden_labels")
        splits_col = get_collection(self.db, "sf_golden_splits")

        labels = await labels_col.find({}).to_list(20000) if labels_col is not None else []
        by_level: dict[str, int] = {"L1": 0, "L2": 0, "L3": 0}
        by_page: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
        for lbl in labels:
            lvl = str(lbl.get("label_level") or "L2")
            by_level[lvl] = by_level.get(lvl, 0) + 1
            by_page[(str(lbl.get("page_uid") or ""), lvl)].append(lbl)

        # Compute test-retest agreement on doubly-annotated (page_uid, level) items
        retest_a: list[str] = []
        retest_b: list[str] = []
        for items in by_page.values():
            if len(items) >= 2:
                retest_a.append(str(items[0].get("canonical_hash") or ""))
                retest_b.append(str(items[1].get("canonical_hash") or ""))
        retest_kappa = compute_cohens_kappa(retest_a, retest_b) if retest_a else None

        splits = await splits_col.find({}).sort("created_at", -1).limit(5).to_list(5) if splits_col is not None else []
        latest_split = None
        if splits:
            s = dict(splits[0])
            s.pop("_id", None)
            if isinstance(s.get("created_at"), datetime):
                s["created_at"] = s["created_at"].isoformat()
            latest_split = s

        return {
            "total_labels": len(labels),
            "by_level": by_level,
            "double_annotated_pairs": len(retest_a),
            "test_retest_kappa": retest_kappa,
            "latest_split": latest_split,
        }

    async def list_labels(
        self,
        *,
        page_uid: str | None = None,
        label_level: str | None = None,
        limit: int = 200,
    ) -> list[dict[str, Any]]:
        """List stored golden labels ordered newest-first."""
        col = get_collection(self.db, "sf_golden_labels")
        if col is None:
            return []
        filt: dict[str, Any] = {}
        if page_uid:
            filt["page_uid"] = page_uid
        if label_level:
            filt["label_level"] = label_level
        docs = await col.find(filt).sort("created_at", -1).limit(limit).to_list(limit)
        out: list[dict[str, Any]] = []
        for d in docs:
            row = dict(d)
            row.pop("_id", None)
            if isinstance(row.get("created_at"), datetime):
                row["created_at"] = row["created_at"].isoformat()
            out.append(row)
        return out
