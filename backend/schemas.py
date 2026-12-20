"""Validated HTTP and WebSocket payloads."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class UserCreate(BaseModel):
    username: str = Field(min_length=1, max_length=64, pattern=r"^[\w.-]+$")


class UserOut(ORMModel):
    id: int
    username: str
    display_name: str | None = None
    placement_completed: bool
    skill_levels: dict
    total_time_played_sec: int
    overall_precision_ms: float
    overall_accuracy_pct: float


class UserUpdate(BaseModel):
    display_name: str = Field(max_length=40)


class SessionCreate(BaseModel):
    user_id: int
    title: str | None = Field(default=None, max_length=255)
    tempo_bpm: int | None = Field(default=None, ge=1, le=400)
    modality: Literal["training_general", "training_focus", "song_practice"] = "training_general"
    focus_ability: Literal["tempo", "note_reading", "scales", "chords", "grand_stave"] | None = None
    hand_mode: Literal["treble", "bass", "grand_stave"] = "treble"


class NoteEvent(BaseModel):
    measure: int = Field(ge=0)
    note_id: str = Field(min_length=1, max_length=128)
    expected_midi: int = Field(ge=0, le=127)
    played_midi: int | None = Field(default=None, ge=0, le=127)
    timing_ms: float | None = None
    outcome: Literal["hit", "drift", "miss"]


class EventBatch(BaseModel):
    events: list[NoteEvent] = Field(max_length=256)


class RewindRequest(BaseModel):
    current_measure: int = Field(ge=0)


class SessionOut(ORMModel):
    id: int
    user_id: int
    modality: str
    hand_mode: str
    title: str | None = None
    tempo_bpm: int | None = None
    duration_sec: int = 0
    notes_attempted: int
    notes_hit: int
    accuracy_pct: float
    precision_jitter_ms: float
    started_at: datetime
    ended_at: datetime | None


class TrainingParams(BaseModel):
    tempo_bpm: int = Field(default=40, ge=35, le=220)
    scale: str = "C Major"
    note_range: tuple[str, str] = ("C4", "E4")
    max_polyphony: int = Field(default=1, ge=1, le=4)
    rhythmic_subdivision: Literal["quarter", "eighth"] = "quarter"
    timing_tolerance_ms: int = Field(default=180, ge=50, le=250)
    skill_levels: dict[str, int] = Field(
        default_factory=lambda: {"tempo": 1, "note_reading": 1, "scales": 1, "chords": 1, "grand_stave": 1}
    )
    steady_nudges: int = Field(default=0, ge=0, le=2)
    low_accuracy_windows: int = Field(default=0, ge=0, le=2)


class MeasureMetrics(BaseModel):
    pitch_accuracy_pct: float = Field(ge=0, le=100)
    timing_precision_ms_std: float = Field(ge=0)
    mean_reaction_latency_ms: float = Field(ge=0)
    missed_notes_by_pitch: dict[str, int] = Field(default_factory=dict)


class CurriculumRequest(BaseModel):
    user_id: int | None = None
    modality: str = "pure_training_general"
    hand_mode: str = "treble"
    current_params: TrainingParams
    last_4_bars_metrics: MeasureMetrics


class CurriculumResponse(BaseModel):
    next_params: TrainingParams
    coach_tip: str
    reason: str


class SaveSongRequest(BaseModel):
    import_id: str
    name: str = Field(max_length=500)
    replace: bool = False


class ScoreOut(ORMModel):
    id: int
    title: str
    composer: str | None
    file_path: str
    stave_type: str
    key_signature: str
    time_signature: str
    recommended_bpm: int
    max_polyphony: int
    measure_count: int
    difficulty_tier: int
