const LOOKAHEAD = 0.15;
// Relative strength of each overtone of the synthesised piano tone.
const PARTIALS = [1, 0.45, 0.22, 0.1, 0.05];

/** Plays a score in step with the treadmill, through a simple piano-like synth. */
export class PianoPlayer {
  constructor(getContext) {
    this.getContext = getContext;
    this.timer = null;
    this.output = null;
  }

  /** `clock()` returns the current position in the song, in seconds. */
  start(notes, clock) {
    this.stop();
    const context = this.getContext();
    this.output = context.createGain();
    this.output.gain.value = 0.5;
    const limiter = context.createDynamicsCompressor();
    this.output.connect(limiter).connect(context.destination);
    const queue = [...notes].sort((a, b) => a.time - b.time);
    let next = queue.findIndex((note) => note.time >= clock() - 0.02);
    if (next < 0) return;
    const schedule = () => {
      const now = clock();
      while (next < queue.length && queue[next].time < now + LOOKAHEAD) {
        const note = queue[next];
        next += 1;
        // After a stall (for example a hidden tab) skip late notes instead of bunching them up.
        if (note.time > now - 0.1) this.strike(note.midi, context.currentTime + Math.max(0, note.time - now), note.duration);
      }
      if (next >= queue.length) { window.clearInterval(this.timer); this.timer = null; }
    };
    this.timer = window.setInterval(schedule, 25);
    schedule();
  }

  strike(midi, at, duration) {
    const context = this.getContext();
    const frequency = 440 * 2 ** ((midi - 69) / 12);
    const ring = Math.max(0.6, 3.2 - (midi - 36) * 0.035); // low strings ring longer
    const end = at + Math.max(0.12, duration);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(0.22, at + 0.006);
    envelope.gain.setTargetAtTime(0.0001, at + 0.006, ring / 3);
    envelope.gain.setTargetAtTime(0.0001, end, 0.05);
    envelope.connect(this.output);
    PARTIALS.forEach((strength, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = frequency * (index + 1);
      gain.gain.value = strength;
      oscillator.connect(gain).connect(envelope);
      oscillator.start(at);
      oscillator.stop(end + 0.4);
    });
  }

  stop() {
    if (this.timer) window.clearInterval(this.timer);
    this.timer = null;
    if (!this.output) return;
    const { output } = this;
    const now = this.getContext().currentTime;
    output.gain.setTargetAtTime(0, now, 0.03);
    window.setTimeout(() => output.disconnect(), 300);
    this.output = null;
  }
}
