import pytest
from fastapi.testclient import TestClient

from backend.database import Base, engine
from backend.main import app


@pytest.fixture(autouse=True)
def clean_database():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    yield


def test_session_events_and_rewind_are_persisted():
    with TestClient(app) as client:
        user = client.post("/api/users", json={"username": "tester"}).json()
        session = client.post("/api/sessions", json={"user_id": user["id"], "hand_mode": "treble"}).json()
        response = client.post(
            f"/api/sessions/{session['id']}/events",
            json={"events": [
                {"measure": 0, "note_id": "a", "expected_midi": 60, "played_midi": 60, "timing_ms": 20, "outcome": "hit"},
                {"measure": 1, "note_id": "b", "expected_midi": 62, "played_midi": None, "timing_ms": None, "outcome": "miss"},
            ]},
        )
        assert response.status_code == 200
        assert response.json()["accuracy_pct"] == 50
        rewind = client.post(f"/api/sessions/{session['id']}/rewind", json={"current_measure": 2})
        assert rewind.status_code == 200
        assert rewind.json()["notes_attempted"] == 1
        assert rewind.json()["accuracy_pct"] == 100


def test_root_serves_local_frontend():
    with TestClient(app) as client:
        response = client.get("/")
    assert response.status_code == 200
    assert "mutzolka" in response.text


def test_bundled_scores_are_indexed_on_startup():
    with TestClient(app) as client:
        scores = client.get("/api/scores").json()
    assert {score["title"] for score in scores} >= {"C Major Steps", "G Major Skips", "Left Hand Anchor"}
    assert next(score for score in scores if score["title"] == "Left Hand Anchor")["stave_type"] == "bass"
