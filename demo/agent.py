"""A small research assistant traced with Flight Recorder.

research() -> plan_query() -> web_search() (mock tool) -> write_answer() (Groq LLM)
"""

import os
import random
import time

import httpx

import flightrecorder as fr

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
GROQ_MODEL = "openai/gpt-oss-20b"

# Canned search results, so the demo needs no search API key.
_RESULTS = {
    "python": [
        "Python 3.13 added an experimental free-threaded build without the GIL.",
        "asyncio lets one thread run many I/O-bound tasks concurrently.",
    ],
    "postgres": [
        "Postgres indexes speed up reads but slow down writes slightly.",
        "Connection poolers like PgBouncer share a few database connections between many clients.",
    ],
    "llm": [
        "LLM API cost is usually billed per million input and output tokens.",
        "Prompt caching can cut input cost for repeated context by up to 90%.",
    ],
    "agent": [
        "An AI agent is an LLM in a loop that chooses tools to reach a goal.",
        "Observability for agents means recording every step, tool call and LLM call.",
    ],
}
_GENERAL = [
    "Breaking a problem into small, testable steps reduces mistakes.",
    "Measuring latency at p50 and p95 shows both typical and worst-case speed.",
]


class ToolTimeout(Exception):
    pass


@fr.trace(kind="step")
def plan_query(question: str) -> str:
    words = [w.strip("?.,!").lower() for w in question.split()]
    return " ".join(w for w in words if len(w) > 2)


@fr.trace(kind="tool")
def web_search(query: str, failure: str | None = None) -> list[str]:
    time.sleep(random.uniform(0.2, 0.8))
    if failure == "timeout":
        time.sleep(1.0)
        raise ToolTimeout("web_search timed out after 5s (search provider did not respond)")
    if failure == "empty":
        return []
    hits = [snippet for key, snippets in _RESULTS.items() if key in query for snippet in snippets]
    return hits or _GENERAL


@fr.trace(kind="llm")
def write_answer(question: str, results: list[str]) -> str:
    sources = "\n".join(f"- {r}" for r in results)
    resp = httpx.post(
        GROQ_URL,
        headers={"Authorization": f"Bearer {os.environ['GROQ_API_KEY']}"},
        json={
            "model": GROQ_MODEL,
            "reasoning_effort": "low",
            "max_completion_tokens": 1024,
            "messages": [
                {"role": "system", "content": "Answer in 2-3 sentences using only the sources."},
                {"role": "user", "content": f"Sources:\n{sources}\n\nQuestion: {question}"},
            ],
        },
        timeout=30,
    )
    resp.raise_for_status()
    data = resp.json()
    usage = data.get("usage", {})
    fr.record_llm(GROQ_MODEL, usage.get("prompt_tokens", 0), usage.get("completion_tokens", 0))
    return data["choices"][0]["message"]["content"]


@fr.trace(kind="step", name="research_assistant")
def research(question: str, failure: str | None = None) -> str:
    """failure: None, "timeout" or "empty" (to make the demo show errors)."""
    query = plan_query(question)
    results = web_search(query, failure=failure)
    if not results:
        raise ValueError(f"No search results for query {query!r}, cannot answer")
    return write_answer(question, results)
