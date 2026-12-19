// All sound is synthesised with Web Audio: no files to download, near-zero latency.

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let crowdGain: GainNode | null = null;
let noise: AudioBuffer | null = null;
let enabled = typeof localStorage !== 'undefined' ? localStorage.getItem('dugout:sound') !== 'off' : true;
let heat = 0; // crowd excitement, 0-1

export const soundEnabled = () => enabled;

export function setSoundEnabled(on: boolean) {
  enabled = on;
  localStorage.setItem('dugout:sound', on ? 'on' : 'off');
  if (master && ctx) master.gain.setTargetAtTime(on ? 0.9 : 0, ctx.currentTime, 0.05);
}

/** Call from a user gesture (browsers keep audio locked until then). */
export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = enabled ? 0.9 : 0;
    master.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    startCrowd();
  }
  if (ctx.state === 'suspended') void ctx.resume();
}

function ready(): AudioContext | null {
  if (!ctx || !master || !enabled || ctx.state !== 'running') return null;
  return ctx;
}

function tone(freq: number, at: number, dur: number, type: OscillatorType, vol: number, slideTo?: number) {
  const c = ctx!;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(master!);
  o.start(at);
  o.stop(at + dur + 0.02);
}

function burst(at: number, dur: number, freq: number, q: number, vol: number) {
  const c = ctx!;
  const s = c.createBufferSource();
  s.buffer = noise;
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  s.connect(f).connect(g).connect(master!);
  s.start(at, Math.random());
  s.stop(at + dur + 0.02);
}

function startCrowd() {
  const c = ctx!;
  const s = c.createBufferSource();
  s.buffer = noise;
  s.loop = true;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 700;
  const bp = c.createBiquadFilter();
  bp.type = 'peaking';
  bp.frequency.value = 400;
  bp.gain.value = 6;
  crowdGain = c.createGain();
  crowdGain.gain.value = 0;
  s.connect(lp).connect(bp).connect(crowdGain).connect(master!);
  s.start();
}

function setCrowd(level: number) {
  if (!ctx || !crowdGain) return;
  crowdGain.gain.setTargetAtTime(level * 0.16, ctx.currentTime, level > 0.05 ? 0.25 : 0.8);
}

/** A paddle goes up. bidsInLot raises the pitch and the crowd as a bidding war builds. */
export function sfxBid(bidsInLot: number, mine: boolean) {
  const c = ready();
  if (!c) return;
  const t = c.currentTime;
  const f = 520 * Math.pow(1.03, Math.min(bidsInLot, 20));
  tone(f, t, 0.09, 'triangle', mine ? 0.32 : 0.2);
  tone(f * 2, t + 0.01, 0.05, 'sine', 0.06);
  heat = Math.min(1, heat + (bidsInLot > 4 ? 0.16 : 0.07));
  setCrowd(heat);
}

/** "Going once / going twice" knock. */
export function sfxGoing() {
  const c = ready();
  if (!c) return;
  burst(c.currentTime, 0.06, 1400, 6, 0.25);
}

/** The gavel. */
export function sfxGavel() {
  const c = ready();
  if (!c) return;
  const t = c.currentTime;
  tone(150, t, 0.28, 'sine', 0.7, 48);
  burst(t, 0.05, 2200, 3, 0.7);
  burst(t + 0.004, 0.12, 600, 1.5, 0.35);
}

export function sfxSold(mine: boolean) {
  sfxGavel();
  const c = ready();
  if (!c) return;
  const t = c.currentTime + 0.12;
  if (mine) {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, t + i * 0.085, 0.34, 'triangle', 0.22));
    heat = 1;
  } else {
    heat = Math.min(1, heat + 0.2);
  }
  setCrowd(heat);
  setTimeout(() => { heat = 0; setCrowd(0); }, 900);
}

export function sfxUnsold() {
  const c = ready();
  if (!c) return;
  const t = c.currentTime;
  tone(392, t, 0.16, 'sine', 0.14);
  tone(294, t + 0.14, 0.26, 'sine', 0.12);
  heat = 0;
  setCrowd(0);
}

export function sfxTap() {
  const c = ready();
  if (!c) return;
  tone(880, c.currentTime, 0.04, 'sine', 0.08);
}

/** Calm the crowd when a new lot opens. */
export function sfxNewLot() {
  heat = 0;
  setCrowd(0);
  const c = ready();
  if (!c) return;
  tone(330, c.currentTime, 0.18, 'sine', 0.06, 495);
}
