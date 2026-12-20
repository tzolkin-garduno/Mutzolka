const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
// root pitch class, intervals, key signature (positive = sharps, negative = flats)
const KEY_SCALES = {
  "C Major": [0, MAJOR, 0], "G Major": [7, MAJOR, 1], "D Major": [2, MAJOR, 2], "A Major": [9, MAJOR, 3], "E Major": [4, MAJOR, 4],
  "F Major": [5, MAJOR, -1], "Bb Major": [10, MAJOR, -2], "Eb Major": [3, MAJOR, -3], "Ab Major": [8, MAJOR, -4],
  "A Minor": [9, MINOR, 0], "E Minor": [4, MINOR, 1], "B Minor": [11, MINOR, 2],
  "D Minor": [2, MINOR, -1], "G Minor": [7, MINOR, -2], "C Minor": [0, MINOR, -3],
};
export const SCALE_NAMES = Object.keys(KEY_SCALES);
export function keyFifths(scaleName) { return KEY_SCALES[scaleName]?.[2] ?? 0; }

const LEVEL_LEAPS = [1, 2, 3, 4, 5, 6, 8, 12, 16, 99];
const DEFAULT_PARAMS = { tempo_bpm: 40, scale: "C Major", note_range: ["C4", "E4"], max_polyphony: 1, rhythmic_subdivision: "quarter", timing_tolerance_ms: 180, skill_levels: { tempo: 1, note_reading: 1, scales: 1, chords: 1, grand_stave: 1 } };
const REST_CHANCE = 0.22;
const DEFAULT_OCTAVES = { treble: [4], bass: [3], grand_stave: [3, 4] };

/**
 * `options` are the player's own choices; null means "follow my level":
 *   scale     scale name
 *   noteCount how many different scale notes to use, counted up from the tonic (1-7)
 *   octaves   octave numbers in which those notes appear
 *   together  how many notes are struck at the same time (1-4)
 *   values    note lengths to use, in beats (4 whole, 2 half, 1 quarter, 0.5 eighth)
 *   rests     true to mix in silences
 */
export function makeExercise({ hand = "treble", bpm = 40, measures = 20, params = DEFAULT_PARAMS, options = {} } = {}) {
  const difficulty = { ...DEFAULT_PARAMS, ...params };
  const scale = options.scale || difficulty.scale;
  const custom = Boolean(options.noteCount || options.octaves);
  const pool = custom
    ? customPool(scale, options.noteCount || 7, options.octaves || DEFAULT_OCTAVES[hand])
    : pitchPool(difficulty.note_range, scale);
  const readingLevel = Math.max(1, Math.min(10, difficulty.skill_levels?.note_reading || 1));
  const shapes = buildShapes(pool, options.together || 1);
  const levelLeap = LEVEL_LEAPS[readingLevel - 1];
  const generator = {
    shapes,
    // A hand-picked range should be explored, not walked one step at a time.
    maxLeap: custom ? Math.max(levelLeap, 4) : levelLeap,
    durations: options.values?.length ? options.values : readingLevel === 1 ? [1, 2] : difficulty.rhythmic_subdivision === "eighth" ? [0.5, 1] : [1, 2],
    position: Math.floor(pool.length / 2),
    nextMeasure: 0,
    rests: Boolean(options.rests),
    wasRest: true, // never open with a rest
  };
  const exercise = { notes: [], rests: [], shortest: Math.min(...generator.durations), bpm: bpm ?? difficulty.tempo_bpm, key: scale, meter: "4/4", hand, difficulty, pool, together: shapes[0].length, generator };
  return extendExercise(exercise, measures);
}

/** Append more measures to a procedural exercise, continuing its melody. */
export function extendExercise(exercise, measures = 20) {
  const { generator, bpm } = exercise;
  const end = generator.nextMeasure + measures;
  for (let measure = generator.nextMeasure; measure < end; measure += 1) {
    const rhythm = measureRhythm(generator);
    if (generator.rests) exercise.rests.push(...measureRests(rhythm, measure, exercise));
    for (const { beat, durationBeats, shape } of rhythm) {
      if (!shape) continue;
      shape.forEach((midi, voice) => exercise.notes.push({
        id: `p-${measure}-${beat}-${voice}`,
        measure,
        beat,
        time: (measure * 4 + beat) * 60 / bpm,
        midi,
        duration: durationBeats * 60 / bpm,
        durationBeats,
        chord: shape.length > 1,
        state: "upcoming",
      }));
    }
  }
  generator.nextMeasure = end;
  return exercise;
}

/** Fill one 4/4 bar with notes and, if wanted, silences (`shape` is null). */
function measureRhythm(generator) {
  const rhythm = [];
  let beat = 0;
  while (beat < 4) {
    const durationBeats = pick(generator.durations.filter((duration) => duration <= 4 - beat));
    // Eighths come in pairs, so every beat still starts with a symbol.
    for (let part = 0; part < Math.max(1, 1 / durationBeats); part += 1) {
      const rest = generator.rests && !generator.wasRest && Math.random() < REST_CHANCE;
      generator.wasRest = rest;
      rhythm.push({ beat, durationBeats, shape: rest ? null : nextShape(generator) });
      beat += durationBeats;
    }
  }
  return rhythm;
}

/** Written rests for every staff, with neighbouring silences joined where the beat allows it. */
function measureRests(rhythm, measure, { hand, bpm }) {
  const rests = [];
  for (const staff of hand === "grand_stave" ? ["treble", "bass"] : [hand]) {
    const sounds = (midi) => hand !== "grand_stave" || (midi < 60) === (staff === "bass");
    const silences = [];
    for (const { beat, durationBeats, shape } of rhythm) {
      if (shape?.some(sounds)) continue;
      const last = silences[silences.length - 1];
      if (last && last.end === beat) last.end += durationBeats;
      else silences.push({ beat, end: beat + durationBeats });
    }
    for (let { beat, end } of silences) {
      while (beat < end) {
        const quarters = [4, 2, 1, 0.5].find((value) => beat % value === 0 && value <= end - beat);
        rests.push({ measure, beat, quarters, hand: staff, fullMeasure: quarters === 4, time: (measure * 4 + beat) * 60 / bpm, duration: quarters * 60 / bpm });
        beat += quarters;
      }
    }
  }
  return rests;
}

/** Keep at least `lead` measures ahead of the playhead so practice never runs dry. */
export function ensureUpcoming(exercise, currentMeasure, lead = 10) {
  if (!exercise.generator || exercise.generator.nextMeasure - currentMeasure >= lead) return false;
  extendExercise(exercise);
  return true;
}

function pick(items) { return items[Math.floor(Math.random() * items.length)]; }

function nextShape(generator) {
  const { shapes, maxLeap } = generator;
  // Chord shapes start only on some pool notes, so walk to the nearest reachable ones.
  const nearest = Math.min(...shapes.map((shape) => Math.abs(shape.root - generator.position)));
  const shape = pick(shapes.filter((item) => Math.abs(item.root - generator.position) <= Math.max(maxLeap, nearest)));
  generator.position = shape.root;
  return shape.midis;
}

/**
 * Every playable group of `together` pool notes within one octave. Groups with
 * at least a third between neighbours are preferred over clusters. If the pool
 * is too small, the largest possible group is used instead.
 */
function buildShapes(pool, together) {
  for (let size = Math.min(together, pool.length); size >= 1; size -= 1) {
    const groups = [];
    const grow = (indexes) => {
      if (indexes.length === size) { groups.push(indexes); return; }
      for (let next = indexes[indexes.length - 1] + 1; next < pool.length && pool[next] - pool[indexes[0]] < 12; next += 1) grow([...indexes, next]);
    };
    pool.forEach((_, index) => grow([index]));
    if (!groups.length) continue;
    const spaced = groups.filter((group) => group.every((index, i) => i === 0 || pool[index] - pool[group[i - 1]] >= 3));
    return (spaced.length ? spaced : groups).map((group) => ({ root: group[0], midis: group.map((index) => pool[index]), length: size }));
  }
  return [{ root: 0, midis: [pool[0]], length: 1 }];
}

function customPool(scaleName, noteCount, octaves) {
  const [root, intervals] = KEY_SCALES[scaleName] || KEY_SCALES["C Major"];
  return octaves.flatMap((octave) => intervals.slice(0, noteCount).map((interval) => 12 * (octave + 1) + root + interval));
}

function pitchPool(noteRange, scaleName) {
  const [startName, endName] = noteRange;
  const start = noteToMidi(startName);
  const end = noteToMidi(endName);
  const [root, intervals] = KEY_SCALES[scaleName] || KEY_SCALES["C Major"];
  const allowed = new Set(intervals.map((interval) => (root + interval) % 12));
  const pool = [];
  for (let midi = Math.min(start, end); midi <= Math.max(start, end); midi += 1) if (allowed.has(midi % 12)) pool.push(midi);
  return pool.length ? pool : [start];
}

function noteToMidi(note) {
  const match = /^([A-G])([#b]?)(-?\d+)$/.exec(note);
  if (!match) return 60;
  const pitch = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1]] + (match[2] === "#" ? 1 : match[2] === "b" ? -1 : 0);
  return 12 * (Number(match[3]) + 1) + pitch;
}

export function regenerateTiming(exercise, bpm) {
  exercise.bpm = bpm;
  exercise.notes.forEach((note) => { note.time = (note.measure * 4 + note.beat) * 60 / bpm; note.duration = (note.durationBeats || 1) * 60 / bpm; });
  exercise.rests.forEach((rest) => { rest.time = (rest.measure * 4 + rest.beat) * 60 / bpm; rest.duration = rest.quarters * 60 / bpm; });
  return exercise;
}

export function midiName(midi, flats = false) {
  const pitch = flats
    ? ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"]
    : ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
  return `${pitch[midi % 12]}${Math.floor(midi / 12) - 1}`;
}
