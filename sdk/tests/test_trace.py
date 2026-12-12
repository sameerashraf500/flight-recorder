import asyncio
import json
import logging
import time

import httpx
import pytest

import flightrecorder as fr
from flightrecorder._serialize import to_json_safe


@fr.trace(kind="tool")
def search_docs(query):
    return ["doc about " + query]


@fr.trace(kind="llm", name="chat")
def ask_llm(prompt):
    fr.record_llm("openai/gpt-oss-120b", tokens_in=100, tokens_out=20)
    fr.record_llm("openai/gpt-oss-120b", tokens_in=50, tokens_out=5)  # adds up
    return "answer"


@fr.trace
def agent(question):
    docs = search_docs(question)
    return ask_llm(f"{docs} {question}")


def test_nested_spans_make_one_run(collector):
    assert agent("refunds") == "answer"
    assert fr.flush()

    root, tool, llm = collector.span("agent"), collector.span("search_docs"), collector.span("chat")
    assert root["parent_id"] is None
    assert tool["parent_id"] == root["id"] and llm["parent_id"] == root["id"]
    assert {root["run_id"], tool["run_id"], llm["run_id"]} == {root["run_id"]}
    assert root["kind"] == "step" and tool["kind"] == "tool" and llm["kind"] == "llm"

    assert tool["input"] == {"query": "refunds"}
    assert tool["output"] == ["doc about refunds"]
    assert (llm["model"], llm["tokens_in"], llm["tokens_out"]) == ("openai/gpt-oss-120b", 150, 25)
    assert all(s["started_at"] <= s["ended_at"] for s in collector.spans)

    # run sent at start ("running") and at end ("success")
    statuses = [r["status"] for r in collector.runs if r["id"] == root["run_id"]]
    assert statuses == ["running", "success"]
    assert collector.requests[0].headers["authorization"] == "Bearer fr_test"
    assert str(collector.requests[0].url) == "http://test.local/api/ingest"


def test_exception_is_recorded_and_reraised(collector):
    @fr.trace(kind="tool")
    def broken():
        raise ValueError("boom")

    @fr.trace
    def run():
        broken()

    with pytest.raises(ValueError, match="boom"):
        run()
    fr.flush()

    assert collector.span("test_exception_is_recorded_and_reraised.<locals>.broken")["error"] == "ValueError: boom"
    assert collector.runs[-1]["status"] == "error"


def test_async_functions_and_concurrent_tasks(collector):
    @fr.trace(kind="tool")
    async def fetch(n):
        await asyncio.sleep(0.01)
        return n * 2

    @fr.trace(name="async-agent")
    async def agent_async(n):
        return await fetch(n)

    async def main():
        return await asyncio.gather(agent_async(1), agent_async(2))

    assert asyncio.run(main()) == [2, 4]
    fr.flush()

    roots = [s for s in collector.spans if s["name"] == "async-agent"]
    children = [s for s in collector.spans if s["kind"] == "tool"]
    assert len(roots) == 2 and len({r["run_id"] for r in roots}) == 2  # one run per task
    for child in children:
        parent = next(r for r in roots if r["id"] == child["parent_id"])
        assert child["run_id"] == parent["run_id"]


def test_server_down_does_not_break_or_slow_the_agent(caplog):
    def slow_and_down(request):
        time.sleep(0.5)
        raise httpx.ConnectError("server down")

    fr.init(api_key="k", endpoint="http://down.local", _transport=httpx.MockTransport(slow_and_down))
    try:
        start = time.monotonic()
        for _ in range(20):
            assert agent("x") == "answer"
        assert time.monotonic() - start < 0.5  # the agent never waits for the network

        with caplog.at_level(logging.WARNING, logger="flightrecorder"):
            fr.flush(timeout=5)
        assert "could not reach" in caplog.text
    finally:
        fr.shutdown()


def test_server_error_is_logged_not_raised(caplog):
    fr.init(api_key="k", endpoint="http://x.local", _transport=httpx.MockTransport(lambda r: httpx.Response(401)))
    try:
        with caplog.at_level(logging.WARNING, logger="flightrecorder"):
            agent("x")
            fr.flush()
        assert "server returned 401" in caplog.text
    finally:
        fr.shutdown()


def test_without_init_decorators_do_nothing():
    fr.shutdown()
    assert agent("x") == "answer"
    fr.record_llm("m", 1, 1)  # no error outside a span either


def test_record_llm_in_wrong_span_kind_is_ignored(collector, caplog):
    @fr.trace(kind="tool")
    def tool():
        fr.record_llm("m", 10, 10)

    with caplog.at_level(logging.WARNING, logger="flightrecorder"):
        tool()
    fr.flush()
    assert collector.spans[0]["tokens_in"] == 0
    assert "use @trace(kind=\"llm\")" in caplog.text


def test_large_and_odd_values_are_json_safe(collector):
    class Thing:
        def __repr__(self):
            return "<Thing>"

    @fr.trace
    def big(data, obj):
        return {"nan": float("nan")}

    big("x" * 50_000, Thing())
    fr.flush()

    span = collector.span("test_large_and_odd_values_are_json_safe.<locals>.big")
    assert span["input"]["_truncated"] is True
    assert span["input"]["_original_bytes"] > 50_000
    assert len(span["input"]["preview"].encode()) <= 10_000
    assert span["output"] == "{'nan': nan}"  # NaN is not valid JSON, so it falls back to repr


def test_to_json_safe_handles_common_types():
    from dataclasses import dataclass

    @dataclass
    class Point:
        x: int
        y: int

    assert to_json_safe({"p": Point(1, 2), "s": {3}, "b": b"abc", "t": (1, 2)}) == {
        "p": {"x": 1, "y": 2},
        "s": [3],
        "b": "<3 bytes>",
        "t": [1, 2],
    }
    loop = []
    loop.append(loop)
    assert isinstance(to_json_safe(loop), str)  # circular reference falls back to repr


def test_large_batches_are_split(collector):
    @fr.trace
    def tiny(i):
        return i

    for i in range(250):
        tiny(i)
    fr.flush()

    assert len(collector.spans) == 250
    for request in collector.requests:
        body = json.loads(request.content)
        assert len(body["runs"]) + len(body["spans"]) <= 100
