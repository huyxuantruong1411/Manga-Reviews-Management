# Semantic Runtime (`services/semantic-runtime`)

Isolated Python subprocess runtime for GPU/ML semantic extraction stages (`08 §5`).

- **Protocol**: `sf-runtime/1` JSON envelope via `stdin` -> `EVENT:{json}` JSONL lines on `stdout`, logs on `stderr`.
- **Entrypoints**:
  - `python -m adapter.runner --envelope-stdin`
  - `python -m probe`
- **Exit codes**:
  - `0`: Completed (unit-level failures reported inside `unit_failed` / `finished` events)
  - `2`: Invalid envelope
  - `3`: Missing or unverified model weights
  - `4`: Insufficient GPU/memory resources
  - `130`: Cooperative cancellation via `cancel.token`
