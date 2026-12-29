import { describe, expect, it } from "vitest";
import {
  getScaleMidiNotes,
  midiToNoteName,
  quantizeLengthToPitch,
} from "../pitchQuantizer";

describe("pitchQuantizer", () => {
  it("calibrates desktop 1280x720 string lengths across G3..G6", () => {
    const low = quantizeLengthToPitch(563, 1280, 720, "ab_major");
    const mid = quantizeLengthToPitch(416, 1280, 720, "ab_major");
    const upper = quantizeLengthToPitch(345, 1280, 720, "ab_major");
    const high = quantizeLengthToPitch(130, 1280, 720, "ab_major");

    expect(low.midi).toBeLessThanOrEqual(56); // F3..Ab3
    expect(mid.midi).toBeGreaterThan(low.midi);
    expect(upper.midi).toBeGreaterThan(mid.midi);
    expect(high.noteName).toBe("G6");
  });

  it("fits full register horizontally on 390x844 mobile portrait", () => {
    const minNote = quantizeLengthToPitch(312, 390, 844, "ab_major");
    const maxNote = quantizeLengthToPitch(70, 390, 844, "ab_major");
    expect(minNote.noteName).toBe("F3");
    expect(maxNote.noteName).toBe("G6");
  });

  it("uses flat notation and strictly filters active scale presets", () => {
    expect(midiToNoteName(68)).toBe("Ab4");
    expect(midiToNoteName(75)).toBe("Eb5");
    expect(midiToNoteName(58)).toBe("Bb3");

    const pent = getScaleMidiNotes("c_pentatonic");
    const allowed = new Set([0, 3, 5, 7, 10]);
    expect(pent.every((m) => allowed.has(m % 12))).toBe(true);
  });

  it("applies ±0.35 scale-step hysteresis while actively dragging", () => {
    const initial = quantizeLengthToPitch(360, 1280, 720, "ab_major");
    // Tiny jitter near boundary should stay locked on previous scaleIndex
    const jittered = quantizeLengthToPitch(
      368,
      1280,
      720,
      "ab_major",
      initial.scaleIndex
    );
    expect(jittered.scaleIndex).toBe(initial.scaleIndex);

    // Large drag clearly crosses threshold and updates pitch
    const moved = quantizeLengthToPitch(
      240,
      1280,
      720,
      "ab_major",
      initial.scaleIndex
    );
    expect(moved.scaleIndex).toBeGreaterThan(initial.scaleIndex);
  });
});
