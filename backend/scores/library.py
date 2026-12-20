"""The player's song library: files in ``score_files/`` plus bundled starters.

Songs are stored as plain MusicXML and named by their file name, so the folder
can be edited by hand (for example after correcting a score in MuseScore).
"""

from __future__ import annotations

import io
import os
from pathlib import Path
import re
import unicodedata
import xml.etree.ElementTree as ET
import zipfile

PROJECT = Path(__file__).resolve().parents[2]
SONG_SUFFIXES = {".musicxml", ".xml"}
MAX_XML_BYTES = 30 * 1024 * 1024


class ScoreError(ValueError):
    """A problem the player can understand and act on."""


def songs_dir() -> Path:
    return Path(os.getenv("SCORE_FILES_DIR") or PROJECT / "score_files")


def _folders() -> dict[str, Path]:
    return {"mine": songs_dir(), "starter": PROJECT / "scores_repo"}


def list_songs() -> list[dict]:
    songs = []
    for group, folder in _folders().items():
        if not folder.is_dir():
            continue
        files = [path for path in folder.iterdir() if path.suffix.lower() in SONG_SUFFIXES and not path.name.startswith(".")]
        for path in sorted(files, key=lambda item: item.name.casefold()):
            title = path.stem
            if group == "starter":
                try:
                    title = score_title(path.read_bytes()) or title
                except (OSError, ScoreError):
                    continue
            songs.append({"group": group, "file": path.name, "title": title})
    return songs


def song_path(group: str, file: str) -> Path | None:
    """Resolve a listed song; anything that is not a direct, listed file is refused."""
    folder = _folders().get(group)
    if folder is None or not folder.is_dir():
        return None
    return next((path for path in folder.iterdir() if path.name == file and path.suffix.lower() in SONG_SUFFIXES and path.is_file()), None)


def clean_name(name: str) -> str:
    """Turn a typed or recognised title into a safe file name, keeping accents."""
    name = unicodedata.normalize("NFC", name)
    name = "".join(" " if unicodedata.category(char).startswith("C") else char for char in name)
    name = re.sub(r'[/\\:*?"<>|]+', " ", name)
    name = re.sub(r"\s+", " ", name).strip(" .")
    # Stay below the 255-byte file name limit even with accented titles.
    while len(name.encode()) > 180:
        name = name[:-1]
    return name.strip(" .")


def save_song(name: str, xml: bytes, replace: bool = False) -> dict:
    clean = clean_name(name)
    if not clean:
        raise ScoreError("Please type a name for the song.")
    folder = songs_dir()
    folder.mkdir(parents=True, exist_ok=True)
    existing = next((path for path in folder.iterdir() if path.suffix.lower() in SONG_SUFFIXES and path.stem.casefold() == clean.casefold()), None)
    if existing and not replace:
        raise FileExistsError(clean)
    target = folder / f"{clean}.musicxml"
    temporary = folder / f".{clean}.part"
    temporary.write_bytes(xml)
    temporary.replace(target)
    if existing and existing.name.casefold() != target.name.casefold():
        existing.unlink()
    return {"group": "mine", "file": target.name, "title": clean}


def read_musicxml(data: bytes, suffix: str) -> bytes:
    """Validate an uploaded .musicxml/.xml/.mxl file and return plain MusicXML."""
    if suffix == ".mxl":
        data = _unpack_mxl(data)
    root = _parse(data)
    tag = root.tag.rsplit("}", 1)[-1]
    if tag != "score-partwise":
        raise ScoreError("This file is not a MusicXML score that Mutzolka can read.")
    if not any(node.tag.rsplit("}", 1)[-1] == "pitch" for node in root.iter()):
        raise ScoreError("No notes were found in this score.")
    return data


def score_title(data: bytes) -> str:
    root = _parse(data)
    for wanted in ("work-title", "movement-title"):
        for node in root.iter():
            if node.tag.rsplit("}", 1)[-1] == wanted and node.text and node.text.strip():
                return node.text.strip()
    return ""


def _parse(data: bytes) -> ET.Element:
    try:
        return ET.fromstring(data)
    except (ET.ParseError, ValueError, LookupError) as error:
        raise ScoreError("This file is not valid MusicXML.") from error


def _unpack_mxl(data: bytes) -> bytes:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            container = archive.read("META-INF/container.xml")
            root = next(node for node in _parse(container).iter() if node.tag.rsplit("}", 1)[-1] == "rootfile")
            info = archive.getinfo(root.attrib["full-path"])
            if info.file_size > MAX_XML_BYTES:
                raise ScoreError("This score is too large.")
            return archive.read(info)
    except (zipfile.BadZipFile, KeyError, StopIteration) as error:
        raise ScoreError("This .mxl file could not be opened.") from error
