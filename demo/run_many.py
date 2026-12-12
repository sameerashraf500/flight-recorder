"""Run the research assistant on every sample question and send traces.

    sdk\\.venv\\Scripts\\python demo\\run_many.py

Reads FLIGHT_RECORDER_API_KEY and GROQ_API_KEY from the root .env.
Traces go to http://localhost:3000 unless FLIGHT_RECORDER_ENDPOINT is set, e.g.
    $env:FLIGHT_RECORDER_ENDPOINT="https://web-ruby-rho-52.vercel.app"
About 20% of runs fail on purpose (tool timeout, empty search result).
Change which ones with DEMO_SEED.
"""

import os
import random
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import flightrecorder as fr  # noqa: E402
from agent import research  # noqa: E402
from questions import QUESTIONS  # noqa: E402


def load_env(path: Path) -> None:
    """Minimal .env reader; variables already set in the shell win."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            if value.strip():
                os.environ.setdefault(key.strip(), value.strip())


def main() -> None:
    load_env(Path(__file__).parent.parent / ".env")
    os.environ.setdefault("FLIGHT_RECORDER_ENDPOINT", "http://localhost:3000")
    for name in ("FLIGHT_RECORDER_API_KEY", "GROQ_API_KEY"):
        if not os.environ.get(name):
            sys.exit(f"{name} is missing: add it to the .env file in the project root")

    fr.init()
    print(f"Sending traces to {os.environ['FLIGHT_RECORDER_ENDPOINT']}\n")

    rng = random.Random(int(os.environ.get("DEMO_SEED", "7")))
    failing = rng.sample(range(len(QUESTIONS)), k=round(len(QUESTIONS) * 0.2))
    failures = {i: ("timeout" if n % 2 == 0 else "empty") for n, i in enumerate(failing)}

    ok = 0
    for i, question in enumerate(QUESTIONS):
        try:
            answer = research(question, failure=failures.get(i))
            ok += 1
            print(f"OK    {question}\n      {answer.strip()[:120]}")
        except Exception as exc:
            print(f"FAIL  {question}\n      {type(exc).__name__}: {exc}")
        time.sleep(1)  # stay under Groq's free-tier rate limit

    print(f"\n{ok}/{len(QUESTIONS)} runs succeeded. Flushing traces...")
    print("All traces sent." if fr.flush(10) else "Some traces may not have been sent.")


if __name__ == "__main__":
    main()
