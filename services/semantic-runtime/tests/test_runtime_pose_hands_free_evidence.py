"""BF-04 — Đặt vào services/semantic-runtime/tests/. PHẢI ĐỎ trên code hiện tại, XANH sau khi sửa.

Lỗi: dwpose.compute_character_pose_entry suy `hands_free = not entity.get("holding_object_overlap", False)`,
nhưng KHÔNG nơi nào sinh `holding_object_overlap` => khi bàn tay hiện rõ thì hands_free luôn True,
dù không có bằng chứng 'tay trống'. qa.vlm_consistency dùng tín hiệu này để bác claim 'cầm kiếm' => dương tính giả.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

_RT_ROOT = str(Path(__file__).resolve().parents[1])
if _RT_ROOT not in sys.path:
    sys.path.insert(0, _RT_ROOT)


def _kpts_with_confident_hands(conf: float = 0.9) -> list[list[float]]:
    return [[0.5, 0.5, conf] for _ in range(133)]


class HandsFreeNeedsEvidenceTests(unittest.TestCase):
    def test_hands_free_is_not_asserted_without_overlap_evidence(self):
        from semantic_rt.stages.dwpose import compute_character_pose_entry

        entry = compute_character_pose_entry(
            idx=0,
            entity={"entity_id": "e0", "body_bbox": [0.2, 0.1, 0.6, 0.9]},  # KHÔNG có holding_object_overlap
            kpts=_kpts_with_confident_hands(),
            tau_hand=0.5,
        )
        self.assertIsNot(
            entry["hands_free"],
            True,
            "hands_free=True được khẳng định khi chưa có bằng chứng giao cắt tay–vật; phải là None (không biết)",
        )

    def test_hands_free_true_only_with_positive_empty_evidence(self):
        from semantic_rt.stages.dwpose import compute_character_pose_entry

        entry = compute_character_pose_entry(
            idx=0,
            entity={
                "entity_id": "e0",
                "body_bbox": [0.2, 0.1, 0.6, 0.9],
                "holding_object_overlap": False,
                "hand_object_overlap_evaluated": True,
            },
            kpts=_kpts_with_confident_hands(),
            tau_hand=0.5,
        )
        self.assertIs(entry["hands_free"], True)

    def test_holding_overlap_true_gives_hands_not_free(self):
        from semantic_rt.stages.dwpose import compute_character_pose_entry

        entry = compute_character_pose_entry(
            idx=0,
            entity={
                "entity_id": "e0",
                "body_bbox": [0.2, 0.1, 0.6, 0.9],
                "holding_object_overlap": True,
                "hand_object_overlap_evaluated": True,
            },
            kpts=_kpts_with_confident_hands(),
            tau_hand=0.5,
        )
        self.assertIs(entry["hands_free"], False)


if __name__ == "__main__":
    unittest.main()
