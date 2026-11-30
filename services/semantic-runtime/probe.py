"""CLI entrypoint `python -m probe` delegating to `semantic_rt.probe`."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from semantic_rt.probe import main

if __name__ == "__main__":
    raise SystemExit(main())
