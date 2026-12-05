"""RED->GREEN unit tests for SF-400 VLM backends & 2-layer external upload privacy gate."""

from __future__ import annotations

import os
import unittest
from unittest.mock import patch

import httpx

from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


class TestVlmBackendAndPrivacy(unittest.IsolatedAsyncioTestCase):
    async def test_privacy_gate_blocks_external_without_two_layer_opt_in_and_zero_http_calls(self) -> None:
        from backend.services.semantic.config import SemanticSettings
        from backend.services.semantic.vlm.base import VlmRequest
        from backend.services.semantic.vlm.gemini_backend import GeminiVlmBackend
        from backend.services.semantic.vlm.privacy import (
            VlmPrivacyError,
            assert_vlm_call_allowed,
        )

        db = InMemoryAsyncDB()
        req = VlmRequest(
            page_uid="p-priv-1",
            som_image_bytes=b"\xff\xd8\xff\xe0fake-jpeg",
            prompt="Describe panels",
            json_schema={"type": "object", "properties": {"claims": {"type": "array"}}},
        )

        # Layer 1 False, Layer 2 False -> blocked
        sem_off = SemanticSettings(vlm_backend="gemini", vlm_allow_external_upload=False)
        with self.assertRaises(VlmPrivacyError) as ctx1:
            await assert_vlm_call_allowed(
                db=db,
                sem_settings=sem_off,
                backend_name="gemini",
                is_external=True,
                job_options={"external_upload_confirmed": True},
                pages_count=1,
            )
        self.assertEqual(ctx1.exception.code, "EXTERNAL_VLM_DISABLED")

        # Layer 1 True, Layer 2 missing -> blocked
        sem_on = SemanticSettings(vlm_backend="gemini", vlm_allow_external_upload=True, vlm_max_pages_per_job=5)
        with self.assertRaises(VlmPrivacyError) as ctx2:
            await assert_vlm_call_allowed(
                db=db,
                sem_settings=sem_on,
                backend_name="gemini",
                is_external=True,
                job_options={},
                pages_count=1,
            )
        self.assertEqual(ctx2.exception.code, "EXTERNAL_UPLOAD_CONFIRMATION_REQUIRED")

        # Page cap exceeded -> blocked
        with self.assertRaises(VlmPrivacyError) as ctx3:
            await assert_vlm_call_allowed(
                db=db,
                sem_settings=sem_on,
                backend_name="gemini",
                is_external=True,
                job_options={"external_upload_confirmed": True},
                pages_count=6,
            )
        self.assertEqual(ctx3.exception.code, "VLM_MAX_PAGES_EXCEEDED")

        # Spy on httpx.AsyncClient.post to guarantee ZERO outbound calls when blocked
        calls: list[str] = []

        async def _spy_post(*args, **kwargs):
            calls.append(str(args))
            raise AssertionError("httpx.AsyncClient.post MUST NOT be called when privacy gate blocks")

        backend = GeminiVlmBackend(api_key="dummy-key", model="gemini-2.5-flash")
        with patch.object(httpx.AsyncClient, "post", side_effect=_spy_post):
            with self.assertRaises(VlmPrivacyError):
                await backend.generate_with_gate(
                    req=req,
                    db=db,
                    sem_settings=sem_off,
                    job_options={"external_upload_confirmed": False},
                    job_id="job-1",
                    pages_count=1,
                )
        self.assertEqual(calls, [])

    async def test_two_layer_opt_in_allows_external_and_writes_audit_log(self) -> None:
        from backend.services.semantic.config import SemanticSettings
        from backend.services.semantic.vlm.base import VlmRequest
        from backend.services.semantic.vlm.gemini_backend import GeminiVlmBackend

        db = InMemoryAsyncDB()
        sem_on = SemanticSettings(vlm_backend="gemini", vlm_allow_external_upload=True, vlm_max_pages_per_job=10)
        req = VlmRequest(
            page_uid="p-priv-2",
            som_image_bytes=b"jpeg-bytes-123",
            prompt="Analyze manga page",
            json_schema={"type": "object", "properties": {"claims": {"type": "array"}}},
        )

        captured_urls: list[str] = []

        class _MockResp:
            status_code = 200

            def json(self) -> dict:
                return {
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {
                                        "text": '{"claims": [{"subject": "C1", "predicate": "holding", "object": "book", "confidence": 0.88}]}'
                                    }
                                ]
                            }
                        }
                    ]
                }

        async def _fake_post(self_client, url, **kwargs):
            captured_urls.append(str(url))
            return _MockResp()

        backend = GeminiVlmBackend(api_key="test-key-secret", model="gemini-2.5-flash")
        with patch.object(httpx.AsyncClient, "post", new=_fake_post):
            resp = await backend.generate_with_gate(
                req=req,
                db=db,
                sem_settings=sem_on,
                job_options={"external_upload_confirmed": True},
                job_id="job-audit-1",
                pages_count=2,
            )

        self.assertEqual(len(captured_urls), 1)
        self.assertEqual(resp.backend, "gemini")
        self.assertIsNotNone(resp.parsed_json)
        self.assertEqual(resp.parsed_json["claims"][0]["object"], "book")

        logs = await db["audit_logs"].find({"action": "external_vlm_upload"}).to_list(10)
        self.assertEqual(len(logs), 1)
        log = logs[0]
        self.assertEqual(log["entity_id"], "p-priv-2")
        self.assertEqual(log["details"]["job_id"], "job-audit-1")
        self.assertEqual(log["details"]["backend"], "gemini")
        self.assertNotIn("test-key-secret", str(log))

    async def test_local_ollama_allowed_without_external_opt_in_and_fake_rejected_in_prod(self) -> None:
        from backend.services.semantic.config import SemanticSettings
        from backend.services.semantic.vlm import create_vlm_backend
        from backend.services.semantic.vlm.base import VlmRequest
        from backend.services.semantic.vlm.fake_backend import FakeVlmBackend
        from backend.services.semantic.vlm.ollama_backend import OllamaVlmBackend
        from backend.services.semantic.vlm.openai_compat_backend import OpenAICompatVlmBackend
        from backend.services.semantic.vlm.privacy import VlmPrivacyError, assert_vlm_call_allowed

        db = InMemoryAsyncDB()
        sem_local = SemanticSettings(vlm_backend="ollama", vlm_allow_external_upload=False)
        # Local loopback endpoints do not require external upload opt-in
        await assert_vlm_call_allowed(
            db=db,
            sem_settings=sem_local,
            backend_name="ollama",
            is_external=False,
            job_options={},
            pages_count=1,
        )

        # Remote OpenAI-compatible URL IS treated as external
        remote_oai = OpenAICompatVlmBackend(base_url="https://api.example.com/v1", model="qwen2.5-vl")
        self.assertTrue(remote_oai.is_external)
        local_oai = OpenAICompatVlmBackend(base_url="http://127.0.0.1:8001/v1", model="qwen2.5-vl")
        self.assertFalse(local_oai.is_external)

        ollama = OllamaVlmBackend()
        self.assertFalse(ollama.is_external)

        # FakeVlmBackend cannot run when ENVIRONMENT=production
        fake = FakeVlmBackend()
        req = VlmRequest(page_uid="p1", som_image_bytes=b"abc", prompt="p", json_schema={})
        with patch.dict(os.environ, {"ENVIRONMENT": "production"}):
            with self.assertRaises(VlmPrivacyError) as ctx:
                await fake.generate_with_gate(
                    req=req,
                    db=None,
                    sem_settings=SemanticSettings(enabled=True, vlm_backend="ollama"),
                    job_options={},
                    job_id="job-prod-guard",
                )
            self.assertEqual(ctx.exception.code, "FAKE_BACKEND_FORBIDDEN_IN_PRODUCTION")

        # create_vlm_backend returns None when off
        self.assertIsNone(create_vlm_backend(SemanticSettings(vlm_backend="off")))
