export class AudioEngine {
  constructor(onNote, onMicrophoneFrame = () => {}) {
    this.metronomeOn = true;
    this.countInLeft = 0;
    this.onNote = onNote;
    this.onMicrophoneFrame = onMicrophoneFrame;
    this.context = null;
    this.midiAccess = null;
    this.timer = null;
    this.nextBeat = 0;
    this.microphoneStream = null;
    this.microphoneSource = null;
    this.analyser = null;
    this.microphoneFrame = null;
    this.lastAnalysisAt = 0;
  }

  async connectMidi() {
    if (!navigator.requestMIDIAccess) throw new Error("Web MIDI is not available in this browser.");
    this.midiAccess = await navigator.requestMIDIAccess();
    for (const input of this.midiAccess.inputs.values()) input.onmidimessage = (event) => this.handleMidi(event);
    this.midiAccess.onstatechange = () => { for (const input of this.midiAccess.inputs.values()) input.onmidimessage = (event) => this.handleMidi(event); };
    return this.midiAccess.inputs.size;
  }

  handleMidi(event) {
    const [status, note, velocity] = event.data;
    if ((status & 0xf0) === 0x90 && velocity > 0) this.onNote(note, velocity, performance.now() / 1000, "midi");
  }

  /** With `chords`, every note in the spectrum is reported, not just the main pitch. */
  async requestMicrophone({ chords = false } = {}) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone input needs a supported browser over HTTPS or localhost.");
    }
    this.stopMicrophone();
    try {
      this.microphoneStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      });
    } catch (error) {
      if (error.name === "NotAllowedError") throw new Error("Microphone permission was denied. Allow it in your browser and try again.");
      if (error.name === "NotFoundError") throw new Error("No microphone was found. Connect one and try again.");
      throw new Error(`Could not start the microphone: ${error.message || error.name}`);
    }
    this.context ??= new AudioContext();
    await this.context.resume();
    this.microphoneSource = this.context.createMediaStreamSource(this.microphoneStream);
    this.analyser = this.context.createAnalyser();
    // A long FFT window gives ~6 Hz spectrum resolution, enough to separate
    // neighbouring semitones down to about C3. Time-domain pitch tracking still
    // uses only the newest 2048 samples so note onsets are not delayed.
    this.analyser.fftSize = 8192;
    this.analyser.smoothingTimeConstant = 0.3;
    this.timeSamples = new Float32Array(this.analyser.fftSize);
    this.spectrum = new Float32Array(this.analyser.frequencyBinCount);
    this.lastPitch = { frequency: null, midi: null, notes: [] };
    this.microphoneSource.connect(this.analyser);
    this.chordMode = chords;
    this.microphoneLatency = chords ? CHORD_LATENCY : NOTE_LATENCY;
    this.noteTracks = new Map();
    this.listenForPitch();
  }

  listenForPitch() {
    if (!this.analyser || !this.context) return;
    const now = performance.now();
    this.analyser.getFloatTimeDomainData(this.timeSamples);
    const recent = this.timeSamples.subarray(this.timeSamples.length - PITCH_WINDOW);
    const level = rms(recent);
    const silent = level < SILENCE_RMS;
    if (now - this.lastAnalysisAt >= 70) {
      this.lastAnalysisAt = now;
      const frequency = silent ? null : estimatePitch(recent, this.context.sampleRate);
      const midi = frequency ? Math.round(69 + 12 * Math.log2(frequency / 440)) : null;
      let notes = [];
      if (!silent) {
        this.analyser.getFloatFrequencyData(this.spectrum);
        notes = detectSpectrumNotes(this.spectrum, this.context.sampleRate, this.analyser.fftSize);
      }
      this.lastPitch = { frequency, midi, notes };
      const heard = this.chordMode ? notes.map((note) => note.midi) : midi !== null && midi >= 21 && midi <= 108 ? [midi] : [];
      this.trackOnsets(heard, now / 1000 - this.microphoneLatency);
    }
    // The level is reported every animation frame so meters move smoothly;
    // pitch results refresh at the slower analysis rate above.
    this.onMicrophoneFrame({ level, silent, ...this.lastPitch });
    this.microphoneFrame = requestAnimationFrame(() => this.listenForPitch());
  }

  /**
   * Report each note once when it starts (two matching frames), and again only
   * if it is re-struck. Loudness is read at the note's own frequency, so
   * metronome clicks or other notes do not make a held note count twice.
   */
  trackOnsets(heard, at) {
    const tracks = new Map();
    for (const midi of heard) {
      const db = this.noteLoudness(midi);
      const track = this.noteTracks.get(midi) || { frames: 0, peak: -Infinity, trough: Infinity };
      track.frames += 1;
      track.peak = Math.max(track.peak, db);
      // Start looking for a re-strike only once the note has begun to fade.
      if (db < track.peak - 1) track.trough = Math.min(track.trough, db);
      const restruck = track.frames > 2 && db > track.trough + RESTRIKE_DB;
      if (restruck) { track.peak = db; track.trough = Infinity; }
      tracks.set(midi, track);
      if (track.frames === 2 || restruck) this.onNote(midi, 96, at, "mic");
    }
    this.noteTracks = tracks;
  }

  noteLoudness(midi) {
    const bin = Math.round(440 * 2 ** ((midi - 69) / 12) * this.analyser.fftSize / this.context.sampleRate);
    return Math.max(this.spectrum[bin - 1], this.spectrum[bin], this.spectrum[bin + 1]);
  }

  stopMicrophone() {
    if (this.microphoneFrame) cancelAnimationFrame(this.microphoneFrame);
    this.microphoneFrame = null;
    this.microphoneSource?.disconnect();
    this.analyser?.disconnect();
    this.microphoneStream?.getTracks().forEach((track) => track.stop());
    this.microphoneStream = null;
    this.microphoneSource = null;
    this.analyser = null;
  }

  microphoneLabel() {
    return this.microphoneStream?.getAudioTracks()[0]?.label || "default microphone";
  }

  getContext() { return this.context ??= new AudioContext(); }

  /** Convert an audio-clock time to the `performance.now()` clock, in seconds. */
  toClock(audioTime) { return performance.now() / 1000 + audioTime - this.context.currentTime; }

  /**
   * The metronome also keeps the session's clock, so it always runs; `metronomeOn`
   * only decides whether its clicks are heard. The count-in is always heard.
   */
  startMetronome(bpm, onBeat, { countIn = 4 } = {}) {
    this.stopMetronome();
    this.getContext();
    this.countInLeft = countIn;
    this.nextBeat = this.context.currentTime + 0.05;
    this.period = 60 / bpm;
    this.timer = window.setInterval(() => {
      while (this.nextBeat < this.context.currentTime + 0.12) {
        this.click(this.nextBeat); onBeat(this.nextBeat); this.nextBeat += this.period;
      }
    }, 25);
  }

  /** Change tempo without losing the beat: the same fraction of a beat stays to go. */
  setMetronomeTempo(bpm) {
    if (!this.timer) return;
    const now = this.context.currentTime;
    this.nextBeat = now + (this.nextBeat - now) * (60 / bpm) / this.period;
    this.period = 60 / bpm;
  }

  click(time) {
    const audible = this.metronomeOn || this.countInLeft > 0;
    this.countInLeft -= 1;
    if (!audible) return;
    const oscillator = this.context.createOscillator(); const gain = this.context.createGain();
    oscillator.frequency.value = 2400; gain.gain.setValueAtTime(0.08, time); gain.gain.exponentialRampToValueAtTime(0.001, time + 0.025);
    oscillator.connect(gain).connect(this.context.destination); oscillator.start(time); oscillator.stop(time + 0.03);
  }

  stopMetronome() { if (this.timer) window.clearInterval(this.timer); this.timer = null; }
}

export const SILENCE_RMS = 0.012;
const PITCH_WINDOW = 2048;
// Typical seconds between striking a key and the detector confirming it
// (analysis window + two matching frames). Subtracted from note timestamps.
const NOTE_LATENCY = 0.14;
const CHORD_LATENCY = 0.17;
// A ringing note that gets this much louder again was struck again.
const RESTRIKE_DB = 3;
const HARMONIC_STEPS = [12, 19, 24, 28, 31, 34, 36];

/**
 * Rough polyphonic estimate from the magnitude spectrum: pick spectral peaks,
 * snap them to semitones, then drop peaks that are overtones of a lower
 * detected note. Good enough to show what the mic hears; octave doublings
 * (e.g. C4 + C5 together) are reported as the lower note only.
 */
export function detectSpectrumNotes(spectrumDb, sampleRate, fftSize) {
  const binHz = sampleRate / fftSize;
  const lo = Math.max(2, Math.floor(50 / binHz));
  const hi = Math.min(spectrumDb.length - 2, Math.ceil(2200 / binHz));
  let maxDb = -Infinity;
  for (let i = lo; i <= hi; i += 1) maxDb = Math.max(maxDb, spectrumDb[i]);
  const floor = Math.max(maxDb - 24, -80);
  const byMidi = new Map();
  for (let i = lo; i <= hi; i += 1) {
    const db = spectrumDb[i];
    if (db < floor || db <= spectrumDb[i - 1] || db < spectrumDb[i + 1]) continue;
    const a = spectrumDb[i - 1]; const c = spectrumDb[i + 1];
    const offset = 0.5 * (a - c) / (a - 2 * db + c || 1);
    const midiFloat = 69 + 12 * Math.log2(((i + offset) * binHz) / 440);
    const midi = Math.round(midiFloat);
    if (Math.abs(midiFloat - midi) > 0.35 || midi < 21 || midi > 108) continue;
    const magnitude = 10 ** (db / 20);
    byMidi.set(midi, Math.max(byMidi.get(midi) || 0, magnitude));
  }
  const candidates = [...byMidi.entries()].sort((x, y) => x[0] - y[0]);
  const kept = [];
  for (const [midi, magnitude] of candidates) {
    const isOvertone = kept.some((note) => HARMONIC_STEPS.includes(midi - note.midi) && magnitude < note.magnitude * 1.6);
    if (!isOvertone) kept.push({ midi, magnitude });
  }
  const strongest = Math.max(0, ...kept.map((note) => note.magnitude));
  return kept
    .map((note) => ({ midi: note.midi, strength: note.magnitude / strongest }))
    .filter((note) => note.strength >= 0.2)
    .sort((x, y) => y.strength - x.strength)
    .slice(0, 6)
    .sort((x, y) => x.midi - y.midi);
}

function rms(samples) {
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  return Math.sqrt(energy / samples.length);
}

export function estimatePitch(samples, sampleRate) {
  let energy = 0;
  for (const sample of samples) energy += sample * sample;

  const minLag = Math.floor(sampleRate / 1200);
  const maxLag = Math.min(Math.floor(sampleRate / 55), Math.floor(samples.length / 2));
  let bestLag = 0;
  let bestCorrelation = 0;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let correlation = 0;
    for (let i = 0; i < samples.length - lag; i += 1) correlation += samples[i] * samples[i + lag];
    if (correlation > bestCorrelation) { bestCorrelation = correlation; bestLag = lag; }
  }
  if (!bestLag || bestCorrelation / energy < 0.35) return null;
  return sampleRate / bestLag;
}
