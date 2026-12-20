import { AudioEngine } from "./audio_engine.js";
import { MicTestDialog } from "./mic_test_dialog.js";
import { makeSongExercise, parseMusicXml, setSongTempo } from "./musicxml_loader.js";
import { PianoPlayer } from "./piano_player.js";
import { ensureUpcoming, keyFifths, makeExercise, midiName, regenerateTiming, SCALE_NAMES } from "./procedural_gen.js";
import { SongImport } from "./song_import.js";
import { TreadmillRenderer } from "./treadmill_renderer.js";

const el = (id) => document.getElementById(id);
const ui = Object.fromEntries(["mode", "hand-mode", "source", "bpm", "bpm-output", "live-bpm", "difficulty-label", "start", "pause", "stop", "microphone-test", "microphone-result", "treadmill", "count-in", "clef", "key", "meter", "source-status", "score-file", "drop-zone", "song-status", "time", "accuracy", "precision", "coach", "opt-scale", "opt-count", "opt-octaves", "opt-together", "opt-values", "opt-rests", "opt-summary", "training-options", "song-options", "song-select", "song-load", "song-reproduce", "song-labels"].map((id) => [id, el(id)]));
// Octave choices that stay readable on each hand's stave.
const OCTAVE_CHOICES = { treble: ["3", "4", "5", "3-4", "4-5", "3-5"], bass: ["2", "3", "2-3"], grand_stave: ["2", "3", "4", "2-3", "3-4", "2-4"] };
const optionControls = [ui["opt-scale"], ui["opt-count"], ui["opt-octaves"], ui["opt-together"], ui["opt-rests"], ...ui["opt-values"].querySelectorAll("input")];
const renderer = new TreadmillRenderer(ui.treadmill);
const state = { view: "home", user: null, sessionId: null, exercise: null, startedAt: 0, pausedAt: 0, elapsedBeforePause: 0, clockOffset: 0, playing: false, countIn: false, microphoneTesting: false, events: [], lastEvaluationMeasure: -1, trainingParams: { tempo_bpm: 40, scale: "C Major", note_range: ["C4", "E4"], max_polyphony: 1, rhythmic_subdivision: "quarter", timing_tolerance_ms: 180, skill_levels: { tempo: 1, note_reading: 1, scales: 1, chords: 1, grand_stave: 1 }, steady_nudges: 0, low_accuracy_windows: 0 } };
const audio = new AudioEngine(handlePlayedNote, (frame) => micTest.frame(frame));
const micTest = new MicTestDialog(audio, { onClose: () => {
  state.microphoneTesting = false;
  ui["microphone-result"].textContent = "Microphone test closed.";
  syncControls();
} });
const player = new PianoPlayer(() => audio.getContext());
const songImport = new SongImport({ api, player, onSaved: async (song) => {
  ui.mode.value = "song_practice";
  await enterSongMode(songValue(song));
} });
const inSongMode = () => ui.mode.value === "song_practice";

function api(path, options = {}) {
  return fetch(path, { headers: { "Content-Type": "application/json" }, ...options }).then(async (response) => {
    if (!response.ok) {
      const { detail } = await response.json().catch(() => ({}));
      throw Object.assign(new Error(typeof detail === "string" ? detail : `Request failed (${response.status})`), { status: response.status });
    }
    return response.status === 204 ? null : response.json();
  });
}

async function ensureUser() {
  if (!state.user) state.user = await api("/api/users", { method: "POST", body: JSON.stringify({ username: "local-player" }) });
  return state.user;
}

async function ensureSession() {
  await ensureUser();
  state.trainingParams = await api(`/api/curriculum/baseline?hand_mode=${encodeURIComponent(ui["hand-mode"].value)}&user_id=${state.user.id}`);
  // A tempo the player picked wins over the one suggested for their level.
  if (!inSongMode()) ui.bpm.value = state.chosenBpm ?? state.trainingParams.tempo_bpm;
  ui["bpm-output"].textContent = ui.bpm.value;
}

/** Name shown in Progress: the song, or the exercise's key and chosen options. */
function sessionTitle() {
  if (inSongMode()) return state.exercise.song?.title || "Song";
  const { values, rests } = readOptions();
  const names = { 4: "whole", 2: "half", 1: "quarter", 0.5: "eighth" };
  const extras = [values.length ? values.map((value) => names[value]).join(", ") + " notes" : "", rests ? "rests" : ""].filter(Boolean);
  return [state.exercise.key, ...extras].join(" · ");
}

async function createSession() {
  const session = await api("/api/sessions", { method: "POST", body: JSON.stringify({ user_id: state.user.id, modality: ui.mode.value, hand_mode: ui["hand-mode"].value, title: sessionTitle(), tempo_bpm: Number(ui.bpm.value) }) });
  state.sessionId = session.id;
}

function currentTime() { return state.playing ? state.elapsedBeforePause + (performance.now() / 1000 - state.startedAt) : state.elapsedBeforePause; }
function measureTime(measure) {
  const { measureTimes, bpm } = state.exercise;
  return measureTimes ? measureTimes[Math.min(measure, measureTimes.length - 1)] : measure * 4 * 60 / bpm;
}
function currentMeasure() {
  const now = currentTime() + 0.001;
  const { measureTimes, bpm } = state.exercise;
  if (measureTimes) return Math.max(0, measureTimes.findLastIndex((time) => time <= now));
  return Math.max(0, Math.floor(now / (4 * 60 / bpm)));
}

async function start() {
  if (state.playing || state.countIn || state.microphoneTesting) return;
  try {
    if (inSongMode() && !state.exercise?.song) throw new Error("Choose or load a song first.");
    if (!state.exercise) loadProcedural();
    resetNotes();
    if (ui.source.value === "midi") {
      const inputCount = await audio.connectMidi();
      ui["source-status"].textContent = inputCount ? `${inputCount} MIDI input connected` : "No MIDI input detected — reconnect and try again.";
    } else {
      const chords = inSongMode() ? state.exercise.polyphonic : readOptions().together > 1;
      await audio.requestMicrophone({ chords });
      ui["source-status"].textContent = chords ? "Microphone connected — listening for chords (approximate)." : "Microphone connected — listening for one piano note at a time.";
    }
    if (!state.sessionId) await ensureSession();
    if (ui.mode.value === "training_general") loadProcedural();
    if (!state.sessionId) await createSession();
    syncControls();
    await countInThenPlay();
  } catch (error) { ui["source-status"].textContent = error.message; syncControls(); }
}

function countInThenPlay() {
  state.countIn = true; syncControls(); ui["count-in"].hidden = false;
  let beat = 4;
  audio.startMetronome(state.exercise.bpm, (audioTime) => {
    if (beat > 0) ui["count-in"].textContent = beat;
    // The beat after the count is the first beat of the music. The metronome
    // keeps running, so clicks, notes and playback share one clock.
    if (beat === 0) {
      ui["count-in"].hidden = true; state.countIn = false; state.startedAt = audio.toClock(audioTime); state.playing = true;
      ui.pause.textContent = "Pause"; syncControls(); syncPlayback(); requestAnimationFrame(frame);
    }
    beat -= 1;
  });
}

/** Change the tempo at any moment, keeping the place in the music. */
function changeTempo(bpm) {
  const { exercise } = state;
  const position = currentTime();
  const moved = position * exercise.bpm / bpm;
  if (exercise.song) setSongTempo(exercise, bpm); else regenerateTiming(exercise, bpm);
  audio.setMetronomeTempo(bpm);
  state.elapsedBeforePause = moved;
  if (state.playing) state.startedAt = performance.now() / 1000;
  state.clockOffset += position - moved; // the TIME display keeps counting real seconds
  syncExerciseLabels();
  renderer.playTime = moved;
  renderer.retime();
}

/** Start or stop the song's own sound to match the "Hear the song" button. */
function syncPlayback() {
  player.stop();
  if (state.playing && state.reproduce && state.exercise.song) player.start([...state.exercise.notes, ...state.exercise.guides], currentTime);
}

function resetNotes() {
  state.exercise?.notes.forEach((note) => { note.state = "upcoming"; note.timingMs = null; });
  state.lastEvaluationMeasure = -1;
  state.elapsedBeforePause = 0;
  state.clockOffset = 0;
  renderer.setPlayTime(0);
  updateStats();
}

function frame() {
  ensureUpcoming(state.exercise, currentMeasure());
  renderer.setPlayTime(currentTime());
  markMisses();
  updateStats();
  if (state.playing && state.exercise.song && currentTime() > state.exercise.endTime + 1.2) { stop({ finished: true }); return; }
  if (state.playing) requestAnimationFrame(frame);
}

function markMisses() {
  // Microphone notes are confirmed late, so wait for them before calling a miss.
  const now = currentTime() - (ui.source.value === "mic" ? audio.microphoneLatency : 0);
  // A late note still counts as amber up to twice the tolerance, so red comes after that.
  for (const note of state.exercise.notes) {
    if (note.state === "upcoming" && now > note.time + state.trainingParams.timing_tolerance_ms * 2 / 1000) record(note, "miss", null);
  }
}

function handlePlayedNote(midi, _velocity, receivedAt, source) {
  if (source === "mic" && state.microphoneTesting) {
    micTest.noteScored(midi);
    return;
  }
  if (!state.playing || ui.source.value !== source) return;
  const now = receivedAt - state.startedAt + state.elapsedBeforePause;
  const candidate = state.exercise.notes.filter((note) => note.state === "upcoming" && note.midi === midi).sort((a, b) => Math.abs(a.time - now) - Math.abs(b.time - now))[0];
  if (!candidate) return;
  const timing = (now - candidate.time) * 1000;
  const tolerance = state.trainingParams.timing_tolerance_ms;
  if (Math.abs(timing) <= tolerance * 2) record(candidate, Math.abs(timing) <= tolerance ? "hit" : "drift", timing);
}

function record(note, outcome, timingMs) {
  if (note.state !== "upcoming") return;
  note.state = outcome;
  note.timingMs = timingMs;
  state.events.push({ measure: note.measure, note_id: note.id, expected_midi: note.midi, played_midi: outcome === "miss" ? null : note.midi, timing_ms: timingMs, outcome });
  if (state.events.length >= 8) flushEvents();
  if (note.measure >= state.lastEvaluationMeasure + 4) { state.lastEvaluationMeasure = note.measure; evaluateCurriculum(); }
}

async function flushEvents() {
  if (!state.sessionId || !state.events.length) return;
  const events = state.events.splice(0);
  try { await api(`/api/sessions/${state.sessionId}/events`, { method: "POST", body: JSON.stringify({ events }) }); } catch { state.events.unshift(...events); }
}

async function evaluateCurriculum() {
  if (inSongMode()) return; // Songs never change the training level.
  const completed = state.exercise.notes.filter((note) => note.state !== "upcoming");
  if (completed.length < 8) return;
  const hit = completed.filter((note) => note.state === "hit").length;
  const timings = state.events.map((event) => event.timing_ms).filter((value) => value !== null);
  const variance = timings.length ? Math.sqrt(timings.reduce((sum, value) => sum + value ** 2, 0) / timings.length) : 160;
  try {
    const decision = await api("/api/curriculum/evaluate", { method: "POST", body: JSON.stringify({ user_id: state.user?.id, modality: "pure_training_general", hand_mode: ui["hand-mode"].value, current_params: state.trainingParams, last_4_bars_metrics: { pitch_accuracy_pct: hit / completed.length * 100, timing_precision_ms_std: variance, mean_reaction_latency_ms: 0, missed_notes_by_pitch: {} } }) });
    state.trainingParams = decision.next_params;
    if (state.user) state.user.skill_levels = decision.next_params.skill_levels;
    ui["difficulty-label"].textContent = `Level ${Math.min(...Object.values(decision.next_params.skill_levels))} · ±${decision.next_params.timing_tolerance_ms}ms next`;
    ui.coach.textContent = `${decision.coach_tip} ${decision.reason}`;
  } catch { /* Trainer remains functional if the optional request fails. */ }
}

async function pauseOrResume() {
  if (state.playing) {
    state.elapsedBeforePause = currentTime(); state.playing = false; audio.stopMetronome(); player.stop();
    const measure = currentMeasure(); const rewindFrom = Math.max(0, measure - 1);
    state.exercise.notes.filter((note) => note.measure >= rewindFrom).forEach((note) => { note.state = "upcoming"; note.timingMs = null; });
    state.elapsedBeforePause = measureTime(rewindFrom); state.events = state.events.filter((event) => event.measure < rewindFrom);
    if (state.sessionId) await api(`/api/sessions/${state.sessionId}/rewind`, { method: "POST", body: JSON.stringify({ current_measure: measure }) });
    ui.pause.textContent = "Resume"; syncControls(); renderer.setPlayTime(state.elapsedBeforePause); updateStats();
  } else { countInThenPlay(); }
}

async function stop({ finished = false } = {}) {
  if (!state.sessionId && !state.countIn && !state.playing) return;
  state.playing = false;
  state.countIn = false;
  audio.stopMetronome();
  audio.stopMicrophone();
  player.stop();
  ui["count-in"].hidden = true;
  const sessionId = state.sessionId;
  try {
    await flushEvents();
    if (sessionId) await api(`/api/sessions/${sessionId}/complete`, { method: "POST" });
    ui["source-status"].textContent = finished ? "Song finished." : "Session stopped. You can now choose another mode, hand, or input source.";
  } catch (error) {
    ui["source-status"].textContent = `Session stopped locally: ${error.message}`;
  } finally {
    state.sessionId = null;
    state.events = [];
    ui.pause.textContent = "Pause";
    if (finished) {
      // Keep the result on screen until the next start.
      const hits = state.exercise.notes.filter((note) => note.state === "hit").length;
      ui.coach.textContent = `Song finished: ${hits} of ${state.exercise.notes.length} notes on time. Press Start to play it again.`;
    } else resetNotes();
    syncControls();
  }
}

function syncControls() {
  const sessionActive = Boolean(state.sessionId || state.playing || state.countIn);
  const inputTestActive = state.microphoneTesting;
  ui.start.disabled = sessionActive || inputTestActive;
  ui.pause.disabled = !state.sessionId || state.countIn;
  ui.stop.disabled = !sessionActive;
  ui["microphone-test"].disabled = sessionActive || inputTestActive;
  [ui.mode, ui["hand-mode"], ui.source].forEach((control) => { control.disabled = sessionActive || inputTestActive; });
  ui.bpm.disabled = inputTestActive; // Tempo can change while playing.
  optionControls.forEach((control) => { control.disabled = sessionActive || inputTestActive || inSongMode(); });
  [ui["song-select"], ui["song-load"]].forEach((control) => { control.disabled = sessionActive || inputTestActive; });
  ui["hand-mode"].disabled ||= inSongMode() && Boolean(state.exercise?.song) && !state.exercise.song.twoHands;
  ui["training-options"].hidden = inSongMode();
  ui["song-options"].hidden = !inSongMode();
  ui["opt-summary"].hidden = inSongMode();
  const optionsLocked = sessionActive || inputTestActive;
  el("opt-values-menu").classList.toggle("disabled", optionsLocked);
  if (optionsLocked) el("opt-values-menu").open = false;
  document.querySelectorAll(".control-bar .mode-switch button").forEach((button) => {
    const current = button.dataset.view ? state.view === button.dataset.view : state.view === "board" && button.dataset.mode === ui.mode.value;
    button.setAttribute("aria-pressed", String(current));
    // During a session only the other mode is locked: Progress and the way back stay open.
    button.disabled = Boolean(button.dataset.mode) && button.dataset.mode !== ui.mode.value && ui.mode.disabled;
  });
  ui.bpm.min = inSongMode() ? 20 : 40; // Learning a song often starts very slowly.
}

async function openMicrophoneTest() {
  if (state.microphoneTesting) return;
  state.microphoneTesting = true;
  syncControls();
  ui["microphone-result"].textContent = "Microphone test open.";
  await micTest.open();
}

function updateStats() {
  const all = state.exercise?.notes.filter((note) => note.state !== "upcoming") || [];
  const hits = all.filter((note) => note.state === "hit").length;
  const precision = all.map((note) => note.timingMs).filter((value) => typeof value === "number");
  ui.time.value = new Date(Math.max(0, currentTime() + state.clockOffset) * 1000).toISOString().slice(14, 19);
  ui.accuracy.value = all.length ? `${Math.round(hits / all.length * 100)}%` : "—";
  ui.precision.value = precision.length ? `±${Math.round(Math.sqrt(precision.reduce((sum, value) => sum + value ** 2, 0) / precision.length))}ms` : "—";
}

function readOptions() {
  const [first, last = first] = ui["opt-octaves"].value.split("-").map(Number);
  return {
    scale: ui["opt-scale"].value || null,
    noteCount: Number(ui["opt-count"].value) || null,
    octaves: ui["opt-octaves"].value ? Array.from({ length: last - first + 1 }, (_, index) => first + index) : null,
    together: Number(ui["opt-together"].value),
    values: [...ui["opt-values"].querySelectorAll("input:checked")].map((input) => Number(input.value)),
    rests: Boolean(ui["opt-rests"].value),
  };
}

function fillOctaveChoices() {
  const select = ui["opt-octaves"];
  const previous = select.value;
  const choices = OCTAVE_CHOICES[ui["hand-mode"].value];
  select.replaceChildren(new Option("Auto", ""), ...choices.map((value) => new Option(value.replace("-", "–"), value)));
  select.value = choices.includes(previous) ? previous : "";
}

function showOptionSummary(requested) {
  const { pool, together, key } = state.exercise;
  const names = pool.map((midi) => midiName(midi, keyFifths(key) < 0));
  const list = names.length > 8 ? `${names[0]} to ${names[names.length - 1]} (${names.length} notes)` : names.join(" ");
  const limited = together < requested ? ` · only ${together} can be played together with these notes` : "";
  ui["opt-summary"].textContent = `Using ${list}${limited}`;
}

const songValue = (song) => `${song.group}/${song.file}`;

async function refreshSongs(selected) {
  const songs = await api("/api/songs");
  const select = ui["song-select"];
  const group = (label, name) => {
    const options = songs.filter((song) => song.group === name).map((song) => new Option(song.title, songValue(song)));
    if (!options.length) return [];
    const node = document.createElement("optgroup");
    node.label = label;
    node.append(...options);
    return [node];
  };
  select.replaceChildren(...group("My songs", "mine"), ...group("Starter exercises", "starter"));
  if (selected && songs.some((song) => songValue(song) === selected)) select.value = selected;
}

async function enterSongMode(selected = ui["song-select"].value) {
  syncControls();
  try { await refreshSongs(selected); await loadSong(); } catch (error) { ui["song-status"].textContent = error.message; }
}

async function loadSong() {
  const value = ui["song-select"].value;
  if (!value) { ui["song-status"].textContent = "Load a score to begin."; return; }
  const [group, file] = value.split("/");
  const title = ui["song-select"].selectedOptions[0].textContent;
  const response = await fetch(`/api/songs/${group}/${encodeURIComponent(file)}`);
  if (!response.ok) throw new Error("This song could not be opened.");
  const song = parseMusicXml(await response.text(), title);
  // A slower answer must not replace a newer choice.
  if (!inSongMode() || state.sessionId || ui["song-select"].value !== value) return;
  ui["hand-mode"].value = song.hand;
  ui.bpm.value = Math.round(song.tempo || 60);
  showSong(song);
}

function showSong(song) {
  state.exercise = makeSongExercise(song, ui["hand-mode"].value, Number(ui.bpm.value));
  state.elapsedBeforePause = 0; state.events = []; state.lastEvaluationMeasure = -1;
  renderer.setLabels(ui["song-labels"].value);
  renderer.setExercise(state.exercise); syncExerciseLabels(); updateStats(); syncControls();
  ui["song-status"].textContent = `${song.title} · ${song.measures.length} measures`;
  ui.coach.textContent = "Start when ready. Turn on “Hear the song” to listen to it while you play.";
}

function showReproduceHint() {
  if (inSongMode() && state.reproduce && ui.source.value === "mic") ui["source-status"].textContent = "Use headphones: the microphone would score the song's own sound as yours.";
}

function loadProcedural() {
  const hand = ui["hand-mode"].value;
  const readingLevel = state.trainingParams.skill_levels.note_reading;
  if (hand === "bass" && readingLevel === 1) state.trainingParams.note_range = ["A3", "C4"];
  if (hand === "treble" && readingLevel === 1) state.trainingParams.note_range = ["C4", "E4"];
  if (hand === "grand_stave" && readingLevel === 1) state.trainingParams.note_range = ["A3", "E4"];
  state.trainingParams.tempo_bpm = Number(ui.bpm.value);
  const options = readOptions();
  state.exercise = makeExercise({ hand, bpm: state.trainingParams.tempo_bpm, params: state.trainingParams, options }); state.elapsedBeforePause = 0; state.events = []; state.lastEvaluationMeasure = -1;
  renderer.setLabels("alphabetical"); renderer.setExercise(state.exercise); syncExerciseLabels(); updateStats(); ui["song-status"].textContent = `Procedural ${state.exercise.key} exercise`; showOptionSummary(options.together);
}
/** Two staves need a taller score than one. */
function fitStage() {
  const stage = ui.treadmill.parentElement;
  const grand = state.exercise?.hand === "grand_stave";
  if (stage.classList.contains("grand") !== grand) { stage.classList.toggle("grand", grand); renderer.resize(); }
}
function syncExerciseLabels() { fitStage(); ui.key.textContent = state.exercise.key; ui.meter.textContent = state.exercise.meter; ui.clef.textContent = state.exercise.hand === "bass" ? "𝄢 Bass" : state.exercise.hand === "grand_stave" ? "𝄞 + 𝄢 Grand Stave" : "𝄞 Treble"; ui["live-bpm"].textContent = state.exercise.bpm; ui["bpm-output"].textContent = state.exercise.bpm; ui["difficulty-label"].textContent = `Level ${Math.min(...Object.values(state.trainingParams.skill_levels))} · ±${state.trainingParams.timing_tolerance_ms}ms`; }

ui.start.addEventListener("click", start); ui.pause.addEventListener("click", pauseOrResume); ui.stop.addEventListener("click", stop); ui["microphone-test"].addEventListener("click", openMicrophoneTest);
ui.bpm.addEventListener("input", () => {
  const bpm = Number(ui.bpm.value);
  ui["bpm-output"].textContent = bpm;
  if (!inSongMode()) { state.chosenBpm = bpm; state.trainingParams.tempo_bpm = bpm; }
  if (state.exercise && Boolean(state.exercise.song) === inSongMode()) changeTempo(bpm);
});
ui.mode.addEventListener("change", () => {
  if (inSongMode()) { enterSongMode(); return; }
  ui.bpm.min = 40;
  ui.bpm.value = state.chosenBpm ?? state.trainingParams.tempo_bpm;
  loadProcedural(); syncControls();
});
ui["song-select"].addEventListener("change", () => loadSong().catch((error) => { ui["song-status"].textContent = error.message; }));
ui["song-load"].addEventListener("click", () => ui["score-file"].click());
ui["song-labels"].addEventListener("change", () => renderer.setLabels(ui["song-labels"].value));
ui["song-reproduce"].addEventListener("click", () => {
  state.reproduce = !state.reproduce;
  ui["song-reproduce"].setAttribute("aria-pressed", String(state.reproduce));
  ui["song-reproduce"].textContent = state.reproduce ? "🔊 On" : "🔈 Off";
  syncPlayback(); showReproduceHint();
});
ui.source.addEventListener("change", () => { syncControls(); showReproduceHint(); });
ui["hand-mode"].addEventListener("change", () => {
  fillOctaveChoices();
  if (inSongMode()) { if (state.exercise?.song) showSong(state.exercise.song); } else if (!state.sessionId) loadProcedural();
});
optionControls.forEach((control) => control.addEventListener("change", loadProcedural));
ui["score-file"].addEventListener("change", (event) => { const files = [...event.target.files]; event.target.value = ""; songImport.open(files); });
// Song Practice: a score can be dropped anywhere on the score board.
const board = el("board");
const canDrop = (event) => inSongMode() && !ui["song-load"].disabled && event.dataTransfer?.types.includes("Files");
board.addEventListener("dragover", (event) => { if (!canDrop(event)) return; event.preventDefault(); ui["drop-zone"].hidden = false; });
board.addEventListener("dragleave", (event) => { if (!board.contains(event.relatedTarget)) ui["drop-zone"].hidden = true; });
board.addEventListener("drop", (event) => {
  ui["drop-zone"].hidden = true;
  if (!canDrop(event)) return;
  event.preventDefault(); songImport.open([...event.dataTransfer.files]);
});

// Mode switch in the header.
document.querySelectorAll(".control-bar .mode-switch button").forEach((button) => button.addEventListener("click", () => {
  if (button.dataset.view) { goTo(button.dataset.view); return; }
  if (ui.mode.value !== button.dataset.mode) {
    ui.mode.value = button.dataset.mode;
    ui.mode.dispatchEvent(new Event("change"));
  }
  goTo("board");
}));

// Note values: a dropdown with a checkbox for each value.
const valuesMenu = el("opt-values-menu");
const VALUE_NAMES = { 4: "Whole", 2: "Half", 1: "Quarter", 0.5: "Eighth" };
function showValuesChoice() {
  const chosen = [...ui["opt-values"].querySelectorAll("input:checked")].map((input) => VALUE_NAMES[input.value]);
  el("opt-values-text").textContent = chosen.length ? chosen.join(", ") : "Auto (my level)";
}
ui["opt-values"].addEventListener("change", showValuesChoice);
el("opt-values-clear").addEventListener("click", () => {
  ui["opt-values"].querySelectorAll("input:checked").forEach((input) => { input.checked = false; });
  showValuesChoice(); loadProcedural();
});
valuesMenu.querySelector("summary").addEventListener("click", (event) => { if (valuesMenu.classList.contains("disabled")) event.preventDefault(); });
document.addEventListener("click", (event) => { if (!valuesMenu.contains(event.target)) valuesMenu.open = false; });
document.addEventListener("keydown", (event) => { if (event.key === "Escape" && valuesMenu.open) { valuesMenu.open = false; valuesMenu.querySelector("summary").focus(); } });

// Home, score board and Progress. The address remembers the view, so the
// browser's Back button moves between them too.
const VIEWS = ["home", "board", "progress"];
const views = { home: el("home"), bar: el("board-bar"), board: el("board"), progress: el("progress") };
const viewFromAddress = () => (VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "home");
function showView(name) {
  state.view = name;
  views.home.hidden = name !== "home"; views.bar.hidden = name === "home";
  views.board.hidden = name !== "board"; views.progress.hidden = name !== "progress";
  if (name !== "board") {
    // Leaving the board never loses the session: playing pauses, a count-in stops.
    if (state.playing) pauseOrResume().catch(() => {});
    else if (state.countIn) { audio.stopMetronome(); state.countIn = false; ui["count-in"].hidden = true; ui.pause.textContent = "Resume"; }
  }
  if (name === "home") {
    const label = inSongMode() ? "Song Practice" : "Pure Training";
    document.querySelectorAll(".mode-card").forEach((card) => card.classList.toggle("current", homeVisited && card.dataset.mode === ui.mode.value));
    el("home-resume").hidden = !homeVisited;
    el("home-resume-note").textContent = state.sessionId ? `${label} is paused.` : `Last used: ${label}.`;
  }
  if (name === "board") { homeVisited = true; renderer.resize(); } // The canvas measures 0 while hidden.
  if (name === "progress") showProgress();
  syncControls();
  window.scrollTo(0, 0);
}
let homeVisited = false;
const goTo = (name) => { if (location.hash !== `#${name}`) location.hash = name; else showView(name); };
window.addEventListener("hashchange", () => showView(viewFromAddress()));
el("home-button").addEventListener("click", () => goTo("home"));
el("home-continue").addEventListener("click", () => goTo("board"));
document.querySelectorAll(".mode-card").forEach((card) => card.addEventListener("click", async () => {
  if (card.dataset.view) { goTo(card.dataset.view); return; }
  if (ui.mode.value !== card.dataset.mode) {
    if (state.sessionId || state.playing || state.countIn) await stop();
    ui.mode.value = card.dataset.mode;
    ui.mode.dispatchEvent(new Event("change"));
  }
  goTo("board");
}));

// Welcome: Octave asks for the player's name and greets them by it.
function showWelcome(justSaved = false) {
  const name = state.user?.display_name;
  el("name-form").hidden = Boolean(name);
  el("greeting").hidden = !name;
  if (name) {
    el("greeting-name").textContent = name;
    el("greeting-hello").textContent = justSaved ? "Nice to meet you" : "Welcome back";
  }
}
el("name-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = el("name-input").value.trim();
  if (!name) return;
  try {
    const user = await ensureUser();
    state.user = await api(`/api/users/${user.id}`, { method: "PATCH", body: JSON.stringify({ display_name: name }) });
    showWelcome(true);
  } catch (error) { el("name-input").setCustomValidity(error.message); el("name-input").reportValidity(); el("name-input").setCustomValidity(""); }
});
el("name-change").addEventListener("click", () => {
  el("name-input").value = state.user?.display_name || "";
  el("greeting").hidden = true; el("name-form").hidden = false; el("name-input").focus(); el("name-input").select();
});
ensureUser().then(() => showWelcome()).catch(() => { el("name-form").hidden = false; });

// Progress: a table with the result of every song and practice.
const progress = { rows: [], filter: "all", sort: "date", descending: true };
const MODE_NAMES = { training_general: "Pure Training", training_focus: "Focus training", song_practice: "Song Practice" };
const HAND_NAMES = { treble: "Right", bass: "Left", grand_stave: "Both" };
const formatDuration = (seconds) => (seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "—");
const accuracyClass = (pct) => (pct >= 85 ? "good" : pct >= 60 ? "fair" : "low");
const SORT_KEYS = {
  date: (row) => row.started_at, mode: (row) => MODE_NAMES[row.modality] || row.modality, title: (row) => (row.title || "").toLowerCase(),
  hand: (row) => HAND_NAMES[row.hand_mode] || row.hand_mode, bpm: (row) => row.tempo_bpm ?? -1, time: (row) => row.duration_sec,
  notes: (row) => row.notes_hit, accuracy: (row) => row.accuracy_pct, precision: (row) => row.precision_jitter_ms,
};

async function showProgress() {
  const name = state.user?.display_name;
  el("progress-title").textContent = name ? `${name}'s progress` : "Your progress";
  try {
    const user = await ensureUser();
    progress.rows = await api(`/api/users/${user.id}/sessions`);
    el("progress-title").textContent = user.display_name ? `${user.display_name}'s progress` : "Your progress";
  } catch (error) { progress.rows = []; el("progress-intro").textContent = `Results could not be loaded: ${error.message}`; }
  renderProgress();
}

function renderProgress() {
  const rows = progress.rows.filter((row) => progress.filter === "all" || row.modality === progress.filter);
  const key = SORT_KEYS[progress.sort];
  rows.sort((a, b) => { const x = key(a); const y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * (progress.descending ? -1 : 1); });
  const cell = (text, className = "") => { const td = document.createElement("td"); td.textContent = text; if (className) td.className = className; return td; };
  el("progress-rows").replaceChildren(...rows.map((row) => {
    const tr = document.createElement("tr");
    const date = new Date(row.started_at.endsWith("Z") || row.started_at.includes("+") ? row.started_at : `${row.started_at}Z`);
    const title = cell(row.title || (row.modality === "song_practice" ? "Song (name not saved)" : "Exercise (not saved)"), row.title ? "title" : "title muted");
    tr.append(
      cell(date.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }), "date"),
      cell(MODE_NAMES[row.modality] || row.modality, `mode ${row.modality}`), title, cell(HAND_NAMES[row.hand_mode] || row.hand_mode),
      cell(row.tempo_bpm ?? "—", "num"), cell(formatDuration(row.duration_sec), "num"), cell(`${row.notes_hit} / ${row.notes_attempted}`, "num"),
      cell(`${Math.round(row.accuracy_pct)}%`, `num accuracy ${accuracyClass(row.accuracy_pct)}`),
      cell(row.precision_jitter_ms ? `±${Math.round(row.precision_jitter_ms)} ms` : "—", "num"),
    );
    return tr;
  }));
  el("progress-empty").hidden = rows.length > 0;
  document.querySelector(".progress-table").hidden = rows.length === 0;
  document.querySelectorAll(".progress-table th").forEach((th) => {
    const sorted = th.querySelector("button").dataset.sort === progress.sort;
    th.setAttribute("aria-sort", sorted ? (progress.descending ? "descending" : "ascending") : "none");
  });
  // Totals for what is shown.
  const attempted = rows.reduce((sum, row) => sum + row.notes_attempted, 0);
  const hit = rows.reduce((sum, row) => sum + row.notes_hit, 0);
  const timed = rows.filter((row) => row.precision_jitter_ms);
  const precision = timed.length ? Math.sqrt(timed.reduce((sum, row) => sum + row.precision_jitter_ms ** 2 * row.notes_hit, 0) / Math.max(1, timed.reduce((sum, row) => sum + row.notes_hit, 0))) : 0;
  const seconds = rows.reduce((sum, row) => sum + row.duration_sec, 0);
  const songs = rows.filter((row) => row.modality === "song_practice").length;
  const tile = (label, value) => { const div = document.createElement("div"); const small = document.createElement("small"); small.textContent = label; const strong = document.createElement("strong"); strong.textContent = value; div.append(small, strong); return div; };
  el("progress-totals").replaceChildren(
    tile("SESSIONS", rows.length), tile("TIME PRACTISED", seconds >= 3600 ? `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min` : `${Math.round(seconds / 60)} min`),
    tile("SONG SESSIONS", songs), tile("NOTES ON TIME", `${hit} / ${attempted}`), tile("ACCURACY", attempted ? `${Math.round((100 * hit) / attempted)}%` : "—"),
    tile("PRECISION", precision ? `±${Math.round(precision)} ms` : "—"),
  );
}
document.querySelectorAll(".progress-filter button").forEach((button) => button.addEventListener("click", () => {
  progress.filter = button.dataset.filter;
  document.querySelectorAll(".progress-filter button").forEach((other) => other.setAttribute("aria-pressed", String(other === button)));
  renderProgress();
}));
document.querySelectorAll(".progress-table th button").forEach((button) => button.addEventListener("click", () => {
  if (progress.sort === button.dataset.sort) progress.descending = !progress.descending;
  else { progress.sort = button.dataset.sort; progress.descending = ["date", "bpm", "time", "notes", "accuracy"].includes(progress.sort); }
  renderProgress();
}));

// Metronome on/off, for both modes and at any moment. The choice is remembered.
function setMetronome(on) {
  audio.metronomeOn = on;
  el("metronome").setAttribute("aria-pressed", String(on));
  el("metronome").textContent = on ? "🥁 On" : "🔇 Off";
  try { localStorage.setItem("mutzolka.metronome", on ? "on" : "off"); } catch { /* Private mode: not remembered. */ }
}
el("metronome").addEventListener("click", () => setMetronome(!audio.metronomeOn));
setMetronome((() => { try { return localStorage.getItem("mutzolka.metronome") !== "off"; } catch { return true; } })());

window.addEventListener("beforeunload", () => { audio.stopMicrophone(); flushEvents(); if (state.sessionId) navigator.sendBeacon(`/api/sessions/${state.sessionId}/complete`); });
ui["opt-scale"].append(...SCALE_NAMES.map((name) => new Option(name.replace(/^([A-G])b/, "$1♭"), name)));
fillOctaveChoices();
loadProcedural();
syncControls();
showView(viewFromAddress());
