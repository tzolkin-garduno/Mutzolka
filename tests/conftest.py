"""Point tests at a throwaway database.

The API tests drop every table, so they must never see the real practice data.
This runs before any backend module is imported.
"""

import os
import tempfile
from pathlib import Path

_directory = tempfile.TemporaryDirectory(prefix="mutzolka-tests-")
os.environ["DATABASE_URL"] = f"sqlite:///{Path(_directory.name) / 'test.db'}"
os.environ["SCORE_FILES_DIR"] = str(Path(_directory.name) / "score_files")
