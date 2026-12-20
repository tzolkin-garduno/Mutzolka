# Mutzolka

Local-first adaptive piano sight-reading treadmill. The MVP provides a deterministic
curriculum, local persistence, a Web-MIDI-first procedural trainer, metronome,
pause/two-measure rewind/count-in, basic MusicXML import, and session telemetry.

New profiles begin at 40 BPM in C Major. Right hand starts with C4-D4-E4 and left
hand with A3-B3-C4; the five independent skill levels then control range, tempo,
keys, harmony, and two-hand coordination.

## Run locally

```bash
uv sync --group dev
cp .env.example .env
uv run uvicorn backend.main:app --reload
```

Open `http://127.0.0.1:8000`. For PostgreSQL, set `DATABASE_URL` to a SQLAlchemy
PostgreSQL URL before starting. The database schema is created at startup for the
MVP; production deployments should add Alembic migrations before sharing a database.

Mutzolka uses the managed `.venv` created by `uv`; do not install dependencies
directly with pip. Use `uv add <package>` for a runtime dependency, or
`uv add --group dev <package>` for development tooling. `uv.lock` is committed to
make the environment reproducible.

## Deliberate MVP boundaries

- USB MIDI is the most dependable scoring path. Microphone mode now detects and
  scores single piano notes locally in the browser. Chords (when "Played together"
  is 2 or more) are scored approximately; noisy rooms are not supported.
- The treadmill uses a local Canvas renderer so no runtime CDN is required. It
  supports procedural exercises and a practical MusicXML subset (notes, rests,
  durations, clefs, key/time signatures); complex engraving is intentionally not
  claimed yet.
- Curriculum decisions are deterministic. A local Llama model is optional and may
  propose adjustments only after `curriculum.py` validates them.

## Home and graphic identity

The app opens on a home screen where Octave, the Mutzolka mascot, waves and asks
for your name, then greets you by it. Below are cards for Pure Training, Song
Practice and Progress. The mascot and wordmark in the score board's header lead back home;
the browser's Back button works too. Leaving the score board pauses a session, it
does not end it. The images used by the app are copies in `frontend/brand/`; the
full asset pack and its colours are in `graphic_identity/`.

## Progress

Progress shows a table of every song and practice in which notes were scored:
date, mode, song or exercise, hands, BPM at the start, time, notes on time,
accuracy and precision (average distance from the beat; smaller is better). It can
be filtered by mode and sorted by any column; the totals above it follow the filter.
Song and exercise names and BPM are saved from 21 December 2026 on, so older
sessions show "not saved" there.

## Training options

Scale, number of notes, octaves, notes played together, note values (whole, half,
quarter, eighth; a dropdown where several can be ticked) and rests can each be chosen; anything left unset follows your
level. The BPM slider also works while playing and keeps your place in the music.
Only the moment a key is pressed is scored, not how long it is held.

The **Metronome** button (next to Tempo, in both modes) turns the beat clicks on or
off at any moment, also while playing. The four count-in clicks always sound. The
choice is remembered by the browser.

## Song Practice

Load a PDF, a picture (JPG, PNG, WebP, HEIC and others) or a MusicXML (`.musicxml`, `.xml`, `.mxl`) score. Pictures and
PDFs are read locally by [homr](https://github.com/liebharc/homr) (AGPL-3.0), which
downloads its models the first time it runs. Several pages selected together become
one song, in file-name order. Songs are saved as MusicXML in `score_files/`, named
after the song, and can be corrected there with a score editor such as MuseScore.

Repeat signs, grace notes and mid-song key or time-signature displays are not
followed. With the microphone and both hands, notes that are overtones of a held
lower note cannot be told apart; use USB MIDI or practise one hand.

## Bundled score library

`scores_repo/` contains three small, original MusicXML starter exercises. They are
indexed into the local database automatically at server startup and are also safe to
index manually with `uv run python -m backend.seed_scores`.
