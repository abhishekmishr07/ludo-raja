// Web Audio API sound engine with volume control, mute, and duplicate event-ID protection

let audioCtx: AudioContext | null = null;
let masterVolume = 0.85;
let muted = false;
const playedEventIds = new Set<string>();

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined' || muted) return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  return audioCtx;
}

function playTone(
  freq: number,
  duration: number,
  type: OscillatorType = 'sine',
  volume = 0.06,
  endFreq?: number,
) {
  const ctx = getCtx();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  const now = ctx.currentTime;
  const scaled = Math.max(0.001, volume * masterVolume);
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
  }
  gain.gain.setValueAtTime(scaled, now);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration);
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

export const soundFx = {
  setMuted(value: boolean) {
    muted = value;
  },
  setVolume(value: number) {
    masterVolume = Math.max(0, Math.min(1, value));
  },
  click() {
    playTone(680, 0.04, 'triangle', 0.04, 480);
  },
  diceRattle(eventId?: string) {
    if (!checkEventOnce(eventId ? `roll:${eventId}` : undefined)) return;
    const delays = [0, 65, 138, 215, 305, 405];
    delays.forEach((d, idx) => {
      setTimeout(() => {
        const base = 260 + (idx % 3) * 115;
        playTone(base, 0.045, 'triangle', 0.055, base * 0.62);
      }, d);
    });
    setTimeout(() => playTone(190, 0.08, 'sine', 0.07, 120), 540);
  },
  stepTick() {
    playTone(560, 0.052, 'sine', 0.055, 780);
  },
  six() {
    playTone(587.33, 0.09, 'triangle', 0.065);
    setTimeout(() => playTone(880, 0.14, 'sine', 0.07), 85);
  },
  captureWarning() {
    playTone(523.25, 0.12, 'triangle', 0.075, 659.25);
    setTimeout(() => playTone(783.99, 0.14, 'triangle', 0.085, 1046.5), 110);
  },
  capturePop(eventId?: string) {
    if (!checkEventOnce(eventId ? `cap:${eventId}` : undefined)) return;
    playTone(540, 0.12, 'sawtooth', 0.07, 150);
    setTimeout(() => playTone(210, 0.18, 'triangle', 0.08, 95), 85);
    setTimeout(() => playTone(987.77, 0.15, 'sine', 0.06), 190);
  },
  homeChime() {
    playTone(523.25, 0.11, 'triangle', 0.07);
    setTimeout(() => playTone(659.25, 0.11, 'triangle', 0.07), 95);
    setTimeout(() => playTone(783.99, 0.22, 'sine', 0.08), 190);
  },
  turnNotify() {
    playTone(440, 0.07, 'sine', 0.035, 554.37);
  },
  playerJoined() {
    playTone(440, 0.1, 'triangle', 0.055);
    setTimeout(() => playTone(659.25, 0.16, 'triangle', 0.065), 100);
  },
  disconnectWarn() {
    playTone(320, 0.14, 'sine', 0.05, 220);
  },
  tripleCancel() {
    playTone(280, 0.16, 'sawtooth', 0.048, 130);
  },
  chatPing() {
    playTone(760, 0.07, 'sine', 0.045, 980);
  },
  rematchChime() {
    playTone(523.25, 0.09, 'triangle', 0.055);
    setTimeout(() => playTone(659.25, 0.12, 'triangle', 0.06), 90);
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
      setTimeout(() => playTone(n.f, n.d, 'triangle', 0.085), n.t);
    });
  },
  defeatSting() {
    playTone(392, 0.18, 'triangle', 0.065);
    setTimeout(() => playTone(349.23, 0.18, 'triangle', 0.06), 160);
    setTimeout(() => playTone(293.66, 0.36, 'sine', 0.06, 240), 320);
  },
};
