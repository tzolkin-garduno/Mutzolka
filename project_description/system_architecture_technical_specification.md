# Sight-Reading Treadmill & Adaptive Piano Tutor — Architecture & Technical Specification

**Target Environment:** macOS (Apple Silicon / Intel) — 100% Local Execution (Zero External Runtime APIs)  
**Primary Workflow:** Reference blueprint for Gemini CLI automated scaffolding and iterative development.

---

## 1. Executive Summary & System Topology

This application is a browser-based, adaptive piano sight-reading trainer powered by a local Python backend, a PostgreSQL database, a local MusicXML filesystem repository, and a locally hosted Hugging Face **Llama** model acting as an autonomous pedagogy agent.

### High-Level Architecture Diagram

```text
+-----------------------------------------------------------------------------------+
|                        BROWSER CLIENT (HTML5 / JS / VexFlow)                      |
|                                                                                   |
|  +-----------------------+   +-----------------------+   +---------------------+  |
|  | Web Audio DSP & MIDI  |   | Treadmill Renderer    |   | Session & Stats UI  |  |
|  | - AEC Mic Input       |   | - VexFlow SVG/Canvas  |   | - Pause/Rewind (2m) |  |
|  | - FFT Polyphonic Det. |   | - AudioContext Clock  |   | - 1-Bar Count-In    |  |
|  | - Web MIDI Toggle     |   | - Infinite / Windowed |   | - Drag & Drop XML   |  |
|  | - Synth Metronome     |   | - Color Hit Feedback  |   | - Purple Theme UI   |  |
|  +-----------+-----------+   +-----------+-----------+   +----------+----------+  |
|              |                           |                          |             |
+--------------|---------------------------|--------------------------|-------------+
               | WebSockets / REST (JSON)  |                          |
+--------------v---------------------------v--------------------------v-------------+
|                     LOCAL PYTHON BACKEND (FastAPI + Uvicorn)                      |
|                                                                                   |
|  +-----------------------+   +-----------------------+   +---------------------+  |
|  | Local Llama Agent     |   | Score Ingestion &     |   | Telemetry & Session |  |
|  | (llama-cpp-python /   |   | Pre-Triage Pipeline   |   | Persistence API     |  |
|  |  MLX / HF Llama-3.2)  |   | (music21 + mxl parser)|   | (SQLAlchemy)        |  |
|  +-----------+-----------+   +-----------+-----------+   +----------+----------+  |
|              |                           |                          |             |
+--------------|---------------------------|--------------------------|-------------+
               |                           |                          |
               v                           v                          v
+-----------------------------+  +-------------------+  +---------------------------+
| Local Hugging Face Weights  |  | Local Filesystem  |  | PostgreSQL Database       |
| ./models/llama-3.2-3b-q4... |  | ./scores_repo/    |  | - users & skill_profiles  |
+-----------------------------+  +-------------------+  | - sessions & telemetry    |
                                                        | - triaged_scores_metadata |
                                                        +---------------------------+
```

---

## 2. Recommended Directory Structure

Gemini CLI should scaffold the project using the following layout inside your existing local folder:

```text
piano-sight-reader/
├── ARCHITECTURE_SPEC.md          # This specification file
├── docker-compose.yml            # Optional local PostgreSQL container (or native Homebrew Postgres)
├── .env                          # DB credentials, model paths, audio defaults
├── backend/
│   ├── requirements.txt          # fastapi, uvicorn, sqlalchemy, psycopg2-binary, music21, llama-cpp-python, numpy
│   ├── main.py                   # FastAPI entry point & WebSocket/REST routes
│   ├── database.py               # PostgreSQL engine & session management
│   ├── models.py                 # SQLAlchemy ORM models
│   ├── schemas.py                # Pydantic request/response schemas
│   ├── agent/
│   │   ├── llama_pedagogue.py    # Local Hugging Face Llama inference & prompt/JSON schema enforcement
│   │   └── curriculum.py         # Rule guardrails & skill progression state machine
│   ├── scores/
│   │   ├── downloader.py         # CLI/Admin script to fetch open-domain MusicXML from GitHub/OpenScore
│   │   └── triager.py            # Offline music21 analyzer (key, tempo, hand layout, chord density, level)
│   └── seed_scores.py            # Populates initial MusicXML files and PostgreSQL metadata
├── frontend/
│   ├── index.html                # Main single-page shell & modal overlays (Placement Test, Drag & Drop)
│   ├── styles/
│   │   └── theme.css             # Deep midnight plum & electric orchid design system
│   └── js/
│       ├── app.js                # Main controller, state machine, Pause/Rewind & Count-in logic
│       ├── audio_engine.js       # Web Audio API, AEC mic capture, FFT polyphonic detector, Web MIDI, Metronome
│       ├── treadmill_renderer.js # VexFlow rendering engine (Infinite Training mode vs. Windowed Song mode)
│       ├── procedural_gen.js     # Real-time scale/chord/rhythm generator for Pure Training mode
│       └── musicxml_loader.js    # Client-side MusicXML parser + transposition/tempo override for Drag & Drop
├── models/                       # Local Hugging Face GGUF/MLX Llama model storage (gitignored)
└── scores_repo/                  # Persistent local storage for downloaded & uploaded .musicxml/.mxl files
```

---

## 3. Audio Engine & Digital Signal Processing (DSP)

### 3.1 Acoustic Echo Cancellation (AEC) & Metronome Isolation
To prevent the browser's metronome clicks from triggering false piano note detections through the MacBook/external microphone:
1. **Browser Hardware AEC:** Request microphone access via `navigator.mediaDevices.getUserMedia`:
   ```javascript
   const stream = await navigator.mediaDevices.getUserMedia({
     audio: {
       echoCancellation: true,
       noiseSuppression: false, // Preserves piano harmonic decay
       autoGainControl: false,  // Preserves dynamic velocity accuracy
       channelCount: 1,
       sampleRate: 48000
     }
   });
   ```
2. **Spectral Separation:**
   * **Metronome Synthesizer:** Generate clicks using a short (15ms) high-passed noise/sine burst centered at **3,200 Hz** (downbeat) and **2,400 Hz** (subdivision), routed directly to `AudioContext.destination`.
   * **Microphone Input Filtering:** Route the `MediaStreamAudioSourceNode` through a `BiquadFilterNode` configured as a **Low-Pass Filter at 1,800 Hz** (with gentle roll-off) before the `AnalyserNode`, isolating piano fundamentals ($A_0 = 27.5\text{ Hz}$ to $C_7 = 2,093\text{ Hz}$) from the high-frequency click spectrum.
3. **Temporal Suppression Window:** Because the Web Audio scheduler knows the exact `AudioContext.currentTime` of every scheduled metronome click, the onset detector applies an **18ms confidence threshold boost** centered on each click transient (`clickTime - 3ms` to `clickTime + 15ms`).

### 3.2 Polyphonic FFT Pitch Detection
* **FFT Configuration:** Use an `AnalyserNode` with `fftSize = 8192` (at $48\text{ kHz}$ sample rate, yielding $\approx 5.86\text{ Hz}$ bin resolution) paired with parabolic interpolation on spectral peaks for sub-cent frequency accuracy.
* **Harmonic Sieve (Fundamental Extraction):**
  * Compute magnitude spectrum in decibels; identify local peaks exceeding an adaptive noise floor + onset flux threshold.
  * Sort candidate peaks from lowest frequency to highest.
  * For each lowest active peak $f_0$, attenuate expected integer overtone bins ($2f_0, 3f_0, 4f_0, 5f_0$) using piano inharmonicity weighting so single notes and chords do not register phantom octaves or fifths.
  * Map remaining fundamental frequencies to MIDI note numbers ($m = 69 + 12 \log_2(f / 440)$).

### 3.3 Dual-Input Hardware Toggle (Microphone vs. Web MIDI)
* Include a prominent header toggle: **`[ 🎙️ Microphone (FFT) | 🎹 USB MIDI ]`**.
* When **USB MIDI** is active, subscribe to `navigator.requestMIDIAccess()` (`noteOn` velocity $> 0$ and `noteOff`), bypassing FFT latency completely while keeping the identical scoring and treadmill pipeline.

---

## 4. Sheet Music Treadmill & VexFlow Rendering Engine

### 4.1 Visual Layout & Reference Header
* **Glow Hit Line:** Positioned near the left-center of the viewport ($x_{\text{hit}} = 180\text{px}$), rendered as a vertical SVG/Canvas beam in Electric Orchid (`#A855F7`) with an outer CSS/Canvas bloom glow.
* **Initial Intro & Persistent Reference HUD:**
  * At the start of a session (and during the 1-measure count-in), the **Clef(s)**, **Key Signature (Scale)**, and **Time Signature** appear prominently to the left of the hit line so the user establishes spatial orientation.
  * Once the treadmill starts scrolling, those elements smoothly dock into a **pinned Reference Badge Bar directly above the treadmill** (showing active Clef icon, Scale name + key signature graphic, Time Signature, and live BPM) so the entire horizontal width of the stave remains unobstructed for incoming notes.

### 4.2 Dual Rendering Modes
1. **Pure Training Mode (Infinite Procedural Canvas):**
   * Uses a continuous horizontal scroll decoupled from page/measure line breaks.
   * `procedural_gen.js` streams new measures 4 bars ahead of the right viewport edge based on the active curriculum parameters, recycling passed notes off the left edge for zero memory growth.
2. **Song Practice Mode (4–6 Measure Sliding Window):**
   * Parses pre-triaged MusicXML measures and maintains a **4-to-6 measure active rendering window** around `AudioContext.currentTime`.
   * Preserves authentic phrasing, barlines, beams, ties, and Grand Stave alignment while smoothly translating horizontal coordinates via:
     $$x(t) = x_{\text{hit}} + (t_{\text{note}} - t_{\text{audio}}) \times \text{pixelsPerSecond}$$

### 4.3 Real-Time Note Color Feedback
* **Upcoming:** Crisp Ivory/Lavender (`#F5F0FF`).
* **Hit (Accurate Pitch & Timing within $\pm 120\text{ms}$):** Luminous Mint (`#34D399`) + subtle particle/glow pulse on the hit line.
* **Rhythmic Drift (Correct Pitch, Timing outside $\pm 120\text{ms}$):** Warm Amber (`#FBBF24`).
* **Missed (Crossed $x_{\text{hit}} + \text{graceWindow}$ without match):** Coral Crimson (`#F87171`).

---

## 5. Game Modalities, Pause/Rewind Mechanics & User Session Flow

### 5.1 Onboarding: 30-Second Placement Test
* On first launch (or via profile reset), offer an optional **30-Second Adaptive Placement Test**:
  * Starts at C Major, 70 BPM, Treble Clef quarter notes, escalating every 2 measures (introducing eighth notes, Bass clef, G Major, intervals, and Grand Stave) until accuracy drops below 75%.
  * Initializes the user's starting skill vector in PostgreSQL so experienced players skip basic drills.

### 5.2 Modalities
1. **Pure Training Mode (Procedural):**
   * **Hand Selector:** `Right Hand (Treble)` | `Left Hand (Bass)` | `Two Hands (Grand Stave)`.
   * **Focus Sub-Modes:**
     * *General Adaptive (AI-Driven):* Agent balances all 5 dimensions autonomously.
     * *Speed & Tempo:* Locks note complexity and gradually accelerates BPM.
     * *Note Reading & Ledger Lines:* Expands pitch range and introduces unfamiliar clefs/ledger lines at steady tempo.
     * *Scale & Key Mastery:* Cycles through keys (Circle of Fifths) introducing sharps/flats.
     * *Chord & Harmonic Recognition:* Focuses on triads, seventh chords, and inversions.
2. **Song Practice Mode (Pre-Triaged Library + Drag & Drop):**
   * Selects real MusicXML pieces from PostgreSQL matching the user's current difficulty tier.
   * **Custom Drag & Drop Importer:** User can drop any `.musicxml` or `.mxl` file onto the browser. Before starting, an interactive **Practice Override Drawer** lets the user adjust:
     * **Target Tempo (BPM)** (e.g., 50%–125% speed scaling).
     * **Scale / Key Transposition** (semitone shift $-6$ to $+6$ or target major/minor scale, dynamically re-engraving the VexFlow key signature and pitches).

### 5.3 Pause, 2-Measure Rewind & Count-In State Machine
When the user clicks **Pause** (or presses `Spacebar`):
1. Immediately halt the Web Audio scheduler and metronome.
2. Calculate the current measure index $M_{\text{curr}}$ and previous measure index $M_{\text{prev}} = \max(0, M_{\text{curr}} - 1)$.
3. **Stat Rollback:** Purge all hit/miss telemetry events recorded in $M_{\text{curr}}$ and $M_{\text{prev}}$ from the active session buffer and recalculate live precision/accuracy percentages.
4. Reset note visual states in $M_{\text{prev}}$ and $M_{\text{curr}}$ back to `Upcoming` (`#F5F0FF`) and position the playhead at the start of $M_{\text{prev}}$.
5. **Resume with 1-Measure Count-In:** When the user clicks **Resume**, play **1 full measure of metronome clicks** (visualized with a `4 - 3 - 2 - 1` pulse over the hit line) before notes begin crossing the hit line.

---

## 6. Local Hugging Face Llama Pedagogy Agent (macOS)

### 6.1 Local Runtime Setup (Apple Silicon Optimized)
* **Recommended Model:** `meta-llama/Llama-3.2-3B-Instruct` quantized to 4-bit GGUF (`Llama-3.2-3B-Instruct-Q4_K_M.gguf`, ~2.0 GB RAM footprint) or MLX format (`mlx-community/Llama-3.2-3B-Instruct-4bit`).
* **Execution Engine:** `llama-cpp-python` compiled with Metal GPU acceleration (`CMAKE_ARGS="-DGGML_METAL=on" pip install llama-cpp-python`), achieving `< 250ms` inference time per evaluation cycle on M1/M2/M3/M4 Macs.
* **Non-Blocking Execution:** Invoked asynchronously every **4 completed measures** via FastAPI background tasks so audio and rendering never stutter.

### 6.2 Structured JSON Input/Output Contract
The backend passes a compact performance telemetry payload to the Llama model with grammar/JSON-schema constraints enabled:

**Input Prompt Context:**
```json
{
  "modality": "pure_training_general",
  "hand_mode": "grand_stave",
  "current_params": {
    "tempo_bpm": 76,
    "scale": "G Major",
    "note_range": ["C3", "E5"],
    "max_polyphony": 2,
    "rhythmic_subdivision": "eighth"
  },
  "last_4_bars_metrics": {
    "pitch_accuracy_pct": 92.5,
    "timing_precision_ms_std": 38.4,
    "mean_reaction_latency_ms": 145.0,
    "missed_notes_by_pitch": {"F#4": 1}
  }
}
```

**Constrained JSON Output from Llama:**
```json
{
  "reasoning": "High pitch accuracy (92.5%) and tight timing variance (<45ms) indicate mastery at 76 BPM in G Major. Nudging tempo slightly while introducing 3-note triads.",
  "next_params": {
    "tempo_bpm": 80,
    "scale": "G Major",
    "note_range": ["C3", "E5"],
    "max_polyphony": 3,
    "rhythmic_subdivision": "eighth"
  },
  "coach_tip": "Great control on the F# sharps! Keep your left-hand wrist relaxed as we add light triads at 80 BPM."
}
```

### 6.3 Deterministic Safety Guardrails (`curriculum.py`)
To prevent LLM hallucinations from creating impossible jumps, `curriculum.py` clamps the Llama output before sending it to the frontend:
* Max BPM delta per evaluation: `[-10, +6] BPM`.
* Max simultaneous new dimensions changed per step: `1` (unless accuracy $> 95\%$, where `2` minor nudges are allowed).
* Scale progression follows a weighted Circle-of-Fifths graph.

---

## 7. Offline Score Downloader, Pre-Triage Pipeline & PostgreSQL Schema

### 7.1 Score Downloader & Pre-Triage Script (`backend/scores/triager.py`)
A standalone CLI utility (`python -m backend.scores.downloader`) downloads public-domain MusicXML collections (e.g., OpenScore Lieder/String Quartets, Mutopia/MuseScore CC0 repositories) into `./scores_repo/` and runs `music21` to extract:
* `key_signature` & `mode` (e.g., `"D Major"`, `"A Minor"`).
* `time_signature` & `default_tempo_bpm`.
* `stave_type` (`treble_only`, `bass_only`, `grand_stave`).
* `max_chord_size` (1 = monophonic, 2 = intervals, 3+ = chords).
* `pitch_span_semitones` & `ledger_line_ratio`.
* `computed_difficulty_tier` (`1` to `10` composite score) so the backend queries pre-triaged songs instantly with SQL.

### 7.2 PostgreSQL Database Schema

```sql
-- User profile and current skill levels per ability dimension
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(64) UNIQUE NOT NULL,
    placement_completed BOOLEAN DEFAULT FALSE,
    total_time_played_sec INTEGER DEFAULT 0,
    total_songs_played INTEGER DEFAULT 0,
    overall_precision_ms FLOAT DEFAULT 0.0,
    overall_accuracy_pct FLOAT DEFAULT 0.0,
    skill_levels JSONB NOT NULL DEFAULT '{
        "tempo": 1,
        "note_reading": 1,
        "scales": 1,
        "chords": 1,
        "grand_stave": 1
    }'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Individual practice session logs
CREATE TABLE practice_sessions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    modality VARCHAR(32) NOT NULL,          -- 'training_general', 'training_focus', 'song_practice'
    focus_ability VARCHAR(32),              -- 'tempo', 'note_reading', 'scales', 'chords', 'grand_stave'
    hand_mode VARCHAR(16) NOT NULL,         -- 'treble', 'bass', 'grand_stave'
    duration_sec INTEGER NOT NULL,
    notes_attempted INTEGER NOT NULL,
    notes_hit INTEGER NOT NULL,
    accuracy_pct FLOAT NOT NULL,
    precision_jitter_ms FLOAT NOT NULL,
    started_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    ended_at TIMESTAMP WITH TIME ZONE
);

-- Pre-triaged MusicXML library metadata
CREATE TABLE triaged_scores (
    id SERIAL PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    composer VARCHAR(255),
    file_path TEXT UNIQUE NOT NULL,         -- Relative path inside ./scores_repo/
    stave_type VARCHAR(16) NOT NULL,        -- 'treble', 'bass', 'grand_stave'
    key_signature VARCHAR(32) NOT NULL,
    time_signature VARCHAR(16) NOT NULL,
    recommended_bpm INTEGER NOT NULL,
    max_polyphony INTEGER NOT NULL,
    measure_count INTEGER NOT NULL,
    difficulty_tier INTEGER NOT NULL CHECK (difficulty_tier BETWEEN 1 AND 10),
    metadata_extra JSONB,
    indexed_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX idx_scores_tier_stave ON triaged_scores(difficulty_tier, stave_type);
```

---

## 8. UI Design System (Purplish Palette)

| Token Name | Hex Value | Usage |
| :--- | :--- | :--- |
| `--bg-void` | `#0F0A19` | Main application background |
| `--surface-card` | `#1B132B` | Translucent frosted glass panels, stats cards, modals |
| `--surface-stave` | `#231938` | Treadmill sheet music lane background |
| `--border-subtle` | `#362654` | Card borders and stave dividers |
| `--notation-ink` | `#F5F0FF` | Crisp lavender-ivory VexFlow notes, stems, beams, clefs |
| `--accent-primary` | `#A855F7` | Glowing hit line, active buttons, primary sliders |
| `--accent-secondary` | `#C084FC` | Llama AI Agent coach banner, skill badges |
| `--state-hit` | `#34D399` | Accurate note strike feedback |
| `--state-drift` | `#FBBF24` | Off-beat timing warning |
| `--state-miss` | `#F87171` | Missed note alert |

### Key Screen Regions
1. **Top Control Bar:** Modality switcher (`Pure Training` vs. `Song Practice`), Sub-skill selector, Hand mode (`RH`, `LH`, `Both`), Audio Source toggle (`Mic FFT` vs. `USB MIDI`), Metronome volume/mute, and **Pause/Resume** button.
2. **Pinned Musical Reference Strip:** Displays current Clef(s), Scale + Key Signature graphic, Time Signature, and live BPM directly above the treadmill.
3. **Center Stage (VexFlow Treadmill):** Full-width stave lane with the glowing `#A855F7` vertical hit line at $x = 180\text{px}$, live Pitch/Chord spectrum visualizer strip underneath, and 1-bar count-in overlay on resume.
4. **Bottom Telemetry & AI Coach Dock:** Live session stats (`Time Played`, `Songs Played`, `Precision ±ms`, `Accuracy %`, `5-Skill Radar/Bars`) alongside the local Llama agent's real-time coaching tip.

---

## 9. Gemini CLI Execution Plan (Step-by-Step Build Prompts)

Once you save this file as `ARCHITECTURE_SPEC.md` in your local project root, run Gemini CLI in that directory and execute the build in 4 clean milestones:

1. **Milestone 1 — Database & Score Pre-Triager:**
   > *"Read `ARCHITECTURE_SPEC.md`. Scaffold the directory tree, `requirements.txt`, PostgreSQL models (`backend/models.py`), and the offline `music21` score downloader & pre-triager (`backend/scores/downloader.py` and `triager.py`). Seed 10 public-domain MusicXML pieces across beginner to advanced tiers."*
2. **Milestone 2 — Local Hugging Face Llama Agent & FastAPI:**
   > *"Implement `backend/agent/llama_pedagogue.py` and `curriculum.py` using `llama-cpp-python` with Metal support for macOS and constrained JSON output, plus all FastAPI endpoints in `backend/main.py` for user stats, sessions, placement test calibration, and score retrieval."*
3. **Milestone 3 — Web Audio DSP & VexFlow Treadmill Frontend:**
   > *"Build the frontend (`frontend/index.html`, `theme.css`, `audio_engine.js`, `treadmill_renderer.js`, `procedural_gen.js`, `musicxml_loader.js`) implementing AEC mic isolation, polyphonic FFT detection, Web MIDI toggle, VexFlow infinite/windowed treadmill, color feedback, Pause/2-bar rewind/1-bar count-in, and Drag & Drop score transposition/tempo controls."*
4. **Milestone 4 — End-to-End Integration & Calibration:**
   > *"Connect the frontend telemetry loop to the FastAPI Llama agent and PostgreSQL session persistence, verify the 30-second placement test flow, and run end-to-end checks on macOS."*