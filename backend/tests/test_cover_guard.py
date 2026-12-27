"""Leak tests for the stream-mode choke point. No database, MinIO or FastAPI needed."""

import asyncio
import json

import pytest

from backend.services.cover_guard import (
    SAFE_PATH,
    CoverFacts,
    CoverGuard,
    CoverGuardMiddleware,
    StreamRules,
    classify,
    decide_level,
    decode_ref,
    encode_ref,
)

MINIO = "http://localhost:9000/manga-library"
SIG = "?X-Amz-Signature=deadbeef"
PORN = f"{MINIO}/covers/aaa.jpg{SIG}"
SAFE = f"{MINIO}/covers/bbb.jpg{SIG}"
UNRATED = f"{MINIO}/covers/ccc.jpg{SIG}"
VOLUME = f"{MINIO}/cover-arts/dex-1/cov-1.jpg{SIG}"
PAGE = f"{MINIO}/chapters/aaa/ch1/001.jpg{SIG}"
DEX = "https://uploads.mangadex.org/covers/dex-9/file.jpg"

FACTS = {
    ("k", "covers/aaa.jpg"): CoverFacts("pornographic"),
    ("k", "covers/bbb.jpg"): CoverFacts("safe"),
    ("k", "covers/ccc.jpg"): CoverFacts(None),
    ("k", "cover-arts/dex-1/cov-1.jpg"): CoverFacts("erotica"),
}


def _guard(enabled=True, facts_error=False):
    async def rules():
        return StreamRules(enabled=enabled)

    async def facts(refs):
        if facts_error:
            raise RuntimeError("db down")
        return {r: FACTS[r] for r in refs if r in FACTS}

    return CoverGuard(get_rules=rules, get_facts=facts, storage_netlocs=["localhost:9000"], bucket="manga-library")


def _run(guard, chunks, content_type="application/json", path="/api/manga/", request_body=None):
    """Drive the middleware with a fake ASGI app; return (status, headers, body, body_seen_by_app)."""
    seen = {}

    async def app(scope, receive, send):
        if request_body is not None:
            seen["body"] = (await receive())["body"]
        headers = [(b"content-type", content_type.encode())]
        if len(chunks) == 1:
            headers.append((b"content-length", str(len(chunks[0])).encode()))
        await send({"type": "http.response.start", "status": 200, "headers": headers})
        for i, chunk in enumerate(chunks):
            await send({"type": "http.response.body", "body": chunk, "more_body": i < len(chunks) - 1})

    sent = []

    async def send(message):
        sent.append(message)

    async def receive():
        return {"type": "http.request", "body": request_body or b"", "more_body": False}

    scope = {
        "type": "http",
        "path": path,
        "method": "POST" if request_body is not None else "GET",
        "headers": [(b"content-type", b"application/json")] if request_body is not None else [],
    }
    asyncio.run(CoverGuardMiddleware(app, guard=guard)(scope, receive, send))
    status = next(m["status"] for m in sent if m["type"] == "http.response.start")
    headers = dict(next(m["headers"] for m in sent if m["type"] == "http.response.start"))
    body = b"".join(m.get("body", b"") for m in sent if m["type"] == "http.response.body")
    return status, headers, body, seen.get("body")


def _json(payload, **kw):
    status, headers, body, _ = _run(_guard(**kw), [json.dumps(payload).encode()])
    assert int(headers[b"content-length"]) == len(body)
    return status, json.loads(body)


def test_disabled_is_byte_identical():
    raw = json.dumps({"cover_url": PORN}).encode()
    assert _run(_guard(enabled=False), [raw])[2] == raw


def test_sensitive_and_unknown_are_rewritten_safe_is_not():
    _, out = _json({"items": [{"cover_url": PORN}, {"cover_url": SAFE}, {"cover_url": UNRATED}]})
    porn, safe, unrated = out["items"]
    assert porn["cover_url"].startswith(SAFE_PATH) and porn["cover_censored"] is True
    assert "level=3" in porn["cover_url"]
    assert safe == {"cover_url": SAFE}
    assert unrated["cover_url"].startswith(SAFE_PATH)


def test_no_signature_survives_for_sensitive_covers():
    payload = {
        "tiers": [{"items": [{"cover_url": PORN, "default_cover_url": PORN, "content_rating": "pornographic"}]}],
        "covers": [{"cover_url": VOLUME, "source_url": DEX}],
        "cover_urls": [VOLUME],
        "pool": {"primary_cover": {"url": PORN}},
        "manga_cover_url": PORN,
    }
    _, out = _json(payload)
    text = json.dumps(out)
    assert "X-Amz-Signature" not in text and "uploads.mangadex.org" not in text


def test_chapter_pages_are_not_touched():
    _, out = _json({"pages": [{"url": PAGE}]})
    assert out["pages"][0]["url"] == PAGE


def test_external_result_uses_sibling_rating():
    _, out = _json({"results": [{"cover_url": DEX, "content_rating": "safe"}]})
    assert out["results"][0]["cover_url"] == DEX
    _, out = _json({"results": [{"cover_url": DEX, "content_rating": "erotica"}]})
    assert out["results"][0]["cover_url"].startswith(SAFE_PATH)
    _, out = _json({"results": [{"cover_url": DEX}]})
    assert out["results"][0]["cover_url"].startswith(SAFE_PATH)


def test_safe_parent_does_not_vouch_for_nested_items():
    payload = {"content_rating": "safe", "cover_url": SAFE, "recommendations": [{"cover_url": DEX}]}
    _, out = _json(payload)
    assert out["cover_url"] == SAFE
    assert out["recommendations"][0]["cover_url"].startswith(SAFE_PATH)


def test_unknown_host_in_cover_field_is_censored():
    _, out = _json({"cover_url": "https://cdn.example.test/x.jpg", "content_rating": "pornographic"})
    ref = out["cover_url"].split("ref=")[1].split("&")[0]
    assert decode_ref(ref)[0] == "x"


def test_multi_chunk_json():
    raw = json.dumps({"cover_url": PORN}).encode()
    body = _run(_guard(), [raw[:20], raw[20:]])[2]
    assert b"X-Amz-Signature" not in body


def test_server_sent_events_split_across_chunks():
    event = f"data: {json.dumps({'step': 'done', 'manga': {'cover_url': PORN}})}\n\n".encode()
    body = _run(_guard(), [event[:40], event[40:]], content_type="text/event-stream")[2]
    assert b"X-Amz-Signature" not in body and SAFE_PATH.encode() in body


def test_lookup_failure_fails_closed():
    status, out = _json({"cover_url": PORN}, facts_error=True)
    assert status == 500
    assert "X-Amz-Signature" not in json.dumps(out)


def test_safe_url_echoed_by_client_is_restored():
    echoed = f"{SAFE_PATH}?ref={encode_ref(('u', DEX))}&level=3&style=cutout"
    raw = json.dumps({"fallback_details": {"cover_url": echoed}}).encode()
    seen = _run(_guard(), [b"{}"], request_body=raw)[3]
    assert seen is not None
    assert json.loads(seen)["fallback_details"]["cover_url"] == DEX


@pytest.mark.parametrize(
    "ref",
    [("k", "chapters/a/b.jpg"), ("k", "covers/../secret"), ("u", "https://evil.test/covers/a.jpg")],
)
def test_reference_whitelist(ref):
    with pytest.raises(ValueError):
        decode_ref(encode_ref(ref))


def test_non_cover_urls_are_ignored():
    assert classify("url", "https://example.test/a", ["localhost:9000"], "manga-library") is None


def test_level_policy():
    rules = StreamRules(enabled=True, tag_ids=frozenset({"t1"}))
    assert decide_level(rules, "safe", None) == 0
    assert decide_level(rules, None, None) == 3
    assert decide_level(rules, "safe", CoverFacts("safe", tag_ids=("t1",))) == 3
    assert decide_level(rules, "safe", CoverFacts("pornographic")) == 3  # strictest wins
    assert decide_level(rules, "safe", CoverFacts("safe", floor_level=2)) == 2
    assert decide_level(rules, "pornographic", CoverFacts("pornographic", override_level=0)) == 0


def test_health_check_does_not_depend_on_rules_storage():
    async def broken_rules():
        raise RuntimeError("db down")

    guard = _guard()
    guard.get_rules = broken_rules
    status, _, body, _ = _run(guard, [b'{"status":"degraded"}'], path="/health")
    assert status == 200 and b"degraded" in body


@pytest.mark.parametrize("enabled", [True, False])
def test_conditional_headers_are_dropped_only_in_stream_mode(enabled):
    seen = {}

    async def app(scope, receive, send):
        seen["names"] = [k for k, _ in scope["headers"]]
        await send({"type": "http.response.start", "status": 204, "headers": []})
        await send({"type": "http.response.body", "body": b""})

    async def send(message):
        pass

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    scope = {"type": "http", "path": "/api/manga/", "method": "GET", "headers": [(b"if-none-match", b'"x"')]}
    asyncio.run(CoverGuardMiddleware(app, guard=_guard(enabled=enabled))(scope, receive, send))
    assert (b"if-none-match" in seen["names"]) is not enabled


def test_strength_policy_zero_passes_through_and_custom_strength_rewrites():
    from backend.services.cover_guard import decide_strength

    rules = StreamRules(
        enabled=True,
        strengths={"suggestive": 0, "erotica": 0, "pornographic": 25, "unknown": 40},
        tag_ids=frozenset({"t1"}),
        tag_strength=0,
    )
    assert decide_strength(rules, "safe", None) == 0
    assert decide_strength(rules, "erotica", None) == 0
    assert decide_strength(rules, "pornographic", None) == 25
    assert decide_strength(rules, None, None) == 40
    assert decide_strength(rules, "erotica", CoverFacts("erotica", tag_ids=("t1",))) == 0

    tagged_rules = StreamRules(
        enabled=True,
        strengths={"suggestive": 0, "erotica": 0, "pornographic": 25, "unknown": 40},
        tag_ids=frozenset({"t1"}),
        tag_strength=40,
    )
    assert decide_strength(tagged_rules, "erotica", CoverFacts("erotica", tag_ids=("t1",))) == 40

    async def custom_rules():
        return rules

    async def custom_facts(refs):
        return {
            ("k", "covers/aaa.jpg"): CoverFacts("pornographic"),
            ("k", "covers/bbb.jpg"): CoverFacts("erotica"),
        }

    guard = CoverGuard(
        get_rules=custom_rules,
        get_facts=custom_facts,
        storage_netlocs=["localhost:9000"],
        bucket="manga-library",
    )
    _, _, body, _ = _run(
        guard,
        [json.dumps({"items": [{"cover_url": PORN}, {"cover_url": SAFE}]}).encode()],
    )
    items = json.loads(body)["items"]
    assert items[0]["cover_url"].startswith(SAFE_PATH)
    assert "strength=25" in items[0]["cover_url"]
    assert items[0]["cover_censored"] is True
    assert items[1] == {"cover_url": SAFE}
