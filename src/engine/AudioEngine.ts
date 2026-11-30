/**
 * Procedural Web Audio API sound engine:
 * Sub-zero ambient harmonic pad + filtered wind texture + crystalline hover/dive SFX.
 * Zero external audio assets required; respects user-gesture autoplay rules.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private filterNode: BiquadFilterNode | null = null;
  private enabled = false;

  public isEnabled(): boolean {
    return this.enabled;
  }

  public toggle(): boolean {
    if (!this.ctx) {
      this.initContext();
    }

    this.enabled = !this.enabled;
    if (this.ctx && this.masterGain) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.enabled ? 0.22 : 0.0001, now, 0.35);
    }

    if (this.enabled) {
      this.playChime(587.33, 0.09);
    }
    return this.enabled;
  }

  private initContext(): void {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.0001;

    this.filterNode = this.ctx.createBiquadFilter();
    this.filterNode.type = 'lowpass';
    this.filterNode.frequency.value = 420;
    this.filterNode.Q.value = 1.4;

    this.filterNode.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);

    // Warm sub-zero harmonic drone (D2 + A2 + E3 detuned pair)
    const freqs = [73.42, 110.0, 164.81, 165.6];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.filterNode) return;
      const osc = this.ctx.createOscillator();
      const oscGain = this.ctx.createGain();
      osc.type = idx === 0 ? 'sine' : 'triangle';
      osc.frequency.value = f;
      oscGain.gain.value = idx === 0 ? 0.28 : 0.1;
      osc.connect(oscGain);
      oscGain.connect(this.filterNode);
      osc.start();
    });

    // Subtle filtered glacial wind noise
    const bufferSize = this.ctx.sampleRate * 2;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.25;
    }

    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = noiseBuffer;
    noiseSrc.loop = true;

    const windFilter = this.ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 520;
    windFilter.Q.value = 2.8;

    const windGain = this.ctx.createGain();
    windGain.gain.value = 0.08;

    noiseSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(this.filterNode);
    noiseSrc.start();
  }

  public setMotionModulation(scrollSpeed: number, depthProgress: number): void {
    if (!this.ctx || !this.filterNode || !this.enabled) return;
    const targetFreq = 320 + depthProgress * 280 + Math.min(Math.abs(scrollSpeed) * 900, 900);
    this.filterNode.frequency.setTargetAtTime(targetFreq, this.ctx.currentTime, 0.12);
  }

  public playChime(freq = 740, gainPeak = 0.07): void {
    if (!this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.02, now + 0.35);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gainPeak, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.6);
  }

  public playDive(entering: boolean): void {
    if (!this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(entering ? 140 : 320, now);
    osc.frequency.exponentialRampToValueAtTime(entering ? 360 : 120, now + 0.38);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.16, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.45);
  }
}
