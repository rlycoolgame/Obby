// Tiny WebAudio synth. No assets, all bleeps and boings.
export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  tone(freq, dur = 0.15, type = 'square', vol = 0.12, slide = 0, delay = 0) {
    if (this.muted) return;
    this.ensure();
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  noise(dur = 0.2, vol = 0.15, delay = 0) {
    if (this.muted) return;
    this.ensure();
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const gain = this.ctx.createGain();
    gain.gain.value = vol;
    src.connect(gain).connect(this.ctx.destination);
    src.start(t);
  }

  play(name) {
    if (this.muted) return;
    switch (name) {
      case 'jump': this.tone(300, 0.12, 'square', 0.08, 220); break;
      case 'boing':
        this.tone(180, 0.35, 'sine', 0.22, -120);
        this.tone(90, 0.3, 'square', 0.06, -50, 0.02);
        break;
      case 'bonk':
        this.noise(0.15, 0.25);
        this.tone(120, 0.25, 'square', 0.2, -70);
        break;
      case 'checkpoint':
        this.tone(523, 0.12, 'square', 0.1);
        this.tone(659, 0.12, 'square', 0.1, 0, 0.1);
        this.tone(784, 0.2, 'square', 0.1, 0, 0.2);
        break;
      case 'door':
        this.tone(90, 0.5, 'sawtooth', 0.12, 60);
        this.noise(0.3, 0.05);
        break;
      case 'grim':
        this.tone(110, 0.7, 'sawtooth', 0.14, -60);
        this.tone(116, 0.7, 'sawtooth', 0.1, -60, 0.05);
        break;
      case 'yeet':
        this.noise(0.4, 0.12);
        this.tone(200, 0.5, 'square', 0.12, 900);
        break;
      case 'revive':
        this.tone(440, 0.15, 'sine', 0.12);
        this.tone(660, 0.15, 'sine', 0.12, 0, 0.12);
        this.tone(880, 0.3, 'sine', 0.12, 0, 0.24);
        break;
      case 'phase':
        this.tone(330, 0.5, 'sine', 0.12, 440);
        this.tone(495, 0.5, 'sine', 0.08, 440, 0.05);
        break;
      case 'rescue':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.25, 'square', 0.1, 0, i * 0.1));
        break;
      case 'win':
        [523, 659, 784, 1047, 784, 1047].forEach((f, i) => this.tone(f, 0.3, 'square', 0.1, 0, i * 0.12));
        break;
      case 'click': this.tone(600, 0.06, 'square', 0.06); break;
      default: break;
    }
  }
}