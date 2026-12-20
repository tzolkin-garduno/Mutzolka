import io
import re
import shutil
import sys
import time
import zipfile

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend import main
from backend.main import app
from backend.scores import library, omr

XML = b"""<score-partwise version="4.0"><work><work-title>Petite Fleur: No. 1/2</work-title></work><part id="P1"><measure number="1">
<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note></measure></part></score-partwise>"""


@pytest.fixture
def client():
    for path in library.songs_dir().glob("*"):
        path.unlink()
    with TestClient(app) as test_client:
        yield test_client


def upload(client, *files):
    return client.post("/api/songs/import", files=[("files", file) for file in files])


def picture() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGBA", (40, 40), (0, 0, 0, 0)).save(buffer, "PNG")
    return buffer.getvalue()


def wait(client, job):
    for _ in range(100):
        job = client.get(f"/api/songs/import/{job['id']}").json()
        if job["status"] != "working":
            return job
        time.sleep(0.05)
    raise AssertionError("import did not finish")


def test_musicxml_is_proposed_saved_and_listed(client):
    job = upload(client, ("x.musicxml", XML)).json()
    assert job["status"] == "ready"
    assert job["proposed_name"] == "Petite Fleur No. 1 2"
    saved = client.post("/api/songs", json={"import_id": job["id"], "name": "Été à Paris"})
    assert saved.status_code == 201
    assert (library.songs_dir() / "Été à Paris.musicxml").read_bytes() == XML
    assert {"group": "mine", "file": "Été à Paris.musicxml", "title": "Été à Paris"} in client.get("/api/songs").json()
    assert client.get("/api/songs/mine/Été à Paris.musicxml").content == XML


def test_existing_song_needs_confirmation(client):
    for replace, expected in ((False, 201), (False, 409), (True, 201)):
        job = upload(client, ("x.xml", XML)).json()
        response = client.post("/api/songs", json={"import_id": job["id"], "name": "Same", "replace": replace})
        assert response.status_code == expected


def test_unsafe_names_stay_inside_the_library(client):
    job = upload(client, ("x.xml", XML)).json()
    saved = client.post("/api/songs", json={"import_id": job["id"], "name": "../../etc/passwd"}).json()
    assert (library.songs_dir() / saved["file"]).is_file()
    assert client.get("/api/songs/mine/..%2F..%2Fpyproject.toml").status_code == 404
    job = upload(client, ("x.xml", XML)).json()
    assert client.post("/api/songs", json={"import_id": job["id"], "name": " ../ "}).status_code == 422


def test_bad_files_are_explained(client):
    for name, data in (("a.txt", b"x"), ("a.xml", b"<nope"), ("a.png", b"not a picture"), ("a.pdf", b"nope"), ("a.mxl", b"zip?")):
        response = upload(client, (name, data))
        assert response.status_code == 422, name
        assert response.json()["detail"]


def test_mxl_is_unpacked(client):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("META-INF/container.xml", '<container><rootfiles><rootfile full-path="s.xml"/></rootfiles></container>')
        archive.writestr("s.xml", XML)
    assert upload(client, ("a.mxl", buffer.getvalue())).json()["status"] == "ready"


def fake_homr(body: str) -> list[str]:
    return [sys.executable, "-c", f"import sys, pathlib, time\npages = sys.argv[1:]\n{body}"]


def test_pictures_are_recognised_in_page_order(client, monkeypatch):
    body = f"pathlib.Path(pages[0]).with_suffix('.musicxml').write_bytes({XML!r} if len(pages) == 3 else b'')"
    monkeypatch.setattr(omr, "HOMR", fake_homr(body))
    job = wait(client, upload(client, *[(f"page{n}.png", picture()) for n in (10, 2, 1)]).json())
    assert job["status"] == "ready" and job["recognised"]
    assert sorted(["p10", "p2", "p1"], key=omr._natural) == ["p1", "p2", "p10"]


def test_no_staves_is_explained(client, monkeypatch):
    monkeypatch.setattr(omr, "HOMR", fake_homr("sys.exit(2)"))
    job = wait(client, upload(client, ("a.png", picture())).json())
    assert job["status"] == "failed" and "staves" in job["message"]


def test_cancel_stops_recognition(client, monkeypatch):
    monkeypatch.setattr(omr, "HOMR", fake_homr("time.sleep(60)"))
    view = upload(client, ("a.png", picture())).json()
    job = omr.get_job(view["id"])
    while job.process is None:
        time.sleep(0.01)
    assert client.delete(f"/api/songs/import/{view['id']}").status_code == 204
    assert job.process.wait(5) != 0
    assert client.get(f"/api/songs/import/{view['id']}").status_code == 404


@pytest.mark.parametrize(("name", "kind"), [("a.webp", "WEBP"), ("a.heic", "HEIF"), ("a.avif", "AVIF"), ("wrong-extension.png", "WEBP"), ("no-extension", "JPEG")])
def test_common_picture_formats_are_accepted(client, monkeypatch, name, kind):
    body = f"pathlib.Path(pages[0]).with_suffix('.musicxml').write_bytes({XML!r})"
    monkeypatch.setattr(omr, "HOMR", fake_homr(body))
    buffer = io.BytesIO()
    Image.new("RGB", (64, 64), "white").save(buffer, kind)
    assert wait(client, upload(client, (name, buffer.getvalue())).json())["status"] == "ready"


def test_app_files_are_revalidated(client):
    assert client.get("/static/js/app.js").headers["cache-control"] == "no-cache"


def test_app_files_get_a_new_address_when_they_change(client, monkeypatch, tmp_path):
    shutil.copytree(main.FRONTEND, tmp_path / "frontend")
    monkeypatch.setattr(main, "FRONTEND", tmp_path / "frontend")

    def script():
        return re.search(r'src="(/app/\w+/js/app\.js)"', client.get("/").text)[1]

    first = script()
    assert client.get(first).status_code == 200
    assert script() == first
    (tmp_path / "frontend/js/note_names.js").write_text("// changed")
    assert script() != first
    assert client.get("/app/x/../../.env").status_code == 404
