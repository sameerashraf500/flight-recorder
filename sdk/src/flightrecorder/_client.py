"""init(), flush() and shutdown(): the global exporter the decorators send to."""

import atexit
import logging
import os

import httpx

from ._exporter import Exporter

logger = logging.getLogger("flightrecorder")

_exporter: Exporter | None = None
_atexit_registered = False


def init(
    api_key: str | None = None,
    endpoint: str | None = None,
    *,
    _transport: httpx.BaseTransport | None = None,  # for tests
) -> None:
    """Start sending traces.

    api_key defaults to FLIGHT_RECORDER_API_KEY, endpoint (the web app's base
    URL, e.g. https://your-app.vercel.app) to FLIGHT_RECORDER_ENDPOINT.
    Without both, tracing stays off and decorated functions run as normal.
    """
    global _exporter, _atexit_registered

    api_key = api_key or os.environ.get("FLIGHT_RECORDER_API_KEY")
    endpoint = endpoint or os.environ.get("FLIGHT_RECORDER_ENDPOINT")
    if not api_key or not endpoint:
        logger.warning("flightrecorder: api_key or endpoint missing, tracing is off")
        return

    if _exporter is not None:
        _exporter.shutdown()
    _exporter = Exporter(api_key, endpoint, transport=_transport)

    if not _atexit_registered:
        atexit.register(shutdown, 3.0)
        _atexit_registered = True


def get_exporter() -> Exporter | None:
    return _exporter


def flush(timeout: float = 5.0) -> bool:
    """Send everything recorded so far. Returns False on timeout or when off."""
    return _exporter.flush(timeout) if _exporter else False


def shutdown(timeout: float = 5.0) -> None:
    """Flush and stop the background thread. Called automatically at exit."""
    global _exporter
    if _exporter is not None:
        _exporter.shutdown(timeout)
        _exporter = None
