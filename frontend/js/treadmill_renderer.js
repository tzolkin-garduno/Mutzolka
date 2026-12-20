import { accidentalSign, noteLabel, staffHeight } from "./note_names.js";
import { drawDots, drawHead, drawRest, drawStem, headHalfWidth, noteValue, stemLength } from "./note_shapes.js";
import { keyFifths } from "./procedural_gen.js";

// Order in which sharps/flats appear in a treble key signature, as staff heights.
const SHARP_POSITIONS = [38, 35, 39, 36, 33, 37, 34];
const FLAT_POSITIONS = [34, 37, 33, 36, 32, 35, 31];
const TREBLE_BOTTOM = 30; // E4
const BASS_BOTTOM = 18; // G2
const colors = { upcoming: "#f5f0ff", hit: "#34d399", drift: "#fbbf24", miss: "#f87171", guide: "#7d6a9c" };
const BACKGROUND = "#231938";
const STAFF_STEP = 12; // pixels between a line and the next space
const MIDDLE_LINE = 4; // staff steps above the bottom line
const SCROLL_SPEED = 150; // pixels per second
const MAX_SCROLL_SPEED = 320;

export class TreadmillRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.exercise = null;
    this.playTime = 0;
    this.hitX = 0;
    this.labels = "alphabetical";
    this.staves = [];
    this.groups = [];
    this.speed = SCROLL_SPEED;
    this.resize = this.resize.bind(this);
    window.addEventListener("resize", this.resize);
    this.resize();
  }

  resize() {
    const scale = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.round(rect.width * scale);
    this.canvas.height = Math.round(rect.height * scale);
    this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
    this.width = rect.width;
    this.height = rect.height;
    this.hitX = this.width * 0.13;
    this.layout();
    this.draw();
  }

  setExercise(exercise) { this.exercise = exercise; this.playTime = 0; this.layout(); this.draw(); }
  /** Call after the tempo of the current exercise has changed. */
  retime() { this.updateSpeed(); this.draw(); }
  setPlayTime(seconds) { this.playTime = seconds; this.draw(); }
  setLabels(mode) { this.labels = mode; this.draw(); }

  /** Place the staves. Very high or low notes get smaller staves so nothing is cut off. */
  layout() {
    const { exercise, height } = this;
    this.fifths = exercise?.fifths ?? keyFifths(exercise?.key);
    this.flats = this.fifths < 0;
    const bass = exercise?.hand === "bass" ? BASS_BOTTOM : TREBLE_BOTTOM;
    this.staves = (exercise?.hand === "grand_stave" ? [TREBLE_BOTTOM, BASS_BOTTOM] : [bass]).map((bottom) => ({ bottom, above: 4, below: 3 }));
    this.groupNotes();
    for (const { staff, low, high, up, value } of this.groups) {
      const stem = value.base >= 4 ? 0 : stemLength(value.flags, 2);
      // Leave room for the stem on one side and the note name on the other.
      staff.above = Math.max(staff.above, high + (up ? stem + 0.5 : 3) - 8);
      staff.below = Math.max(staff.below, (up ? 3 : stem + 0.5) - low);
    }
    const steps = this.staves.reduce((sum, staff) => sum + staff.above + 8 + staff.below, 0);
    this.step = Math.min(STAFF_STEP, (height - 12) / steps);
    let y = (height - steps * this.step) / 2;
    for (const staff of this.staves) {
      staff.top = y + staff.above * this.step;
      y = staff.top + (8 + staff.below) * this.step;
    }
    this.updateSpeed();
  }

  /** Notes struck together with the same value on one staff share a stem. */
  groupNotes() {
    const { exercise } = this;
    this.groups = [];
    this.groupedCount = exercise?.notes.length;
    if (!exercise) return;
    const groups = new Map();
    const moments = new Map();
    for (const note of [...(exercise.guides || []), ...exercise.notes]) {
      const staff = this.staffFor(note);
      const value = noteValue(note.quarters ?? note.durationBeats);
      const moment = `${this.staves.indexOf(staff)}/${(note.onset ?? note.measure * 4 + note.beat).toFixed(3)}`;
      const key = `${moment}/${value.base}/${value.dots}/${note.state === "guide"}`;
      let group = groups.get(key);
      if (!group) {
        group = { staff, value, notes: [], shift: 0 };
        groups.set(key, group);
        moments.set(moment, [...(moments.get(moment) || []), group]);
      }
      group.notes.push({ note, position: staffHeight(note, this.flats) - staff.bottom });
    }
    this.groups = [...groups.values()];
    for (const group of this.groups) {
      group.notes.sort((a, b) => a.position - b.position);
      group.low = group.notes[0].position;
      group.high = group.notes[group.notes.length - 1].position;
      group.up = group.low + group.high < 2 * MIDDLE_LINE;
      this.placeHeads(group);
    }
    // Two voices at once: the higher one points up, the lower one down.
    for (const together of moments.values()) {
      if (together.length < 2) continue;
      together.sort((a, b) => b.high - a.high);
      together.forEach((group, index) => {
        group.up = index === 0;
        this.placeHeads(group);
        if (index > 0 && group.high >= together[index - 1].low - 1) group.shift = together[index - 1].shift + 1;
      });
    }
  }

  /** Heads one step apart cannot overlap, so every second one goes across the stem. */
  placeHeads(group) {
    const ordered = group.up ? group.notes : [...group.notes].reverse();
    ordered.forEach((item, index) => {
      const previous = ordered[index - 1];
      item.side = previous && !previous.side && Math.abs(item.position - previous.position) < 2 ? (group.up ? 1 : -1) : 0;
    });
    group.spread = group.notes.some((item) => item.side > 0);
  }

  /** Fast passages scroll faster, so that neighbouring notes never overlap. */
  updateSpeed() {
    const { exercise } = this;
    const last = new Map();
    let gap = exercise?.shortest ? exercise.shortest * 60 / exercise.bpm : Infinity;
    const symbols = this.groups.map(({ staff, notes }) => ({ staff, time: notes[0].note.time }));
    for (const rest of exercise?.rests || []) if (!rest.fullMeasure) symbols.push({ staff: this.restStaff(rest), time: rest.time });
    for (const { staff, time } of symbols.sort((a, b) => a.time - b.time)) {
      if (last.has(staff) && time - last.get(staff) > 0.02) gap = Math.min(gap, time - last.get(staff));
      last.set(staff, time);
    }
    this.speed = Math.min(MAX_SCROLL_SPEED, Math.max(SCROLL_SPEED, 5 * this.step / gap));
  }

  staffFor(note) {
    if (this.staves.length < 2) return this.staves[0];
    if (!note.hand) return note.midi < 60 ? this.staves[1] : this.staves[0];
    // A hand that crosses far into the other register is easier to read on that staff.
    if (note.hand === "bass") return note.midi > 67 ? this.staves[0] : this.staves[1];
    return note.midi < 53 ? this.staves[1] : this.staves[0];
  }

  draw() {
    const { ctx, width, height, exercise } = this;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = BACKGROUND; ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "#8d76ad"; ctx.lineWidth = 1;
    for (const staff of this.staves) {
      for (let i = 0; i < 5; i += 1) this.line(0, staff.top + i * 2 * this.step, width, staff.top + i * 2 * this.step);
    }
    if (!exercise) return;
    if (exercise.notes.length !== this.groupedCount) this.groupNotes(); // training adds measures as you play
    this.drawBarLines();
    const visible = this.groups.filter((group) => { const x = this.xOf(group.notes[0].note.time); return x > -60 && x < width + 60; });
    for (const rest of exercise.rests || []) this.drawRest(rest);
    for (const group of visible) this.drawGroup(group);
    for (const group of visible) this.drawLabels(group);
    this.drawKeySignature();
  }

  xOf(time) { return this.hitX + (time - this.playTime) * this.speed; }
  line(x1, y1, x2, y2) { const { ctx } = this; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }

  restStaff(rest) { return this.staves[rest.hand === "bass" ? this.staves.length - 1 : 0]; }

  drawRest(rest) {
    const { ctx, step } = this;
    // A silent bar has its rest in the middle, as in print.
    const x = rest.fullMeasure ? this.xOf(rest.time + rest.duration / 2) - 2.2 * step : this.xOf(rest.time);
    if (x < -40 || x > this.width + 40) return;
    ctx.fillStyle = rest.guide ? colors.guide : colors.upcoming;
    drawRest(ctx, x, this.restStaff(rest).top + (8 - MIDDLE_LINE) * step, rest.fullMeasure ? noteValue(4) : noteValue(rest.quarters), 2 * step);
  }

  headX(group, item) {
    const width = 2 * headHalfWidth(group.value.base, 2 * this.step) - 2;
    return this.xOf(item.note.time) + (group.shift + item.side) * width;
  }

  drawGroup(group) {
    const { ctx, step } = this;
    const { staff, notes, value, up } = group;
    const space = 2 * step;
    const half = headHalfWidth(value.base, space);
    const color = ({ note }) => colors[note.state] || colors.upcoming;
    const yOf = (position) => staff.top + (8 - position) * step;
    for (const item of notes) this.drawLedgerLines(this.headX(group, item), yOf(item.position), staff, half + 0.35 * space);

    if (value.base < 4) {
      const start = up ? group.low : group.high;
      const end = up ? group.high : group.low;
      const length = stemLength(value.flags, space);
      let tip = yOf(end) + (up ? -length : length);
      // Stems of notes far outside the staff reach its middle line.
      tip = up ? Math.min(tip, yOf(MIDDLE_LINE)) : Math.max(tip, yOf(MIDDLE_LINE));
      ctx.fillStyle = notes.every((item) => color(item) === color(notes[0])) ? color(notes[0]) : colors.upcoming;
      const stemmed = { note: notes[0].note, side: 0 };
      drawStem(ctx, this.headX(group, stemmed), yOf(start), tip, up, value.flags, space);
    }
    for (const item of notes) {
      const { note, position } = item;
      const x = this.headX(group, item);
      const y = yOf(position);
      ctx.fillStyle = color(item);
      drawHead(ctx, x, y, value.base, space);
      // A dot never sits on a line.
      drawDots(ctx, x + half + (item.side || !group.spread ? 0 : 2 * half) + 0.45 * space, position % 2 === 0 ? y - step : y, value.dots, space);
      if (note.showAccidental) {
        ctx.font = `${Math.round(1.5 * space)}px serif`; ctx.textAlign = "right"; ctx.textBaseline = "middle";
        ctx.fillText(accidentalSign(note.alter), Math.min(x, this.xOf(note.time)) - half - 3, y);
        ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
      }
    }
  }

  /** Single notes are named on the side away from the stem; chord notes to their right. */
  drawLabels(group) {
    const { ctx, step } = this;
    const single = group.notes.length === 1 && !group.shift;
    const half = headHalfWidth(group.value.base, 2 * step);
    ctx.save();
    ctx.font = "600 13px ui-monospace, monospace"; ctx.textBaseline = "middle"; ctx.textAlign = single ? "center" : "left";
    ctx.strokeStyle = BACKGROUND; ctx.lineWidth = 4; ctx.lineJoin = "round";
    for (const item of group.notes) {
      const { note, position } = item;
      const label = note.state === "guide" ? "" : noteLabel(note, this.labels, this.flats);
      const center = this.headX(group, item);
      if (!label || center <= this.hitX + 35) continue;
      const x = single ? center : this.xOf(note.time) + (group.shift + (group.spread ? 1 : 0)) * 2 * half + half + 5 + (group.value.dots ? step * (1 + group.value.dots) : 0);
      const y = group.staff.top + (8 - position) * step + (single ? (group.up ? 1 : -1) * (step + 10) : 0);
      ctx.strokeText(label, x, y);
      ctx.fillStyle = colors[note.state] || colors.upcoming;
      ctx.fillText(label, x, y);
    }
    ctx.restore();
  }

  drawBarLines() {
    const { exercise, ctx, step } = this;
    ctx.strokeStyle = "#674c85"; ctx.lineWidth = 2;
    const top = this.staves[0].top;
    const bottom = this.staves[this.staves.length - 1].top + 8 * step;
    const opening = this.groups.flatMap((group) => group.notes).filter(({ note }) => note.showAccidental).map(({ note }) => note.time.toFixed(3));
    const times = exercise.measureTimes
      ? exercise.measureTimes.slice(1)
      : Array.from({ length: exercise.generator.nextMeasure }, (_, index) => (index + 1) * 4 * 60 / exercise.bpm);
    for (const time of times) {
      // The bar line stands before the first note and its accidental.
      const x = this.xOf(time) - (opening.includes(time.toFixed(3)) ? 3.9 : 2.2) * step;
      if (x > 0 && x < this.width) this.line(x, top, x, bottom);
    }
  }

  drawKeySignature() {
    const { ctx, fifths, step } = this;
    if (!fifths) return;
    const positions = (fifths > 0 ? SHARP_POSITIONS : FLAT_POSITIONS).slice(0, Math.abs(fifths));
    ctx.save();
    ctx.fillStyle = "#c084fc"; ctx.font = `${Math.round(step * 2)}px serif`; ctx.textBaseline = "middle";
    for (const staff of this.staves) {
      const shift = staff.bottom === BASS_BOTTOM ? 14 : 0;
      positions.forEach((position, index) => ctx.fillText(fifths > 0 ? "♯" : "♭", 8 + index * step, this.heightY(position - shift, staff) - (fifths > 0 ? 0 : step / 3)));
    }
    ctx.restore();
  }

  heightY(position, staff) { return staff.top + (8 - (position - staff.bottom)) * this.step; }

  drawLedgerLines(x, y, staff, half) {
    const { ctx, step } = this;
    const bottomLine = staff.top + 8 * step;
    ctx.strokeStyle = "#8d76ad";
    ctx.lineWidth = 1.5;
    for (let lineY = bottomLine + 2 * step; lineY <= y + 0.5; lineY += 2 * step) this.line(x - half, lineY, x + half, lineY);
    for (let lineY = staff.top - 2 * step; lineY >= y - 0.5; lineY -= 2 * step) this.line(x - half, lineY, x + half, lineY);
  }
}
