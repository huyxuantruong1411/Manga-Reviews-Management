"""Process shutdown coordinator for graceful exit of long-lived SSE streams."""

from __future__ import annotations

import asyncio
import os
import signal
import threading
import time
from typing import Any

_shutdown_event = threading.Event()
_installed_handlers: dict[int, tuple[Any, Any]] = {}


def is_shutting_down() -> bool:
    """Return True once a shutdown signal or lifespan exit has been triggered."""
    return _shutdown_event.is_set()


def mark_shutting_down() -> None:
    """Signal all long-lived streaming loops to exit promptly."""
    _shutdown_event.set()


def reset_shutdown_signal() -> None:
    """Clear the shutdown flag (called on startup and in tests)."""
    _shutdown_event.clear()


def _handled_signals() -> tuple[int, ...]:
    sigs: list[int] = [signal.SIGINT, signal.SIGTERM]
    sigbreak = getattr(signal, "SIGBREAK", None)
    if sigbreak is not None:
        sigs.append(sigbreak)
    return tuple(sigs)


def install_shutdown_signal_hooks(*, force: bool = False) -> None:
    """Chain shutdown flagging onto existing callable signal handlers.

    No-op outside the main thread or under pytest unless ``force=True``.
    """
    if threading.current_thread() is not threading.main_thread():
        return
    if not force and os.environ.get("PYTEST_CURRENT_TEST"):
        return

    for sig in _handled_signals():
        if sig in _installed_handlers:
            continue
        prev = signal.getsignal(sig)
        if not callable(prev):
            continue

        def _make_wrapper(previous: Any) -> Any:
            def _wrapper(signum: int, frame: Any) -> Any:
                mark_shutting_down()
                return previous(signum, frame)

            return _wrapper

        wrapper = _make_wrapper(prev)
        signal.signal(sig, wrapper)
        _installed_handlers[sig] = (prev, wrapper)


def restore_shutdown_signal_hooks() -> None:
    """Restore any signal handlers wrapped by :func:`install_shutdown_signal_hooks`."""
    if threading.current_thread() is threading.main_thread():
        for sig, (prev, wrapper) in list(_installed_handlers.items()):
            try:
                if signal.getsignal(sig) is wrapper:
                    signal.signal(sig, prev)
            except (ValueError, OSError):
                pass
    _installed_handlers.clear()


async def wait_for_queue_or_shutdown(
    queue: asyncio.Queue[Any],
    timeout: float,
    request: Any | None = None,
    poll_interval: float = 0.5,
) -> tuple[str, Any]:
    """Wait up to ``timeout`` seconds for a queue item, slicing waits to detect shutdown/disconnect.

    Returns ``("stop", None)``, ``("item", value)``, or ``("timeout", None)``.
    """
    deadline = time.monotonic() + max(0.0, timeout)
    step = max(0.05, poll_interval)
    while True:
        if is_shutting_down():
            return ("stop", None)
        if request is not None:
            is_disc = getattr(request, "is_disconnected", None)
            if callable(is_disc) and await is_disc():
                return ("stop", None)

        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return ("timeout", None)

        wait_s = min(remaining, step)
        try:
            item = await asyncio.wait_for(queue.get(), timeout=wait_s)
            return ("item", item)
        except asyncio.TimeoutError:
            continue
