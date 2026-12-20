"""Database setup. SQLite is the local default; PostgreSQL is supported by URL."""

from __future__ import annotations

import os
from pathlib import Path

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker


def database_url() -> str:
    return os.getenv("DATABASE_URL", "sqlite:///./data/mutzolka.db")


DATABASE_URL = database_url()
if DATABASE_URL.startswith("sqlite:///"):
    Path(DATABASE_URL.removeprefix("sqlite:///")).parent.mkdir(parents=True, exist_ok=True)

engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {},
)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


# Columns added after the first release. create_all() makes new tables but never
# changes existing ones, so older databases get these added here. Nothing is removed.
ADDED_COLUMNS = {
    "users": {"display_name": "VARCHAR(64)"},
    "practice_sessions": {"title": "VARCHAR(255)", "tempo_bpm": "INTEGER"},
}


def upgrade_schema(bind=None) -> None:
    bind = bind or engine
    existing = inspect(bind)
    with bind.begin() as connection:
        for table, columns in ADDED_COLUMNS.items():
            if not existing.has_table(table):
                continue
            present = {column["name"] for column in existing.get_columns(table)}
            for name, kind in columns.items():
                if name not in present:
                    connection.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {kind}"))


def get_db():
    db: Session = SessionLocal()
    try:
        yield db
    finally:
        db.close()
