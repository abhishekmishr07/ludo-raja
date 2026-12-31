// Zero-asset procedural Web Audio API sound manager (Ludo King–style)
// Synthesizes dice rattle/click, token step "pop", celebratory 6 chime,
// punchy capture impact, home chime, and victory fanfare with zero external MP3s.

let audioCtx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let compressor: DynamicsCompressorNode | null = null;
let noiseBuffer: AudioBuffer | null = null;

let masterVolume = 0.85;
let muted = false;
const playedEventIds = new Set<string>();

let autoStepIdx = 0;
let lastStepAt = 0;

function ensureGraph(): { ctx: AudioContext; out: GainNode } | null {
  if (typeof window === 'undefined' || muted) return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;

  if (!audioCtx) {
    audioCtx = new Ctx();
    masterGain = audioCtx.createGain();
    masterGain.gain.setValueAtTime(muted ? 0 : masterVolume, audioCtx.currentTime);

    compressor = audioCtx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-10, audioCtx.currentTime);
    compressor.knee.setValueAtTime(14, audioCtx.currentTime);
    compressor.ratio.setValueAtTime(6, audioCtx.currentTime);
    compressor.attack.setValueAtTime(0.003, audioCtx.currentTime);
    compressor.release.setValueAtTime(0.11, audioCtx.currentTime);

    masterGain.connect(compressor);
    compressor.connect(audioCtx.destination);
  }

  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  if (!masterGain) return null;
  return { ctx: audioCtx, out: masterGain };
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer;
  const len = Math.floor(ctx.sampleRate * 0.6);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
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
) {
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const maxOffset = Math.max(0, src.buffer.duration - duration - 0.01);
  const offset = Math.random() * maxOffset;

  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(freq, startTime);
  if (endFreq !== undefined) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), startTime + duration);
  }
  filter.Q.setValueAtTime(q, startTime);

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, startTime);
  g.gain.linearRampToValueAtTime(Math.max(0.001, gainPeak), startTime + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);

  src.connect(filter);
  filter.connect(g);
  g.connect(out);
  src.start(startTime, offset, duration + 0.015);
  src.stop(startTime + duration + 0.02);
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
) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(30, freq), startTime);
  if (endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), startTime + duration);
  }
  g.gain.setValueAtTime(0.0001, startTime);
  g.gain.linearRampToValueAtTime(Math.max(0.001, gainPeak), startTime + attack);
  g.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);

  osc.connect(g);
  g.connect(out);
  osc.start(startTime);
  osc.stop(startTime + duration + 0.015);
}

function scheduleDiceClack(
  ctx: AudioContext,
  out: AudioNode,
  startTime: number,
  velocity: number,
  isHeavyBounce = false,
) {
  const v = Math.max(0.15, Math.min(1.2, velocity));
  const clickFreq = rand(isHeavyBounce ? 1850 : 2100, isHeavyBounce ? 2900 : 3900);
  scheduleNoiseBurst(ctx, out, startTime, rand(0.014, 0.024), 'bandpass', clickFreq, rand(2.6, 5.2), 0.72 * v);
  scheduleNoiseBurst(ctx, out, startTime + 0.001, 0.009, 'highpass', rand(3400, 4800), 0.9, 0.32 * v);

  const f1 = rand(isHeavyBounce ? 480 : 620, isHeavyBounce ? 690 : 940);
  const f2 = f1 * rand(1.47, 1.69);
  scheduleTone(ctx, out, startTime, f1, rand(0.026, 0.042), 'triangle', 0.42 * v, f1 * 0.72, 0.0015);
  scheduleTone(ctx, out, startTime, f2, rand(0.016, 0.028), 'sine', 0.24 * v, f2 * 0.84, 0.0012);

  const thudGain = (isHeavyBounce ? 0.82 : 0.28) * v;
  const thudFreq = isHeavyBounce ? rand(145, 185) : rand(190, 250);
  scheduleTone(ctx, out, startTime, thudFreq, isHeavyBounce ? 0.068 : 0.032, 'sine', thudGain, thudFreq * 0.52, 0.002);
  if (isHeavyBounce) {
    scheduleNoiseBurst(ctx, out, startTime, 0.038, 'lowpass', 420, 0.8, 0.42 * v);
  }
}

function playTone(
  freq: number,
  duration: number,
  type: OscillatorType = 'sine',
  volume = 0.22,
  endFreq?: number,
) {
  const graph = ensureGraph();
  if (!graph) return;
  scheduleTone(graph.ctx, graph.out, graph.ctx.currentTime, freq, duration, type, volume, endFreq);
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
    ensureGraph();
  },
  click() {
    const graph = ensureGraph();
    if (!graph) return;
    const now = graph.ctx.currentTime;
    scheduleTone(graph.ctx, graph.out, now, 720, 0.04, 'triangle', 0.22, 460, 0.002);
    scheduleNoiseBurst(graph.ctx, graph.out, now, 0.01, 'bandpass', 2400, 3.0, 0.16);
  },

  /** Dice shake, rattle, and double-bounce wooden tray landing synced to Dice3D.tsx (800ms). */
  diceRattle(eventId?: string) {
    if (!checkEventOnce(eventId ? `roll:${eventId}` : undefined)) return;
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const t0 = ctx.currentTime + 0.005;

    scheduleNoiseBurst(ctx, out, t0, 0.125, 'bandpass', 950, 1.4, 0.34, 2400);

    const rattleHits: Array<{ dt: number; vel: number }> = [
      { dt: 0.010, vel: 0.65 },
      { dt: 0.052, vel: 0.78 },
      { dt: 0.094, vel: 0.56 },
      { dt: 0.138, vel: 0.88 },
      { dt: 0.186, vel: 0.72 },
      { dt: 0.238, vel: 0.92 },
      { dt: 0.294, vel: 0.68 },
      { dt: 0.354, vel: 0.84 },
      { dt: 0.418, vel: 0.60 },
    ];
    for (const hit of rattleHits) {
      scheduleDiceClack(ctx, out, t0 + hit.dt + rand(-0.006, 0.006), hit.vel * rand(0.9, 1.1));
    }

    scheduleDiceClack(ctx, out, t0 + 0.496, 1.15, true);
    scheduleDiceClack(ctx, out, t0 + 0.542, 0.42);
    scheduleDiceClack(ctx, out, t0 + 0.625, 0.58);
    scheduleDiceClack(ctx, out, t0 + 0.704, 0.82, true);
    scheduleDiceClack(ctx, out, t0 + 0.775, 0.52);
  },

  /** Crisp step-by-step goti "pop" synced to 135ms jump loop. */
  stepTick(stepIndex?: number) {
    const graph = ensureGraph();
    if (!graph) return;
    const { ctx, out } = graph;
    const now = ctx.currentTime;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let idx: number;
    if (stepIndex !== undefined) {
      idx = stepIndex;
      autoStepIdx = stepIndex + 1;
    } else {
      if (nowMs - lastStepAt > 360) autoStepIdx = 0;
      idx = autoStepIdx++;
    }
    lastStepAt = nowMs;

    const climb = Math.pow(1.062, Math.min(idx, 6));

    // Lift-off bouncy hollow pop
    const popStart = 310 * climb;
    const popPeak = 590 * climb;
    const popOsc = ctx.createOscillator();
    const popGain = ctx.createGain();
    popOsc.type = 'sine';
    popOsc.frequency.setValueAtTime(popStart, now);
    popOsc.frequency.exponentialRampToValueAtTime(popPeak, now + 0.036);
    popOsc.frequency.exponentialRampToValueAtTime(popStart * 1.16, now + 0.070);
    popGain.gain.setValueAtTime(0.0001, now);
    popGain.gain.linearRampToValueAtTime(0.76, now + 0.004);
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.078);
    popOsc.connect(popGain);
    popGain.connect(out);
    popOsc.start(now);
    popOsc.stop(now + 0.085);

    scheduleTone(ctx, out, now, popPeak * 1.45, 0.038, 'triangle', 0.32, popPeak * 1.1, 0.002);
    scheduleNoiseBurst(ctx, out, now, 0.010, 'bandpass', 2100 * Math.min(climb, 1.25), 3.2, 0.24);

    // Quick wooden board landing tock inside 135ms step cadence
    const land = now + 0.098;
    const woodBase = 340 * Math.min(climb, 1.22);
    scheduleTone(ctx, out, land, woodBase, 0.032, 'triangle', 0.50, woodBase * 0.54, 0.0015);
    scheduleTone(ctx, out, land, 168, 0.030, 'sine', 0.46, 88, 0.002);
    scheduleNoiseBurst(ctx, out, land, 0.012, 'bandpass', 1550, 2.8, 0.38);
  },

  /** Bright celebratory chime when rolling a 6. */
  six() {
    playTone(587.33, 0.11, 'triangle', 0.34);
    setTimeout(() => playTone(880, 0.18, 'triangle', 0.38), 85);
    setTimeout(() => playTone(1174.66, 0.22, 'sine', 0.30), 165);
  },
  captureWarning() {
    playTone(523.25, 0.12, 'triangle', 0.3, 659.25);
    setTimeout(() => playTone(783.99, 0.14, 'triangle', 0.34, 1046.5), 110);
  },
  /** Punchy impact sound when capturing an opponent goti. */
  capturePop(eventId?: string) {
    if (!checkEventOnce(eventId ? `cap:${eventId}` : undefined)) return;
    const graph = ensureGraph();
    if (graph) {
      const { ctx, out } = graph;
      const now = ctx.currentTime;
      scheduleNoiseBurst(ctx, out, now, 0.09, 'lowpass', 720, 1.0, 0.65, 160);
      scheduleTone(ctx, out, now, 180, 0.16, 'sine', 0.62, 58, 0.002);
    }
    playTone(540, 0.12, 'sawtooth', 0.30, 140);
    setTimeout(() => playTone(210, 0.2, 'triangle', 0.36, 90), 70);
    setTimeout(() => playTone(987.77, 0.18, 'sine', 0.30), 170);
  },
  homeChime() {
    playTone(523.25, 0.12, 'triangle', 0.34);
    setTimeout(() => playTone(659.25, 0.12, 'triangle', 0.34), 95);
    setTimeout(() => playTone(783.99, 0.24, 'triangle', 0.38), 190);
    setTimeout(() => playTone(1046.5, 0.28, 'sine', 0.3), 290);
  },
  turnNotify() {
    playTone(440, 0.075, 'sine', 0.2, 554.37);
  },
  playerJoined() {
    playTone(440, 0.1, 'triangle', 0.28);
    setTimeout(() => playTone(659.25, 0.16, 'triangle', 0.32), 100);
  },
  disconnectWarn() {
    playTone(320, 0.14, 'sine', 0.24, 220);
  },
  tripleCancel() {
    playTone(280, 0.18, 'sawtooth', 0.24, 120);
  },
  chatPing() {
    playTone(760, 0.07, 'sine', 0.24, 980);
  },
  rematchChime() {
    playTone(523.25, 0.09, 'triangle', 0.26);
    setTimeout(() => playTone(659.25, 0.12, 'triangle', 0.3), 90);
  },
  winFanfare() {
    const melody = [
      { f: 523.25, d: 0.16, t: 0 },
      { f: 659.25, d: 0.16, t: 120 },
      { f: 783.99, d: 0.18, t: 240 },
      { f: 1046.5, d: 0.28, t: 380 },
      { f: 783.99, d: 0.14, t: 620 },
      { f: 1046.5, d: 0.55, t: 770 },
      { f: 1318.5, d: 0.55, t: 770 },
    ];
    melody.forEach((n) => {
      setTimeout(() => playTone(n.f, n.d, 'triangle', 0.36), n.t);
    });
  },
  defeatSting() {
    playTone(392, 0.18, 'triangle', 0.3);
    setTimeout(() => playTone(349.23, 0.18, 'triangle', 0.28), 160);
    setTimeout(() => playTone(293.66, 0.36, 'sine', 0.28, 240), 320);
  },
};
