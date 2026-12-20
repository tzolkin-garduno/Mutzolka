const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const SOLFEGE = ["Do", "Re", "Mi", "Fa", "Sol", "La", "Si"];
const NATURALS = [0, 2, 4, 5, 7, 9, 11];
const SIGNS = { "-2": "𝄫", "-1": "♭", 0: "", 1: "♯", 2: "𝄪" };
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B

/** Written position of a note: staff step (0 = C), accidental and octave. */
export function spell(note, flats = false) {
  if (note.step !== undefined) return { step: note.step, alter: note.alter, octave: note.octave };
  const pitchClass = note.midi % 12;
  const natural = NATURALS.indexOf(pitchClass);
  const octave = Math.floor(note.midi / 12) - 1;
  if (natural >= 0) return { step: natural, alter: 0, octave };
  return flats
    ? { step: NATURALS.indexOf(pitchClass + 1), alter: -1, octave }
    : { step: NATURALS.indexOf(pitchClass - 1), alter: 1, octave };
}

/** `mode` is "alphabetical" (C4), "solfege" (Do 4) or "none". */
export function noteLabel(note, mode = "alphabetical", flats = false) {
  if (mode === "none") return "";
  const { step, alter, octave } = spell(note, flats);
  return mode === "solfege" ? `${SOLFEGE[step]}${SIGNS[alter] ?? ""} ${octave}` : `${LETTERS[step]}${SIGNS[alter] ?? ""}${octave}`;
}

/** Diatonic height: consecutive lines and spaces differ by one. */
export function staffHeight(note, flats = false) {
  const { step, octave } = spell(note, flats);
  return octave * 7 + step;
}

/** Accidental that a key signature already applies to a staff step. */
export function keyAlter(step, fifths) {
  if (fifths > 0) return SHARP_ORDER.slice(0, fifths).includes(step) ? 1 : 0;
  if (fifths < 0) return SHARP_ORDER.slice(fifths).includes(step) ? -1 : 0;
  return 0;
}

export function accidentalSign(alter) { return alter === 0 ? "♮" : SIGNS[alter] ?? ""; }
export { LETTERS, NATURALS };
