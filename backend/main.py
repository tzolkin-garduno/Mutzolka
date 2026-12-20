"""FastAPI entrypoint for the local-first sight-reading trainer."""

from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timezone
import hashlib
from math import sqrt
from pathlib import Path

from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select
from sqlalchemy.orm import Session

from .agent.curriculum import baseline_params, evaluate
from .database import Base, engine, get_db, upgrade_schema
from .models import PracticeSession, TriagedScore, User
from .scores import library, omr
from .seed_scores import index_scores
from .schemas import (
    CurriculumRequest,
    CurriculumResponse,
    EventBatch,
    RewindRequest,
    SaveSongRequest,
    ScoreOut,
    SessionCreate,
    SessionOut,
    TrainingParams,
    UserCreate,
    UserOut,
    UserUpdate,
)

FRONTEND = Path(__file__).resolve().parent.parent / "frontend"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    upgrade_schema()
    index_scores()
    yield


app = FastAPI(title="Mutzolka", version="0.1.0", lifespan=lifespan)


@app.middleware("http")
async def always_revalidate_the_app(request: Request, call_next):
    """Without this, browsers may keep running an old copy of the app after an update."""
    response = await call_next(request)
    if request.url.path == "/" or request.url.path.startswith(("/static/", "/app/")):
        response.headers["Cache-Control"] = "no-cache"
    return response


app.mount("/static", StaticFiles(directory=FRONTEND), name="static")
app.mount("/app/{version}", StaticFiles(directory=FRONTEND), name="app")


@app.get("/", include_in_schema=False)
def index() -> HTMLResponse:
    page = (FRONTEND / "index.html").read_text(encoding="utf-8")
    return HTMLResponse(page.replace('"/static/', f'"/app/{_frontend_version()}/'))


def _frontend_version() -> str:
    """Changes whenever an app file changes, which gives every file a new address.

    Browsers can keep using a stored script even after a reload. Modules import
    each other by relative path, so they all follow the address of ``app.js``.
    """
    digest = hashlib.sha256()
    for path in sorted(FRONTEND.rglob("*")):
        if path.is_file():
            digest.update(f"{path.relative_to(FRONTEND)}:{path.stat().st_mtime_ns}:{path.stat().st_size};".encode())
    return digest.hexdigest()[:12]


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "curriculum": "deterministic", "microphone_scoring": "experimental"}


@app.post("/api/users", response_model=UserOut, status_code=201)
def create_user(payload: UserCreate, db: Session = Depends(get_db)) -> User:
    existing = db.scalar(select(User).where(User.username == payload.username))
    if existing:
        return existing
    user = User(username=payload.username)
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@app.get("/api/users/{user_id}", response_model=UserOut)
def get_user(user_id: int, db: Session = Depends(get_db)) -> User:
    return _user_or_404(user_id, db)


@app.patch("/api/users/{user_id}", response_model=UserOut)
def update_user(user_id: int, payload: UserUpdate, db: Session = Depends(get_db)) -> User:
    user = _user_or_404(user_id, db)
    user.display_name = " ".join(payload.display_name.split()) or None
    db.commit()
    db.refresh(user)
    return user


@app.get("/api/users/{user_id}/sessions", response_model=list[SessionOut])
def list_user_sessions(user_id: int, db: Session = Depends(get_db)) -> list[PracticeSession]:
    """Every session in which at least one note was scored, newest first."""
    _user_or_404(user_id, db)
    query = (
        select(PracticeSession)
        .where(PracticeSession.user_id == user_id, PracticeSession.notes_attempted > 0)
        .order_by(PracticeSession.started_at.desc(), PracticeSession.id.desc())
    )
    return list(db.scalars(query))


@app.post("/api/sessions", response_model=SessionOut, status_code=201)
def start_session(payload: SessionCreate, db: Session = Depends(get_db)) -> PracticeSession:
    _user_or_404(payload.user_id, db)
    session = PracticeSession(**payload.model_dump())
    db.add(session)
    db.commit()
    db.refresh(session)
    return session


@app.post("/api/sessions/{session_id}/events", response_model=SessionOut)
def record_events(session_id: int, payload: EventBatch, db: Session = Depends(get_db)) -> PracticeSession:
    session = _session_or_404(session_id, db)
    events = list(session.events or [])
    events.extend(event.model_dump() for event in payload.events)
    session.events = events
    _recalculate(session)
    db.commit()
    db.refresh(session)
    return session


@app.post("/api/sessions/{session_id}/rewind", response_model=SessionOut)
def rewind_session(session_id: int, payload: RewindRequest, db: Session = Depends(get_db)) -> PracticeSession:
    session = _session_or_404(session_id, db)
    rewind_from = max(0, payload.current_measure - 1)
    session.events = [event for event in (session.events or []) if event["measure"] < rewind_from]
    _recalculate(session)
    db.commit()
    db.refresh(session)
    return session


@app.post("/api/sessions/{session_id}/complete", response_model=SessionOut)
def complete_session(session_id: int, db: Session = Depends(get_db)) -> PracticeSession:
    session = _session_or_404(session_id, db)
    if session.ended_at is None:
        session.ended_at = datetime.now(timezone.utc)
        session.duration_sec = max(0, int((session.ended_at - _as_utc(session.started_at)).total_seconds()))
        user = session.user
        old_seconds = user.total_time_played_sec
        user.total_time_played_sec += session.duration_sec
        user.total_songs_played += int(session.modality == "song_practice")
        user.overall_accuracy_pct = _weighted_mean(user.overall_accuracy_pct, old_seconds, session.accuracy_pct, session.duration_sec)
        user.overall_precision_ms = _weighted_mean(user.overall_precision_ms, old_seconds, session.precision_jitter_ms, session.duration_sec)
        db.commit()
        db.refresh(session)
    return session


@app.get("/api/curriculum/baseline", response_model=TrainingParams)
def curriculum_baseline(hand_mode: str = "treble", user_id: int | None = None, db: Session = Depends(get_db)) -> TrainingParams:
    if hand_mode not in {"treble", "bass", "grand_stave"}:
        raise HTTPException(status_code=422, detail="Unsupported hand mode")
    levels = _user_or_404(user_id, db).skill_levels if user_id is not None else None
    return baseline_params(hand_mode, levels)


@app.post("/api/curriculum/evaluate", response_model=CurriculumResponse)
def evaluate_curriculum(payload: CurriculumRequest, db: Session = Depends(get_db)) -> CurriculumResponse:
    result = evaluate(payload)
    if payload.user_id is not None:
        user = _user_or_404(payload.user_id, db)
        user.skill_levels = result.next_params.skill_levels
        db.commit()
    return result


@app.get("/api/scores", response_model=list[ScoreOut])
def list_scores(max_tier: int = 10, stave_type: str | None = None, db: Session = Depends(get_db)) -> list[TriagedScore]:
    statement = select(TriagedScore).where(TriagedScore.difficulty_tier <= max(1, min(10, max_tier)))
    if stave_type:
        statement = statement.where(TriagedScore.stave_type == stave_type)
    return list(db.scalars(statement.order_by(TriagedScore.difficulty_tier, TriagedScore.title)))


MAX_UPLOAD_BYTES = 100 * 1024 * 1024


@app.get("/api/songs")
def list_songs() -> list[dict]:
    return library.list_songs()


@app.post("/api/songs/import", status_code=202)
def import_song(files: list[UploadFile] = File(...)) -> dict:
    """Read a score. Pictures and PDFs are recognised in the background."""
    if sum(file.size or 0 for file in files) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="These files are too large (100 MB at most).")
    try:
        return omr.start_import([(file.filename or "score", file.file.read()) for file in files]).view()
    except library.ScoreError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.get("/api/songs/import/{job_id}")
def import_status(job_id: str) -> dict:
    return _import_or_404(job_id).view()


@app.delete("/api/songs/import/{job_id}", status_code=204)
def cancel_import(job_id: str) -> None:
    omr.discard(job_id)


@app.post("/api/songs", status_code=201)
def save_song(payload: SaveSongRequest) -> dict:
    job = _import_or_404(payload.import_id)
    if job.status != "ready" or job.musicxml is None:
        raise HTTPException(status_code=409, detail="This score is not ready to save yet.")
    try:
        song = library.save_song(payload.name, job.musicxml, payload.replace)
    except FileExistsError as error:
        raise HTTPException(status_code=409, detail=f"A song named “{error}” already exists.") from error
    except library.ScoreError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    omr.discard(payload.import_id)
    return song


@app.get("/api/songs/{group}/{file}")
def read_song(group: str, file: str) -> Response:
    path = library.song_path(group, file)
    if path is None:
        raise HTTPException(status_code=404, detail="This song is no longer in the library.")
    return Response(path.read_bytes(), media_type="application/xml", headers={"Cache-Control": "no-store"})


def _import_or_404(job_id: str) -> omr.ImportJob:
    job = omr.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="This import has expired. Load the file again.")
    return job


@app.websocket("/ws/session/{session_id}")
async def session_socket(websocket: WebSocket, session_id: int) -> None:
    """Low-latency UI channel. Durable telemetry is posted to the REST event route."""
    await websocket.accept()
    try:
        while True:
            message = await websocket.receive_json()
            await websocket.send_json({"type": "ack", "session_id": session_id, "event": message.get("type")})
    except WebSocketDisconnect:
        return


def _as_utc(value: datetime) -> datetime:
    """SQLite drops tzinfo on read, so treat naive stored timestamps as UTC."""
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def _user_or_404(user_id: int, db: Session) -> User:
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return user


def _session_or_404(session_id: int, db: Session) -> PracticeSession:
    session = db.get(PracticeSession, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session


def _recalculate(session: PracticeSession) -> None:
    events = session.events or []
    session.notes_attempted = len(events)
    session.notes_hit = sum(event["outcome"] == "hit" for event in events)
    session.accuracy_pct = (100 * session.notes_hit / len(events)) if events else 0.0
    timings = [abs(event["timing_ms"]) for event in events if event.get("timing_ms") is not None]
    session.precision_jitter_ms = sqrt(sum(value * value for value in timings) / len(timings)) if timings else 0.0


def _weighted_mean(old: float, old_weight: int, new: float, new_weight: int) -> float:
    total = old_weight + new_weight
    return ((old * old_weight) + (new * new_weight)) / total if total else 0.0
