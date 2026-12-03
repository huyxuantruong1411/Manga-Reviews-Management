"""RED->GREEN unit tests for SF-500 `SequenceExecutor` & context policies (`selected_only`/`window`/`chapter`)."""

from __future__ import annotations

import hashlib
import unittest

from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.stages.base import ExecutionUnit, Readiness, UnitResult, register_stage
from backend.services.semantic.store.artifact_store import ArtifactStore
from backend.services.semantic.store.feature_store import FeatureStore
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService
from backend.tests.fixtures.semantic.synthetic_pages import make_page


def _sha256(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


class TestSequenceExecutor(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        from backend.services.semantic.stages import ensure_builtin_stages_registered
        from backend.services.semantic.stages.base import _STAGE_RUNNERS

        ensure_builtin_stages_registered()
        self._saved = dict(_STAGE_RUNNERS)

    async def asyncTearDown(self) -> None:
        from backend.services.semantic.stages.base import _STAGE_RUNNERS

        _STAGE_RUNNERS.clear()
        _STAGE_RUNNERS.update(self._saved)

    async def test_context_policies_chapter_window_selected_only_and_idempotent_resume(self) -> None:
        from backend.services.semantic.orchestrator.sequence_executor import SequenceExecutor

        @register_stage("seq.test_echo")
        class _EchoSeqStage:
            stage_key = "seq.test_echo"
            version = "1.0.0"

            async def readiness(self, ctx):
                return Readiness(status="ready", mode="heuristic")

            async def run(self, units, ctx):
                for u in units:
                    pages_meta = u.context.get("sequence_pages") or []
                    yield UnitResult(
                        unit_id=u.unit_id,
                        mode="heuristic",
                        payload={"page_uids": [p["page_uid"] for p in pages_meta], "count": len(pages_meta)},
                    )

            def validate(self, result):
                return []

        db = InMemoryAsyncDB()
        minio = InMemoryMinioService()
        _, png, _ = make_page("story_5panel", seed=3)
        await db["mangas"].insert_one({"_id": "m-seq", "title": "Seq Manga", "original_language": "ja"})

        pages = []
        for pno in range(1, 7):
            uid = f"p-seq-{pno}"
            raw = png + f":{pno}".encode()
            sha = _sha256(raw)
            minio.put_object_bytes(f"m-seq/c-seq/{pno}.png", raw)
            pages.append({"page_uid": uid, "page_number": pno, "object_key": f"m-seq/c-seq/{pno}.png", "sha256": sha})
            # Page 4 is EXCLUDED_BLUR -> window over selected=[2, 6] should skip excluded context pages cleanly!
            status = "EXCLUDED_BLUR" if pno == 4 else "ELIGIBLE"
            await db["sf_page_curation"].insert_one(
                {
                    "page_uid": uid,
                    "manga_id": "m-seq",
                    "chapter_id": "c-seq",
                    "page_number": pno,
                    "content_sha256": sha,
                    "status": status,
                    "effective_status": status,
                    "effective_eligible": status == "ELIGIBLE",
                    "eligibility_source": "computed",
                    "is_stale": False,
                }
            )
        await db["chapters"].insert_one({"_id": "c-seq", "manga_id": "m-seq", "chapter_number": 1, "pages": pages})

        fstore = FeatureStore(db=db, artifact_store=ArtifactStore(db=db, minio_svc=minio))
        seq_exec = SequenceExecutor(db=db, feature_store=fstore, sem_settings=SemanticSettings())

        # 1. `window` policy with W=1 around page 3 -> [2, 3, 5] (4 is excluded so skipped -> context_complete=False!)
        r_win = await seq_exec.run_sequence_stage(
            stage_key="seq.test_echo",
            manga_id="m-seq",
            chapter_id="c-seq",
            selected_page_uids=["p-seq-3"],
            context_policy="window",
            context_window=1,
            config={},
        )
        self.assertEqual(r_win["sequence_pages"], ["p-seq-2", "p-seq-3", "p-seq-5"])
        self.assertNotIn("p-seq-4", r_win["sequence_pages"])
        self.assertFalse(r_win["context_complete"])
        self.assertFalse(r_win["reused"])

        # 2. `chapter` policy -> all 5 eligible pages in natural order [1, 2, 3, 5, 6]
        r_chap = await seq_exec.run_sequence_stage(
            stage_key="seq.test_echo",
            manga_id="m-seq",
            chapter_id="c-seq",
            selected_page_uids=["p-seq-3"],
            context_policy="chapter",
            config={},
        )
        self.assertEqual(r_chap["sequence_pages"], ["p-seq-1", "p-seq-2", "p-seq-3", "p-seq-5", "p-seq-6"])
        head = await db["sf_feature_heads"].find_one(
            {"subject_type": "sequence", "subject_id": "c-seq", "stage_key": "seq.test_echo"}
        )
        self.assertIsNotNone(head)

        # 3. Idempotent resume on identical inputs reuses committed feature without recompute!
        r_resume = await seq_exec.run_sequence_stage(
            stage_key="seq.test_echo",
            manga_id="m-seq",
            chapter_id="c-seq",
            selected_page_uids=["p-seq-3"],
            context_policy="chapter",
            config={},
        )
        self.assertTrue(r_resume["reused"])
        self.assertEqual(r_resume["idempotency_key"], r_chap["idempotency_key"])
        _ = ExecutionUnit
