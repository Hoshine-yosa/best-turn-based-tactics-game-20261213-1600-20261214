// Cinder Oath — tiny WebAudio synth. No audio files: every sound is an oscillator
// envelope, created lazily on the first user gesture so Chrome never blocks it.

let ctx = null;
let master = null;
let muted = false;

function ensure() {
  if (ctx) return true;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 0.32;
  master.connect(ctx.destination);
  return true;
}

export function unlockAudio() {
  if (ensure() && ctx.state === 'suspended') ctx.resume();
}

export function toggleMute() {
  muted = !muted;
  return muted;
}

function tone(freq, dur, type = 'sine', vol = 0.5, slideTo = null, delay = 0) {
  if (muted || !ensure()) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(vol, t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function noise(dur, vol = 0.4, delay = 0, lowpass = 1200) {
  if (muted || !ensure()) return;
  const t0 = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = lowpass;
  const gain = ctx.createGain();
  gain.gain.value = vol;
  src.connect(filter).connect(gain).connect(master);
  src.start(t0);
}

// Named effects the engine fires. Kept short and dry so turns resolve cleanly.
export const sfx = {
  select() { tone(660, 0.07, 'triangle', 0.25); },
  move() { noise(0.12, 0.12, 0, 700); tone(220, 0.1, 'sine', 0.12, 180); },
  swing() { noise(0.16, 0.3, 0, 2600); },
  hit() { noise(0.18, 0.5, 0, 900); tone(140, 0.2, 'square', 0.22, 70); },
  crit() { noise(0.25, 0.55, 0, 1600); tone(880, 0.28, 'sawtooth', 0.2, 220); },
  miss() { noise(0.14, 0.18, 0, 3200); tone(520, 0.12, 'sine', 0.1, 340); },
  heal() { tone(523, 0.22, 'sine', 0.25); tone(659, 0.26, 'sine', 0.25, null, 0.1); tone(784, 0.34, 'sine', 0.22, null, 0.2); },
  death() { tone(320, 0.5, 'triangle', 0.35, 60); noise(0.4, 0.3, 0.05, 500); },
  turn() { tone(440, 0.14, 'triangle', 0.28); tone(587, 0.2, 'triangle', 0.28, null, 0.12); },
  enemyTurn() { tone(233, 0.18, 'triangle', 0.3); tone(196, 0.26, 'triangle', 0.3, null, 0.14); },
  victory() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.4, 'triangle', 0.3, null, i * 0.14)); },
  defeat() { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.45, 'triangle', 0.3, null, i * 0.17)); },
  deny() { tone(160, 0.12, 'square', 0.18); },
};
