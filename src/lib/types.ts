export type ScaleId = "ab_major" | "c_pentatonic" | "c_dorian" | "chromatic";

export type FacingMode = "user" | "environment";

export interface Point2D {
  x: number;
  y: number;
}

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export interface AirString {
  id: number;
  aNorm: Point2D;
  bNorm: Point2D;
  lengthPx: number;
  midi: number;
  scaleIndex: number;
  noteName: string;
  freqHz: number;
  color: string;
  colorIndex: number;
  waveAmplitude: number;
  wavePhase: number;
  isDraft: boolean;
  draggedBy: { a: number | null; b: number | null };
}

export type HandRole =
  | { kind: "IDLE" }
  | { kind: "PINCHING_WAITING"; enteredAt: number }
  | { kind: "PULLING_NEW_STRING" }
  | { kind: "DRAGGING_ENDPOINT"; stringId: number; end: "a" | "b" }
  | { kind: "POST_PULL_LOCKED" };

export interface TrackedHandState {
  id: number;
  handedness: "Left" | "Right" | "Unknown";
  landmarksScreen: Point2D[];
  landmarksNorm: Point3D[];
  worldLandmarks: Point3D[] | null;
  wristVelPx: Point2D;
  missedFrames: number;
  pinchGap: number;
  isPinching: boolean;
  pinchMidpoint: Point2D;
  pluckUnlockAt: number;
  prevFingertips: Record<number, { x: number; y: number; ts: number }>;
  role: HandRole;
  justAcquired: boolean;
}

export type HudLogTone =
  | "neutral"
  | "green"
  | "cyan"
  | "flickLow"
  | "flickMid"
  | "flickHigh"
  | "danger";

export interface HudLogEntry {
  id: number;
  leftText: string;
  rightText: string;
  tone: HudLogTone;
}

export interface ParticleSnapshot {
  count: number;
  x: Float32Array;
  y: Float32Array;
  alpha: Float32Array;
  radius: Float32Array;
  colorIndex: Uint8Array;
}

export interface RenderFrameState {
  width: number;
  height: number;
  strings: AirString[];
  hands: TrackedHandState[];
  showSkeleton: boolean;
  endpointHitRadius: number;
  hoveredEndpoints: { stringId: number; end: "a" | "b" }[];
}

export interface StageRenderer {
  resize(width: number, height: number, dpr: number): void;
  render(frame: RenderFrameState, particles: ParticleSnapshot): void;
  dispose(): void;
}

export const STRING_PALETTE = [
  "#C8F4FF", // Ice Cyan
  "#FFF1A8", // Warm Gold
  "#F5C6FF", // Soft Magenta
  "#C4FFE0", // Mint Glow
] as const;

export const MAX_STRINGS = 8;
export const MAX_PARTICLES = 250;
