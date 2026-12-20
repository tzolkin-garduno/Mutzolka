// Note drawing in standard sheet-music proportions. Every size is a multiple of
// `space`, the distance between two staff lines, so notes always fit the staff.

const STEM_WIDTH = 0.13;
const VALUES = [4, 2, 1, 0.5, 0.25, 0.125]; // whole, half, quarter, eighth, 16th, 32nd
const TILT = -0.4;

/** Written value of a length in quarter notes: { base, dots, flags }. */
export function noteValue(quarters = 1) {
  const base = VALUES.find((value) => value <= quarters + 0.02) ?? VALUES[VALUES.length - 1];
  const ratio = quarters / base;
  return { base, dots: ratio > 1.74 ? 2 : ratio > 1.49 ? 1 : 0, flags: base < 1 ? Math.round(Math.log2(1 / base)) : 0 };
}

/** Half the width of a note head. */
export function headHalfWidth(base, space) { return (base >= 4 ? 0.84 : 0.61) * space; }

export function stemLength(flags, space) { return (3.5 + Math.max(0, flags - 2) * 0.75) * space; }

export function drawHead(ctx, x, y, base, space) {
  ctx.beginPath();
  if (base >= 4) {
    ctx.ellipse(x, y, 0.84 * space, 0.5 * space, 0, 0, Math.PI * 2);
    ctx.closePath();
    hole(ctx, x, y, 0.42 * space, 0.29 * space, 0.9);
  } else {
    ctx.ellipse(x, y, 0.64 * space, 0.42 * space, TILT, 0, Math.PI * 2);
    ctx.closePath();
    if (base >= 2) hole(ctx, x, y, 0.53 * space, 0.2 * space, TILT - 0.12);
  }
  ctx.fill("evenodd");
}

function hole(ctx, x, y, rx, ry, angle) {
  ctx.moveTo(x + rx * Math.cos(angle), y + rx * Math.sin(angle));
  ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
}

/** Stem from the note nearest its start to `tip`, with flags. `up` is the stem direction. */
export function drawStem(ctx, x, from, tip, up, flags, space) {
  const width = STEM_WIDTH * space;
  const side = up ? -1 : 1;
  const left = up ? x + 0.61 * space - width : x - 0.61 * space;
  const start = from + side * 0.15 * space;
  ctx.fillRect(left, Math.min(start, tip), width, Math.abs(tip - start));
  for (let index = 0; index < flags; index += 1) {
    const y = tip - side * index * 0.75 * space;
    const at = (dx, dy) => [left + dx * space, y - side * dy * space];
    ctx.beginPath();
    ctx.moveTo(...at(0, 0));
    ctx.bezierCurveTo(...at(0.12, 0.85), ...at(1.3, 1.15), ...at(0.8, 2.6));
    ctx.bezierCurveTo(...at(1.0, 1.6), ...at(0.4, 1.15), ...at(0, 0.95));
    ctx.closePath();
    ctx.fill();
  }
}

/** Rest of the given value. `middle` is the height of the staff's middle line. */
export function drawRest(ctx, x, middle, value, space) {
  const at = (dx, dy) => [x + dx * space, middle + dy * space];
  if (value.base >= 2) {
    // A whole rest hangs from the fourth line; a half rest sits on the middle line.
    const top = value.base >= 4 ? -1 : -0.5;
    ctx.fillRect(...at(-0.6, top), 1.2 * space, 0.5 * space);
  } else if (value.base === 1) {
    ctx.beginPath();
    ctx.moveTo(...at(-0.28, -1.45));
    ctx.lineTo(...at(0.4, -0.62));
    ctx.bezierCurveTo(...at(0.02, -0.2), ...at(0.05, 0.1), ...at(0.5, 0.64));
    ctx.bezierCurveTo(...at(-0.1, 0.42), ...at(-0.3, 0.8), ...at(0.14, 1.4));
    ctx.bezierCurveTo(...at(-0.75, 0.95), ...at(-0.6, 0.2), ...at(0.06, 0.35));
    ctx.lineTo(...at(-0.45, -0.3));
    ctx.bezierCurveTo(...at(-0.02, -0.65), ...at(-0.02, -0.95), ...at(-0.28, -1.45));
    ctx.fill();
  } else {
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 0.14 * space; ctx.lineCap = "round"; ctx.lineJoin = "round";
    const slant = 0.28; // sideways shift per space of height
    const bottom = 1 + (value.flags - 1) * 0.5;
    const top = bottom - 0.6 - value.flags;
    const stemX = (dy) => 0.42 - (dy - top) * slant;
    ctx.beginPath(); ctx.moveTo(...at(stemX(top), top)); ctx.lineTo(...at(stemX(bottom), bottom)); ctx.stroke();
    for (let index = 0; index < value.flags; index += 1) {
      const y = top + index;
      ctx.beginPath(); ctx.arc(...at(stemX(y) - 0.66, y + 0.05), 0.23 * space, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(...at(stemX(y) - 0.66, y + 0.22)); ctx.quadraticCurveTo(...at(stemX(y) - 0.2, y + 0.3), ...at(stemX(y), y)); ctx.stroke();
    }
    ctx.restore();
  }
  drawDots(ctx, x + 1.05 * space, middle - space / 2, value.dots, space);
}

export function drawDots(ctx, x, y, dots, space) {
  for (let index = 0; index < dots; index += 1) {
    ctx.beginPath(); ctx.arc(x + index * 0.5 * space, y, 0.2 * space, 0, Math.PI * 2); ctx.fill();
  }
}
