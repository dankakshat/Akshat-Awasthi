/**
 * Procedural Web Audio API sound engine (zero external audio files):
 * - Sub-zero harmonic drone + filtered wind texture tied to wind-gust envelope & scroll speed
 * - Algorithmic stereo ConvolverNode reverb transitioning from "open alpine" to "dark stone chamber"
 * - HRTF spatialized PannerNode ice-slab chimes & subtle ice creak/crackle transients
 * - Muted by default; respects Sound toggle and cleanly closes AudioContext on dispose.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private filterNode: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private dryGain: GainNode | null = null;
  private wetAlpineGain: GainNode | null = null;
  private wetChamberGain: GainNode | null = null;
  private chamberConvolver: ConvolverNode | null = null;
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
      this.masterGain.gain.setTargetAtTime(this.enabled ? 0.24 : 0.0001, now, 0.35);
    }

    if (this.enabled) {
      this.playChime(587.33, 0.08, 0);
    }
    return this.enabled;
  }

  private createImpulseResponse(durationSec: number, decay: number): AudioBuffer {
    const ctx = this.ctx!;
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const t = i / length;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay);
      }
    }
    return buffer;
  }

  private initContext(): void {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.0001;
    this.masterGain.connect(this.ctx.destination);

    this.filterNode = this.ctx.createBiquadFilter();
    this.filterNode.type = 'lowpass';
    this.filterNode.frequency.value = 420;
    this.filterNode.Q.value = 1.2;

    // Dual algorithmic reverbs: open alpine (crisp short decay) vs stone chamber (deep long tail)
    const alpineConvolver = this.ctx.createConvolver();
    alpineConvolver.buffer = this.createImpulseResponse(1.1, 3.8);
    this.chamberConvolver = this.ctx.createConvolver();
    this.chamberConvolver.buffer = this.createImpulseResponse(3.4, 2.0);

    this.dryGain = this.ctx.createGain();
    this.dryGain.gain.value = 0.72;
    this.wetAlpineGain = this.ctx.createGain();
    this.wetAlpineGain.gain.value = 0.28;
    this.wetChamberGain = this.ctx.createGain();
    this.wetChamberGain.gain.value = 0.02;

    this.filterNode.connect(this.dryGain);
    this.filterNode.connect(alpineConvolver);
    this.filterNode.connect(this.chamberConvolver);
    alpineConvolver.connect(this.wetAlpineGain);
    this.chamberConvolver.connect(this.wetChamberGain);

    this.dryGain.connect(this.masterGain);
    this.wetAlpineGain.connect(this.masterGain);
    this.wetChamberGain.connect(this.masterGain);

    // Sub-zero harmonic drone (D2 + A2 + detuned E3)
    const freqs = [73.42, 110.0, 164.81, 165.5];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.filterNode) return;
      const osc = this.ctx.createOscillator();
      const oscGain = this.ctx.createGain();
      osc.type = idx === 0 ? 'sine' : 'triangle';
      osc.frequency.value = f;
      oscGain.gain.value = idx === 0 ? 0.25 : 0.08;
      osc.connect(oscGain);
      oscGain.connect(this.filterNode);
      osc.start();
    });

    // Wind noise texture driven by real-time wind gust envelope
    const bufferSize = this.ctx.sampleRate * 3;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < bufferSize; i++) {
      // Soft pink-ish filtered noise for realistic alpine wind howl
      const white = Math.random() * 2 - 1;
      last = (last + 0.06 * white) / 1.06;
      data[i] = last * 1.4;
    }

    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = noiseBuffer;
    noiseSrc.loop = true;

    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 460;
    this.windFilter.Q.value = 2.6;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.09;

    noiseSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.filterNode);
    noiseSrc.start();
  }

  public setMotionModulation(scrollSpeed: number, depthProgress: number, windGust = 0.5): void {
    if (!this.ctx || !this.filterNode || !this.enabled) return;
    const now = this.ctx.currentTime;
    const chamberMix = Math.max(0, Math.min(1, (depthProgress - 0.72) / 0.22));

    const targetFreq =
      320 + depthProgress * 220 + windGust * 260 + Math.min(Math.abs(scrollSpeed) * 900, 950);
    this.filterNode.frequency.setTargetAtTime(targetFreq, now, 0.14);

    if (this.windFilter && this.windGain) {
      const windCutoff = 280 + windGust * 620 + Math.min(Math.abs(scrollSpeed) * 420, 480);
      const windLevel = (0.045 + windGust * 0.12 + Math.min(Math.abs(scrollSpeed) * 0.2, 0.08)) * (1 - chamberMix * 0.65);
      this.windFilter.frequency.setTargetAtTime(windCutoff, now, 0.22);
      this.windGain.gain.setTargetAtTime(windLevel, now, 0.2);
    }

    if (this.wetAlpineGain && this.wetChamberGain) {
      this.wetAlpineGain.gain.setTargetAtTime(0.28 * (1 - chamberMix), now, 0.3);
      this.wetChamberGain.gain.setTargetAtTime(0.03 + 0.48 * chamberMix, now, 0.35);
    }
  }

  /**
   * Spatialized crystal chime (panX in -1..1).
   */
  public playChime(freq = 740, gainPeak = 0.065, panX = 0): void {
    if (!this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.015, now + 0.36);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gainPeak, now + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.58);

    const outNode: AudioNode = this.chamberConvolver ? this.masterGain : this.masterGain;

    if (typeof this.ctx.createPanner === 'function') {
      const panner = this.ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.positionX.setValueAtTime(Math.max(-2, Math.min(2, panX * 1.6)), now);
      panner.positionY.setValueAtTime(0.1, now);
      panner.positionZ.setValueAtTime(-1.2, now);
      osc.connect(g);
      g.connect(panner);
      panner.connect(outNode);
    } else {
      osc.connect(g);
      g.connect(outNode);
    }

    osc.start(now);
    osc.stop(now + 0.62);
  }

  /**
   * Subtle glacial ice creak / micro-crackle transient on slab hover.
   */
  public playIceCreak(panX = 0): void {
    if (!this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;

    const len = Math.floor(this.ctx.sampleRate * 0.09);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const env = Math.pow(1 - i / len, 3.2);
      const click = i === 0 || i === Math.floor(len * 0.38) || i === Math.floor(len * 0.7) ? 0.9 : 0.12;
      ch[i] = (Math.random() * 2 - 1) * env * click;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2400 + Math.random() * 1400, now);
    bp.Q.value = 6.0;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.06, now);

    src.connect(bp);
    bp.connect(g);
    if (typeof this.ctx.createPanner === 'function') {
      const panner = this.ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.positionX.setValueAtTime(Math.max(-2, Math.min(2, panX * 1.4)), now);
      panner.positionZ.setValueAtTime(-1.4, now);
      g.connect(panner);
      panner.connect(this.masterGain);
    } else {
      g.connect(this.masterGain);
    }
    src.start(now);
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
    g.gain.linearRampToValueAtTime(0.14, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.45);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
