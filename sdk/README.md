# flightrecorder

Python SDK for Flight Recorder, open-source observability for AI agents. It records
each run of your agent as a tree of spans (steps, tool calls, LLM calls) and sends
them to your Flight Recorder app, where you see cost, latency, errors and an eval score.

## Install

```bash
pip install -e ./sdk   # from this repo (PyPI release coming later)
```

## Use

```python
import flightrecorder as fr

fr.init(api_key="fr_...", endpoint="https://your-app.vercel.app")
# or set FLIGHT_RECORDER_API_KEY and FLIGHT_RECORDER_ENDPOINT and call fr.init()

@fr.trace(kind="tool")
def search_docs(query: str) -> list[str]:
    return ["Refunds are possible within 45 days."]

@fr.trace(kind="llm")
def ask_llm(prompt: str) -> str:
    response = client.chat.completions.create(model="openai/gpt-oss-120b", messages=[...])
    fr.record_llm("openai/gpt-oss-120b", response.usage.prompt_tokens, response.usage.completion_tokens)
    return response.choices[0].message.content

@fr.trace  # the outermost traced call becomes the run
def answer(question: str) -> str:
    docs = search_docs(question)
    return ask_llm(f"{docs}\n\n{question}")

answer("Can I get a refund after 30 days?")
```

Async functions work the same way (`@fr.trace` on `async def`).

## How it behaves

- **Runs and spans:** the outermost traced call starts a run and is its root span; traced
  calls inside it become child spans (`parent_id`). Concurrent asyncio tasks get their
  own runs.
- **Captured data:** start and end time, inputs (function arguments), output, and
  exceptions (`"ValueError: ..."`; the exception is re-raised). Values are made
  JSON-safe and cut at 10 KB.
- **Never breaks your agent:** spans go on a queue and a background thread sends them in
  batches. If the server is down or slow, it logs a warning and drops them. Remaining
  spans are flushed at exit (or call `fr.flush()`).
- **Without `init()`** (or without key and endpoint) the decorators do nothing.

## Develop

```bash
cd sdk
python -m venv .venv
.venv\Scripts\activate        # Windows; on macOS/Linux: source .venv/bin/activate
pip install -e ".[dev]"
pytest
```
