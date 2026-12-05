"""AF-01 / AF-02 — Hồi quy cho FeatureStore (đặt vào backend/tests/semantic/integration/).

Các test này PHẢI ĐỎ trên commit hiện tại (126a133) và XANH sau khi sửa AF-01/AF-02
(xem 02_FIX_PLAN_AGENT.md). Không được sửa test cho xanh; sửa code.
"""

from __future__ import annotations

import unittest

from pymongo.errors import DuplicateKeyError


async def _make_store():
    from backend.services.semantic.store.artifact_store import ArtifactStore
    from backend.services.semantic.store.feature_store import FeatureStore
    from backend.services.semantic.store.vector_store import InMemoryVectorStore
    from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB, InMemoryMinioService

    db = InMemoryAsyncDB()
    await db.sf_features.create_index(
        [("subject_digest", 1), ("stage_key", 1), ("idempotency_key", 1)], unique=True
    )
    await db.sf_feature_heads.create_index(
        [("subject_type", 1), ("subject_id", 1), ("stage_key", 1)], unique=True
    )
    store = FeatureStore(
        db=db,
        artifact_store=ArtifactStore(db=db, minio_svc=InMemoryMinioService()),
        vector_store=InMemoryVectorStore(),
    )
    return db, store


def _kwargs(idem: str = "K1", digest: str = "a" * 64):
    from backend.services.semantic.stages.base import UnitResult

    return dict(
        unit_type="page",
        subject_id="p1",
        subject_digest=digest,
        page_uid="p1",
        manga_id="m",
        chapter_id="c",
        stage_key="vis.tone_motion",
        stage_version="1.0.0",
        idempotency_key=idem,
        result=UnitResult(payload={"x": 1}, mode="exact", quality={"confidence": 0.9, "warnings": [], "flags": []}),
    )


class FeatureStoreRetryAndFenceTests(unittest.IsolatedAsyncioTestCase):
    async def test_retry_after_stale_fence_rejection_succeeds(self):
        """AF-01a: chủ chunk cũ mất lease -> bản ghi 'rejected'; chủ mới thử lại CÙNG khóa phải thành công."""
        from backend.services.semantic.store.feature_store import StaleFenceError

        _, store = await _make_store()
        with self.assertRaises(StaleFenceError):
            await store.commit_feature(**_kwargs(), fence_check=lambda: False)
        try:
            out = await store.commit_feature(**_kwargs(), fence_check=lambda: True)
        except DuplicateKeyError:
            self.fail("retry bởi chủ mới bị DuplicateKeyError (bản 'rejected' chặn vĩnh viễn)")
        self.assertEqual(out["publish_state"], "published")

    async def test_retry_after_crash_leaving_staged_doc_succeeds(self):
        """AF-01b: crash sau bước 3 (staged còn sót); lần thử lại cùng khóa không được chết chờ GC 60 phút."""
        db, store = await _make_store()
        await db.sf_features.insert_one(
            {
                "unit_type": "page",
                "subject_digest": "b" * 64,
                "stage_key": "vis.tone_motion",
                "idempotency_key": "K2",
                "publish_state": "staged",
            }
        )
        try:
            out = await store.commit_feature(**_kwargs(idem="K2", digest="b" * 64))
        except DuplicateKeyError:
            self.fail("retry sau crash bị DuplicateKeyError (staged sót chặn đến khi GC)")
        self.assertEqual(out["publish_state"], "published")
        # head phải trỏ vào đúng 1 bản ghi hiện hành, không nhân đôi
        self.assertEqual(await db.sf_features.count_documents({"idempotency_key": "K2"}), 1)

    async def test_fence_check_is_evaluated_at_flip_time_and_may_be_async(self):
        """AF-02: fence_check phải được GỌI/await đúng lúc ngay trước lật head (không phải boolean chụp sẵn)."""
        from backend.services.semantic.store.feature_store import StaleFenceError

        _, store = await _make_store()
        calls = {"n": 0}

        async def fence() -> bool:
            calls["n"] += 1
            return False  # lease đã mất đúng lúc lật head

        with self.assertRaises(StaleFenceError):
            await store.commit_feature(**_kwargs(idem="K3"), fence_check=fence)
        self.assertGreaterEqual(calls["n"], 1)


if __name__ == "__main__":
    unittest.main()
