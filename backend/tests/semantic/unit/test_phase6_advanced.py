"""RED->GREEN tests for Phase 6 hardening items: SF-605, SF-606, SF-607, SF-608, SF-610."""

from __future__ import annotations

import json
import math
import tempfile
import unittest
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq

from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService


class TestPhase6Advanced(unittest.IsolatedAsyncioTestCase):
    async def test_sf605_linear_heads_min_label_gate_and_training(self) -> None:
        from scripts.semantic.train_linear_heads import train_linear_head

        # Fewer than 300 human labels must block cleanly
        blocked = train_linear_head(
            embeddings=[[1.0, 0.0]] * 50,
            labels=["eye_level"] * 50,
            head_name="shot_angle",
            min_human_labels=300,
        )
        self.assertEqual(blocked["status"], "blocked")
        self.assertEqual(blocked["code"], "INSUFFICIENT_HUMAN_LABELS")

        # >= 300 linearly separable labeled samples should train cleanly
        rng = np.random.default_rng(42)
        embs: list[list[float]] = []
        lbls: list[str] = []
        classes = ["eye_level", "high", "low"]
        centers = np.array([[2.5, 0.0, 0.0], [0.0, 2.5, 0.0], [0.0, 0.0, 2.5]], dtype=np.float32)
        for idx in range(330):
            c = idx % 3
            vec = centers[c] + rng.normal(0.0, 0.15, size=3).astype(np.float32)
            embs.append([float(x) for x in vec])
            lbls.append(classes[c])

        trained = train_linear_head(
            embeddings=embs,
            labels=lbls,
            head_name="shot_angle",
            min_human_labels=300,
        )
        self.assertEqual(trained["status"], "trained")
        self.assertGreaterEqual(trained["heldout_accuracy"], 0.90)
        self.assertEqual(len(trained["classes"]), 3)

    async def test_sf606_pca_whitening_and_sq8_quantization(self) -> None:
        from backend.services.semantic.store.compression import (
            apply_pca_whiten,
            fit_pca_whiten,
            sq8_dequantize,
            sq8_quantize,
        )

        rng = np.random.default_rng(7)
        base = rng.normal(size=(120, 64)).astype(np.float32)
        # Rank-structured low-dim signal in top 16 dims
        proj = rng.normal(size=(120, 16)).astype(np.float32) @ rng.normal(size=(16, 64)).astype(np.float32)
        data = (proj + 0.02 * base).astype(np.float32)
        norms = np.linalg.norm(data, axis=1, keepdims=True)
        data = data / np.maximum(norms, 1e-8)

        model = fit_pca_whiten(data, out_dim=32)
        reduced = apply_pca_whiten(data, model)
        self.assertEqual(reduced.shape, (120, 32))

        q_bytes, scale, offset = sq8_quantize(reduced)
        self.assertEqual(q_bytes.dtype, np.uint8)
        reconstructed = sq8_dequantize(q_bytes, scale=scale, offset=offset)

        # Pairwise cosine retention on random query pairs >= 0.92
        cos_orig = float(np.dot(reduced[0], reduced[1]))
        n0 = float(np.linalg.norm(reconstructed[0]))
        n1 = float(np.linalg.norm(reconstructed[1]))
        cos_q = float(np.dot(reconstructed[0], reconstructed[1]) / max(1e-8, n0 * n1))
        self.assertLess(abs(cos_orig - cos_q), 0.08)

    async def test_sf607_lure_active_testing_unbiased_estimator(self) -> None:
        from backend.services.semantic.evaluation.active_testing import lure_risk_estimate

        # Population N=5 where acquisition weights match varying probabilities
        est = lure_risk_estimate(
            population_size=5,
            acquired_indices=[0, 1, 2],
            acquisition_probs=[0.6, 0.5, 0.4],
            observed_losses=[0.0, 1.0, 0.0],
        )
        self.assertIn("risk_estimate", est)
        self.assertTrue(0.0 <= est["risk_estimate"] <= 1.0)
        self.assertEqual(est["acquired_count"], 3)
        self.assertGreater(est["effective_sample_size"], 1.0)

    async def test_sf608_openlineage_jsonl_export(self) -> None:
        from backend.services.semantic.export.openlineage import build_openlineage_events, write_openlineage_jsonl

        events = build_openlineage_events(
            job_id="job-ol-1",
            job_name="curate_and_bundle",
            input_datasets=["mongodb://manga/pages", "minio://manga-pages/p1.png"],
            output_datasets=["mongodb://manga/sf_features"],
            model_provenance=[{"model_key": "paddleocr", "weights_sha256": "abc123", "license_class": "permissive"}],
        )
        self.assertEqual([e["eventType"] for e in events], ["START", "COMPLETE"])
        facet = events[1]["run"]["facets"]["semanticFeatureProvenance"]
        self.assertEqual(facet["models"][0]["model_key"], "paddleocr")

        with tempfile.TemporaryDirectory() as tmp:
            out_path = Path(tmp) / "lineage.jsonl"
            write_openlineage_jsonl(out_path, events)
            lines = [json.loads(ln) for ln in out_path.read_text(encoding="utf-8").splitlines() if ln.strip()]
            self.assertEqual(len(lines), 2)

    async def test_sf610_parquet_export_and_checksum(self) -> None:
        from backend.services.semantic.export.record_assembler import PageRecordAndExportService

        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        await db.mangas.insert_one({"_id": "m1", "title": "Parquet Test"})
        await db.chapters.insert_one(
            {
                "_id": "c1",
                "manga_id": "m1",
                "chapter_number": "1",
                "pages": [
                    {"page_uid": "pg-pq-1", "page_number": 1, "object_key": "pages/c1/1.png", "sha256": "a" * 64}
                ],
            }
        )
        minio.put_object_bytes("pages/c1/1.png", b"PNG", "image/png")
        await db.sf_page_sets.insert_one({"set_id": "set-pq", "name": "pq", "spec": {}})
        await db.sf_page_set_items.insert_one({"set_id": "set-pq", "page_uid": "pg-pq-1", "order": 0})

        svc = PageRecordAndExportService(db, minio)
        exp = await svc.create_export(set_id="set-pq", export_format="parquet")
        self.assertEqual(exp["format"], "parquet")
        pq_file = next(f for f in exp["files"] if f["name"] == "records.parquet")
        self.assertTrue(pq_file["sha256"])

        raw_bytes, ctype, fname = await svc.download_export_file(exp["export_id"], "records.parquet")
        self.assertEqual(fname, "records.parquet")
        self.assertIn("parquet", ctype)
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "records.parquet"
            p.write_bytes(raw_bytes)
            tbl = pq.read_table(p)
            self.assertEqual(tbl.num_rows, 1)
            self.assertIn("page_uid", tbl.column_names)
            self.assertEqual(tbl.column("page_uid").to_pylist(), ["pg-pq-1"])
            _ = math.isfinite(1.0)
