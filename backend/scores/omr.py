"""Turn uploaded files into MusicXML, using homr for pictures and PDFs.

homr runs as a separate process: it is memory hungry, can take a while, and can
be cancelled without affecting the trainer.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import io
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import uuid

from PIL import Image, ImageOps, UnidentifiedImageError
from pillow_heif import register_heif_opener

from .library import ScoreError, clean_name, read_musicxml, score_title

register_heif_opener()
Image.init()  # load every format up front so they can be named below
PICTURE_FORMATS = ("PNG", "JPEG", "WEBP", "HEIF", "AVIF", "TIFF", "BMP", "GIF")
HOMR = [sys.executable, "-c", "from homr.main import main; main()"]


@dataclass
class ImportJob:
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    status: str = "working"  # working | ready | failed
    message: str = "Waiting to start…"
    proposed_name: str = ""
    musicxml: bytes | None = None
    recognised: bool = False
    folder: Path | None = None
    process: subprocess.Popen | None = None
    cancelled: bool = False

    def view(self) -> dict:
        return {
            "id": self.id,
            "status": self.status,
            "message": self.message,
            "proposed_name": self.proposed_name,
            "recognised": self.recognised,
            "musicxml": self.musicxml.decode("utf-8", "replace") if self.status == "ready" and self.musicxml else None,
        }


_jobs: dict[str, ImportJob] = {}
_one_at_a_time = threading.Lock()


def get_job(job_id: str) -> ImportJob | None:
    return _jobs.get(job_id)


def start_import(files: list[tuple[str, bytes]]) -> ImportJob:
    """Begin importing uploaded ``(name, data)`` pairs. Several pages form one song."""
    if not files:
        raise ScoreError("Choose a file first.")
    files = sorted(files, key=lambda item: _natural(item[0]))
    kinds = [_kind(name, data) for name, data in files]
    job = ImportJob()
    fallback = clean_name(Path(files[0][0]).stem) or "My song"
    if any(kind in {".xml", ".mxl"} for kind in kinds):
        if len(files) > 1:
            raise ScoreError("Load one MusicXML file at a time.")
        job.musicxml = read_musicxml(files[0][1], kinds[0])
        _finish(job, fallback)
    else:
        job.folder = Path(tempfile.mkdtemp(prefix="mutzolka-omr-"))
        try:
            pages = [_store_page(job.folder, index, kind, name, data) for index, (kind, (name, data)) in enumerate(zip(kinds, files))]
        except ScoreError:
            shutil.rmtree(job.folder, ignore_errors=True)
            raise
        job.recognised = True
        threading.Thread(target=_recognise, args=(job, pages, fallback), daemon=True).start()
    _jobs[job.id] = job
    return job


def discard(job_id: str) -> None:
    job = _jobs.pop(job_id, None)
    if not job:
        return
    job.cancelled = True
    if job.process and job.process.poll() is None:
        job.process.kill()


def _kind(name: str, data: bytes) -> str:
    """Identify a file by its content: downloaded pictures often have the wrong extension."""
    suffix = Path(name).suffix.lower()
    if not data:
        raise ScoreError(f"{name} is empty. If it is stored in iCloud, download it first.")
    if b"%PDF" in data[:1024]:
        return ".pdf"
    if data[:4] == b"PK\x03\x04" and suffix == ".mxl":
        return ".mxl"
    if suffix in {".musicxml", ".xml"} or data[:64].lstrip(b"\xef\xbb\xbf \t\r\n").startswith(b"<?xml"):
        return ".xml"
    return "picture"


def _store_page(folder: Path, index: int, kind: str, name: str, data: bytes) -> Path:
    if kind == ".pdf":
        path = folder / f"page{index:03d}.pdf"
        path.write_bytes(data)
        return path
    try:
        with Image.open(io.BytesIO(data), formats=PICTURE_FORMATS) as picture:
            # Phone photos carry their rotation as metadata, and a transparent
            # background would otherwise turn black.
            page = ImageOps.exif_transpose(picture).convert("RGBA")
            flat = Image.new("RGBA", page.size, "white")
            flat.alpha_composite(page)
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise ScoreError(f"{name} could not be read. Use a PDF, a picture (JPG, PNG, WebP, HEIC…) or a MusicXML file.") from error
    path = folder / f"page{index:03d}.png"
    flat.convert("RGB").save(path)
    return path


def _recognise(job: ImportJob, pages: list[Path], fallback: str) -> None:
    try:
        with _one_at_a_time:
            if job.cancelled:
                return
            job.message = "Preparing the score…"
            job.process = subprocess.Popen(
                [*HOMR, *map(str, pages)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                stdin=subprocess.DEVNULL,
                text=True,
                errors="replace",
                env={**os.environ, "PYTHONUNBUFFERED": "1"},
            )
            if job.cancelled:
                job.process.kill()
            code = _follow(job)
        if job.cancelled:
            return
        result = next(iter(job.folder.glob("*.musicxml")), None)
        if code == 2 or (code == 0 and result is None):
            raise ScoreError("No music staves were found. Try a sharper, straighter picture with good light.")
        if code != 0 or result is None:
            raise ScoreError("The score could not be recognised. Try a clearer picture or a PDF.")
        job.musicxml = read_musicxml(result.read_bytes(), ".musicxml")
        _finish(job, fallback)
    except ScoreError as error:
        job.status, job.message = "failed", str(error)
    except Exception as error:  # noqa: BLE001 - the player must not wait forever
        job.status, job.message = "failed", f"Recognition stopped unexpectedly: {error}"
    finally:
        shutil.rmtree(job.folder, ignore_errors=True)


def _follow(job: ImportJob) -> int:
    total = page = 0
    assert job.process and job.process.stderr
    for line in job.process.stderr:
        if match := re.match(r"Merging (\d+) files", line):
            total = int(match[1])
        elif line.startswith("Processing "):
            page += 1
            job.message = f"Reading page {page} of {total or 1}…"
        elif line.startswith("Downloading"):
            job.message = "Downloading the recognition models (first time only)…"
    return job.process.wait()


def _finish(job: ImportJob, fallback: str) -> None:
    title = clean_name(score_title(job.musicxml))
    # A one-letter "title" is a recognition glitch rather than a name.
    job.proposed_name = title if len(title) > 1 else fallback
    job.status, job.message = "ready", "Ready to save."


def _natural(name: str) -> list:
    return [(0, int(part), "") if part.isdigit() else (1, 0, part.casefold()) for part in re.split(r"(\d+)", name)]
