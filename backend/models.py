"""SQLAlchemy persistence models for local practice data."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import DateTime, Float, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


DEFAULT_SKILLS = {"tempo": 1, "note_reading": 1, "scales": 1, "chords": 1, "grand_stave": 1}


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    display_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    placement_completed: Mapped[bool] = mapped_column(default=False)
    total_time_played_sec: Mapped[int] = mapped_column(Integer, default=0)
    total_songs_played: Mapped[int] = mapped_column(Integer, default=0)
    overall_precision_ms: Mapped[float] = mapped_column(Float, default=0.0)
    overall_accuracy_pct: Mapped[float] = mapped_column(Float, default=0.0)
    skill_levels: Mapped[dict] = mapped_column(JSON, default=lambda: DEFAULT_SKILLS.copy())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    sessions: Mapped[list["PracticeSession"]] = relationship(back_populates="user")


class PracticeSession(Base):
    __tablename__ = "practice_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    modality: Mapped[str] = mapped_column(String(32))
    focus_ability: Mapped[str | None] = mapped_column(String(32), nullable=True)
    hand_mode: Mapped[str] = mapped_column(String(16))
    title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    tempo_bpm: Mapped[int | None] = mapped_column(Integer, nullable=True)
    duration_sec: Mapped[int] = mapped_column(Integer, default=0)
    notes_attempted: Mapped[int] = mapped_column(Integer, default=0)
    notes_hit: Mapped[int] = mapped_column(Integer, default=0)
    accuracy_pct: Mapped[float] = mapped_column(Float, default=0.0)
    precision_jitter_ms: Mapped[float] = mapped_column(Float, default=0.0)
    events: Mapped[list] = mapped_column(JSON, default=list)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    user: Mapped[User] = relationship(back_populates="sessions")


class TriagedScore(Base):
    __tablename__ = "triaged_scores"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(255))
    composer: Mapped[str | None] = mapped_column(String(255), nullable=True)
    file_path: Mapped[str] = mapped_column(Text, unique=True)
    stave_type: Mapped[str] = mapped_column(String(16))
    key_signature: Mapped[str] = mapped_column(String(32))
    time_signature: Mapped[str] = mapped_column(String(16))
    recommended_bpm: Mapped[int] = mapped_column(Integer)
    max_polyphony: Mapped[int] = mapped_column(Integer)
    measure_count: Mapped[int] = mapped_column(Integer)
    difficulty_tier: Mapped[int] = mapped_column(Integer)
    metadata_extra: Mapped[dict] = mapped_column(JSON, default=dict)
    indexed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
