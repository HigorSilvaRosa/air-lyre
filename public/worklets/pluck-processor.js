/**
 * Fractional-Delay Karplus-Strong Polyphonic Synthesizer (AudioWorkletProcessor)
 *
 * - Compensates for the 2-point averaging filter's +0.5 sample phase delay:
 *     D = sampleRate / freq - 0.5
 * - Uses a 1st-order allpass fractional delay inside the feedback loop so tuning
 *   error stays <= ±2 cents from F3 (174.6 Hz) up to G6 (1568 Hz).
 * - Computes frequency-compensated damping alpha(f) from target T60 ring-out time.
 */

const MAX_VOICES = 16;
const MIN_FREQ_HZ = 60;
const MAX_FREQ_HZ = 4200;
const IDLE_THRESHOLD = 0.00025; // ~ -72 dB

function computeTargetT60(freqHz) {
  const f = Math.max(174.6, Math.min(1568.0, freqHz));
  const t = Math.log2(f / 174.6) / Math.log2(1568.0 / 174.6);
  // Tapering smoothly from ~2.0 s (F3) down to ~1.1 s (G6)
  return 2.0 - 0.9 * t;
}

class PluckVoice {
  constructor(maxDelaySamples) {
    this.buffer = new Float32Array(maxDelaySamples);
    this.writeIndex = 0;
    this.intDelay = 100;
    this.allpassCoeff = 0;
    this.allpassX1 = 0;
    this.allpassY1 = 0;
    this.avgPrev = 0;
    this.alpha = 0.996;
    this.active = false;
    this.age = 0;
    this.energyCheckCounter = 0;
    this.energyAccum = 0;
  }

  trigger(freqHz, gain, sampleRate) {
    const f = Math.max(MIN_FREQ_HZ, Math.min(MAX_FREQ_HZ, freqHz));
    // Exact delay compensating for the +0.5 sample delay of 0.5*(x[n] + x[n-1])
    const totalDelay = Math.max(4, sampleRate / f - 0.5);

    // Split D into integer N and fractional mu in [0.5, 1.5) for well-behaved 1st-order allpass
    let intDelay = Math.floor(totalDelay - 0.5);
    let mu = totalDelay - intDelay;
    if (mu < 0.5) {
      intDelay -= 1;
      mu += 1;
    }

    const maxSafe = this.buffer.length - 4;
    if (intDelay > maxSafe) {
      intDelay = maxSafe;
      mu = 1.0;
    }
    this.intDelay = Math.max(2, intDelay);
    this.allpassCoeff = (1 - mu) / (1 + mu);
    this.allpassX1 = 0;
    this.allpassY1 = 0;
    this.avgPrev = 0;

    // Frequency-compensated loop gain alpha(f)
    const t60 = computeTargetT60(f);
    this.alpha = Math.min(0.9985, Math.pow(10, -3 / (f * t60)));

    // Reset ring buffer & inject low-pass filtered noise burst
    this.buffer.fill(0);
    this.writeIndex = 0;
    const exciteLen = Math.min(this.buffer.length - 1, Math.round(sampleRate / f));
    const lpCoeff = 0.35 + 0.45 * Math.min(1, gain);
    let lpState = 0;
    let prevWhite = 0;
    const pickOffset = Math.max(1, Math.floor(exciteLen * 0.22));
    const rawBurst = new Float32Array(exciteLen);

    for (let i = 0; i < exciteLen; i++) {
      const white = Math.random() * 2 - 1;
      lpState = lpState + lpCoeff * (0.5 * (white + prevWhite) - lpState);
      prevWhite = white;
      rawBurst[i] = lpState * gain;
    }

    // Remove DC bias and apply subtle harp pick-position comb shaping
    let mean = 0;
    for (let i = 0; i < exciteLen; i++) {
      mean += rawBurst[i];
    }
    mean /= Math.max(1, exciteLen);

    for (let i = 0; i < exciteLen; i++) {
      const delayed = i >= pickOffset ? rawBurst[i - pickOffset] : 0;
      const sample = (rawBurst[i] - mean - 0.32 * (delayed - mean)) * 0.72;
      this.buffer[i] = sample;
    }
    this.writeIndex = exciteLen % this.buffer.length;
    this.active = true;
    this.age = 0;
    this.energyCheckCounter = 0;
    this.energyAccum = 1;
  }

  processSample() {
    if (!this.active) return 0;

    const len = this.buffer.length;
    let readIndex = this.writeIndex - this.intDelay;
    if (readIndex < 0) readIndex += len;

    const delayed = this.buffer[readIndex];

    // Two-point averaging damping filter (+0.5 sample phase delay)
    const damped = this.alpha * 0.5 * (delayed + this.avgPrev);
    this.avgPrev = delayed;

    // 1st-order Thiran allpass fractional delay filter
    const y = this.allpassCoeff * damped + this.allpassX1 - this.allpassCoeff * this.allpassY1;
    this.allpassX1 = damped;
    this.allpassY1 = y;

    this.buffer[this.writeIndex] = y;
    this.writeIndex++;
    if (this.writeIndex >= len) this.writeIndex = 0;

    this.age++;
    this.energyAccum += Math.abs(y);
    this.energyCheckCounter++;
    if (this.energyCheckCounter >= 512) {
      if (this.energyAccum / 512 < IDLE_THRESHOLD && this.age > 2048) {
        this.active = false;
      }
      this.energyAccum = 0;
      this.energyCheckCounter = 0;
    }

    return y;
  }
}

class KarplusStrongProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    const maxDelay = Math.ceil(sampleRate / MIN_FREQ_HZ) + 16;
    this.voices = Array.from({ length: MAX_VOICES }, () => new PluckVoice(maxDelay));
    this.port.onmessage = (event) => {
      const data = event.data;
      if (data && data.type === "pluck") {
        this.triggerVoice(data.freq, data.gain);
      }
    };
  }

  triggerVoice(freqHz, gain) {
    // Prefer inactive voice; otherwise steal the oldest voice
    let target = this.voices.find((v) => !v.active);
    if (!target) {
      target = this.voices[0];
      for (let i = 1; i < this.voices.length; i++) {
        if (this.voices[i].age > target.age) {
          target = this.voices[i];
        }
      }
    }
    target.trigger(freqHz, Math.max(0.05, Math.min(1.0, gain)), sampleRate);
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const left = output[0];
    const right = output[1];

    for (let i = 0; i < left.length; i++) {
      let sum = 0;
      for (let v = 0; v < this.voices.length; v++) {
        if (this.voices[v].active) {
          sum += this.voices[v].processSample();
        }
      }
      const out = sum * 0.52;
      left[i] = out;
      if (right) right[i] = out;
    }
    return true;
  }
}

registerProcessor("karplus-strong-pluck", KarplusStrongProcessor);
