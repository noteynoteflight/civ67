// Lightweight procedural Web Audio synthesizer for subtle Civilization-style 4X feedback sounds.
class SoundEngine {
  private ctx: AudioContext | null = null;
  public enabled = true;

  private ensure(): AudioContext | null {
    if (!this.enabled) return null;
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.ctx = new Ctx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private tone(freq: number, endFreq: number, dur: number, type: OscillatorType, vol = 0.08, delay = 0): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  click(): void {
    this.tone(520, 420, 0.045, 'triangle', 0.045);
  }

  move(): void {
    this.tone(180, 110, 0.09, 'sine', 0.07);
    this.tone(240, 150, 0.07, 'triangle', 0.035, 0.04);
  }

  fortify(): void {
    this.tone(150, 90, 0.14, 'triangle', 0.08);
    this.tone(300, 220, 0.08, 'sine', 0.04, 0.03);
  }

  attack(): void {
    this.tone(220, 65, 0.16, 'sawtooth', 0.07);
    this.tone(880, 220, 0.09, 'square', 0.04, 0.02);
  }

  ranged(): void {
    this.tone(720, 260, 0.12, 'triangle', 0.055);
    this.tone(180, 90, 0.11, 'sine', 0.05, 0.09);
  }

  cityShot(): void {
    this.tone(140, 48, 0.24, 'sawtooth', 0.085);
    this.tone(360, 90, 0.16, 'triangle', 0.05, 0.02);
  }

  build(): void {
    this.tone(392, 392, 0.11, 'triangle', 0.06, 0);
    this.tone(523.25, 523.25, 0.16, 'triangle', 0.065, 0.08);
  }

  notify(): void {
    this.tone(660, 880, 0.08, 'sine', 0.035);
  }

  coin(): void {
    this.tone(880, 880, 0.07, 'sine', 0.055);
    this.tone(1320, 1320, 0.12, 'sine', 0.055, 0.055);
  }

  found(): void {
    this.tone(330, 330, 0.22, 'triangle', 0.07, 0);
    this.tone(440, 440, 0.24, 'triangle', 0.07, 0.08);
    this.tone(554.37, 554.37, 0.34, 'triangle', 0.07, 0.16);
  }

  ruins(): void {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      this.tone(f, f * 1.01, 0.22, 'sine', 0.06, i * 0.055);
    });
  }

  promote(): void {
    this.tone(392, 392, 0.14, 'triangle', 0.07, 0);
    this.tone(587.33, 587.33, 0.28, 'triangle', 0.08, 0.09);
  }

  goldenAge(): void {
    [261.63, 329.63, 392, 493.88, 523.25].forEach((f, i) => {
      this.tone(f, f, 0.48, 'triangle', 0.065, i * 0.09);
    });
  }

  tech(): void {
    this.tone(523.25, 523.25, 0.12, 'sine', 0.06, 0);
    this.tone(659.25, 659.25, 0.14, 'sine', 0.06, 0.07);
    this.tone(783.99, 783.99, 0.28, 'sine', 0.07, 0.14);
  }

  turn(): void {
    this.tone(196, 196, 0.42, 'triangle', 0.08, 0);
    this.tone(293.66, 293.66, 0.45, 'sine', 0.06, 0.06);
  }

  error(): void {
    this.tone(160, 120, 0.11, 'square', 0.045);
  }

  victory(): void {
    [392, 493.88, 587.33, 783.99].forEach((f, i) => {
      this.tone(f, f, 0.35, 'triangle', 0.08, i * 0.12);
    });
  }

  wonder(): void {
    [293.66, 369.99, 440, 587.33, 739.99].forEach((f, i) => {
      this.tone(f, f, 0.55, 'triangle', 0.07, i * 0.11);
    });
  }

  era(): void {
    [261.63, 392, 523.25, 659.25].forEach((f, i) => {
      this.tone(f, f, 0.6, 'triangle', 0.075, i * 0.13);
    });
  }

  naturalWonder(): void {
    [587.33, 739.99, 880, 1174.66].forEach((f, i) => {
      this.tone(f, f * 1.005, 0.42, 'sine', 0.06, i * 0.09);
    });
  }

  diplomacy(): void {
    this.tone(440, 440, 0.16, 'sine', 0.05, 0);
    this.tone(554.37, 554.37, 0.24, 'sine', 0.055, 0.09);
  }

  border(): void {
    this.tone(329.63, 440, 0.14, 'triangle', 0.045, 0);
  }
}

export const sfx = new SoundEngine();
