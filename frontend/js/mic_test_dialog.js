import { SILENCE_RMS } from "./audio_engine.js";
import { midiName } from "./procedural_gen.js";

const LOWEST = 21; // A0
const HIGHEST = 108; // C8
const BLACK = new Set([1, 3, 6, 8, 10]);
const METER_FLOOR_DB = -60;
const NO_SIGNAL_RMS = 0.0005; // ≈ -66 dBFS: digital silence, not just a quiet room
const HOLD_MS = 600; // keep a detected note visible briefly so it can be read

const toDb = (rms) => 20 * Math.log10(Math.max(rms, 1e-6));
const meterPercent = (rms) => Math.max(0, Math.min(1, (toDb(rms) - METER_FLOOR_DB) / -METER_FLOOR_DB)) * 100;

/** Pop-up that shows live input level and detected note(s) while testing the mic. */
export class MicTestDialog {
  constructor(audio, { onClose }) {
    this.audio = audio;
    this.onClose = onClose;
    this.dialog = document.getElementById("mic-dialog");
    this.el = Object.fromEntries(["mic-device", "mic-level-fill", "mic-level-peak", "mic-level-threshold", "mic-main-note", "mic-main-freq", "mic-notes", "mic-keyboard", "mic-verdict"].map((id) => [id, document.getElementById(id)]));
    this.el["mic-level-threshold"].style.left = `${meterPercent(SILENCE_RMS)}%`;
    document.getElementById("mic-threshold-label").style.left = `${meterPercent(SILENCE_RMS)}%`;
    this.keys = buildKeyboard(this.el["mic-keyboard"]);
    this.active = false;
    document.getElementById("mic-dialog-close").addEventListener("click", () => this.dialog.close());
    this.dialog.addEventListener("close", () => this.stop());
  }

  async open() {
    this.reset();
    this.dialog.showModal();
    this.active = true;
    try {
      await this.audio.requestMicrophone();
      if (!this.active) { this.audio.stopMicrophone(); return; }
      this.el["mic-device"].textContent = `Listening with: ${this.audio.microphoneLabel()}`;
      this.openedAt = performance.now();
    } catch (error) {
      this.active = false;
      this.el["mic-device"].textContent = "Microphone could not start.";
      this.setVerdict(error.message, "bad");
    }
  }

  stop() {
    if (!this.active && !this.dialog.open) return;
    this.active = false;
    this.audio.stopMicrophone();
    if (this.dialog.open) this.dialog.close();
    this.onClose?.();
  }

  reset() {
    this.peak = 0;
    this.scored = [];
    this.openedAt = null;
    this.heardSince = null;
    this.shown = { midi: null, notes: [], frequency: null, at: 0 };
    this.el["mic-device"].textContent = "Starting microphone… (allow access if your browser asks)";
    this.el["mic-level-fill"].style.width = "0%";
    this.el["mic-level-peak"].style.left = "0%";
    this.renderNotes(null, [], null);
    this.setVerdict("Play a note on the piano.", "");
  }

  frame({ level, silent, frequency, midi, notes }) {
    if (!this.active) return;
    // On chords the single-pitch tracker locks onto a phantom low "common
    // fundamental"; hide it when the spectrum clearly disagrees.
    if (midi !== null && notes.length > 1 && !notes.some((note) => note.midi === midi)) { midi = null; frequency = null; }
    const now = performance.now();
    const percent = meterPercent(level);
    this.peak = Math.max(percent, this.peak - 0.6);
    this.el["mic-level-fill"].style.width = `${percent}%`;
    this.el["mic-level-fill"].classList.toggle("active", !silent);
    this.el["mic-level-peak"].style.left = `${this.peak}%`;

    const hasPitch = midi !== null || notes.length > 0;
    if (hasPitch) this.shown = { midi, notes, frequency, at: now };
    else if (now - this.shown.at > HOLD_MS) this.shown = { midi: null, notes: [], frequency: null, at: this.shown.at };
    this.renderNotes(this.shown.midi, this.shown.notes, this.shown.frequency);

    if (level >= NO_SIGNAL_RMS) this.heardSince ??= now;
    const scoredText = this.scored.length ? ` Scored so far: ${this.scored.join(", ")}.` : "";
    if (hasPitch) this.setVerdict(`✓ Microphone works — hearing ${describe(midi, notes)}.${scoredText}`, "ok");
    else if (!silent) this.setVerdict(`Hearing sound but no clear pitch (speech or noise?). Play a single piano key.${scoredText}`, "warn");
    else if (this.heardSince === null && this.openedAt && now - this.openedAt > 2000) this.setVerdict("✗ No signal at all. The mic is muted, the wrong input device is selected, or macOS is blocking the browser (System Settings → Privacy & Security → Microphone).", "bad");
    else if (level >= NO_SIGNAL_RMS) this.setVerdict(`Signal is below the detection threshold (yellow line). Play louder or move the mic closer.${scoredText}`, scoredText ? "ok" : "warn");
  }

  noteScored(midi) {
    this.scored = [...this.scored, midiName(midi)].slice(-8);
  }

  renderNotes(midi, notes, frequency) {
    this.el["mic-main-note"].textContent = midi === null ? "—" : midiName(midi);
    this.el["mic-main-freq"].textContent = frequency ? `${Math.round(frequency)} Hz` : "";
    this.el["mic-notes"].textContent = notes.length ? notes.map((note) => midiName(note.midi)).join(" · ") : "—";
    const heard = new Set(notes.map((note) => note.midi));
    for (const [keyMidi, key] of this.keys) {
      key.classList.toggle("main", keyMidi === midi);
      key.classList.toggle("heard", keyMidi !== midi && heard.has(keyMidi));
    }
  }

  setVerdict(text, tone) {
    const verdict = this.el["mic-verdict"];
    if (verdict.textContent !== text) verdict.textContent = text;
    verdict.className = `mic-verdict ${tone}`;
  }
}

function describe(midi, notes) {
  const others = notes.filter((note) => note.midi !== midi).map((note) => midiName(note.midi));
  if (midi === null) return others.join(" + ");
  return others.length ? `${midiName(midi)} (also ${others.join(", ")})` : midiName(midi);
}

function buildKeyboard(container) {
  const keys = new Map();
  let whiteCount = 0;
  for (let midi = LOWEST; midi <= HIGHEST; midi += 1) if (!BLACK.has(midi % 12)) whiteCount += 1;
  const whiteWidth = 100 / whiteCount;
  let whiteIndex = 0;
  for (let midi = LOWEST; midi <= HIGHEST; midi += 1) {
    const key = document.createElement("div");
    const black = BLACK.has(midi % 12);
    key.className = `key ${black ? "black" : "white"}${midi % 12 === 0 ? " c" : ""}`;
    if (black) {
      key.style.left = `${(whiteIndex - 0.3) * whiteWidth}%`;
      key.style.width = `${whiteWidth * 0.6}%`;
    } else {
      key.style.left = `${whiteIndex * whiteWidth}%`;
      key.style.width = `${whiteWidth}%`;
      whiteIndex += 1;
    }
    if (midi % 12 === 0) key.dataset.label = midiName(midi);
    container.append(key);
    keys.set(midi, key);
  }
  return keys;
}
