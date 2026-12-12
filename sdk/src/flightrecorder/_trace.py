"""@trace decorator and record_llm().

The outermost traced call starts a run and becomes its root span. Calls made
inside it become child spans; contextvars track the current span, so this works
across threads' own contexts and concurrent asyncio tasks.
"""

import functools
import inspect
import logging
import uuid
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable, Literal

from . import _client
from ._serialize import to_json_safe

logger = logging.getLogger("flightrecorder")

Kind = Literal["step", "tool", "llm"]


@dataclass
class _Span:
    id: str
    run_id: str
    parent_id: str | None
    kind: str
    name: str
    started_at: str
    input: Any
    model: str | None = None
    tokens_in: int = 0
    tokens_out: int = 0


_current: ContextVar[_Span | None] = ContextVar("flightrecorder_span", default=None)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def _capture_inputs(fn: Callable, args: tuple, kwargs: dict) -> Any:
    try:
        bound = inspect.signature(fn).bind_partial(*args, **kwargs)
        data = {k: v for k, v in bound.arguments.items() if k not in ("self", "cls")}
    except (TypeError, ValueError):
        data = {"args": args, "kwargs": kwargs}
    return to_json_safe(data)


def _start(fn: Callable, kind: str, name: str, args: tuple, kwargs: dict):
    """Open a span. Returns (span, token), or None when tracing is off."""
    exporter = _client.get_exporter()
    if exporter is None:
        return None
    parent = _current.get()
    span = _Span(
        id=str(uuid.uuid4()),
        run_id=parent.run_id if parent else str(uuid.uuid4()),
        parent_id=parent.id if parent else None,
        kind=kind,
        name=name[:200],
        started_at=_now(),
        input=_capture_inputs(fn, args, kwargs),
    )
    if parent is None:
        exporter.enqueue(
            "runs",
            {"id": span.run_id, "name": span.name, "status": "running", "started_at": span.started_at},
        )
    return span, _current.set(span)


def _finish(started, output: Any = None, error: BaseException | None = None) -> None:
    span, token = started
    _current.reset(token)
    exporter = _client.get_exporter()
    if exporter is None:
        return
    ended_at = _now()
    exporter.enqueue(
        "spans",
        {
            "id": span.id,
            "run_id": span.run_id,
            "parent_id": span.parent_id,
            "kind": span.kind,
            "name": span.name,
            "model": span.model,
            "input": span.input,
            "output": None if error else to_json_safe(output),
            "tokens_in": span.tokens_in,
            "tokens_out": span.tokens_out,
            "error": f"{type(error).__name__}: {error}"[:10_000] if error else None,
            "started_at": span.started_at,
            "ended_at": ended_at,
        },
    )
    if span.parent_id is None:
        exporter.enqueue(
            "runs",
            {
                "id": span.run_id,
                "name": span.name,
                "status": "error" if error else "success",
                "started_at": span.started_at,
                "ended_at": ended_at,
            },
        )


def _safe_start(*args):
    try:
        return _start(*args)
    except Exception:
        logger.warning("flightrecorder: could not start span", exc_info=True)
        return None


def _safe_finish(started, output: Any = None, error: BaseException | None = None) -> None:
    if started is None:
        return
    try:
        _finish(started, output, error)
    except Exception:
        logger.warning("flightrecorder: could not finish span", exc_info=True)


def trace(func: Callable | None = None, *, kind: Kind = "step", name: str | None = None):
    """Record a function call as a span. Use as @trace or @trace(kind="llm", name="...")."""
    if kind not in ("step", "tool", "llm"):
        raise ValueError(f'kind must be "step", "tool" or "llm", not {kind!r}')

    def decorator(fn: Callable) -> Callable:
        span_name = name or fn.__qualname__

        if inspect.iscoroutinefunction(fn):

            @functools.wraps(fn)
            async def async_wrapper(*args, **kwargs):
                started = _safe_start(fn, kind, span_name, args, kwargs)
                try:
                    result = await fn(*args, **kwargs)
                except BaseException as exc:
                    _safe_finish(started, error=exc)
                    raise
                _safe_finish(started, output=result)
                return result

            return async_wrapper

        @functools.wraps(fn)
        def sync_wrapper(*args, **kwargs):
            started = _safe_start(fn, kind, span_name, args, kwargs)
            try:
                result = fn(*args, **kwargs)
            except BaseException as exc:
                _safe_finish(started, error=exc)
                raise
            _safe_finish(started, output=result)
            return result

        return sync_wrapper

    return decorator(func) if func is not None else decorator


def record_llm(model: str, tokens_in: int = 0, tokens_out: int = 0) -> None:
    """Attach the model and token usage to the current @trace(kind="llm") span.

    Calling it more than once in the same span adds the tokens up.
    """
    span = _current.get()
    if span is None:
        if _client.get_exporter() is not None:
            logger.warning("flightrecorder: record_llm() called outside a traced function, ignored")
        return
    if span.kind != "llm":
        logger.warning('flightrecorder: record_llm() called in a %r span, use @trace(kind="llm")', span.kind)
        return
    span.model = model
    span.tokens_in += int(tokens_in)
    span.tokens_out += int(tokens_out)
