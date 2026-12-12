"""Turn any Python value into small, JSON-safe data."""

import dataclasses
import json
from typing import Any

MAX_BYTES = 10_000


def _default(obj: Any) -> Any:
    if hasattr(obj, "model_dump"):  # pydantic v2 models
        try:
            return obj.model_dump()
        except Exception:
            pass
    if dataclasses.is_dataclass(obj) and not isinstance(obj, type):
        return dataclasses.asdict(obj)
    if isinstance(obj, (set, frozenset)):
        return list(obj)
    if isinstance(obj, (bytes, bytearray)):
        return f"<{len(obj)} bytes>"
    return repr(obj)


def to_json_safe(value: Any, max_bytes: int = MAX_BYTES) -> Any:
    """Return a JSON-safe copy of value; anything bigger than max_bytes is cut."""
    try:
        text = json.dumps(value, default=_default, ensure_ascii=False, allow_nan=False)
    except (TypeError, ValueError, RecursionError):  # NaN, circular refs, ...
        text = json.dumps(repr(value), ensure_ascii=False)

    encoded = text.encode("utf-8")
    if len(encoded) <= max_bytes:
        return json.loads(text)
    return {
        "_truncated": True,
        "_original_bytes": len(encoded),
        "preview": encoded[:max_bytes].decode("utf-8", errors="ignore"),
    }
