import type { ScaleId } from "../types";
import { clamp } from "./geometry";

export const MIDI_LOW = 53; // F3
export const MIDI_HIGH = 91; // G6
export const HYSTERESIS_STEP = 0.35;

const FLAT_NOTE_NAMES = [
  "C",
  "Db",
  "D",
  "Eb",
  "E",
  "F",
  "Gb",
  "G",
  "Ab",
  "A",
  "Bb",
  "B",
] as const;

export interface ScaleDefinition {
  id: ScaleId;
  label: string;
  pitchClasses: readonly number[];
}

export const SCALES: Record<ScaleId, ScaleDefinition> = {
  ab_major: {
    id: "ab_major",
    label: "Ab Maj / C Min",
    pitchClasses: [0, 2, 3, 5, 7, 8, 10],
  },
  c_pentatonic: {
    id: "c_pentatonic",
    label: "C Pentatonic",
    pitchClasses: [0, 3, 5, 7, 10],
  },
  c_dorian: {
    id: "c_dorian",
    label: "C Dorian",
    pitchClasses: [0, 2, 3, 5, 7, 9, 10],
  },
  chromatic: {
    id: "chromatic",
    label: "Chromatic",
    pitchClasses: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  },
};

export const SCALE_LIST: ScaleDefinition[] = [
  SCALES.ab_major,
  SCALES.c_pentatonic,
  SCALES.c_dorian,
  SCALES.chromatic,
];

const scaleNotesCache = new Map<ScaleId, number[]>();

export function getScaleMidiNotes(scaleId: ScaleId): number[] {
  const cached = scaleNotesCache.get(scaleId);
  if (cached) return cached;

  const allowed = new Set(SCALES[scaleId].pitchClasses);
  const notes: number[] = [];
  for (let m = MIDI_LOW; m <= MIDI_HIGH; m++) {
    if (allowed.has(m % 12)) {
      notes.push(m);
    }
  }
  scaleNotesCache.set(scaleId, notes);
  return notes;
}

export function midiToNoteName(midi: number): string {
  const rounded = Math.round(midi);
  const pitchClass = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  return `${FLAT_NOTE_NAMES[pitchClass]}${octave}`;
}

export function midiToFreqHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export interface QuantizedPitch {
  midi: number;
  scaleIndex: number;
  noteName: string;
  freqHz: number;
}

/**
 * Returns the fractional position of a raw MIDI note within the discrete scale array.
 */
function rawMidiToScalePos(rawMidi: number, notes: number[]): number {
  const last = notes.length - 1;
  if (rawMidi <= notes[0]!) return 0;
  if (rawMidi >= notes[last]!) return last;

  for (let i = 0; i < last; i++) {
    const low = notes[i]!;
    const high = notes[i + 1]!;
    if (rawMidi >= low && rawMidi <= high) {
      return i + (rawMidi - low) / (high - low);
    }
  }
  return last;
}

export function quantizeLengthToPitch(
  lengthPx: number,
  viewW: number,
  viewH: number,
  scaleId: ScaleId,
  prevScaleIndex?: number | null
): QuantizedPitch {
  const refSpan = Math.min(Math.max(viewW, 1), Math.max(viewH, 1));
  const lMin = 0.18 * refSpan;
  const lMax = 0.8 * refSpan;

  const t = clamp((lengthPx - lMin) / Math.max(lMax - lMin, 1), 0, 1);
  const rawMidi = MIDI_HIGH - t * (MIDI_HIGH - MIDI_LOW);
  const notes = getScaleMidiNotes(scaleId);
  const scalePos = rawMidiToScalePos(rawMidi, notes);

  let scaleIndex: number;
  if (
    prevScaleIndex !== undefined &&
    prevScaleIndex !== null &&
    prevScaleIndex >= 0 &&
    prevScaleIndex < notes.length
  ) {
    const delta = scalePos - prevScaleIndex;
    // ±0.35 step hysteresis beyond midpoint (0.50 + 0.35 = 0.85)
    if (Math.abs(delta) <= 0.5 + HYSTERESIS_STEP) {
      scaleIndex = prevScaleIndex;
    } else {
      scaleIndex = Math.round(scalePos);
    }
  } else {
    scaleIndex = Math.round(scalePos);
  }

  scaleIndex = clamp(scaleIndex, 0, notes.length - 1);
  const midi = notes[scaleIndex]!;
  return {
    midi,
    scaleIndex,
    noteName: midiToNoteName(midi),
    freqHz: midiToFreqHz(midi),
  };
}

export function quantizeMidiToScale(midi: number, scaleId: ScaleId): QuantizedPitch {
  const notes = getScaleMidiNotes(scaleId);
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < notes.length; i++) {
    const d = Math.abs(notes[i]! - midi);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  const snappedMidi = notes[bestIdx]!;
  return {
    midi: snappedMidi,
    scaleIndex: bestIdx,
    noteName: midiToNoteName(snappedMidi),
    freqHz: midiToFreqHz(snappedMidi),
  };
}
