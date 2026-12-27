"""The safe-cover service must never hand out source bytes."""

import asyncio
import hashlib
import io

import numpy as np
from PIL import Image

from backend.services import safe_cover_service as svc
from backend.services.cover_guard import encode_ref

KEY = "covers/aaa.jpg"


class MemoryStore:
    def __init__(self):
        self.objects: dict[str, bytes] = {}

    def etag(self, key):
        data = self.objects.get(key)
        return None if data is None else hashlib.md5(data).hexdigest()

    def read(self, key):
        return self.objects[key]

    def write(self, key, data, content_type):
        self.objects[key] = data


def _source(seed: int = 0) -> bytes:
    rng = np.random.default_rng(seed)
    buf = io.BytesIO()
    Image.fromarray(rng.integers(0, 256, (300, 200, 3), dtype=np.uint8)).save(buf, "PNG")
    return buf.getvalue()


def _get(store, token=None, level=3, fetched=None):
    async def fetch(url):
        return fetched

    token = token or encode_ref(("k", KEY))
    return asyncio.run(svc.get_safe_cover(token, level, "cutout", False, store=store, fetch_external=fetch))


def _cached(store):
    return [k for k in store.objects if k.startswith(svc.CACHE_PREFIX)]


def test_generates_once_then_serves_cache():
    store = MemoryStore()
    store.objects[KEY] = _source()
    first, second = _get(store), _get(store)
    assert first.data == second.data and not first.placeholder
    assert first.data != store.objects[KEY]
    assert len(_cached(store)) == 1


def test_overwritten_source_gets_a_new_variant():
    store = MemoryStore()
    store.objects[KEY] = _source(1)
    first = _get(store)
    store.objects[KEY] = _source(2)
    assert _get(store).etag != first.etag
    assert len(_cached(store)) == 2


def test_level_zero_is_clamped_to_abstraction():
    store = MemoryStore()
    store.objects[KEY] = _source()
    assert _get(store, level=0).data != store.objects[KEY]


def test_failures_give_placeholder_not_source():
    store = MemoryStore()
    assert _get(store).placeholder  # missing object
    store.objects[KEY] = b"corrupt"
    assert _get(store).placeholder
    assert _get(store, token="!!!").placeholder
    assert _get(store, token=encode_ref(("x", "https://cdn.example.test/a.jpg"))).placeholder


def test_external_mangadex_cover_is_abstracted():
    token = encode_ref(("u", "https://uploads.mangadex.org/covers/m/f.jpg"))
    source = _source()
    out = _get(MemoryStore(), token=token, fetched=source)
    assert not out.placeholder and out.data != source


def test_strength_zero_clamps_and_caches_per_strength():
    async def fetch(url):
        return None

    store = MemoryStore()
    source = _source(3)
    store.objects[KEY] = source
    token = encode_ref(("k", KEY))

    zero = asyncio.run(svc.get_safe_cover(token, 1, "mesh", False, store=store, fetch_external=fetch, strength=0))
    one = asyncio.run(svc.get_safe_cover(token, 1, "mesh", False, store=store, fetch_external=fetch, strength=1))
    coarse = asyncio.run(svc.get_safe_cover(token, 1, "mesh", False, store=store, fetch_external=fetch, strength=90))

    assert not zero.placeholder and zero.data != source
    assert zero.data == one.data
    assert coarse.data != one.data
    assert len(_cached(store)) == 2
