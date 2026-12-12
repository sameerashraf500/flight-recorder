import json

import httpx
import pytest

import flightrecorder as fr


class Collector:
    """Fake server: records every batch the SDK sends."""

    def __init__(self):
        self.requests: list[httpx.Request] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return httpx.Response(200, json={"ok": True})

    @property
    def runs(self) -> list[dict]:
        return [r for req in self.requests for r in json.loads(req.content)["runs"]]

    @property
    def spans(self) -> list[dict]:
        return [s for req in self.requests for s in json.loads(req.content)["spans"]]

    def span(self, name: str) -> dict:
        return next(s for s in self.spans if s["name"] == name)


@pytest.fixture
def collector():
    c = Collector()
    fr.init(api_key="fr_test", endpoint="http://test.local", _transport=httpx.MockTransport(c.handler))
    yield c
    fr.shutdown()
