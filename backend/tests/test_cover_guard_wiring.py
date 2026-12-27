"""Fact lookup and rule parsing against an in-memory fake of the MongoDB collections."""

import asyncio

from backend.services import cover_guard_wiring as w
from backend.services.cover_guard import StreamRules, encode_ref


def _match(doc, query):
    if "$or" in query:
        return any(_match(doc, q) for q in query["$or"])
    return all(doc.get(field) in cond["$in"] for field, cond in query.items())


class _Coll:
    def __init__(self, docs):
        self.docs = docs

    def find(self, query, projection=None):
        async def cursor():
            for doc in self.docs:
                if _match(doc, query):
                    yield doc

        return cursor()


class _DB:
    def __init__(self, mangas=(), cover_arts=(), tags=(), cover_safety=()):
        self.mangas, self.cover_arts = _Coll(list(mangas)), _Coll(list(cover_arts))
        self.tags, self.cover_safety = _Coll(list(tags)), _Coll(list(cover_safety))


DB = _DB(
    mangas=[
        {"_id": "m1", "content_rating": "pornographic", "mangadex_id": "dex1", "minio_cover_key": "covers/m1.jpg"},
        {"_id": "m2", "content_rating": "safe", "tag_ids": ["t1"], "minio_cover_key": "cover-arts/dex2/c9.jpg"},
    ],
    cover_arts=[{"minio_key": "cover-arts/dex1/c1.jpg", "manga_id": "m1"}],
    tags=[{"_id": "t1", "group": "Content"}],
    cover_safety=[{"_id": encode_ref(("k", "covers/zzz.jpg")), "override_level": 0}],
)


def _facts(*refs):
    return asyncio.run(w.load_facts(DB, list(refs)))


def test_primary_volume_and_mangadex_refs_resolve_to_the_owner():
    refs = [
        ("k", "covers/m1.jpg"),
        ("k", "cover-arts/dex1/c1.jpg"),
        ("u", "https://uploads.mangadex.org/covers/dex1/a.jpg"),
    ]
    out = _facts(*refs)
    assert [out[r].content_rating for r in refs] == ["pornographic"] * 3


def test_promoted_volume_cover_and_tag_groups():
    out = _facts(("k", "cover-arts/dex2/c9.jpg"))[("k", "cover-arts/dex2/c9.jpg")]
    assert out.content_rating == "safe" and out.tag_groups == ("content",)


def test_unmatched_ref_is_absent_and_override_is_honoured():
    assert _facts(("k", "covers/nobody.jpg")) == {}
    assert _facts(("k", "covers/zzz.jpg"))[("k", "covers/zzz.jpg")].override_level == 0


def test_rules_round_trip_and_clamping():
    rules = w.rules_from_doc({"enabled": True, "levels": {"erotica": 9, "bogus": 1}, "style": "evil"})
    assert rules.enabled and rules.levels["erotica"] == 4 and "bogus" not in rules.levels
    assert rules.style == "cutout"
    assert w.rules_from_doc(w.rules_to_doc(rules)) == rules
    assert w.rules_from_doc(None) == StreamRules()


def test_store_reports_missing_objects():
    class Missing(Exception):
        code = "NoSuchKey"

    class Client:
        def stat_object(self, bucket, key):
            raise Missing()

    class Service:
        client, bucket = Client(), "b"

    assert w.MinioCoverStore(Service()).etag("covers/a.jpg") is None


def test_rules_cache_reports_configuration_and_refreshes_after_save():
    docs = {}

    class Settings:
        async def find_one(self, query):
            return docs.get(query["_id"])

        async def update_one(self, query, update, upsert=False):
            docs[query["_id"]] = {"_id": query["_id"], **update["$set"]}

    class Db:
        settings = Settings()

    async def scenario():
        cache = w.RulesCache(lambda: Db(), ttl=60)
        assert not await cache.is_configured()
        assert not (await cache.get()).enabled
        await cache.save(w.rules_from_doc({"enabled": True}))
        assert await cache.is_configured()
        assert (await cache.get()).enabled

    asyncio.run(scenario())


def test_rules_cache_handles_uninitialized_db_then_reads_when_ready():
    import pytest

    docs = {"stream_mode": {"_id": "stream_mode", "enabled": True}}

    class Settings:
        async def find_one(self, query):
            return docs.get(query["_id"])

        async def update_one(self, query, update, upsert=False):
            docs[query["_id"]] = {"_id": query["_id"], **update["$set"]}

    class Db:
        settings = Settings()

    holder = {"db": None}

    async def scenario():
        cache = w.RulesCache(lambda: holder["db"], ttl=60)
        assert not (await cache.get()).enabled
        assert not await cache.is_configured()
        with pytest.raises(RuntimeError):
            await cache.save(w.rules_from_doc({"enabled": True}))

        # Once DB initializes, uncached fallback must NOT hide the real DB rules
        holder["db"] = Db()
        assert await cache.is_configured()
        assert (await cache.get()).enabled

    asyncio.run(scenario())


def test_rules_strengths_round_trip_and_clamping():
    legacy = w.rules_from_doc({"enabled": True, "levels": {"erotica": 2}})
    assert legacy.strengths is None and legacy.tag_strength is None

    rules = w.rules_from_doc(
        {
            "enabled": True,
            "levels": {"erotica": 1},
            "strengths": {"suggestive": -5, "erotica": 35, "pornographic": 150, "bogus": 50},
            "tag_strength": 120,
        }
    )
    assert rules.strengths == {"suggestive": 0, "erotica": 35, "pornographic": 100, "unknown": 95}
    assert rules.tag_strength == 100
    assert w.rules_from_doc(w.rules_to_doc(rules)) == rules
