"""Optional local Llama adapter.

The app remains fully usable without this extra. Any model response must still be
validated and clamped by ``curriculum.py`` before it reaches a client.
"""

from __future__ import annotations

import os
from pathlib import Path


def available() -> bool:
    return bool(os.getenv("LLAMA_MODEL_PATH") and Path(os.environ["LLAMA_MODEL_PATH"]).is_file())


def explain_unavailable() -> str:
    return "Local Llama is optional and not configured; deterministic curriculum is active."
