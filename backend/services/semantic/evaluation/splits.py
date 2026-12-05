"""Shared label split utilities enforcing strict isolation between `calibration` and `evaluation` (`AF-12`)."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any, Literal, TypeVar

LabelSplit = Literal["calibration", "evaluation"]
VALID_LABEL_SPLITS: tuple[LabelSplit, ...] = ("calibration", "evaluation")

_DocT = TypeVar("_DocT", bound=Mapping[str, Any])


def normalize_label_split(split: str | None, *, default: LabelSplit) -> LabelSplit:
    """Validate and normalize a label split value (`calibration` or `evaluation`)."""
    if split is None:
        return default
    if split not in VALID_LABEL_SPLITS:
        raise ValueError(f"Invalid label split '{split}'; expected one of {VALID_LABEL_SPLITS}")
    return split  # type: ignore[return-value]


def select_calibration_docs(docs: Iterable[_DocT]) -> list[_DocT]:
    """Keep strictly `split == 'calibration'` documents (excludes evaluation & unsplit legacy docs)."""
    return [d for d in docs if d.get("split") == "calibration"]


def select_evaluation_docs(docs: Iterable[_DocT]) -> list[_DocT]:
    """Keep strictly `split == 'evaluation'` documents (never allows calibration leakage)."""
    return [d for d in docs if d.get("split") == "evaluation"]
