"""Server-side choke point: while stream mode is on, no original URL of a sensitive cover leaves the API.

Pure ASGI middleware plus the policy it enforces. It has no FastAPI or database
imports; rules and manga facts are injected, so everything is unit-testable.

Fail-closed rules:
  * unknown content rating  -> treated as sensitive (configurable level)
  * unrecognised URL in a cover field -> censored (placeholder)
  * any error while rewriting -> HTTP 500, never the original body
"""

from __future__ import annotations

import base64
import json
import logging
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Iterable, Optional
from urllib.parse import parse_qs, unquote, urlsplit

logger = logging.getLogger(__name__)

SAFE_PATH = "/api/covers/safe"
COVER_PREFIXES = ("covers/", "cover-arts/")
COVER_FIELDS = frozenset({"cover_url", "default_cover_url", "manga_cover_url", "coverUrl"})
MANGADEX_HOST = "uploads.mangadex.org"
SKIP_PATHS = (SAFE_PATH, "/api/stream-mode", "/health")  # none of these carries a cover URL
RATINGS = ("suggestive", "erotica", "pornographic", "unknown")
LEVEL_TO_STRENGTH: dict[int, int] = {0: 0, 1: 55, 2: 80, 3: 95, 4: 100}


def strength_to_level(strength: int) -> int:
    if strength <= 0:
        return 0
    if strength <= 65:
        return 1
    if strength <= 85:
        return 2
    if strength <= 99:
        return 3
    return 4


@dataclass(frozen=True)
class StreamRules:
    enabled: bool = False
    # 0 = show original, 1..3 = coarser grids, 4 = palette bands only
    levels: dict[str, int] = field(
        default_factory=lambda: {"suggestive": 0, "erotica": 2, "pornographic": 3, "unknown": 3}
    )
    tag_ids: frozenset[str] = frozenset()
    tag_groups: frozenset[str] = frozenset()
    tag_level: int = 3
    style: str = "cutout"
    mute_skin: bool = False
    strengths: Optional[dict[str, int]] = None
    tag_strength: Optional[int] = None


@dataclass(frozen=True)
class CoverFacts:
    """What the database knows about the manga behind a cover reference."""

    content_rating: Optional[str] = None
    tag_ids: tuple[str, ...] = ()
    tag_groups: tuple[str, ...] = ()
    floor_level: int = 0  # minimum level from an image classifier (optional phase)
    override_level: Optional[int] = None  # explicit per-cover choice by the user


Ref = tuple[str, str]  # ("k", object_key) | ("u", mangadex_url) | ("x", other_url)
RulesProvider = Callable[[], Awaitable[StreamRules]]
FactsProvider = Callable[[list[Ref]], Awaitable[dict[Ref, CoverFacts]]]


# --------------------------------------------------------------------------- references
def _valid_key(key: str) -> bool:
    return key.startswith(COVER_PREFIXES) and ".." not in key and "\\" not in key


def _valid_mangadex(url: str) -> bool:
    p = urlsplit(url)
    return (
        p.scheme == "https"
        and p.netloc.lower() == MANGADEX_HOST
        and p.path.startswith("/covers/")
        and ".." not in unquote(p.path)
    )


def encode_ref(ref: Ref) -> str:
    return base64.urlsafe_b64encode(f"{ref[0]}:{ref[1]}".encode()).decode().rstrip("=")


def decode_ref(token: str) -> Ref:
    """Decode and validate a token. Raises ValueError for anything not whitelisted."""
    try:
        raw = base64.urlsafe_b64decode(token + "=" * (-len(token) % 4)).decode()
    except Exception as exc:
        raise ValueError("malformed cover reference") from exc
    kind, _, value = raw.partition(":")
    if kind == "k" and _valid_key(value):
        return ("k", value)
    if kind == "u" and _valid_mangadex(value):
        return ("u", value)
    if kind == "x" and value:
        return ("x", value)  # never fetched, always rendered as placeholder
    raise ValueError("cover reference not allowed")


def classify(field_name: str, url: str, storage_netlocs: Iterable[str], bucket: str) -> Optional[Ref]:
    """Return a Ref when `url` is (or claims to be) a cover image, else None."""
    if not isinstance(url, str) or not url.startswith(("http://", "https://")):
        return None
    p = urlsplit(url)
    if p.netloc.lower() in {n.lower() for n in storage_netlocs}:
        prefix = f"/{bucket}/"
        if p.path.startswith(prefix):
            key = unquote(p.path[len(prefix) :])
            if key.startswith(COVER_PREFIXES):
                return ("k", key) if _valid_key(key) else ("x", url)
            return ("x", url) if field_name in COVER_FIELDS else None  # chapter pages etc.
    if _valid_mangadex(url):
        return ("u", url)
    return ("x", url) if field_name in COVER_FIELDS else None


def restore_safe_url(value: str) -> str:
    """Turn a safe URL echoed back by a client into the original reference."""
    if not value.startswith(SAFE_PATH) and SAFE_PATH + "?" not in value:
        return value
    try:
        kind, original = decode_ref(parse_qs(urlsplit(value).query)["ref"][0])
    except (KeyError, ValueError):
        return value
    return original if kind in ("u", "x") else value


# --------------------------------------------------------------------------- policy
def level_for(rules: StreamRules, rating: Optional[str], facts: Optional[CoverFacts] = None) -> int:
    r = (rating or "").strip().lower()
    r = {"hentai": "pornographic"}.get(r, r)
    if r == "safe":
        level = 0
    else:
        level = rules.levels.get(r if r in RATINGS else "unknown", 3)
    if facts:
        if set(facts.tag_ids) & rules.tag_ids or {g.lower() for g in facts.tag_groups} & rules.tag_groups:
            level = max(level, rules.tag_level)
    return level


def decide_level(rules: StreamRules, sibling_rating: Optional[str], facts: Optional[CoverFacts]) -> int:
    """Combine every source of truth; the strictest one wins unless the user overrode it."""
    if facts and facts.override_level is not None:
        return facts.override_level
    candidates = []
    if sibling_rating:
        candidates.append(level_for(rules, sibling_rating, facts))
    if facts and (facts.content_rating or not sibling_rating):
        candidates.append(level_for(rules, facts.content_rating, facts))
    if not candidates:
        candidates.append(level_for(rules, None, facts))
    return max(candidates + ([facts.floor_level] if facts else []))


def strength_for(rules: StreamRules, rating: Optional[str], facts: Optional[CoverFacts] = None) -> int:
    r = (rating or "").strip().lower()
    r = {"hentai": "pornographic"}.get(r, r)
    key = r if r in RATINGS else "unknown"
    if r == "safe":
        strength = 0
    elif rules.strengths is not None and key in rules.strengths:
        strength = rules.strengths[key]
    else:
        strength = LEVEL_TO_STRENGTH.get(rules.levels.get(key, 3), 95)
    if facts:
        if set(facts.tag_ids) & rules.tag_ids or {g.lower() for g in facts.tag_groups} & rules.tag_groups:
            tag_s = rules.tag_strength if rules.tag_strength is not None else LEVEL_TO_STRENGTH.get(rules.tag_level, 95)
            strength = max(strength, tag_s)
    return min(max(strength, 0), 100)


def decide_strength(
    rules: StreamRules,
    sibling_rating: Optional[str],
    facts: Optional[CoverFacts],
) -> Optional[int]:
    """Return custom 0..100 strength when configured, else None to use legacy levels."""
    if rules.strengths is None and rules.tag_strength is None:
        return None
    if facts and facts.override_level is not None:
        return LEVEL_TO_STRENGTH.get(facts.override_level, 95)
    candidates = []
    if sibling_rating:
        candidates.append(strength_for(rules, sibling_rating, facts))
    if facts and (facts.content_rating or not sibling_rating):
        candidates.append(strength_for(rules, facts.content_rating, facts))
    if not candidates:
        candidates.append(strength_for(rules, None, facts))
    floor_s = LEVEL_TO_STRENGTH.get(facts.floor_level, 0) if facts else 0
    return max(candidates + [floor_s])


def safe_url(ref: Ref, level: int, rules: StreamRules, strength: Optional[int] = None) -> str:
    strength_part = f"&strength={strength}" if strength is not None else ""
    skin = "&skin=1" if rules.mute_skin else ""
    return f"{SAFE_PATH}?ref={encode_ref(ref)}&level={level}{strength_part}&style={rules.style}{skin}"


class CoverGuard:
    def __init__(
        self,
        *,
        get_rules: RulesProvider,
        get_facts: FactsProvider,
        storage_netlocs: Iterable[str],
        bucket: str,
    ) -> None:
        self.get_rules = get_rules
        self.get_facts = get_facts
        self.storage_netlocs = tuple(storage_netlocs)
        self.bucket = bucket

    async def rewrite(self, payload: Any, rules: StreamRules) -> Any:
        """Rewrite cover URLs in a decoded JSON payload (mutates and returns it)."""
        hits: list[tuple[Any, Any, Ref, Optional[str]]] = []

        def walk(node: Any, parent_rating: Optional[str], list_field: str = "") -> None:
            if isinstance(node, dict):
                # Inherit only a *sensitive* parent rating. A "safe" parent says nothing about
                # nested items (recommendations, relations), which must prove it themselves.
                inherited = None if str(parent_rating).lower() == "safe" else parent_rating
                rating = node.get("content_rating") or inherited
                for key, value in node.items():
                    if isinstance(value, str):
                        ref = classify(key, value, self.storage_netlocs, self.bucket)
                        if ref:
                            hits.append((node, key, ref, rating))
                    else:
                        walk(value, rating, key)
            elif isinstance(node, list):
                for i, value in enumerate(node):
                    if isinstance(value, str):
                        ref = classify(list_field, value, self.storage_netlocs, self.bucket)
                        if ref:
                            hits.append((node, i, ref, parent_rating))
                    else:
                        walk(value, parent_rating, list_field)

        walk(payload, None)
        if not hits:
            return payload
        facts = await self.get_facts(list({h[2] for h in hits}))
        for container, key, ref, rating in hits:
            fact = facts.get(ref)
            strength = decide_strength(rules, rating, fact)
            if strength is not None:
                if strength <= 0:
                    continue
                level = max(1, strength_to_level(strength))
                container[key] = safe_url(ref, level, rules, strength=strength)
            else:
                level = decide_level(rules, rating, fact)
                if level <= 0:
                    continue
                container[key] = safe_url(ref, level, rules)
            if isinstance(container, dict):
                container["cover_censored"] = True
        return payload


def _restore_tree(node: Any) -> Any:
    if isinstance(node, dict):
        return {k: _restore_tree(v) for k, v in node.items()}
    if isinstance(node, list):
        return [_restore_tree(v) for v in node]
    return restore_safe_url(node) if isinstance(node, str) else node


# --------------------------------------------------------------------------- ASGI
def _header(headers: list[tuple[bytes, bytes]], name: bytes) -> str:
    return next((v.decode("latin-1") for k, v in headers if k.lower() == name), "")


class CoverGuardMiddleware:
    """Pure ASGI. Handles application/json and text/event-stream responses."""

    def __init__(self, app, *, guard: CoverGuard) -> None:
        self.app = app
        self.guard = guard

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http" or scope.get("path", "").startswith(SKIP_PATHS):
            await self.app(scope, receive, send)
            return
        receive = await self._restoring_receive(scope, receive)
        rules = await self.guard.get_rules()
        if not rules.enabled:
            await self.app(scope, receive, send)
            return
        # A 304 would make the client reuse a cached body that may still hold original URLs.
        scope["headers"] = [(k, v) for k, v in scope.get("headers", []) if k.lower() != b"if-none-match"]
        await self._guarded(scope, receive, send, rules)

    async def _restoring_receive(self, scope, receive):
        """Clients may post back safe URLs they were given; give the app the originals."""
        headers = scope.get("headers", [])
        if scope.get("method") not in ("POST", "PUT", "PATCH"):
            return receive
        if "application/json" not in _header(headers, b"content-type"):
            return receive
        chunks, more = [], True
        while more:
            message = await receive()
            if message["type"] != "http.request":
                break
            chunks.append(message.get("body", b""))
            more = message.get("more_body", False)
        body = b"".join(chunks)
        if SAFE_PATH.encode() in body:
            try:
                body = json.dumps(_restore_tree(json.loads(body))).encode()
                scope["headers"] = [
                    (k, str(len(body)).encode() if k.lower() == b"content-length" else v) for k, v in headers
                ]
            except ValueError:
                pass  # let the app report the invalid JSON
        sent = False

        async def replay():
            nonlocal sent
            if not sent:
                sent = True
                return {"type": "http.request", "body": body, "more_body": False}
            return await receive()

        return replay

    async def _guarded(self, scope, receive, send, rules: StreamRules) -> None:
        start: Optional[dict] = None
        mode = "pass"
        buffer = bytearray()
        failed = False

        async def send_wrapper(message) -> None:
            nonlocal start, mode, failed
            if message["type"] == "http.response.start":
                ctype = _header(message.get("headers", []), b"content-type")
                if "application/json" in ctype:
                    mode, start = "json", message
                    return
                if "text/event-stream" in ctype:
                    mode = "sse"
                    headers = [(k, v) for k, v in message.get("headers", []) if k.lower() != b"content-length"]
                    message = {**message, "headers": headers}
                await send(message)
                return
            if message["type"] != "http.response.body" or mode == "pass":
                await send(message)
                return
            if failed:
                return
            buffer.extend(message.get("body", b""))
            more = message.get("more_body", False)
            if mode == "json":
                if more:
                    return
                if start is not None:
                    await self._finish_json(send, start, bytes(buffer), rules)
                return
            # SSE: only forward complete events so a URL is never split
            out = bytearray()
            while (cut := buffer.find(b"\n\n")) >= 0:
                event = bytes(buffer[: cut + 2])
                del buffer[: cut + 2]
                try:
                    out.extend(await self._rewrite_event(event, rules))
                except Exception:
                    logger.exception("cover guard failed on an event stream; closing it")
                    failed, more = True, False
                    break
            if not more and buffer and not failed:
                try:
                    out.extend(await self._rewrite_event(bytes(buffer), rules))
                except Exception:
                    logger.exception("cover guard failed on an event stream; dropping tail")
                buffer.clear()
            await send({"type": "http.response.body", "body": bytes(out), "more_body": more})

        await self.app(scope, receive, send_wrapper)

    async def _rewrite_event(self, event: bytes, rules: StreamRules) -> bytes:
        lines = event.decode("utf-8").split("\n")
        for i, line in enumerate(lines):
            if not line.startswith("data:"):
                continue
            data = line[5:].strip()
            if "http" not in data:
                continue
            if data[:1] in "{[":
                payload = await self.guard.rewrite(json.loads(data), rules)
                lines[i] = "data: " + json.dumps(payload)
            elif classify("cover_url", data, self.guard.storage_netlocs, self.guard.bucket):
                lines[i] = "data: "
        return "\n".join(lines).encode("utf-8")

    async def _finish_json(self, send, start: dict, body: bytes, rules: StreamRules) -> None:
        status = start.get("status", 200)
        try:
            if body and b"http" in body:
                payload = await self.guard.rewrite(json.loads(body), rules)
                body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        except Exception:
            logger.exception("cover guard failed; withholding response")
            status, body = 500, b'{"detail":"Stream mode could not sanitise this response"}'
        headers = [
            (k, v)
            for k, v in start.get("headers", [])
            if k.lower() not in (b"content-length", b"etag", b"cache-control")
        ]
        headers.append((b"cache-control", b"no-store"))
        headers.append((b"content-length", str(len(body)).encode()))
        await send({"type": "http.response.start", "status": status, "headers": headers})
        await send({"type": "http.response.body", "body": body})
