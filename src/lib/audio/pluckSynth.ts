import { withBase } from "../paths";

export type SynthMode = "uninitialized" | "worklet" | "fallback";

export interface SynthStatus {
  isUnlocked: boolean;
  needsResume: boolean;
  mode: SynthMode;
}

/**
 * Pure helper exported for unit-testing fractional-delay tuning accuracy & decay math.
 */
export function computeKarplusParams(freqHz: number, sampleRate: number) {
  const f = Math.max(60, Math.min(4200, freqHz));
  const totalDelay = Math.max(4, sampleRate / f - 0.5);
  let intDelay = Math.floor(totalDelay - 0.5);
  let mu = totalDelay - intDelay;
  if (mu < 0.5) {
    intDelay -= 1;
    mu += 1;
  }
  const allpassCoeff = (1 - mu) / (1 + mu);
  const clamped = Math.max(174.6, Math.min(1568.0, f));
  const t = Math.log2(clamped / 174.6) / Math.log2(1568.0 / 174.6);
  const targetT60 = 2.0 - 0.9 * t;
  const alpha = Math.min(0.9985, Math.pow(10, -3 / (f * targetT60)));
  return { totalDelay, intDelay, mu, allpassCoeff, targetT60, alpha };
}

function buildProceduralImpulse(
  ctx: AudioContext,
  durationSec = 0.9
): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, 2.8);
      data[i] = (Math.random() * 2 - 1) * env;
    }
  }
  return buffer;
}

export class PluckSynth {
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private masterGain: GainNode | null = null;
  private mode: SynthMode = "uninitialized";
  private muted = false;
  private initPromise: Promise<void> | null = null;
  private statusListeners = new Set<(status: SynthStatus) => void>();

  onStatusChange(listener: (status: SynthStatus) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.getStatus());
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  getStatus(): SynthStatus {
    const state = this.ctx?.state;
    return {
      isUnlocked: state === "running",
      needsResume: state !== undefined && state !== "running",
      mode: this.mode,
    };
  }

  private emitStatus(): void {
    const s = this.getStatus();
    for (const l of this.statusListeners) l(s);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : 0.75,
        this.ctx.currentTime,
        0.015
      );
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  async unlock(): Promise<void> {
    if (this.initPromise) {
      await this.initPromise;
      if (this.ctx && this.ctx.state !== "running") {
        await this.ctx.resume().catch(() => {});
        this.emitStatus();
      }
      return;
    }

    this.initPromise = this.setupContext();
    await this.initPromise;
  }

  private async setupContext(): Promise<void> {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx({ latencyHint: "interactive" });
    this.ctx = ctx;

    ctx.addEventListener("statechange", () => {
      this.emitStatus();
    });

    const masterGain = ctx.createGain();
    masterGain.gain.value = this.muted ? 0 : 0.75;
    this.masterGain = masterGain;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 12;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.14;

    const dryGain = ctx.createGain();
    dryGain.gain.value = 0.85;
    const wetGain = ctx.createGain();
    wetGain.gain.value = 0.15;

    const convolver = ctx.createConvolver();
    convolver.buffer = buildProceduralImpulse(ctx, 0.9);

    masterGain.connect(dryGain);
    masterGain.connect(convolver);
    convolver.connect(wetGain);
    dryGain.connect(compressor);
    wetGain.connect(compressor);
    compressor.connect(ctx.destination);

    if (ctx.state !== "running") {
      await ctx.resume().catch(() => {});
    }

    if (ctx.audioWorklet) {
      try {
        await ctx.audioWorklet.addModule(withBase("worklets/pluck-processor.js"));
        const node = new AudioWorkletNode(ctx, "karplus-strong-pluck", {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        node.connect(masterGain);
        this.workletNode = node;
        this.mode = "worklet";
      } catch {
        this.mode = "fallback";
      }
    } else {
      this.mode = "fallback";
    }

    this.emitStatus();
  }

  async resumeIfNeeded(): Promise<void> {
    if (!this.ctx) return;
    if (this.ctx.state !== "running") {
      await this.ctx.resume().catch(() => {});
      this.emitStatus();
    }
  }

  triggerPluck(freqHz: number, gain: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    if (this.ctx.state !== "running") {
      void this.ctx.resume().catch(() => {});
      return;
    }

    const safeGain = Math.max(0.08, Math.min(1.0, gain));
    const now = this.ctx.currentTime;
    const nyquistSafe = this.ctx.sampleRate * 0.45;

    if (this.mode === "worklet" && this.workletNode) {
      this.workletNode.port.postMessage({
        type: "pluck",
        freq: freqHz,
        gain: safeGain,
      });
      // Subtle warm harmonic triangle body layer (-12 dB under KS pluck)
      this.playBodyLayer(freqHz, safeGain * 0.24, now, nyquistSafe);
    } else {
      // Pure Web Audio fallback pluck
      this.playFallbackPluck(freqHz, safeGain, now, nyquistSafe);
    }
  }

  private playBodyLayer(
    freqHz: number,
    peakGain: number,
    now: number,
    nyquistSafe: number
  ): void {
    const ctx = this.ctx!;
    const master = this.masterGain!;

    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freqHz, now);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 0.8;
    filter.frequency.setValueAtTime(Math.min(4.5 * freqHz, nyquistSafe), now);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(80, Math.min(1.2 * freqHz, nyquistSafe)),
      now + 0.18
    );

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(Math.max(0.001, peakGain), now + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);

    osc.connect(filter);
    filter.connect(env);
    env.connect(master);

    osc.onended = () => {
      osc.disconnect();
      filter.disconnect();
      env.disconnect();
    };
    osc.start(now);
    osc.stop(now + 0.44);
  }

  private playFallbackPluck(
    freqHz: number,
    gain: number,
    now: number,
    nyquistSafe: number
  ): void {
    const ctx = this.ctx!;
    const master = this.masterGain!;

    const osc1 = ctx.createOscillator();
    osc1.type = "triangle";
    osc1.frequency.setValueAtTime(freqHz, now);

    const osc2 = ctx.createOscillator();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(Math.min(freqHz * 2, nyquistSafe), now);

    const overtoneGain = ctx.createGain();
    overtoneGain.gain.value = 0.22;

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(Math.min(freqHz * 6, nyquistSafe), now);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(120, Math.min(freqHz * 1.4, nyquistSafe)),
      now + 0.26
    );

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(gain * 0.45, now + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 1.15);

    osc1.connect(filter);
    osc2.connect(overtoneGain);
    overtoneGain.connect(filter);
    filter.connect(env);
    env.connect(master);

    osc1.onended = () => {
      osc1.disconnect();
      osc2.disconnect();
      overtoneGain.disconnect();
      filter.disconnect();
      env.disconnect();
    };
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 1.2);
    osc2.stop(now + 1.2);
  }

  dispose(): void {
    this.statusListeners.clear();
    if (this.workletNode) {
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.initPromise = null;
    this.mode = "uninitialized";
  }
}
