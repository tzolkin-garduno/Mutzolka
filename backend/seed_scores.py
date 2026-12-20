"""Index already-local MusicXML files. No score is downloaded at runtime."""

from pathlib import Path

from sqlalchemy import select

from .database import Base, SessionLocal, engine
from .models import TriagedScore
from .scores.triager import triage_musicxml


def index_scores(repo: Path | None = None) -> int:
    """Index the bundled, local-only starter scores and return the number added."""
    Base.metadata.create_all(engine)
    repo = repo or Path(__file__).resolve().parent.parent / "scores_repo"
    if not repo.is_dir():
        return 0
    added = 0
    with SessionLocal() as db:
        for path in sorted([*repo.rglob("*.musicxml"), *repo.rglob("*.xml")]):
            relative = str(path.relative_to(repo))
            metadata = triage_musicxml(path)
            metadata["file_path"] = relative
            existing = db.scalar(select(TriagedScore).where(TriagedScore.file_path == relative))
            if existing:
                for field, value in metadata.items():
                    setattr(existing, field, value)
            else:
                db.add(TriagedScore(**metadata))
                added += 1
        db.commit()
    return added


def main() -> None:
    index_scores()


if __name__ == "__main__":
    main()
