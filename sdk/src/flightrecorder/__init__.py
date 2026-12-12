"""Flight Recorder: record every step of your AI agent runs."""

from ._client import flush, init, shutdown
from ._trace import record_llm, trace

__all__ = ["init", "trace", "record_llm", "flush", "shutdown"]
__version__ = "0.1.0"
