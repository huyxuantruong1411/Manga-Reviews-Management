"""TDD tests for PoolFilter timezone boundaries, audit log history, and list/tag rules (WP4)."""

from datetime import date, datetime, timezone

import pytest
from bson import ObjectId
from pydantic import ValidationError

from backend.models.tierboard import PeriodSpec, PoolFilter
from backend.tests.fixtures.semantic.in_memory_infra import InMemoryAsyncDB


@pytest.mark.anyio
async def test_period_spec_validation():
    with pytest.raises(ValidationError):
        PeriodSpec(timezone="Mars/Olympus")
    with pytest.raises(ValidationError):
        PeriodSpec(date_from=date(2026, 2, 1), date_to=date(2026, 1, 1))
    with pytest.raises(ValidationError):
        PoolFilter(activities=[])


@pytest.mark.anyio
async def test_timezone_boundary_vietnam_and_audit_log_recovery(monkeypatch):
    db = InMemoryAsyncDB()
    m_in = ObjectId("620000000000000000000001")
    m_out = ObjectId("620000000000000000000002")
    m_reread = ObjectId("620000000000000000000003")
    m_enum = ObjectId("620000000000000000000004")
    m_undated = ObjectId("620000000000000000000005")

    await db.mangas.insert_many(
        [
            # 2025-12-31T17:00Z == 2026-01-01T00:00+07:00 -> IN 2026-01-01
            {
                "_id": m_in,
                "title": "VN Midnight In",
                "read_status": "completed",
                "completed_at": datetime(2025, 12, 31, 17, 0, 0),
            },
            # 2025-12-31T16:59:59Z == 2025-12-31T23:59:59+07:00 -> OUT of 2026-01-01
            {
                "_id": m_out,
                "title": "VN Before Midnight",
                "read_status": "completed",
                "completed_at": datetime(2025, 12, 31, 16, 59, 59, tzinfo=timezone.utc),
            },
            # Overwritten completed_at to 2026, currently reading, but audit log proves 2025 completion
            {
                "_id": m_reread,
                "title": "Reread 2025",
                "read_status": "reading",
                "completed_at": datetime(2026, 4, 1, 5, 0, 0, tzinfo=timezone.utc),
            },
            # Only in audit_logs with ReadStatus.COMPLETED enum string
            {"_id": m_enum, "title": "Enum Log Work", "read_status": "on_hold"},
            # Completed with no completed_at and no audit log
            {"_id": m_undated, "title": "Undated Completed", "read_status": "completed"},
        ]
    )
    await db.audit_logs.insert_many(
        [
            {
                "entity_type": "manga",
                "entity_id": str(m_reread),
                "action": "update_status",
                "field": "read_status",
                "new_value": "completed",
                "timestamp": datetime(2025, 7, 10, 5, 0, 0, tzinfo=timezone.utc),
            },
            {
                "entity_type": "manga",
                "entity_id": str(m_enum),
                "action": "update_status",
                "field": "read_status",
                "new_value": "ReadStatus.COMPLETED",
                "timestamp": datetime(2025, 8, 12, 2, 0, 0, tzinfo=timezone.utc),
            },
        ]
    )

    monkeypatch.setattr("backend.services.pool_filter_service.get_db", lambda: db)
    monkeypatch.setattr(
        "backend.services.pool_filter_service.minio_service.get_presigned_url", lambda k: f"http://minio/{k}"
    )

    from backend.services.pool_filter_service import PoolFilterService

    svc = PoolFilterService()

    # Exact day 2026-01-01 Asia/Saigon
    res_day = await svc.query_matching(
        PoolFilter(
            period=PeriodSpec(date_from=date(2026, 1, 1), date_to=date(2026, 1, 1), timezone="Asia/Saigon"),
            activities=["completed"],
        )
    )
    assert [i.manga_id for i in res_day.items] == [str(m_in)]
    assert res_day.undated_completed_count == 1

    # Full year 2025 recovers both m_out, m_reread (audit log), and m_enum (ReadStatus.COMPLETED)
    res_2025 = await svc.query_matching(
        PoolFilter(
            period=PeriodSpec(date_from=date(2025, 1, 1), date_to=date(2025, 12, 31), timezone="Asia/Saigon"),
            activities=["completed"],
        )
    )
    assert {i.manga_id for i in res_2025.items} == {str(m_out), str(m_reread), str(m_enum)}

    # Open-ended ("Tất cả") matches all 5
    res_all = await svc.query_matching(
        PoolFilter(period=PeriodSpec(date_from=None, date_to=None, timezone="Asia/Saigon"), activities=["completed"])
    )
    assert res_all.total == 5


@pytest.mark.anyio
async def test_tags_any_all_exclude_and_list_filters(monkeypatch):
    db = InMemoryAsyncDB()
    m1 = ObjectId("620000000000000000000011")
    m2 = ObjectId("620000000000000000000012")
    m3 = ObjectId("620000000000000000000013")
    l_inc = ObjectId("620000000000000000000021")
    l_exc = ObjectId("620000000000000000000022")

    now = datetime(2026, 2, 1, 0, 0, tzinfo=timezone.utc)
    await db.mangas.insert_many(
        [
            {"_id": m1, "title": "A", "read_status": "completed", "completed_at": now, "tag_ids": ["t1", "t2"]},
            {"_id": m2, "title": "B", "read_status": "completed", "completed_at": now, "tag_ids": ["t1", "t3"]},
            {"_id": m3, "title": "C", "read_status": "completed", "completed_at": now, "tag_ids": ["t1", "t2", "t3"]},
        ]
    )
    await db.manga_lists.insert_many(
        [
            {"_id": l_inc, "items": [{"manga_id": str(m1)}, {"manga_id": str(m2)}]},
            {"_id": l_exc, "items": [{"manga_id": str(m2)}]},
        ]
    )

    monkeypatch.setattr("backend.services.pool_filter_service.get_db", lambda: db)
    monkeypatch.setattr(
        "backend.services.pool_filter_service.minio_service.get_presigned_url", lambda k: f"http://minio/{k}"
    )

    from backend.services.pool_filter_service import PoolFilterService

    svc = PoolFilterService()

    # any + exclude wins
    r1 = await svc.query_matching(PoolFilter(include_tags=["t1"], include_tag_mode="any", exclude_tags=["t3"]))
    assert [i.manga_id for i in r1.items] == [str(m1)]

    # all
    r2 = await svc.query_matching(PoolFilter(include_tags=["t1", "t2"], include_tag_mode="all"))
    assert {i.manga_id for i in r2.items} == {str(m1), str(m3)}

    # include_list_ids + exclude_list_ids
    r3 = await svc.query_matching(PoolFilter(include_list_ids=[str(l_inc)], exclude_list_ids=[str(l_exc)]))
    assert [i.manga_id for i in r3.items] == [str(m1)]
