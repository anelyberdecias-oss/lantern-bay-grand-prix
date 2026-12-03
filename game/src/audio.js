// Tiny WebAudio synth: engine hum that follows speed, countdown beeps, a boost
// whoosh and a finish jingle. No audio files, nothing loaded over the network.
// Sound starts on the first user gesture (browser autoplay rules); M mutes.

export class SoundFX {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineOsc = null;
    this.engineGain = null;
  }
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.engineOsc = this.ctx.createOscillator();
    this.engineGain = this.ctx.createGain();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 55;
    this.engineGain.gain.value = 0.0;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 420;
    this.engineOsc.connect(lp); lp.connect(this.engineGain); this.engineGain.connect(this.ctx.destination);
    this.engineOsc.start();
  }
  setEngine(speedFrac, racing) {
    if (!this.ctx || !this.engineOsc) return;
    const t = this.ctx.currentTime;
    this.engineOsc.frequency.setTargetAtTime(50 + speedFrac * 165, t, 0.06);
    this.engineGain.gain.setTargetAtTime(this.muted || !racing ? 0 : 0.028 + speedFrac * 0.03, t, 0.09);
  }
  beep(freq = 440, dur = 0.14, type = 'square', vol = 0.06, when = 0) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(this.ctx.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }
  boost() { this.beep(220, 0.28, 'sawtooth', 0.05); this.beep(440, 0.28, 'sawtooth', 0.04, 0.05); }
  jingle() { [523, 659, 784, 1046].forEach((f, i) => this.beep(f, 0.22, 'triangle', 0.07, i * 0.13)); }
  go() { this.beep(880, 0.34, 'square', 0.07); this.beep(1320, 0.34, 'triangle', 0.05, 0.02); }
  // Tyre-scrub noise while the player drifts: a looped noise buffer through
  // a band-pass, faded in and out by setSkid(). Built lazily on first use.
  setSkid(on) {
    if (!this.ctx) return;
    if (!this.skidGain) {
      const len = Math.floor(this.ctx.sampleRate * 0.5);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const src = this.ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = 840; bp.Q.value = 0.7;
      this.skidGain = this.ctx.createGain(); this.skidGain.gain.value = 0;
      src.connect(bp); bp.connect(this.skidGain); this.skidGain.connect(this.ctx.destination);
      src.start();
    }
    this.skidGain.gain.setTargetAtTime(on && !this.muted ? 0.032 : 0, this.ctx.currentTime, 0.05);
  }
  toggleMute() { this.muted = !this.muted; return this.muted; }
}
