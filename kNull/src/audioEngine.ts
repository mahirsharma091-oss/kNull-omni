import { createAudio, type AudioManager } from '@pillowfort/web-kit/audio';
import type { CoreState } from './types';

interface CoreHumNodes {
  oscSub: OscillatorNode;
  oscHarm: OscillatorNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  filter: BiquadFilterNode;
  masterGain: GainNode;
}

const VOLUME_STEPS = [1.0, 0.65, 0.35] as const;

export class AudioEngine {
  private audio: AudioManager;
  private loaded = false;
  private bgmStarted = false;
  private humNodes: CoreHumNodes | null = null;
  private volumeIndex = 0;

  constructor() {
    this.audio = createAudio({
      bgmVolume: 0.34,
      sfxVolume: 0.68,
      muteStorageKey: 'knull_spatial_core_muted',
      defaultSfxMinGapMs: 40,
    });
  }

  public async initAndUnlock(): Promise<void> {
    await this.audio.unlock();
    if (!this.loaded) {
      this.loaded = true;
      await this.audio.load({
        bgm: 'assets/audio/ambient_core.mp3',
      });
    }
    if (!this.bgmStarted) {
      this.bgmStarted = true;
      this.audio.playBgm('bgm', { loop: true, volume: 0.28, fadeMs: 1200 });
    }
    this.startCoreHum();
    this.applyVolumeLevel();
  }

  private startCoreHum(): void {
    if (this.humNodes) return;
    const ctx = this.audio.context;
    const bgmBus = this.audio.bgmGain;
    if (!ctx || !bgmBus) return;

    try {
      const now = ctx.currentTime;

      // Low-frequency sci-fi spatial core sub-drone (55 Hz + detuned 110.35 Hz harmonic)
      const oscSub = ctx.createOscillator();
      oscSub.type = 'sine';
      oscSub.frequency.setValueAtTime(55.0, now);

      const oscHarm = ctx.createOscillator();
      oscHarm.type = 'triangle';
      oscHarm.frequency.setValueAtTime(110.35, now);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(165, now);
      filter.Q.setValueAtTime(2.2, now);

      // Slow breathing LFO modulating the lowpass cutoff for organic reactor hum
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(0.18, now);

      const lfoGain = ctx.createGain();
      lfoGain.gain.setValueAtTime(28, now);

      const harmMix = ctx.createGain();
      harmMix.gain.setValueAtTime(0.28, now);

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(0.0001, now);
      masterGain.gain.exponentialRampToValueAtTime(0.22, now + 1.4);

      oscSub.connect(filter);
      oscHarm.connect(harmMix);
      harmMix.connect(filter);

      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);

      filter.connect(masterGain);
      masterGain.connect(bgmBus);

      oscSub.start(now);
      oscHarm.start(now);
      lfo.start(now);

      this.humNodes = { oscSub, oscHarm, lfo, lfoGain, filter, masterGain };
    } catch {
      this.humNodes = null;
    }
  }

  public isHumActive(): boolean {
    return this.humNodes !== null && !this.audio.isMuted();
  }

  public setCoreMood(state: CoreState): void {
    const ctx = this.audio.context;
    if (!ctx || !this.humNodes || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const { oscSub, oscHarm, filter, masterGain } = this.humNodes;

    if (state === 'reasoning') {
      // Deeper, slightly higher harmonic tension during violet calculation
      oscSub.frequency.setTargetAtTime(61.74, now, 0.35);
      oscHarm.frequency.setTargetAtTime(123.9, now, 0.35);
      filter.frequency.setTargetAtTime(240, now, 0.3);
      masterGain.gain.setTargetAtTime(0.27, now, 0.3);
    } else if (state === 'listening') {
      oscSub.frequency.setTargetAtTime(58.27, now, 0.25);
      oscHarm.frequency.setTargetAtTime(116.8, now, 0.25);
      filter.frequency.setTargetAtTime(205, now, 0.25);
      masterGain.gain.setTargetAtTime(0.24, now, 0.25);
    } else if (state === 'approval') {
      oscSub.frequency.setTargetAtTime(51.91, now, 0.3);
      oscHarm.frequency.setTargetAtTime(104.2, now, 0.3);
      filter.frequency.setTargetAtTime(190, now, 0.25);
      masterGain.gain.setTargetAtTime(0.25, now, 0.25);
    } else if (state === 'complete') {
      oscSub.frequency.setTargetAtTime(65.41, now, 0.3);
      oscHarm.frequency.setTargetAtTime(130.81, now, 0.3);
      filter.frequency.setTargetAtTime(215, now, 0.3);
      masterGain.gain.setTargetAtTime(0.23, now, 0.3);
    } else {
      oscSub.frequency.setTargetAtTime(55.0, now, 0.45);
      oscHarm.frequency.setTargetAtTime(110.35, now, 0.45);
      filter.frequency.setTargetAtTime(165, now, 0.45);
      masterGain.gain.setTargetAtTime(0.21, now, 0.45);
    }
  }

  public getVolumeLevel(): number {
    return VOLUME_STEPS[this.volumeIndex];
  }

  public cycleVolume(): number {
    this.volumeIndex = (this.volumeIndex + 1) % VOLUME_STEPS.length;
    if (this.audio.isMuted()) {
      this.audio.setMuted(false);
    }
    this.applyVolumeLevel();
    return this.getVolumeLevel();
  }

  private applyVolumeLevel(): void {
    const level = this.getVolumeLevel();
    this.audio.setBgmVolume(0.34 * level);
    this.audio.setSfxVolume(0.68 * level);
  }

  public isMuted(): boolean {
    return this.audio.isMuted();
  }

  public toggleMute(): boolean {
    return this.audio.toggleMute();
  }

  public suspend(): void {
    const ctx = this.audio.context;
    if (ctx && ctx.state === 'running') {
      void ctx.suspend();
    }
  }

  public resume(): void {
    const ctx = this.audio.context;
    if (ctx && ctx.state === 'suspended' && !this.audio.isMuted()) {
      void ctx.resume();
    }
  }

  public dispose(): void {
    if (this.humNodes) {
      try {
        this.humNodes.oscSub.stop();
        this.humNodes.oscHarm.stop();
        this.humNodes.lfo.stop();
      } catch {
        // Ignore already stopped oscillators
      }
      this.humNodes = null;
    }
    this.audio.dispose();
  }

  private getBus(): { ctx: AudioContext; out: GainNode } | null {
    if (this.audio.isMuted()) return null;
    const ctx = this.audio.context;
    const out = this.audio.sfxGain;
    if (!ctx || !out || ctx.state !== 'running') return null;
    return { ctx, out };
  }

  public playWakeChime(): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;

    // Subtle sub-lock thump
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(98, now);
    sub.frequency.exponentialRampToValueAtTime(55, now + 0.22);
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.exponentialRampToValueAtTime(0.16, now + 0.02);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    sub.connect(subGain);
    subGain.connect(out);
    sub.start(now);
    sub.stop(now + 0.3);

    const notes = [392.0, 523.25, 659.25, 783.99]; // G4 C5 E5 G5
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.065);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.065);
      gain.gain.exponentialRampToValueAtTime(0.14 / (idx * 0.3 + 1), now + idx * 0.065 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.065 + 0.65);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now + idx * 0.065);
      osc.stop(now + idx * 0.065 + 0.68);
    });
  }

  public playVoiceReaction(): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(480, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.09);
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(760, now);
    filter.Q.setValueAtTime(2.0, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playPanelToggle(opening = true): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const startFreq = opening ? 320 : 620;
    const endFreq = opening ? 680 : 290;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.09);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1400, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.075, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  public playAnswerChime(): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;
    const freqs = [587.33, 880.0]; // D5 -> A5 crystalline fifth
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.075);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.075);
      gain.gain.exponentialRampToValueAtTime(0.095, now + idx * 0.075 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.075 + 0.34);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now + idx * 0.075);
      osc.stop(now + idx * 0.075 + 0.36);
    });
  }

  public playVaultSave(): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;
    const freqs = [440, 659.25, 880];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + idx * 0.045);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.045);
      gain.gain.exponentialRampToValueAtTime(0.085, now + idx * 0.045 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.045 + 0.22);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now + idx * 0.045);
      osc.stop(now + idx * 0.045 + 0.24);
    });
  }

  public playListenPing(): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(540, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.14);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  public playReasoningPulse(): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190 + Math.random() * 65, now);
    osc.frequency.exponentialRampToValueAtTime(280 + Math.random() * 50, now + 0.12);
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(620, now);
    filter.Q.setValueAtTime(2.5, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.075, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playApprovalAlert(): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;
    const freqs = [440, 587.33];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + i * 0.14);
      gain.gain.setValueAtTime(0.0001, now + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.13, now + i * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.14 + 0.26);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.28);
    });
  }

  public playCompleteChime(): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.045);
      gain.gain.setValueAtTime(0.0001, now + i * 0.045);
      gain.gain.exponentialRampToValueAtTime(0.11, now + i * 0.045 + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.045 + 0.72);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now + i * 0.045);
      osc.stop(now + i * 0.045 + 0.75);
    });
  }

  public playBlueprintSweep(): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(1180, now + 0.28);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.09, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.36);
  }

  public playClick(): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(480, now + 0.045);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.07, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  /**
   * Subtle, warm dual-tone confirmation chime when Knull finishes processing a voice prompt.
   * Distinct from wake chime (4-note G major), approval alert (A4->D5), and complete chord.
   */
  public playVoiceProcessedChime(): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2200, now);
    filter.connect(out);

    // Gentle E5 -> B5 soft confirmation interval
    const notes = [
      { freq: 659.25, delay: 0, dur: 0.22, peak: 0.075 },
      { freq: 987.77, delay: 0.07, dur: 0.3, peak: 0.065 },
    ];
    notes.forEach((n) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.delay);
      gain.gain.setValueAtTime(0.0001, now + n.delay);
      gain.gain.exponentialRampToValueAtTime(n.peak, now + n.delay + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.delay + n.dur);
      osc.connect(gain);
      gain.connect(filter);
      osc.start(now + n.delay);
      osc.stop(now + n.delay + n.dur + 0.02);
    });
  }

  /**
   * Crystalline ascending harmonic triad when a live AI / API query succeeds.
   * Distinct from wake, voice-processed, and error chimes.
   */
  public playApiSuccessChime(): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;

    // F#5 -> A5 -> C#6 subtle bright shimmer
    const triad = [739.99, 880.0, 1108.73];
    triad.forEach((freq, idx) => {
      const start = now + idx * 0.055;
      const osc = ctx.createOscillator();
      const overtone = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      overtone.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      overtone.frequency.setValueAtTime(freq * 2, start);

      const overtoneGain = ctx.createGain();
      overtoneGain.gain.setValueAtTime(0.16, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.072 / (idx * 0.15 + 1), start + 0.016);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);

      osc.connect(gain);
      overtone.connect(overtoneGain);
      overtoneGain.connect(gain);
      gain.connect(out);

      osc.start(start);
      overtone.start(start);
      osc.stop(start + 0.36);
      overtone.stop(start + 0.36);
    });
  }

  /**
   * Subtle low-pitched double-tap error tone (distinct from confirmation chimes).
   */
  public playErrorChime(): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;
    const notes = [277.18, 220.0]; // C#4 -> A3 muted descent
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.095;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.08, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
      osc.connect(gain);
      gain.connect(out);
      osc.start(start);
      osc.stop(start + 0.18);
    });
  }
}

