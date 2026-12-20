"""Offline MusicXML score triage using the documented weighted difficulty matrix."""

from __future__ import annotations

import argparse
from pathlib import Path
import xml.etree.ElementTree as ET


KEY_NAMES = {-7: "Cb Major", -6: "Gb Major", -5: "Db Major", -4: "Ab Major", -3: "Eb Major", -2: "Bb Major", -1: "F Major", 0: "C Major", 1: "G Major", 2: "D Major", 3: "A Major", 4: "E Major", 5: "B Major", 6: "F# Major", 7: "C# Major"}
TEMPO_BY_TIER = {1: 40, 2: 61, 3: 71, 4: 81, 5: 91, 6: 101, 7: 113, 8: 125, 9: 137, 10: 149}


def triage_musicxml(path: Path) -> dict:
    """Calculate the specification's five-component 1-10 MusicXML difficulty tier."""
    root = ET.parse(path).getroot()
    values = list(root.iter())
    title = next((node.text for node in values if _tag(node) == "work-title" and node.text), path.stem)
    divisions = _first_int(values, "divisions", 1)
    beats = _first_text(values, "beats", "4")
    beat_type = _first_text(values, "beat-type", "4")
    fifths = _first_int(values, "fifths", 0)
    measures = [node for node in values if _tag(node) == "measure"]
    notes = [node for node in values if _tag(node) == "note"]
    max_chord_size = max((_chord_size(measure) for measure in measures), default=1)
    voices_per_measure = [_voice_count(measure) for measure in measures]
    staff_count = max((_first_int(list(measure.iter()), "staves", 1) for measure in measures), default=1)
    clef_signs = [node.text for node in values if _tag(node) == "sign" and node.text]
    is_grand = staff_count > 1 or len(set(clef_signs)) > 1
    max_voices = max(voices_per_measure, default=1)
    rhythm = _rhythm_complexity(notes)
    accidental_density = sum(1 for node in values if _tag(node) == "accidental") / max(1, len(measures))
    ledger_ratio = _ledger_ratio(notes, clef_signs, is_grand)

    stave_score = 10.0 if max_voices >= 3 else 7.0 if is_grand and max_voices >= 2 else 4.0 if is_grand else 1.0
    poly_score = min(10.0, 1.0 + 2.25 * (max_chord_size - 1))
    key_score = 1.0 + 1.3 * abs(fifths) + 1.5 * accidental_density
    range_score = min(10.0, 1.0 + 9.0 * ledger_ratio)
    draw = 0.25 * stave_score + 0.20 * poly_score + 0.20 * rhythm + 0.20 * key_score + 0.15 * range_score
    tier = min(10, max(1, round(draw)))
    stave_type = "grand_stave" if is_grand else "bass" if clef_signs and clef_signs[0] == "F" else "treble"
    return {
        "title": title,
        "file_path": str(path),
        "stave_type": stave_type,
        "key_signature": KEY_NAMES.get(fifths, "C Major"),
        "time_signature": f"{beats}/{beat_type}",
        "recommended_bpm": TEMPO_BY_TIER[tier],
        "max_polyphony": max_chord_size,
        "measure_count": len(measures),
        "difficulty_tier": tier,
        "metadata_extra": {
            "divisions": divisions,
            "source": "difficulty_matrix_v1",
            "draw": round(draw, 3),
            "components": {"stave": stave_score, "polyphony": poly_score, "rhythm": rhythm, "key": key_score, "range": range_score},
        },
    }


def _tag(node: ET.Element) -> str:
    return node.tag.rsplit("}", 1)[-1]


def _first_text(nodes: list[ET.Element], name: str, default: str) -> str:
    return next((node.text for node in nodes if _tag(node) == name and node.text), default)


def _first_int(nodes: list[ET.Element], name: str, default: int) -> int:
    try:
        return int(_first_text(nodes, name, str(default)))
    except ValueError:
        return default


def _children(node: ET.Element, name: str) -> list[ET.Element]:
    return [child for child in node if _tag(child) == name]


def _chord_size(measure: ET.Element) -> int:
    largest = current = 0
    for note in _children(measure, "note"):
        if not _children(note, "pitch"):
            continue
        if _children(note, "chord"):
            current += 1
        else:
            current = 1
        largest = max(largest, current)
    return largest or 1


def _voice_count(measure: ET.Element) -> int:
    return len({node.text for note in _children(measure, "note") for node in _children(note, "voice") if node.text}) or 1


def _rhythm_complexity(notes: list[ET.Element]) -> float:
    score = 1.0
    for note in notes:
        note_type = _first_text(list(note), "type", "quarter")
        if note_type in {"32nd", "64th"}:
            score = max(score, 10.0)
        elif note_type == "16th":
            score = max(score, 9.0)
        elif _children(note, "time-modification") or (note_type == "eighth" and _children(note, "dot")):
            score = max(score, 6.5)
        elif note_type == "eighth":
            score = max(score, 3.5)
    return score


def _ledger_ratio(notes: list[ET.Element], clef_signs: list[str], is_grand: bool) -> float:
    if not notes:
        return 0.0
    ledger_notes = pitched_notes = 0
    default_clef = clef_signs[0] if clef_signs else "G"
    for note in notes:
        midi = _midi(note)
        if midi is None:
            continue
        pitched_notes += 1
        staff_text = _first_text(list(note), "staff", "")
        clef = "F" if is_grand and staff_text == "2" else default_clef
        low, high = (43, 57) if clef == "F" else (64, 77)
        if midi < low or midi > high:
            ledger_notes += 1
    return ledger_notes / pitched_notes if pitched_notes else 0.0


def _midi(note: ET.Element) -> int | None:
    pitch = next(iter(_children(note, "pitch")), None)
    if pitch is None:
        return None
    step = _first_text(list(pitch), "step", "")
    octave = _first_text(list(pitch), "octave", "")
    if step not in "CDEFGAB" or not octave:
        return None
    alter = _first_int(_children(pitch, "alter"), "alter", 0)
    return 12 * (int(octave) + 1) + {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[step] + alter


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Print a weighted difficulty-matrix triage for a MusicXML file")
    parser.add_argument("musicxml", type=Path)
    args = parser.parse_args()
    print(triage_musicxml(args.musicxml))
