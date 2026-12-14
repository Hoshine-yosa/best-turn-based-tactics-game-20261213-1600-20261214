// Ashen Banner — battlefield sounds synthesized with WebAudio; no audio files.
// War drums, horn calls, steel and spellfire, all from oscillators and noise.

let ctx = null;
let master = null;
let muted = false;

export function ensureAudio() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.42;
  master.connect(ctx.destination);
  return ctx;
}

export function toggleMute() {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.42;
  return muted;
}

function tone(freq, dur, type = 'sine', vol = 0.18, slideTo = null, delay = 0) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(24, slideTo), t0 + dur);
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(vol, t0 + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function noise(dur, vol, freq, delay = 0, type = 'lowpass', q = 0.8) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(gain).connect(master);
  src.start(t0);
}

function drum(delay = 0, vol = 0.3) {
  tone(96, 0.32, 'sine', vol, 48, delay);
  noise(0.12, vol * 0.35, 700, delay);
}

export const sfx = {
  select() { tone(660, 0.07, 'triangle', 0.1); },
  move() { noise(0.09, 0.07, 500); noise(0.09, 0.06, 420, 0.11); },
  confirm() { tone(523, 0.1, 'triangle', 0.12); tone(784, 0.16, 'triangle', 0.12, null, 0.07); },
  cancel() { tone(392, 0.12, 'triangle', 0.1, 330); },
  sword() { noise(0.16, 0.2, 5200, 0, 'bandpass', 6); tone(1900, 0.2, 'sine', 0.06, 900, 0.03); },
  lance() { noise(0.2, 0.16, 3000, 0, 'bandpass', 4); tone(240, 0.18, 'triangle', 0.12, 130, 0.05); },
  axe() { noise(0.22, 0.22, 1600, 0, 'bandpass', 2); tone(150, 0.24, 'triangle', 0.16, 80, 0.04); },
  bow() { tone(880, 0.16, 'sine', 0.07, 320); noise(0.1, 0.1, 2600, 0.02, 'highpass'); },
  tome() { tone(340, 0.4, 'sawtooth', 0.07, 920); noise(0.35, 0.13, 1100, 0.05); },
  heal() { [659, 784, 988].forEach((f, i) => tone(f, 0.34, 'sine', 0.1, null, i * 0.1)); },
  hit() { drum(0, 0.22); noise(0.14, 0.18, 900); },
  crit() { drum(0, 0.4); tone(1180, 0.3, 'square', 0.07, 590); noise(0.25, 0.22, 2400); },
  miss() { noise(0.18, 0.1, 3400, 0, 'bandpass', 5); },
  fall() { tone(330, 0.55, 'triangle', 0.14, 110); drum(0.12, 0.26); },
  levelUp() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.3, 'triangle', 0.13, null, i * 0.09)); },
  playerTurn() { tone(392, 0.22, 'triangle', 0.13); tone(587, 0.3, 'triangle', 0.13, null, 0.13); },
  enemyTurn() { drum(0, 0.3); drum(0.22, 0.3); tone(196, 0.4, 'sawtooth', 0.06, 185, 0.05); },
  victory() { [392, 523, 659, 784, 1047].forEach((f, i) => tone(f, 0.5, 'triangle', 0.15, null, i * 0.15)); drum(0.6, 0.3); },
  defeat() { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.55, 'triangle', 0.14, null, i * 0.2)); },
};
