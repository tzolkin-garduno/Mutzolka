import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text

from backend.database import Base, engine, upgrade_schema
from backend.main import app

HIT = {"measure": 0, "note_id": "a", "expected_midi": 60, "played_midi": 60, "timing_ms": 30, "outcome": "hit"}
MISS = {"measure": 1, "note_id": "b", "expected_midi": 62, "played_midi": None, "timing_ms": None, "outcome": "miss"}


@pytest.fixture
def client():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    with TestClient(app) as test_client:
        yield test_client


def test_name_is_saved_and_tidied(client):
    user = client.post("/api/users", json={"username": "local-player"}).json()
    assert user["display_name"] is None
    saved = client.patch(f"/api/users/{user['id']}", json={"display_name": "  Ana   María "}).json()
    assert saved["display_name"] == "Ana María"
    assert client.get(f"/api/users/{user['id']}").json()["display_name"] == "Ana María"
    assert client.patch(f"/api/users/{user['id']}", json={"display_name": "x" * 41}).status_code == 422
    assert client.patch(f"/api/users/{user['id']}", json={"display_name": "   "}).json()["display_name"] is None


def test_results_list_played_sessions_newest_first(client):
    user = client.post("/api/users", json={"username": "local-player"}).json()
    song = client.post("/api/sessions", json={"user_id": user["id"], "modality": "song_practice", "hand_mode": "grand_stave", "title": "SIGHT READING 9", "tempo_bpm": 60}).json()
    client.post(f"/api/sessions/{song['id']}/events", json={"events": [HIT, MISS]})
    client.post(f"/api/sessions/{song['id']}/complete")
    client.post("/api/sessions", json={"user_id": user["id"], "title": "Started, nothing played"})
    drill = client.post("/api/sessions", json={"user_id": user["id"], "title": "C Major", "tempo_bpm": 80}).json()
    client.post(f"/api/sessions/{drill['id']}/events", json={"events": [HIT]})

    results = client.get(f"/api/users/{user['id']}/sessions").json()
    assert [row["title"] for row in results] == ["C Major", "SIGHT READING 9"]
    assert results[1]["modality"] == "song_practice"
    assert results[1]["tempo_bpm"] == 60
    assert results[1]["accuracy_pct"] == 50
    assert results[1]["ended_at"] is not None
    assert results[0]["ended_at"] is None
    assert client.get("/api/users/999/sessions").status_code == 404


def test_older_databases_gain_the_new_columns(tmp_path):
    old = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    with old.begin() as connection:
        connection.execute(text("CREATE TABLE users (id INTEGER PRIMARY KEY, username VARCHAR(64))"))
        connection.execute(text("CREATE TABLE practice_sessions (id INTEGER PRIMARY KEY, user_id INTEGER, modality VARCHAR(32))"))
        connection.execute(text("INSERT INTO users (id, username) VALUES (1, 'local-player')"))
        connection.execute(text("INSERT INTO practice_sessions (id, user_id, modality) VALUES (7, 1, 'song_practice')"))
    upgrade_schema(old)
    upgrade_schema(old)  # Running it again changes nothing.
    columns = {table: {column["name"] for column in inspect(old).get_columns(table)} for table in ("users", "practice_sessions")}
    assert "display_name" in columns["users"]
    assert {"title", "tempo_bpm"} <= columns["practice_sessions"]
    with old.connect() as connection:
        assert connection.execute(text("SELECT id, modality, title FROM practice_sessions")).all() == [(7, "song_practice", None)]
