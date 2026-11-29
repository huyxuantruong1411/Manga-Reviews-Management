"""Ground-truth schema dataclasses for synthetic manga pages (11 §3)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass
class GroundTruth:
    kind: str
    expected_status: str
    is_junk: bool = False
    junk_kind: str | None = None
    panels: list[dict[str, Any]] = field(default_factory=list)
    balloons: list[dict[str, Any]] = field(default_factory=list)
    texts: list[dict[str, Any]] = field(default_factory=list)
    entities: list[dict[str, Any]] = field(default_factory=list)
    ink_ratio: float | None = None
    tone_mask: Any = None
    flags: list[str] = field(default_factory=list)
