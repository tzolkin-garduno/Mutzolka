import { keyAlter, LETTERS, NATURALS } from "./note_names.js";

const KEY_NAMES = {
  "-7": "C♭", "-6": "G♭", "-5": "D♭", "-4": "A♭", "-3": "E♭", "-2": "B♭", "-1": "F",
  0: "C", 1: "G", 2: "D", 3: "A", 4: "E", 5: "B", 6: "F♯", 7: "C♯",
};
const MINOR_NAMES = {
  "-7": "A♭", "-6": "E♭", "-5": "B♭", "-4": "F", "-3": "C", "-2": "G", "-1": "D",
  0: "A", 1: "E", 2: "B", 3: "F♯", 4: "C♯", 5: "G♯", 6: "D♯", 7: "A♯",
};

const child = (node, name) => [...node.children].find((item) => item.localName === name);
const children = (node, name) => [...node.children].filter((item) => item.localName === name);
const number = (node, name, fallback) => {
  const value = Number.parseFloat(child(node, name)?.textContent);
  return Number.isFinite(value) ? value : fallback;
};

/**
 * Read a whole piano song. Positions are in quarter notes so the tempo can
 * change freely; `makeSongExercise` turns them into seconds.
 */
export function parseMusicXml(text, title = "Song") {
  const xml = new DOMParser().parseFromString(text, "application/xml");
  if (xml.getElementsByTagName("parsererror").length) throw new Error("This file is not valid MusicXML.");
  const root = xml.documentElement;
  const parts = pianoParts(children(root, "part"));
  if (!parts.length) throw new Error("No piano part was found in this score.");

  const notes = [];
  const writtenRests = [];
  let measures = null;
  let header = null;
  parts.forEach((part, index) => {
    const result = readPart(part, parts.length > 1 ? index + 1 : null, measures);
    notes.push(...result.notes);
    writtenRests.push(...result.rests);
    measures ??= result.measures;
    header ??= result;
  });
  if (!notes.length) throw new Error("No notes were found in this score.");

  const staves = [...new Set(notes.map((note) => note.staff))];
  const twoHands = staves.length > 1;
  const onlyBass = !twoHands && header.clefs[staves[0]] === "F";
  const handOf = (staff) => twoHands ? (staff === 1 ? "treble" : "bass") : onlyBass ? "bass" : "treble";
  for (const note of notes) note.hand = handOf(note.staff);
  const rests = visibleRests(writtenRests, notes, measures, staves).map((rest) => ({ ...rest, hand: handOf(rest.staff) }));
  notes.sort((a, b) => a.onset - b.onset || a.midi - b.midi);
  markAccidentals(notes, header.fifths);

  const { beats, beatType } = header;
  const compound = beatType === 8 && beats > 3 && beats % 3 === 0;
  const beatQuarters = compound ? 1.5 : 4 / beatType;
  return {
    title,
    notes,
    rests,
    measures,
    twoHands,
    hand: twoHands ? "grand_stave" : onlyBass ? "bass" : "treble",
    fifths: header.fifths,
    key: header.minor ? `${MINOR_NAMES[header.fifths]} Minor` : `${KEY_NAMES[header.fifths]} Major`,
    meter: `${beats}/${beatType}`,
    // One metronome beat in quarter notes: 6/8 is felt in two, not in six.
    beatQuarters,
    // Files state quarter notes per minute; the BPM control counts beats.
    tempo: header.tempo && header.tempo / beatQuarters,
  };
}

/**
 * Rests worth drawing: silences of a whole staff, not of one voice while another
 * plays. Bars where a staff has nothing at all get a whole-bar rest.
 */
function visibleRests(written, notes, measures, staves) {
  const rests = [];
  for (const staff of staves) {
    const playing = notes.filter((note) => note.staff === staff);
    const silent = (from, to) => !playing.some((note) => note.onset < to - 0.01 && note.onset + note.quarters > from + 0.01);
    const seen = new Map();
    for (const rest of written) {
      if (rest.staff !== staff || !silent(rest.onset, rest.onset + rest.quarters)) continue;
      const place = rest.onset.toFixed(3);
      if (!seen.has(place) || seen.get(place).quarters < rest.quarters) seen.set(place, rest);
    }
    const kept = [];
    for (const rest of [...seen.values()].sort((a, b) => a.onset - b.onset)) {
      const last = kept[kept.length - 1];
      if (!last || last.onset + last.quarters <= rest.onset + 0.01) kept.push(rest);
    }
    const covered = new Set(kept.map((rest) => rest.measure));
    measures.forEach(({ start, length }, measure) => {
      if (!covered.has(measure) && silent(start, start + length)) kept.push({ measure, onset: start, quarters: length, staff, fullMeasure: true });
    });
    rests.push(...kept);
  }
  return rests;
}

/** Prefer a two-staff part; otherwise exactly two single-staff parts are the two hands. */
function pianoParts(parts) {
  const hasTwoStaves = (part) => [...part.getElementsByTagName("*")].some((node) => node.localName === "staff" && node.textContent.trim() === "2");
  const grand = parts.find(hasTwoStaves);
  if (grand) return [grand];
  return parts.length === 2 ? parts : parts.slice(0, 1);
}

function readPart(part, forcedStaff, sharedMeasures) {
  const notes = [];
  const rests = [];
  const measures = [];
  const ties = new Map();
  const state = { divisions: 1, fifths: 0, minor: false, beats: 4, beatType: 4, tempo: null, clefs: {} };
  let header = null;
  let start = 0;

  children(part, "measure").forEach((measure, index) => {
    // With two parts, both hands follow the first part's bar lines.
    if (sharedMeasures?.[index]) start = sharedMeasures[index].start;
    let cursor = 0;
    let chordStart = 0;
    let length = 0;
    for (const node of measure.children) {
      const kind = node.localName;
      if (kind === "attributes") readAttributes(node, state);
      else if (kind === "backup") cursor = Math.max(0, cursor - number(node, "duration", 0) / state.divisions);
      else if (kind === "forward") { cursor += number(node, "duration", 0) / state.divisions; length = Math.max(length, cursor); }
      else if (kind === "direction" || kind === "sound") {
        const sound = kind === "sound" ? node : child(node, "sound");
        const tempo = Number(sound?.getAttribute("tempo"));
        if (tempo > 0) state.tempo ??= tempo;
      } else if (kind === "note" && !child(node, "grace") && !child(node, "cue")) {
        const duration = number(node, "duration", 0) / state.divisions;
        const isChord = Boolean(child(node, "chord"));
        const onset = isChord ? chordStart : cursor;
        if (!isChord) { chordStart = cursor; cursor += duration; length = Math.max(length, cursor); }
        const pitch = child(node, "pitch");
        if (!pitch) {
          const rest = child(node, "rest");
          const nominal = state.beats * 4 / state.beatType;
          if (rest && duration > 0 && node.getAttribute("print-object") !== "no") rests.push({
            measure: index, onset: start + onset, quarters: duration, staff: forcedStaff ?? number(node, "staff", 1),
            fullMeasure: rest.getAttribute("measure") === "yes" || (onset === 0 && duration >= nominal - 0.01),
          });
          continue;
        }
        const step = LETTERS.indexOf(child(pitch, "step")?.textContent.trim());
        const octave = number(pitch, "octave", 4);
        const alter = Math.round(number(pitch, "alter", 0));
        const midi = 12 * (octave + 1) + NATURALS[step] + alter;
        if (step < 0 || midi < 21 || midi > 108) continue;
        const staff = forcedStaff ?? number(node, "staff", 1);
        const tieTypes = children(node, "tie").map((tie) => tie.getAttribute("type"));
        const tieKey = `${staff}-${midi}`;
        const held = tieTypes.includes("stop") ? ties.get(tieKey) : null;
        // A tied note is one key press: lengthen the first instead of adding another.
        if (held && Math.abs(held.onset + held.quarters - (start + onset)) < 0.01) {
          held.quarters += duration;
          if (!tieTypes.includes("start")) ties.delete(tieKey);
          continue;
        }
        const note = { id: `x-${index}-${notes.length}-${staff}`, measure: index, beat: onset, onset: start + onset, quarters: duration, midi, step, alter, octave, staff };
        notes.push(note);
        if (tieTypes.includes("start")) ties.set(tieKey, note);
      }
    }
    header ??= { ...state, clefs: { ...state.clefs } };
    header.tempo ??= state.tempo;
    const nominal = state.beats * 4 / state.beatType;
    // Recognition can drop a rest, so short bars are padded to full length. A
    // short first bar is a real upbeat and keeps its length.
    const actual = index === 0 && length > 0 && length < nominal ? length : Math.max(nominal, length);
    measures.push({ start, length: sharedMeasures?.[index]?.length ?? actual });
    start += measures[index].length;
  });
  return { notes, rests, measures, ...(header ?? state) };
}

function readAttributes(node, state) {
  state.divisions = number(node, "divisions", state.divisions) || 1;
  const key = child(node, "key");
  if (key) {
    state.fifths = Math.max(-7, Math.min(7, number(key, "fifths", 0)));
    state.minor = child(key, "mode")?.textContent.trim() === "minor";
  }
  const time = child(node, "time");
  if (time && child(time, "beats")) {
    state.beats = child(time, "beats").textContent.split("+").reduce((sum, part) => sum + (Number(part) || 0), 0) || 4;
    state.beatType = number(time, "beat-type", 4) || 4;
  }
  for (const clef of children(node, "clef")) state.clefs[Number(clef.getAttribute("number") || 1)] ??= child(clef, "sign")?.textContent.trim();
}

/** Show an accidental when a note differs from the key signature or from earlier in its bar. */
function markAccidentals(notes, fifths) {
  let current = new Map();
  let measure = -1;
  for (const note of notes) {
    if (note.measure !== measure) { current = new Map(); measure = note.measure; }
    const place = `${note.staff}-${note.step}-${note.octave}`;
    const expected = current.get(place) ?? keyAlter(note.step, fifths);
    note.showAccidental = note.alter !== expected;
    current.set(place, note.alter);
  }
}

/** Choose which hand is scored. The other hand stays visible as a guide. */
export function makeSongExercise(song, hand, bpm) {
  const both = hand === "grand_stave" || !song.twoHands;
  const scored = new Map();
  const guides = [];
  for (const source of song.notes) {
    const note = { ...source, state: "upcoming" };
    if (!both && note.hand !== hand) { guides.push({ ...note, state: "guide" }); continue; }
    // Two voices on the same key are a single key press.
    const place = `${note.onset.toFixed(3)}-${note.midi}`;
    const same = scored.get(place);
    if (same) same.quarters = Math.max(same.quarters, note.quarters);
    else scored.set(place, note);
  }
  const notes = [...scored.values()];
  const perOnset = new Map();
  for (const note of notes) perOnset.set(note.onset, (perOnset.get(note.onset) || 0) + 1);
  for (const note of notes) note.chord = perOnset.get(note.onset) > 1;
  return setSongTempo({
    song, notes, guides, rests: song.rests.map((rest) => ({ ...rest, guide: !both && rest.hand !== hand })), hand: song.hand, key: song.key, fifths: song.fifths, meter: song.meter,
    polyphonic: notes.some((note) => note.chord) || (both && song.twoHands),
  }, bpm);
}

export function setSongTempo(exercise, bpm) {
  const { song } = exercise;
  const seconds = (quarters) => quarters / song.beatQuarters * 60 / bpm;
  exercise.bpm = bpm;
  for (const note of [...exercise.notes, ...exercise.guides, ...exercise.rests]) {
    note.time = seconds(note.onset);
    note.duration = seconds(note.quarters);
  }
  exercise.measureTimes = song.measures.map((measure) => seconds(measure.start));
  exercise.endTime = Math.max(...[...exercise.notes, ...exercise.guides].map((note) => note.time + note.duration));
  return exercise;
}
