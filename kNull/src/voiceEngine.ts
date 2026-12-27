interface SpeechRecognitionEventLike {
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export class VoiceEngine {
  private recognition: SpeechRecognitionLike | null = null;
  private listening = false;
  private speaking = false;
  private syntheticSpeakTimer = 0;
  private onTranscriptCb: (text: string, isFinal: boolean) => void;
  private onStatusCb: (listening: boolean, info?: string) => void;

  // Optional real microphone FFT analyser + adjustable sensitivity gain
  private analyser: AnalyserNode | null = null;
  private micGainNode: GainNode | null = null;
  private micAudioCtx: AudioContext | null = null;
  private micData: Uint8Array<ArrayBuffer> | null = null;
  private micStream: MediaStream | null = null;
  private micSensitivity = 1.0;

  constructor(
    onTranscript: (text: string, isFinal: boolean) => void,
    onStatus: (listening: boolean, info?: string) => void
  ) {
    this.onTranscriptCb = onTranscript;
    this.onStatusCb = onStatus;
  }

  public setMicSensitivity(value: number): number {
    const clamped = Math.max(0.1, Math.min(3.0, Math.round(value * 10) / 10));
    this.micSensitivity = clamped;
    if (this.micGainNode && this.micAudioCtx) {
      this.micGainNode.gain.setTargetAtTime(clamped, this.micAudioCtx.currentTime, 0.04);
    }
    return this.micSensitivity;
  }

  public getMicSensitivity(): number {
    return this.micSensitivity;
  }

  public getWakeThreshold(): number {
    return Math.max(0.05, Math.min(0.85, 0.28 / this.micSensitivity));
  }

  public isSupported(): boolean {
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
  }

  public isListening(): boolean {
    return this.listening;
  }

  public isSpeaking(): boolean {
    return this.speaking || this.syntheticSpeakTimer > 0;
  }

  public async toggleListening(): Promise<boolean> {
    if (this.listening) {
      this.stopListening();
      return false;
    }
    return this.startListening();
  }

  public async startListening(): Promise<boolean> {
    if (this.listening) return true;

    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!Ctor) {
      // Simulate listening mode gracefully when SpeechRecognition is unavailable
      this.listening = true;
      this.onStatusCb(true, `Simulated mic active (${this.micSensitivity.toFixed(1)}x gain) — type or tap chips`);
      return true;
    }

    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';

      rec.onresult = (event) => {
        const lastIdx = event.results.length - 1;
        if (lastIdx < 0) return;
        const result = event.results[lastIdx];
        const transcript = result[0]?.transcript?.trim() ?? '';
        if (transcript) {
          this.onTranscriptCb(transcript, result.isFinal);
        }
      };

      rec.onerror = (ev) => {
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          this.listening = false;
          this.onStatusCb(false, 'Microphone permission denied — use command bar');
        }
      };

      rec.onend = () => {
        if (this.listening) {
          try {
            rec.start();
          } catch {
            this.listening = false;
            this.onStatusCb(false);
          }
        }
      };

      rec.start();
      this.recognition = rec;
      this.listening = true;
      this.onStatusCb(
        true,
        `Listening for "Knull wake up" (Gain ${this.micSensitivity.toFixed(1)}x)...`
      );

      // Try attaching optional mic analyser for real audio-reactive waveform
      void this.tryAttachMicAnalyser();
      return true;
    } catch {
      this.listening = false;
      this.onStatusCb(false, 'Microphone unavailable — use command bar');
      return false;
    }
  }

  private async tryAttachMicAnalyser(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia || this.analyser) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.micStream = stream;
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const gainNode = ctx.createGain();
      gainNode.gain.setValueAtTime(this.micSensitivity, ctx.currentTime);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(gainNode);
      gainNode.connect(analyser);
      this.micAudioCtx = ctx;
      this.micGainNode = gainNode;
      this.analyser = analyser;
      this.micData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    } catch {
      // Optional; fallback synthetic envelope will still animate waveform smoothly
    }
  }

  public stopListening(): void {
    this.listening = false;
    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.stop();
      } catch {
        // Ignore stop errors
      }
      this.recognition = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
      this.analyser = null;
      this.micGainNode = null;
      if (this.micAudioCtx) {
        void this.micAudioCtx.close().catch(() => {});
        this.micAudioCtx = null;
      }
      this.micData = null;
    }
    this.onStatusCb(false);
  }

  public speak(
    text: string,
    muted: boolean,
    personality: 'protocol' | 'overclocked' | 'analytical' = 'protocol'
  ): void {
    // Always trigger synthetic visual speech envelope so waveform reacts smoothly
    const estSeconds = Math.max(1.8, Math.min(6.5, text.length * 0.055));
    this.syntheticSpeakTimer = estSeconds;

    if (muted || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      if (personality === 'overclocked') {
        utter.rate = 1.15;
        utter.pitch = 1.06;
      } else if (personality === 'analytical') {
        utter.rate = 0.96;
        utter.pitch = 0.84;
      } else {
        utter.rate = 1.03;
        utter.pitch = 0.92;
      }
      utter.volume = 0.9;
      utter.onstart = () => {
        this.speaking = true;
      };
      utter.onend = () => {
        this.speaking = false;
      };
      utter.onerror = () => {
        this.speaking = false;
      };
      window.speechSynthesis.speak(utter);
    } catch {
      this.speaking = false;
    }
  }

  public getVoiceAmplitude(dt: number, elapsed: number): number {
    if (this.syntheticSpeakTimer > 0) {
      this.syntheticSpeakTimer = Math.max(0, this.syntheticSpeakTimer - dt);
    }

    const sens = this.micSensitivity;
    const sensScale = 0.25 + sens * 0.65;

    // Real mic amplitude when active (gainNode already amplifies signal, threshold gates noise floor)
    if (this.listening && this.analyser && this.micData) {
      this.analyser.getByteTimeDomainData(this.micData);
      let sum = 0;
      for (let i = 0; i < this.micData.length; i++) {
        const v = (this.micData[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / this.micData.length);
      const threshold = this.getWakeThreshold() * 0.14;
      const gatedRms = Math.max(0, rms - threshold);
      const liveLevel = gatedRms * 5.2 + (this.isSpeaking() ? 0.42 * sensScale : 0.14 * sensScale);
      return Math.min(1.85, liveLevel);
    }

    if (this.isSpeaking()) {
      // Natural cadence envelope scaled by mic sensitivity
      const env =
        (0.46 +
          Math.sin(elapsed * 14.0) * 0.24 +
          Math.sin(elapsed * 23.5) * 0.14 +
          Math.cos(elapsed * 7.2) * 0.1) *
        sensScale;
      return Math.max(0.08, Math.min(1.85, env));
    }

    if (this.listening) {
      const listenPulse =
        (0.28 + Math.sin(elapsed * 4.8) * 0.12 + Math.sin(elapsed * 11.4) * 0.06) * sensScale;
      return Math.max(0.05, Math.min(1.65, listenPulse));
    }

    // Subtle ambient mic-sensitivity preview ripple when sensitivity > 1.0
    if (sens > 1.05) {
      const preview = (sens - 1.0) * 0.14 * (0.65 + 0.35 * Math.sin(elapsed * 5.5));
      return Math.min(0.42, preview);
    }

    return 0;
  }

  public dispose(): void {
    this.stopListening();
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }
}
