// Tiny synthesized sound effects (no audio files needed).
let ctx = null;
let enabled = true;
let musicTimer = null;

function ac() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, start, dur, { type = 'sine', gain = 0.12 } = {}) {
  const a = ac();
  if (!a || !enabled) return;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.value = freq;
  const t0 = a.currentTime + start;
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(a.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

export const sounds = {
  setEnabled(v) { enabled = !!v; if (!enabled) this.stopMusic(); },
  isEnabled() { return enabled; },
  unlock() { ac(); },
  join() { tone(880, 0, 0.12, { type: 'triangle' }); tone(1320, 0.07, 0.15, { type: 'triangle' }); },
  tick(urgent = false) { tone(urgent ? 1000 : 700, 0, 0.06, { type: 'square', gain: urgent ? 0.06 : 0.035 }); },
  whoosh() { [440, 554, 659, 880].forEach((f, i) => tone(f, i * 0.06, 0.18, { type: 'triangle', gain: 0.08 })); },
  reveal() { tone(523, 0, 0.15, { type: 'triangle' }); tone(784, 0.12, 0.3, { type: 'triangle' }); },
  correct() { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.08, 0.25, { type: 'triangle', gain: 0.1 })); },
  wrong() { tone(220, 0, 0.25, { type: 'sawtooth', gain: 0.05 }); tone(180, 0.15, 0.35, { type: 'sawtooth', gain: 0.05 }); },
  fanfare() {
    const seq = [523, 659, 784, 1047, 784, 1047, 1319];
    seq.forEach((f, i) => tone(f, i * 0.14, 0.35, { type: 'triangle', gain: 0.1 }));
  },
  drumroll(ms = 2000) {
    for (let t = 0; t < ms / 1000; t += 0.05) tone(110 + Math.random() * 30, t, 0.05, { type: 'square', gain: 0.03 });
  },
  /** Gentle looping lobby melody. */
  startMusic() {
    if (musicTimer || !enabled) return;
    const notes = [392, 494, 587, 494, 440, 523, 659, 523, 392, 494, 587, 784, 698, 587, 523, 494];
    let i = 0;
    const play = () => {
      tone(notes[i % notes.length], 0, 0.28, { type: 'triangle', gain: 0.045 });
      if (i % 4 === 0) tone(notes[i % notes.length] / 2, 0, 0.5, { type: 'sine', gain: 0.05 });
      i++;
    };
    play();
    musicTimer = setInterval(play, 300);
  },
  stopMusic() { clearInterval(musicTimer); musicTimer = null; },
};
