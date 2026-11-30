"""Integration tests for backend `SubprocessStageRunner` <-> `services/semantic-runtime` (SF-202)."""

from __future__ import annotations

import unittest
from pathlib import Path

from PIL import Image

from backend.services.semantic.stages.base import ExecutionUnit


class SubprocessStageAdapterTests(unittest.IsolatedAsyncioTestCase):
    async def test_subprocess_stage_roundtrip_missing_model_and_cancellation(self) -> None:
        import tempfile

        from backend.services.semantic.stages.subprocess_stage import (
            MissingRuntimeModelError,
            SubprocessStageRunner,
        )

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            img_path = tmp_path / "page.png"
            Image.new("RGB", (80, 120), color=(240, 240, 240)).save(img_path)

            # 1. Echo test round-trip over real stdin/stdout JSONL subprocess
            runner = SubprocessStageRunner(stage_key="test.echo", stage_version="1.0.0")
            unit = ExecutionUnit(
                unit_id="u-sub-1",
                page_uid="u-sub-1",
                image_path=str(img_path),
                inputs={"hello": "world"},
            )
            results = []
            async for item in runner.run([unit], {"config": {"_test_echo": True}}):
                results.append(item)
            self.assertEqual(len(results), 1)
            self.assertEqual(results[0].mode, "fake")
            self.assertEqual(results[0].payload["echo"]["hello"], "world")
            self.assertEqual(results[0].payload["image_shape"], [120, 80, 3])

            # 2. Missing model directory -> raises MissingRuntimeModelError (exit code 3)
            runner_missing = SubprocessStageRunner(
                stage_key="vis.siglip2",
                stage_version="1.0.0",
                models=[
                    {"model_key": "siglip2_so400m_naflex", "dir": str(tmp_path / "missing"), "weights_sha256": "a" * 64}
                ],
            )
            with self.assertRaises(MissingRuntimeModelError):
                async for _ in runner_missing.run([unit], {"config": {}}):
                    pass
