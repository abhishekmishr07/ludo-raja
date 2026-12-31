// Multi-layered Procedural Foley Web Audio Engine (zero external MP3 files)
// Signal chain: Voices -> Shared DynamicsCompressorNode -> Master GainNode -> Destination
// Auto-unlocks/resumes AudioContext on the first user gesture.

let audioCtx: AudioContext | null = null;
let compressor: DynamicsCompressorNode | null = null;
let masterGain: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let unlockListenersAttached = false;

let masterVolume = 0.85;
let muted = false;
const playedEventIds = new Set<string>();

let autoStepIdx = 0;
let lastStepAt = 0;

/** Pentatonic pitch multipliers for steps 0..6 (C, D, E, G, A, C, D) */
const PENTATONIC_RATIOS: readonly number[] = [
  1.0, // C
  9 / 8, // D (1.125)
  5 / 4, // E (1.25)
  3 / 2, // G (1.5)
  5 / 3, // A (1.667)
  2.0, // C octave
  9 / 4, // D octave (2.25)
];

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

function attachAutoUnlockListeners(): void {
  if (unlockListenersAttached || typeof window === 'undefined') return;
  unlockListenersAttached = true;

  const onFirstGesture = () => {
    const Ctx = getAudioContextConstructor();
    if (Ctx) {
      if (!audioCtx) {
        initGraph(Ctx);
      }
      if (audioCtx && audioCtx.state === 'suspended') {
        void audioCtx.resume();
      }
    }
    window.removeEventListener('pointerdown', onFirstGesture);
    window.removeEventListener('touchstart', onFirstGesture);
    window.removeEventListener('keydown', onFirstGesture);
  };

  window.addEventListener('pointerdown', onFirstGesture, { passive: true });
  window.addEventListener('touchstart', onFirstGesture, { passive: true });
  window.addEventListener('keydown', onFirstGesture, { passive: true });
}

function initGraph(Ctx: typeof AudioContext): { ctx: AudioContext; bus: DynamicsCompressorNode } {
  audioCtx = new Ctx();

  // Shared DynamicsCompressorNode keeps layered foley warm & punchy without mobile speaker clipping
  compressor = audioCtx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-12, audioCtx.currentTime);
  compressor.knee.setValueAtTime(14, audioCtx.currentTime);
  compressor.ratio.setValueAtTime(8, audioCtx.currentTime);
  compressor.attack.setValueAtTime(0.002, audioCtx.currentTime);
  compressor.release.setValueAtTime(0.12, audioCtx.currentTime);

  // Master GainNode sits after compression so volume changes never alter dynamics feel
  masterGain = audioCtx.createGain();
  masterGain.gain.setValueAtTime(muted ? 0 : masterVolume, audioCtx.currentTime);

  compressor.connect(masterGain);
  masterGain.connect(audioCtx.destination);
  return { ctx: audioCtx, bus: compressor };
}

function ensureGraph(): { ctx: AudioContext; out: AudioNode } | null {
  if (typeof window === 'undefined' || muted) return null;
  const Ctx = getAudioContextConstructor();
  if (!Ctx) return null;

  if (!audioCtx || !compressor || !masterGain) {
    initGraph(Ctx);
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  if (!audioCtx || !compressor) return null;
  return { ctx: audioCtx, out: compressor };
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer;
  const len = Math.floor(ctx.sampleRate * 0.75);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuffer = buf;
  return buf;
}

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function scheduleNoiseBurst(
  ctx: AudioContext,
  out: AudioNode,
  startTime: number,
  duration: number,
  filterType: BiquadFilterType,
  freq: number,
  q: number,
  gainPeak: number,
  endFreq?: number,
): void {
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const maxOffset = Math.max(0, src.buffer.duration - duration - 0.015);
  const offset = Math.random() * maxOffset;

  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(Math.max(40, freq), startTime);
  if (endFreq !== undefined) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), startTime + duration);
  }
  filter.Q.setValueAtTime(q, startTime);

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, startTime);
  g.gain.linearRampToValueAtTime(Math.max(0.0008, gainPeak), startTime + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0006, startTime + duration);

  src.connect(filter);
  filter.connect(g);
  g.connect(out);
  src.start(startTime, offset, duration + 0.02);
  src.stop(startTime + duration + 0.025);
}

function scheduleTone(
  ctx: AudioContext,
  out: AudioNode,
  startTime: number,
  freq: number,
  duration: number,
  type: OscillatorType,
  gainPeak: number,
  endFreq?: number,
  attack = 0.003,
): void {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(30, freq), startTime);
  if (endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), startTime + duration);
  }
  g.gain.setValueAtTime(0.0001, startTime);
  g.gain.linearRampToValueAtTime(Math.max(0.0008, gainPeak), startTime + attack);
  g.gain.exponentialRampToValueAtTime(0.0006, startTime + duration);

  osc.connect(g);
  g.connect(out);
  osc.start(startTime);
  osc.stop(startTime + duration + 0.02);
}

/** Warm marimba/bell note with harmonic overtone and smooth exponential decay. */
function scheduleMarimbaBell(
  ctx: AudioContext,
  out: AudioNode,
  startTime: number,
  freq: number,
  duration: number,
  gainPeak: number,
  shimmer = 0.24,
): void {
  scheduleTone(ctx, out, startTime, freq, duration, 'triangle', gainPeak, undefined, 0.0035);
  scheduleTone(ctx, out, startTime, freq, duration * 1.15, 'sine', gainPeak * 0.65, undefined, 0.004);
  if (shimmer > 0) {
    scheduleTone(ctx, out, startTime, freq * 2, duration * 0.58, 'sine', gainPeak * shimmer, undefined, 0.0025);
  }
  // Subtle mallet strike
  scheduleNoiseBurst(ctx, out, startTime, 0.011, 'bandpass', Math.min(4800, freq * 2.4), 3.6, gainPeak * 0.22);
}

/** Single plastic-dice bounce + tiny hollow wooden body click. */
function scheduleDiceBurst(
  ctx: AudioContext,
  out: AudioNode,
  startTime: number,
  velocity: number,
  isFinalBounce = false,
): void {
  const v = Math.max(0.2, Math.min(1.25, velocity));
  // Bandpass-filtered plastic rattle burst (1800Hz–3400Hz with high Q)
  const rattleFreq = rand(1800, 3400);
  const rattleQ = rand(4.5, 7.6);
  scheduleNoiseBurst(ctx, out, startTime, rand(0.014, 0.024), 'bandpass', rattleFreq, rattleQ, 0.62 * v);

  // Tiny hollow wood click
  const woodF1 = rand(isFinalBounce ? 490 : 640, isFinalBounce ? 710 : 960);
  const woodF2 = woodF1 * rand(1.48, 1.68);
  scheduleTone(ctx, out, startTime, woodF1, rand(0.022, 0.036), 'triangle', 0.36 * v, woodF1 * 0.72, 0.0014);
  scheduleTone(ctx, out, startTime, woodF2, rand(0.015, 0.026), 'sine', 0.2 * v, woodF2 * 0.85, 0.0012);

  if (isFinalBounce) {
    const thudF = rand(165, 220);
    scheduleTone(ctx, out, startTime, thudF, 0.056, 'sine', 0.48 * v, thudF * 0.5, 0.002);
    scheduleNoiseBurst(ctx, out, startTime, 0.026, 'lowpass', 480, 0.9, 0.28 * v);
  }
}

function checkEventOnce(eventId?: string): boolean {
  if (!eventId) return true;
  if (playedEventIds.has(eventId)) return false;
  playedEventIds.add(eventId);
  if (playedEventIds.size > 200) {
    const first = playedEventIds.values().next().value;
    if (first) playedEventIds.delete(first);
  }
  return true;
}

attachAutoUnlockListeners();

export const soundManager = {
  setMuted(value: boolean) {
    muted = value;
    if (audioCtx && masterGain) {
      masterGain.gain.setTargetAtTime(muted ? 0 : masterVolume, audioCtx.currentTime, 0.015);
    }
  },
  isMuted(): boolean {
    return muted;
  },
  setVolume(value: number) {
    masterVolume = Math.max(0, Math.min(1, value));
    if (audioCtx && masterGain) {
      masterGain.gain.setTargetAtTime(muted ? 0 : masterVolume, audioCtx.currentTime, 0.015);
    }
  },
  unlock() {
    attachAutoUnlockListeners();
    const Ctx = getAudioContextConstructor();
    if (!Ctx) return;
    if (!audioCtx || !compressor || !masterGain) {
      initGraph(Ctx);
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
  },

  /** Crisp subtle UI tap click. */
  click() {
    const graph = ensureGraph();
    if (!graph) return;
    const now = graph.ctx.currentTime;
    scheduleTone(graph.ctx, graph.out, now, 680, 0.038, 'triangle', 0.2, 420, 0.0018);
    scheduleNoiseBurst(graph.ctx, graph.out, now, 0.009, 'bandpass', 2400, 3.6, 0.14);
  },

  /**
   * Realistic plastic-dice rattle: 10 staggered high-Q bandpass bursts (1800–3400Hz)
   * layered with hollow wood clicks, starting fast and decelerating naturally over ~650ms.
   */
  playDiceRoll(eventId?: string) {
    if (!checkEventOnce(eventId ? `roll:${eventId}` : undefined)) return;
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const t0 = ctx.currentTime + 0.005;

    // Decelerating 10-hit bounce schedule (~650ms total)
    const bounces: ReadonlyArray<{ dt: number; vel: number; final?: boolean }> = [
      { dt: 0.0, vel: 0.62 },
      { dt: 0.038, vel: 0.78 },
      { dt: 0.082, vel: 0.68 },
      { dt: 0.134, vel: 0.9 },
      { dt: 0.194, vel: 0.76 },
      { dt: 0.262, vel: 0.95 },
      { dt: 0.342, vel: 0.8 },
      { dt: 0.434, vel: 1.05, final: true },
      { dt: 0.536, vel: 0.72, final: true },
      { dt: 0.646, vel: 0.46, final: true },
    ];

    for (const hit of bounces) {
      const jitter = rand(-0.005, 0.005);
      scheduleDiceBurst(ctx, out, Math.max(t0, t0 + hit.dt + jitter), hit.vel * rand(0.92, 1.08), hit.final);
    }
  },

  /** Alias kept for backward compatibility. */
  diceRattle(eventId?: string) {
    this.playDiceRoll(eventId);
  },

  /**
   * Warm hollow wooden/bubble goti hop (`220Hz -> 520Hz` in 45ms) with a subtle soft click.
   * Accepts `stepIndex` (0..6) to ascend a pleasant pentatonic pitch scale across consecutive hops.
   */
  playMove(stepIndex?: number) {
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const now = ctx.currentTime;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let idx: number;
    if (stepIndex !== undefined && Number.isFinite(stepIndex)) {
      idx = Math.max(0, Math.min(PENTATONIC_RATIOS.length - 1, Math.floor(stepIndex)));
      autoStepIdx = idx + 1;
    } else {
      if (nowMs - lastStepAt > 440) autoStepIdx = 0;
      idx = Math.min(PENTATONIC_RATIOS.length - 1, autoStepIdx++);
    }
    lastStepAt = nowMs;

    const ratio = PENTATONIC_RATIOS[idx]!;
    const fStart = 220 * ratio;
    const fPeak = 520 * ratio;

    // Fast pitch-swept sine/triangle transient (45ms upward wooden bubble pop)
    scheduleTone(ctx, out, now, fStart, 0.045, 'sine', 0.56, fPeak, 0.002);
    scheduleTone(ctx, out, now, fStart * 1.01, 0.045, 'triangle', 0.32, fPeak * 0.94, 0.002);

    // Warm hollow settle tail right after peak
    scheduleTone(ctx, out, now + 0.038, fPeak * 0.62, 0.048, 'sine', 0.24, fStart * 0.92, 0.002);

    // Subtle soft board click
    scheduleNoiseBurst(ctx, out, now, 0.012, 'bandpass', Math.min(3600, 1850 * ratio), 3.4, 0.26);
  },

  /** Alias kept for backward compatibility. */
  stepTick(stepIndex?: number) {
    this.playMove(stepIndex);
  },

  /**
   * Dramatic capture/cut foley: downward whistle/whoosh (950Hz -> 140Hz over 240ms)
   * followed by a punchy low-end sub-bass impact thud (130Hz -> 45Hz).
   */
  playCapture(eventId?: string) {
    if (!checkEventOnce(eventId ? `cap:${eventId}` : undefined)) return;
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const now = ctx.currentTime;

    // Layer 1: Downward whistle / whoosh (950Hz -> 140Hz over 240ms)
    scheduleTone(ctx, out, now, 950, 0.24, 'sine', 0.38, 140, 0.006);
    scheduleTone(ctx, out, now, 945, 0.22, 'triangle', 0.2, 165, 0.006);
    scheduleNoiseBurst(ctx, out, now, 0.22, 'bandpass', 1100, 1.8, 0.28, 220);

    // Layer 2: Punchy sub-bass impact thud (130Hz -> 45Hz)
    const impact = now + 0.14;
    scheduleTone(ctx, out, impact, 130, 0.24, 'sine', 0.82, 45, 0.002);
    scheduleTone(ctx, out, impact, 195, 0.09, 'triangle', 0.36, 72, 0.0018);
    scheduleNoiseBurst(ctx, out, impact, 0.065, 'lowpass', 580, 1.0, 0.45, 130);

    // Brief triumphant spark chime after impact
    scheduleMarimbaBell(ctx, out, impact + 0.09, 987.77, 0.26, 0.22, 0.3);
  },

  /** Alias kept for backward compatibility. */
  capturePop(eventId?: string) {
    this.playCapture(eventId);
  },

  /** Sparkling bell/marimba arpeggio (C6 -> E6 -> G6) when landing on a safe star. */
  playSafe(eventId?: string) {
    if (!checkEventOnce(eventId ? `safe:${eventId}` : undefined)) return;
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const now = ctx.currentTime;
    const notes = [1046.5, 1318.51, 1567.98]; // C6, E6, G6
    notes.forEach((freq, i) => {
      scheduleMarimbaBell(ctx, out, now + i * 0.068, freq, 0.32, 0.24, 0.32);
    });
  },

  /** Sparkling home-entry arpeggio (C6 -> E6 -> G6 -> B6 -> C7) with smooth decay tails. */
  playHome(eventId?: string) {
    if (!checkEventOnce(eventId ? `home:${eventId}` : undefined)) return;
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const now = ctx.currentTime;
    const notes = [1046.5, 1318.51, 1567.98, 1975.53, 2093.0]; // C6, E6, G6, B6, C7
    notes.forEach((freq, i) => {
      const isLast = i === notes.length - 1;
      scheduleMarimbaBell(ctx, out, now + i * 0.072, freq, isLast ? 0.62 : 0.36, isLast ? 0.34 : 0.26, 0.35);
    });
  },

  /** Alias kept for backward compatibility. */
  homeChime(eventId?: string) {
    this.playHome(eventId);
  },

  /** Gentle soft double-tap marimba nudge when it becomes the local player's turn. */
  playTurnAlert() {
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const now = ctx.currentTime;
    scheduleMarimbaBell(ctx, out, now, 587.33, 0.14, 0.22, 0.16); // D5
    scheduleMarimbaBell(ctx, out, now + 0.095, 783.99, 0.2, 0.26, 0.2); // G5
  },

  /** Alias kept for backward compatibility. */
  turnNotify() {
    this.playTurnAlert();
  },

  /** Low muted double-thud when a turn burns (triple-six) or times out/stops. */
  playError() {
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const now = ctx.currentTime;

    scheduleTone(ctx, out, now, 185, 0.11, 'triangle', 0.44, 96, 0.002);
    scheduleTone(ctx, out, now, 128, 0.12, 'sine', 0.38, 66, 0.002);
    scheduleNoiseBurst(ctx, out, now, 0.04, 'lowpass', 360, 0.9, 0.22);

    const t2 = now + 0.125;
    scheduleTone(ctx, out, t2, 152, 0.15, 'triangle', 0.46, 78, 0.002);
    scheduleTone(ctx, out, t2, 108, 0.16, 'sine', 0.42, 54, 0.002);
    scheduleNoiseBurst(ctx, out, t2, 0.048, 'lowpass', 300, 0.9, 0.24);
  },

  /** Alias kept for backward compatibility. */
  tripleCancel() {
    this.playError();
  },

  /** Alias kept for backward compatibility. */
  disconnectWarn() {
    this.playError();
  },

  /** Bright warm marimba celebration chime when rolling a 6. */
  six() {
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const now = ctx.currentTime;
    scheduleMarimbaBell(ctx, out, now, 587.33, 0.18, 0.28, 0.24); // D5
    scheduleMarimbaBell(ctx, out, now + 0.075, 880.0, 0.24, 0.32, 0.28); // A5
    scheduleMarimbaBell(ctx, out, now + 0.15, 1174.66, 0.34, 0.3, 0.34); // D6
  },

  captureWarning() {
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const now = ctx.currentTime;
    scheduleMarimbaBell(ctx, out, now, 523.25, 0.16, 0.24, 0.18);
    scheduleMarimbaBell(ctx, out, now + 0.095, 783.99, 0.22, 0.28, 0.22);
  },

  playerJoined() {
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const now = ctx.currentTime;
    scheduleMarimbaBell(ctx, out, now, 523.25, 0.18, 0.24, 0.2);
    scheduleMarimbaBell(ctx, out, now + 0.09, 659.25, 0.24, 0.28, 0.24);
  },

  chatPing() {
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    scheduleMarimbaBell(ctx, out, ctx.currentTime, 880, 0.14, 0.2, 0.22);
  },

  /** Subtle airy soap-bubble pop when a speech or emoji bubble appears. */
  bubblePop() {
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const now = ctx.currentTime;
    scheduleTone(ctx, out, now, 380, 0.068, 'sine', 0.22, 860, 0.002);
    scheduleNoiseBurst(ctx, out, now, 0.011, 'bandpass', 2250, 3.8, 0.12);
  },

  rematchChime() {
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const now = ctx.currentTime;
    scheduleMarimbaBell(ctx, out, now, 523.25, 0.16, 0.24, 0.2);
    scheduleMarimbaBell(ctx, out, now + 0.085, 659.25, 0.22, 0.26, 0.22);
  },

  /**
   * Uplifting royal celebration fanfare chord progression:
   * C5 -> E5 -> G5 -> C6 with warm triangle + sine harmonics and rich sustain.
   */
  playWin(eventId?: string) {
    if (!checkEventOnce(eventId ? `win:${eventId}` : undefined)) return;
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const now = ctx.currentTime;

    const arpeggio: ReadonlyArray<{ f: number; t: number; d: number; v: number }> = [
      { f: 523.25, t: 0.0, d: 0.42, v: 0.28 }, // C5
      { f: 659.25, t: 0.12, d: 0.42, v: 0.28 }, // E5
      { f: 783.99, t: 0.24, d: 0.46, v: 0.3 }, // G5
      { f: 1046.5, t: 0.36, d: 0.52, v: 0.34 }, // C6
    ];
    for (const note of arpeggio) {
      scheduleMarimbaBell(ctx, out, now + note.t, note.f, note.d, note.v, 0.28);
    }

    // Rich royal sustained final chord (C5 + E5 + G5 + C6)
    const chordStart = now + 0.54;
    const chord = [523.25, 659.25, 783.99, 1046.5];
    for (const freq of chord) {
      scheduleTone(ctx, out, chordStart, freq, 1.05, 'triangle', 0.19, undefined, 0.014);
      scheduleTone(ctx, out, chordStart, freq, 1.2, 'sine', 0.21, undefined, 0.016);
      scheduleTone(ctx, out, chordStart, freq * 2, 0.72, 'sine', 0.07, undefined, 0.02);
    }
  },

  /** Alias kept for backward compatibility. */
  winFanfare(eventId?: string) {
    this.playWin(eventId);
  },

  defeatSting() {
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const now = ctx.currentTime;
    scheduleMarimbaBell(ctx, out, now, 392.0, 0.26, 0.24, 0.1); // G4
    scheduleMarimbaBell(ctx, out, now + 0.17, 349.23, 0.28, 0.22, 0.08); // F4
    scheduleTone(ctx, out, now + 0.34, 293.66, 0.48, 'triangle', 0.22, 240, 0.006); // D4 -> gentle fall
    scheduleTone(ctx, out, now + 0.34, 293.66, 0.52, 'sine', 0.2, 232, 0.006);
  },
};
