"""Deterministic, bounded curriculum decisions.

An optional language model may propose parameters, but this module owns the final
decision so the exercise generator never receives an unsafe jump.
"""

from __future__ import annotations

from ..schemas import CurriculumRequest, CurriculumResponse, TrainingParams


SKILLS = ("tempo", "note_reading", "scales", "chords", "grand_stave")
# The requested product baseline is 40 BPM; all other bands are the supplied matrix.
TEMPO_BANDS = {1: (40, 60, 2, 180), 2: (61, 70, 3, 165), 3: (71, 80, 3, 150), 4: (81, 90, 4, 140), 5: (91, 100, 4, 130), 6: (101, 112, 4, 120), 7: (113, 124, 4, 110), 8: (125, 136, 5, 100), 9: (137, 148, 5, 90), 10: (149, 165, 5, 85)}
READING_RANGES = {
    1: {"treble": ("C4", "E4"), "bass": ("A3", "C4")}, 2: {"treble": ("C4", "G4"), "bass": ("F3", "C4")},
    3: {"treble": ("C4", "C5"), "bass": ("C3", "C4")}, 4: {"treble": ("B3", "E5"), "bass": ("A2", "D4")},
    5: {"treble": ("A3", "G5"), "bass": ("F2", "E4")}, 6: {"treble": ("G3", "A5"), "bass": ("E2", "F4")},
    7: {"treble": ("F3", "C6"), "bass": ("C2", "G4")}, 8: {"treble": ("E3", "E6"), "bass": ("A1", "A4")},
    9: {"treble": ("C3", "G6"), "bass": ("F1", "B4")}, 10: {"treble": ("C3", "C7"), "bass": ("A0", "C5")},
}
KEYS_BY_LEVEL = {1: "C Major", 2: "A Minor", 3: "G Major", 4: "F Major", 5: "D Major", 6: "Bb Major", 7: "A Major", 8: "Eb Major", 9: "E Major", 10: "Ab Major"}
POLYPHONY_BY_LEVEL = {1: 1, 2: 1, 3: 2, 4: 2, 5: 2, 6: 3, 7: 3, 8: 3, 9: 4, 10: 4}


def _level(levels: dict[str, int], skill: str) -> int:
    return max(1, min(10, int(levels.get(skill, 1))))


def baseline_params(hand_mode: str = "treble", skill_levels: dict[str, int] | None = None) -> TrainingParams:
    levels = {skill: _level(skill_levels or {}, skill) for skill in SKILLS}
    reading = levels["note_reading"]
    hand = "bass" if hand_mode == "bass" else "treble"
    note_range = READING_RANGES[reading][hand]
    if hand_mode == "grand_stave":
        note_range = (READING_RANGES[reading]["bass"][0], READING_RANGES[reading]["treble"][1])
    tempo_level = levels["tempo"]
    low, _, _, tolerance = TEMPO_BANDS[tempo_level]
    return TrainingParams(
        tempo_bpm=low,
        scale=KEYS_BY_LEVEL[levels["scales"]],
        note_range=note_range,
        max_polyphony=POLYPHONY_BY_LEVEL[levels["chords"]],
        rhythmic_subdivision="eighth" if reading >= 4 else "quarter",
        timing_tolerance_ms=tolerance,
        skill_levels=levels,
    )


def _materialize(current: TrainingParams, hand_mode: str, levels: dict[str, int], *, tempo: int | None = None, nudges: int = 0, low_accuracy_windows: int = 0) -> TrainingParams:
    baseline = baseline_params(hand_mode, levels)
    tempo_level = _level(levels, "tempo")
    low, high, _, tolerance = TEMPO_BANDS[tempo_level]
    return baseline.model_copy(update={
        "tempo_bpm": max(low, min(high, tempo if tempo is not None else current.tempo_bpm)),
        "timing_tolerance_ms": tolerance,
        "steady_nudges": nudges,
        "low_accuracy_windows": low_accuracy_windows,
    })


def clamp_recommendation(current: TrainingParams, proposed) -> TrainingParams:
    """Compatibility boundary for optional recommendation sources."""
    allowed_scales = set(KEYS_BY_LEVEL.values())
    return current.model_copy(update={
        "tempo_bpm": max(35, min(220, max(current.tempo_bpm - 6, min(current.tempo_bpm + 5, proposed.tempo_bpm)))),
        "scale": proposed.scale if proposed.scale in allowed_scales else current.scale,
        "max_polyphony": max(1, min(4, proposed.max_polyphony)),
        "rhythmic_subdivision": proposed.rhythmic_subdivision if proposed.rhythmic_subdivision in {"quarter", "eighth"} else current.rhythmic_subdivision,
    })


def _bottleneck(levels: dict[str, int], hand_mode: str) -> str:
    eligible = list(SKILLS if hand_mode == "grand_stave" else ("tempo", "note_reading", "scales", "chords"))
    return min(eligible, key=lambda skill: (_level(levels, skill), SKILLS.index(skill)))


def evaluate(request: CurriculumRequest) -> CurriculumResponse:
    current = request.current_params
    metrics = request.last_4_bars_metrics
    levels = {skill: _level(current.skill_levels, skill) for skill in SKILLS}
    tempo_level = levels["tempo"]
    _, _, step, _ = TEMPO_BANDS[tempo_level]
    bottleneck = _bottleneck(levels, request.hand_mode)

    if metrics.pitch_accuracy_pct < 70:
        if current.low_accuracy_windows >= 1 and levels[bottleneck] > 1:
            levels[bottleneck] -= 1
            params = _materialize(current, request.hand_mode, levels, tempo=None)
            reason = f"Two difficult windows lowered {bottleneck} one level for supported practice."
        else:
            params = _materialize(current, request.hand_mode, levels, tempo=current.tempo_bpm - 6, low_accuracy_windows=1)
            reason = "Accuracy below 70%; tempo reduced by 6 BPM for supportive consolidation."
        return CurriculumResponse(next_params=params, reason=reason, coach_tip="Slow down, look one beat ahead, and aim for relaxed, even strikes.")

    if metrics.pitch_accuracy_pct >= 92 and metrics.timing_precision_ms_std <= 55:
        if current.tempo_bpm + 5 <= TEMPO_BANDS[tempo_level][1]:
            params = _materialize(current, request.hand_mode, levels, tempo=current.tempo_bpm + 5)
            reason = "Fast promotion: accuracy and timing met the mastery threshold; tempo advanced by 5 BPM."
        elif levels[bottleneck] < 10:
            levels[bottleneck] += 1
            params = _materialize(current, request.hand_mode, levels, tempo=None)
            reason = f"Fast promotion: {bottleneck} advanced to Level {levels[bottleneck]}."
        else:
            params = _materialize(current, request.hand_mode, levels, tempo=current.tempo_bpm)
            reason = "Mastery maintained at the current maximum matrix level."
        return CurriculumResponse(next_params=params, reason=reason, coach_tip="Excellent control. Keep your eyes moving ahead of your hands as the pattern grows.")

    if metrics.pitch_accuracy_pct >= 85 and metrics.timing_precision_ms_std <= 75:
        if current.steady_nudges >= 1 and levels[bottleneck] < 10:
            levels[bottleneck] += 1
            params = _materialize(current, request.hand_mode, levels, tempo=None)
            reason = f"Two steady nudges promoted {bottleneck} to Level {levels[bottleneck]}."
        else:
            params = _materialize(current, request.hand_mode, levels, tempo=current.tempo_bpm + step, nudges=current.steady_nudges + 1)
            reason = f"Steady nudge: tempo advanced by {step} BPM within the current level."
        return CurriculumResponse(next_params=params, reason=reason, coach_tip="Nice work. Keep the beat internal and release each note without tension.")

    params = _materialize(current, request.hand_mode, levels, tempo=current.tempo_bpm, nudges=0)
    return CurriculumResponse(next_params=params, reason="Accuracy is consolidating; difficulty is held while a fresh variation is practiced.", coach_tip="Keep the pulse steady and give each note a calm, deliberate preparation.")
