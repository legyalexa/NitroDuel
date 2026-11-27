export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private boostNoiseGain: GainNode | null = null;
  private boostFilter: BiquadFilterNode | null = null;
  private muted = false;
  private started = false;

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.03);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  unlock(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.42;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Continuous subtle engine hum
      const engOsc = ctx.createOscillator();
      engOsc.type = 'sawtooth';
      engOsc.frequency.value = 55;

      const engFilter = ctx.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = 220;

      const engGain = ctx.createGain();
      engGain.gain.value = 0.0;

      engOsc.connect(engFilter);
      engFilter.connect(engGain);
      engGain.connect(master);
      engOsc.start();

      this.engineOsc = engOsc;
      this.engineFilter = engFilter;
      this.engineGain = engGain;

      // Continuous filtered noise for boost whoosh
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        output[i] = Math.random() * 2 - 1;
      }
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuffer;
      noiseSrc.loop = true;

      const boostFilter = ctx.createBiquadFilter();
      boostFilter.type = 'bandpass';
      boostFilter.frequency.value = 520;
      boostFilter.Q.value = 0.9;

      const boostGain = ctx.createGain();
      boostGain.gain.value = 0;

      noiseSrc.connect(boostFilter);
      boostFilter.connect(boostGain);
      boostGain.connect(master);
      noiseSrc.start();

      this.boostFilter = boostFilter;
      this.boostNoiseGain = boostGain;
      this.started = true;
    } catch {
      // Audio unavailable
    }
  }

  updateContinuous(speed: number, isBoosting: boolean, activeMatch: boolean): void {
    if (!this.ctx || !this.engineOsc || !this.engineGain || !this.engineFilter || !this.boostNoiseGain || !this.boostFilter) {
      return;
    }
    const t = this.ctx.currentTime;
    if (!activeMatch) {
      this.engineGain.gain.setTargetAtTime(0, t, 0.08);
      this.boostNoiseGain.gain.setTargetAtTime(0, t, 0.06);
      return;
    }

    const normSpeed = Math.min(1, speed / 48);
    const freq = 52 + normSpeed * 95 + (isBoosting ? 24 : 0);
    this.engineOsc.frequency.setTargetAtTime(freq, t, 0.05);
    this.engineFilter.frequency.setTargetAtTime(190 + normSpeed * 380, t, 0.05);
    this.engineGain.gain.setTargetAtTime(0.035 + normSpeed * 0.06, t, 0.06);

    this.boostFilter.frequency.setTargetAtTime(isBoosting ? 740 : 420, t, 0.04);
    this.boostNoiseGain.gain.setTargetAtTime(isBoosting ? 0.22 : 0, t, 0.04);
  }

  playJump(isDodge = false): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isDodge ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isDodge ? 220 : 155, t);
    osc.frequency.exponentialRampToValueAtTime(isDodge ? 520 : 310, t + 0.14);

    gain.gain.setValueAtTime(0.22, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.17);
  }

  playBallHit(intensity = 0.6): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const clamped = Math.max(0.15, Math.min(1, intensity));

    // Low punch thump
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145 + clamped * 55, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.15);

    gain.gain.setValueAtTime(0.38 * clamped, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.17);
  }

  playBoostPickup(isBig: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const notes = isBig ? [440, 554.37, 659.25] : [523.25, 659.25];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const start = t + idx * 0.04;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(isBig ? 0.16 : 0.11, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.19);
    });
  }

  playCountdownTick(finalGo = false): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(finalGo ? 880 : 440, t);
    gain.gain.setValueAtTime(finalGo ? 0.28 : 0.18, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + (finalGo ? 0.28 : 0.14));
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + (finalGo ? 0.3 : 0.15));
  }

  playGoalHorn(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    // Stadium brass horn chord
    const freqs = [130.81, 164.81, 196.0, 261.63];
    freqs.forEach((f) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, t);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1100, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.12, t + 0.06);
      gain.gain.setValueAtTime(0.12, t + 0.65);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 1.25);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 1.3);
    });
  }

  playWhistle(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(2750, t);
    lfo.frequency.setValueAtTime(34, t);
    lfoGain.gain.setValueAtTime(110, t);

    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.18, t + 0.03);
    gain.gain.setValueAtTime(0.18, t + 0.35);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.65);

    osc.connect(gain);
    gain.connect(this.masterGain);
    lfo.start(t);
    osc.start(t);
    lfo.stop(t + 0.66);
    osc.stop(t + 0.66);
  }

  dispose(): void {
    try {
      this.engineOsc?.stop();
      this.ctx?.close();
    } catch {
      // Ignore
    }
    this.ctx = null;
    this.started = false;
  }
}
