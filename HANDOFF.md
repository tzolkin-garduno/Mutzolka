# Mutzolka — handoff for the next session

You're taking over Mutzolka, a local piano sight-reading app at /Users/tzolkin/Documents/Mutzolka (FastAPI + SQLite backend, vanilla JS ES modules frontend, no build step, uv .venv on Python 3.14; not a git repo). Read README.md first.

## Running and testing

- The user's own `uvicorn --reload` on port 8000 serves the app. Never stop it.
- For tests that write data, start your own server on another port with `DATABASE_URL=sqlite:///<scratch>/t.db` and `SCORE_FILES_DIR=<scratch>/sf`, and stop it afterwards.
- `uv run pytest -q` uses a temporary database via tests/conftest.py (27 tests should pass).
- Never write to data/mutzolka.db from tests. Backups: data/mutzolka-before-progress-backup.db and data/mutzolka-after-wipe-backup.db.

## Key files

- backend/main.py: routes. The index page rewrites "/static/" to "/app/<version hash>/" so browsers never use stale files.
- backend/models.py, backend/schemas.py.
- backend/database.py: upgrade_schema() adds the newer columns users.display_name, practice_sessions.title and practice_sessions.tempo_bpm to older databases.
- backend/scores/omr.py: homr score reading.
- frontend/index.html, frontend/styles/theme.css.
- frontend/js/app.js: views home/board/progress use the address hash (#home, #board, #progress); state.view; the name greeting; Progress table; metronome switch; Note values dropdown; mode switch.
- frontend/js/treadmill_renderer.js (STAFF_STEP 9), note_shapes.js, procedural_gen.js, musicxml_loader.js, audio_engine.js (metronomeOn; the count-in always clicks).
- frontend/brand/: copies of the images in graphic_identity/. The extra_mascot_views SVG copies had their background square removed.

## Features done

Mic test dialog; Pure Training options (scale, number of notes, octaves, notes played together, note values dropdown, rests); Song Practice (PDF/picture/MusicXML import via homr, saved to score_files/, Hear the song, display notes); BPM changeable while playing; metronome on/off; home screen with name welcome; three mode cards; Progress view (sortable and filterable table of sessions with at least one scored note, plus totals). Leaving the score board pauses a session.

## Last change: made, NOT yet checked in the browser

The home screen's main image is back to octave_mutzolka_front_welcome.svg, and the waving octave_welcome.svg now appears beside "Welcome back, <name>!" once a name is saved (.greeting-octave in theme.css). Check it at http://localhost:8000/#home (viewing only, no writes). The browser pane was hanging; if it still is, ask the user to look.

## User preferences

Plain explanations; confirm before destructive steps; back up the DB before schema changes; keep the user's personal data private.
