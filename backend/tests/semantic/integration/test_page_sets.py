"""Integration tests for Page Sets CRUD, freeze, combine algebra, export & cascade counts (SF-111)."""

from __future__ import annotations

import unittest
from unittest.mock import patch

import httpx

from backend.main import app
from backend.services.semantic.store.cascade import delete_for_pages
from backend.tests.semantic.integration.test_curation_api import _configure_semantic_settings
from backend.tests.semantic.unit.test_selection_resolver import _seed_selection_db


class PageSetsTests(unittest.IsolatedAsyncioTestCase):
    async def test_page_sets_crud_freeze_combine_export_and_cascade(self) -> None:
        db, minio = await _seed_selection_db(n_manga=1, chapters=3, pages=10)
        # Seed one dummy feature linked to u-1-1-002 to prove DELETE set does NOT delete sf_features
        await db.sf_features.insert_one(
            {
                "_id": "feat-keep-1",
                "page_uid": "u-1-1-002",
                "stage_key": "vis.tone_motion",
                "publish_state": "published",
            }
        )

        with (
            patch("backend.routers.semantic.settings") as mock_settings,
            patch("backend.routers.semantic.get_db_safe", return_value=db),
            patch("backend.routers.semantic.minio_service", minio),
        ):
            _configure_semantic_settings(mock_settings, enabled=True)

            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://127.0.0.1:8000",
            ) as client:
                # 1. Create static set A from spec
                res_a = await client.post(
                    "/api/semantic/page-sets",
                    json={
                        "name": "Tap chon chap 1",
                        "description": "Chua chap 1 eligible",
                        "kind": "static",
                        "spec": {
                            "version": 1,
                            "includes": [
                                {"type": "manga", "manga_ids": ["m-1"], "chapters": {"mode": "ids", "ids": ["c-1-1"]}}
                            ],
                        },
                    },
                )
                self.assertEqual(res_a.status_code, 200, res_a.text)
                set_a = res_a.json()
                set_a_id = set_a["set_id"]
                self.assertEqual(set_a["counts"]["eligible"], 8)
                self.assertEqual(set_a["counts"]["total"], 8)

                # 2. Create static set B from manual page_uids (partial overlap with A + u-1-2-002? Wait u-1-2-002 is REVIEW -> blocked in eligible_only, u-1-2-006 is ELIGIBLE)
                res_b = await client.post(
                    "/api/semantic/page-sets",
                    json={
                        "name": "Tap thu 2",
                        "kind": "static",
                        "page_uids": ["u-1-1-002", "u-1-2-006", "u-1-2-007"],
                    },
                )
                self.assertEqual(res_b.status_code, 200, res_b.text)
                set_b_id = res_b.json()["set_id"]

                # 3. Combine: union, intersect, diff
                res_u = await client.post(
                    f"/api/semantic/page-sets/{set_a_id}/combine",
                    json={"op": "union", "other_set_id": set_b_id, "name": "Hop A+B"},
                )
                self.assertEqual(res_u.status_code, 200)
                self.assertEqual(res_u.json()["counts"]["total"], 10)

                res_i = await client.post(
                    f"/api/semantic/page-sets/{set_a_id}/combine",
                    json={"op": "intersect", "other_set_id": set_b_id, "name": "Giao A&B"},
                )
                self.assertEqual(res_i.status_code, 200)
                self.assertEqual(res_i.json()["counts"]["total"], 1)

                res_d = await client.post(
                    f"/api/semantic/page-sets/{set_a_id}/combine",
                    json={"op": "diff", "other_set_id": set_b_id, "name": "Hieu A-B"},
                )
                self.assertEqual(res_d.status_code, 200)
                self.assertEqual(res_d.json()["counts"]["total"], 7)

                # 4. Paginate items & Duplicate
                items_res = await client.get(f"/api/semantic/page-sets/{set_a_id}/items", params={"limit": 3})
                self.assertEqual(items_res.status_code, 200)
                self.assertEqual(len(items_res.json()["items"]), 3)
                self.assertEqual(items_res.json()["total"], 8)

                dup_res = await client.post(f"/api/semantic/page-sets/{set_a_id}/duplicate")
                self.assertEqual(dup_res.status_code, 200)
                dup_id = dup_res.json()["set_id"]
                self.assertNotEqual(dup_id, set_a_id)
                self.assertFalse(dup_res.json()["frozen"])

                # 5. Freeze set A -> subsequent PUT blocked with 409 SET_FROZEN
                frz_res = await client.post(f"/api/semantic/page-sets/{set_a_id}/freeze")
                self.assertEqual(frz_res.status_code, 200)
                self.assertTrue(frz_res.json()["frozen"])

                put_blocked = await client.put(
                    f"/api/semantic/page-sets/{set_a_id}",
                    json={"name": "New Name"},
                )
                self.assertEqual(put_blocked.status_code, 409)
                self.assertEqual(put_blocked.json()["detail"]["code"], "SET_FROZEN")

                # Unfrozen duplicate allows editing items
                put_ok = await client.put(
                    f"/api/semantic/page-sets/{dup_id}",
                    json={"name": "Renamed Copy", "add_page_uids": ["u-1-2-006"]},
                )
                self.assertEqual(put_ok.status_code, 200)
                self.assertEqual(put_ok.json()["counts"]["total"], 9)

                # 6. Export JSON & CSV
                exp_json = await client.get(f"/api/semantic/page-sets/{set_a_id}/export", params={"format": "json"})
                self.assertEqual(exp_json.status_code, 200)
                self.assertEqual(len(exp_json.json()["page_uids"]), 8)

                exp_csv = await client.get(f"/api/semantic/page-sets/{set_a_id}/export", params={"format": "csv"})
                self.assertEqual(exp_csv.status_code, 200)
                lines = exp_csv.text.strip().splitlines()
                self.assertEqual(lines[0], "page_uid,manga_id,chapter_id,page_number")
                self.assertEqual(len(lines), 9)

                # 7. Create dynamic set & resolve
                dyn_res = await client.post(
                    "/api/semantic/page-sets",
                    json={
                        "name": "Dynamic set",
                        "kind": "dynamic",
                        "spec": {"version": 1, "includes": [{"type": "manga", "manga_ids": ["m-1"]}]},
                        "tags": ["draft"],
                    },
                )
                self.assertEqual(dyn_res.status_code, 200)
                self.assertEqual(dyn_res.json()["kind"], "dynamic")

                # 8. Delete page via cascade -> updates set_b counts while keeping set alive (even down to 0)
                await delete_for_pages(db, ["u-1-1-002", "u-1-2-006", "u-1-2-007"])
                after_del = await client.get(f"/api/semantic/page-sets/{set_b_id}")
                self.assertEqual(after_del.status_code, 200)
                self.assertEqual(after_del.json()["counts"]["total"], 0)

                # 9. Deleting set removes set doc without deleting sf_features
                del_res = await client.delete(f"/api/semantic/page-sets/{set_b_id}")
                self.assertEqual(del_res.status_code, 200)
                self.assertIsNotNone(await db.sf_features.find_one({"_id": "feat-keep-1"}))
