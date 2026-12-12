"""Background thread that sends runs and spans to the server in batches.

The agent only puts items on a queue, which never blocks. If the queue is full
or the server is down, items are dropped with a warning.
"""

import json
import logging
import queue
import threading
import time
from typing import Any

import httpx

logger = logging.getLogger("flightrecorder")

_FLUSH = object()
_STOP = object()


class Exporter:
    def __init__(
        self,
        api_key: str,
        endpoint: str,
        *,
        transport: httpx.BaseTransport | None = None,
        max_batch_items: int = 100,
        max_batch_bytes: int = 800_000,  # server limit is 1 MB
        flush_interval: float = 1.0,
        max_queue: int = 10_000,
        timeout: float = 5.0,
    ) -> None:
        self._url = endpoint.rstrip("/") + "/api/ingest"
        self._client = httpx.Client(
            timeout=timeout,
            transport=transport,
            headers={"Authorization": f"Bearer {api_key}"},
        )
        self._max_items = max_batch_items
        self._max_bytes = max_batch_bytes
        self._interval = flush_interval
        self._queue: queue.Queue = queue.Queue(maxsize=max_queue)
        self._thread = threading.Thread(target=self._run, name="flightrecorder-exporter", daemon=True)
        self._thread.start()

    def enqueue(self, kind: str, item: dict[str, Any]) -> None:
        """kind is "runs" or "spans"."""
        try:
            self._queue.put_nowait((kind, item, len(json.dumps(item))))
        except queue.Full:
            logger.warning("flightrecorder: queue full, dropped one %s item", kind[:-1])

    def flush(self, timeout: float = 5.0) -> bool:
        """Send everything queued so far. Returns False on timeout."""
        done = threading.Event()
        try:
            self._queue.put((_FLUSH, done, 0), timeout=timeout)
        except queue.Full:
            return False
        return done.wait(timeout)

    def shutdown(self, timeout: float = 5.0) -> None:
        self.flush(timeout)
        try:
            self._queue.put((_STOP, None, 0), timeout=timeout)
        except queue.Full:
            pass
        self._thread.join(timeout)
        self._client.close()

    def _run(self) -> None:
        runs: list[dict] = []
        spans: list[dict] = []
        size = 0
        deadline = 0.0

        def send_batch() -> None:
            nonlocal runs, spans, size
            self._send(runs, spans)
            runs, spans, size = [], [], 0

        while True:
            wait = max(0.0, deadline - time.monotonic()) if (runs or spans) else None
            try:
                kind, item, nbytes = self._queue.get(timeout=wait)
            except queue.Empty:
                send_batch()
                continue

            if kind is _FLUSH:
                send_batch()
                item.set()
                continue
            if kind is _STOP:
                send_batch()
                return

            if not (runs or spans):
                deadline = time.monotonic() + self._interval
            (runs if kind == "runs" else spans).append(item)
            size += nbytes
            if (
                len(runs) + len(spans) >= self._max_items
                or size >= self._max_bytes
                or time.monotonic() >= deadline
            ):
                send_batch()

    def _send(self, runs: list[dict], spans: list[dict]) -> None:
        if not runs and not spans:
            return
        try:
            resp = self._client.post(self._url, json={"runs": runs, "spans": spans})
            if resp.status_code >= 400:
                logger.warning(
                    "flightrecorder: server returned %s, dropped %d items: %s",
                    resp.status_code,
                    len(runs) + len(spans),
                    resp.text[:300],
                )
        except Exception as exc:  # never let a network problem reach the agent
            logger.warning(
                "flightrecorder: could not reach %s (%s), dropped %d items",
                self._url,
                exc.__class__.__name__,
                len(runs) + len(spans),
            )
