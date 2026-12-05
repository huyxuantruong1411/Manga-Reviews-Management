"""AST & runtime privacy-gate guardrails enforcing `generate_with_gate` (`AF-17`)."""

from __future__ import annotations

import ast
import unittest
from pathlib import Path
from unittest.mock import patch

from backend.services.semantic.config import SemanticSettings
from backend.services.semantic.vlm.base import VlmBackend, VlmRequest
from backend.services.semantic.vlm.fake_backend import FakeVlmBackend
from backend.services.semantic.vlm.gemini_backend import GeminiVlmBackend
from backend.services.semantic.vlm.ollama_backend import OllamaVlmBackend
from backend.services.semantic.vlm.openai_compat_backend import OpenAICompatVlmBackend
from backend.services.semantic.vlm.privacy import VlmPrivacyError

_SEMANTIC_SVC_DIR = Path(__file__).resolve().parents[3] / "services" / "semantic"


class VlmPrivacyGateAstGuardTests(unittest.IsolatedAsyncioTestCase):
    def test_vlm_backends_hide_generate_structured_as_protected(self) -> None:
        for cls in (VlmBackend, FakeVlmBackend, GeminiVlmBackend, OllamaVlmBackend, OpenAICompatVlmBackend):
            self.assertFalse(hasattr(cls, "generate_structured"), f"{cls.__name__} must not expose generate_structured")
            self.assertTrue(
                callable(getattr(cls, "_generate_structured", None)),
                f"{cls.__name__} must define protected _generate_structured",
            )

    def test_ast_no_direct_generate_structured_calls_outside_vlm_base(self) -> None:
        violations: list[str] = []
        base_file = (_SEMANTIC_SVC_DIR / "vlm" / "base.py").resolve()

        for py_file in sorted(_SEMANTIC_SVC_DIR.rglob("*.py")):
            if py_file.resolve() == base_file:
                continue
            tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
            for node in ast.walk(tree):
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                    if node.func.attr in {"generate_structured", "_generate_structured"}:
                        rel = py_file.relative_to(_SEMANTIC_SVC_DIR)
                        violations.append(f"{rel}:{node.lineno} calls .{node.func.attr}(...)")

        self.assertEqual(violations, [], f"Direct VLM generation bypasses generate_with_gate: {violations}")

    async def test_external_backend_gate_blocks_without_opt_in_and_zero_http_calls(self) -> None:
        gemini = GeminiVlmBackend(api_key="fake-key")
        req = VlmRequest(page_uid="p-guard-1", som_image_bytes=b"img", prompt="hi", json_schema={})
        sem = SemanticSettings(enabled=True, vlm_backend="gemini", vlm_allow_external_upload=False)

        with patch("httpx.AsyncClient") as client_cls:
            with self.assertRaises(VlmPrivacyError):
                await gemini.generate_with_gate(
                    req=req,
                    db=None,
                    sem_settings=sem,
                    job_options={"allow_external_upload": False},
                    job_id="j-guard",
                )
            client_cls.assert_not_called()
