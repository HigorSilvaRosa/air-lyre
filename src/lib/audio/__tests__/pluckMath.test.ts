import { describe, expect, it } from "vitest";
import { computeKarplusParams } from "../pluckSynth";
import { MIDI_HIGH, MIDI_LOW, midiToFreqHz } from "../../physics/pitchQuantizer";

function allpassPhaseDelaySamples(c: number, omega: number): number {
  // Phase of A(e^jw) = (c + e^-jw) / (1 + c e^-jw)
  const numRe = c + Math.cos(-omega);
  const numIm = Math.sin(-omega);
  const denRe = 1 + c * Math.cos(-omega);
  const denIm = c * Math.sin(-omega);
  const phase = Math.atan2(numIm, numRe) - Math.atan2(denIm, denRe);
  let wrapped = phase;
  while (wrapped > 0) wrapped -= 2 * Math.PI;
  return -wrapped / omega;
}

describe("Karplus-Strong fractional delay math", () => {
  for (const sampleRate of [44100, 48000]) {
    it(`stays within ±2 cents from F3 to G6 at ${sampleRate} Hz`, () => {
      for (let midi = MIDI_LOW; midi <= MIDI_HIGH; midi++) {
        const freq = midiToFreqHz(midi);
        const p = computeKarplusParams(freq, sampleRate);
        const omega = (2 * Math.PI * freq) / sampleRate;
        const fracDelay = allpassPhaseDelaySamples(p.allpassCoeff, omega);
        const actualPeriodSamples = p.intDelay + fracDelay + 0.5;
        const actualFreq = sampleRate / actualPeriodSamples;
        const centsError = 1200 * Math.log2(actualFreq / freq);

        expect(Math.abs(centsError)).toBeLessThanOrEqual(2.0);
        expect(p.alpha).toBeGreaterThan(0.98);
        expect(p.alpha).toBeLessThanOrEqual(0.9985);
      }
    });
  }

  it("produces balanced T60 ring-out across low and high octaves", () => {
    const low = computeKarplusParams(midiToFreqHz(MIDI_LOW), 48000);
    const high = computeKarplusParams(midiToFreqHz(MIDI_HIGH), 48000);
    expect(low.targetT60).toBeCloseTo(2.0, 2);
    expect(high.targetT60).toBeCloseTo(1.1, 2);
    expect(low.alpha).toBeLessThan(high.alpha);
  });
});
