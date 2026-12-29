import {
  MAX_STRINGS,
  STRING_PALETTE,
  type AirString,
  type HudLogEntry,
  type Point2D,
  type ScaleId,
  type TrackedHandState,
} from "../types";
import {
  clamp,
  dist2D,
  getResponsiveThresholds,
  isFingerExtended3D,
  segmentsIntersect,
} from "./geometry";
import { ParticlePool } from "./particles";
import { quantizeLengthToPitch, quantizeMidiToScale } from "./pitchQuantizer";

export interface PluckEvent {
  stringId: number;
  midi: number;
  freqHz: number;
  noteName: string;
  gain: number;
  speedPx: number;
  impact: Point2D;
  colorIndex: number;
}

export interface StringEngineCallbacks {
  onPluck?: (event: PluckEvent) => void;
  onLog?: (entry: HudLogEntry) => void;
}

export interface StringEngineOptions {
  scaleId?: ScaleId;
  maxStrings?: number;
  reducedMotion?: boolean;
  callbacks?: StringEngineCallbacks;
}

const PINCH_DWELL_MS = 60;
const POST_RELEASE_PLUCK_COOLDOWN_MS = 180;
const PER_FINGER_PLUCK_COOLDOWN_MS = 65;

const EXTRA_PLUCK_FINGERS: readonly { tip: number; pip: number; mcp: number }[] = [
  { tip: 12, pip: 10, mcp: 9 }, // Middle
  { tip: 16, pip: 14, mcp: 13 }, // Ring
  { tip: 20, pip: 18, mcp: 17 }, // Pinky
];

export class StringEngine {
  public strings: AirString[] = [];
  public hoveredEndpoints: { stringId: number; end: "a" | "b" }[] = [];
  public readonly particles = new ParticlePool();

  private scaleId: ScaleId;
  private readonly maxStrings: number;
  private reducedMotion: boolean;
  private callbacks: StringEngineCallbacks;

  private nextStringId = 1;
  private nextLogId = 1;
  private colorCursor = 0;
  private lastPluckMs = new Map<string, number>();

  constructor(options: StringEngineOptions = {}) {
    this.scaleId = options.scaleId ?? "ab_major";
    this.maxStrings = options.maxStrings ?? MAX_STRINGS;
    this.reducedMotion = options.reducedMotion ?? false;
    this.callbacks = options.callbacks ?? {};
  }

  setCallbacks(callbacks: StringEngineCallbacks): void {
    this.callbacks = callbacks;
  }

  setScale(scaleId: ScaleId, viewW: number, viewH: number): void {
    this.scaleId = scaleId;
    for (const s of this.strings) {
      const len = this.computeStringLengthPx(s, viewW, viewH);
      const q = quantizeLengthToPitch(len, viewW, viewH, this.scaleId);
      s.lengthPx = len;
      s.midi = q.midi;
      s.scaleIndex = q.scaleIndex;
      s.noteName = q.noteName;
      s.freqHz = q.freqHz;
    }
  }

  getScale(): ScaleId {
    return this.scaleId;
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  private emitLog(
    leftText: string,
    rightText: string,
    tone: HudLogEntry["tone"]
  ): void {
    this.callbacks.onLog?.({
      id: this.nextLogId++,
      leftText,
      rightText,
      tone,
    });
  }

  private computeStringLengthPx(
    s: AirString,
    viewW: number,
    viewH: number
  ): number {
    return dist2D(
      { x: s.aNorm.x * viewW, y: s.aNorm.y * viewH },
      { x: s.bNorm.x * viewW, y: s.bNorm.y * viewH }
    );
  }

  private nextColor(): { color: string; colorIndex: number } {
    const colorIndex = this.colorCursor % STRING_PALETTE.length;
    this.colorCursor++;
    return { color: STRING_PALETTE[colorIndex]!, colorIndex };
  }

  private findDraft(): AirString | undefined {
    return this.strings.find((s) => s.isDraft);
  }

  private findStringById(id: number): AirString | undefined {
    return this.strings.find((s) => s.id === id);
  }

  private removeString(id: number): void {
    this.strings = this.strings.filter((s) => s.id !== id);
  }

  clear(): void {
    this.strings = [];
    this.hoveredEndpoints = [];
    this.lastPluckMs.clear();
    this.particles.clear();
    this.nextStringId = 1;
    this.colorCursor = 0;
  }

  /**
   * Re-computes pixel lengths after viewport resize or orientation change.
   * Preserves normalized anchors so strings stay correctly positioned.
   */
  syncViewport(viewW: number, viewH: number): void {
    for (const s of this.strings) {
      s.lengthPx = this.computeStringLengthPx(s, viewW, viewH);
    }
  }

  /**
   * Spawns 4 balanced horizontal chord strings (Ab3, Eb4, G4, C5 in default Ab Major)
   * useful for the Landing Page hero and 1-handed mobile play.
   */
  spawnHarpPreset(viewW: number, viewH: number, midiTargets = [56, 63, 67, 72]): void {
    this.clear();
    const yPositions = [0.22, 0.36, 0.50, 0.64];
    const halfSpans = [0.36, 0.34, 0.32, 0.29];

    for (let i = 0; i < Math.min(midiTargets.length, yPositions.length); i++) {
      const y = yPositions[i]!;
      const hs = halfSpans[i]!;
      const aNorm: Point2D = { x: 0.5 - hs, y };
      const bNorm: Point2D = { x: 0.5 + hs, y };
      const q = quantizeMidiToScale(midiTargets[i]!, this.scaleId);
      const { color, colorIndex } = this.nextColor();
      const s: AirString = {
        id: this.nextStringId++,
        aNorm,
        bNorm,
        lengthPx: dist2D(
          { x: aNorm.x * viewW, y: aNorm.y * viewH },
          { x: bNorm.x * viewW, y: bNorm.y * viewH }
        ),
        midi: q.midi,
        scaleIndex: q.scaleIndex,
        noteName: q.noteName,
        freqHz: q.freqHz,
        color,
        colorIndex,
        waveAmplitude: 0,
        wavePhase: 0,
        isDraft: false,
        draggedBy: { a: null, b: null },
      };
      this.strings.push(s);
    }
  }

  private updateStringPitch(
    s: AirString,
    viewW: number,
    viewH: number,
    useHysteresis: boolean
  ): void {
    const len = this.computeStringLengthPx(s, viewW, viewH);
    const q = quantizeLengthToPitch(
      len,
      viewW,
      viewH,
      this.scaleId,
      useHysteresis ? s.scaleIndex : null
    );
    s.lengthPx = len;
    s.midi = q.midi;
    s.scaleIndex = q.scaleIndex;
    s.noteName = q.noteName;
    s.freqHz = q.freqHz;
  }

  /**
   * Handles a hand slot that exited the frame past the dropout grace period.
   */
  handleHandDropped(
    hand: TrackedHandState,
    allHands: TrackedHandState[],
    viewW: number,
    viewH: number,
    nowMs: number
  ): void {
    this.emitLog("hand left the picture", "let it go", "neutral");

    if (hand.role.kind === "DRAGGING_ENDPOINT") {
      this.releaseDraggedEndpoint(hand, allHands, viewW, viewH, nowMs);
    } else if (hand.role.kind === "PULLING_NEW_STRING") {
      this.finishPullDraft(hand, allHands, viewW, viewH, nowMs);
    }
    hand.role = { kind: "IDLE" };
  }

  private releaseDraggedEndpoint(
    hand: TrackedHandState,
    allHands: TrackedHandState[],
    viewW: number,
    viewH: number,
    nowMs: number
  ): void {
    if (hand.role.kind !== "DRAGGING_ENDPOINT") return;
    const { stringId, end } = hand.role;
    const s = this.findStringById(stringId);
    const thresholds = getResponsiveThresholds(viewW, viewH);

    if (s) {
      s.draggedBy[end] = null;
      const len = this.computeStringLengthPx(s, viewW, viewH);
      s.lengthPx = len;
      if (len < thresholds.deleteCollapseThreshold) {
        this.removeString(s.id);
        this.emitLog(
          `let go, ${Math.round(len)} px`,
          `string ${s.id} removed`,
          "danger"
        );
        // Lock partner hand if it was dragging the other end of this collapsed string
        for (const other of allHands) {
          if (
            other.id !== hand.id &&
            other.role.kind === "DRAGGING_ENDPOINT" &&
            other.role.stringId === stringId
          ) {
            other.role = { kind: "POST_PULL_LOCKED" };
            other.pluckUnlockAt = nowMs + POST_RELEASE_PLUCK_COOLDOWN_MS;
          }
        }
      } else {
        this.updateStringPitch(s, viewW, viewH, false);
        this.emitLog(
          `let go, ${Math.round(s.lengthPx)} px`,
          `string ${s.id} is ${s.noteName}`,
          "neutral"
        );
      }
    }

    hand.role = { kind: "IDLE" };
    hand.pluckUnlockAt = nowMs + POST_RELEASE_PLUCK_COOLDOWN_MS;
  }

  private finishPullDraft(
    releasingHand: TrackedHandState,
    allHands: TrackedHandState[],
    viewW: number,
    viewH: number,
    nowMs: number
  ): void {
    const draft = this.findDraft();
    const thresholds = getResponsiveThresholds(viewW, viewH);

    if (draft) {
      const len = this.computeStringLengthPx(draft, viewW, viewH);
      draft.lengthPx = len;
      if (len >= thresholds.minDraftLength) {
        draft.isDraft = false;
        draft.draggedBy = { a: null, b: null };
        this.updateStringPitch(draft, viewW, viewH, false);
        this.emitLog(
          `let go, ${Math.round(draft.lengthPx)} px`,
          `string ${draft.id} is ${draft.noteName}`,
          "neutral"
        );
      } else {
        this.removeString(draft.id);
      }
    }

    releasingHand.role = { kind: "IDLE" };
    releasingHand.pluckUnlockAt = nowMs + POST_RELEASE_PLUCK_COOLDOWN_MS;

    // Lock any still-pinched partner hand so it doesn't immediately re-grab the new endpoint
    for (const other of allHands) {
      if (other.id !== releasingHand.id && other.role.kind === "PULLING_NEW_STRING") {
        other.role = other.isPinching ? { kind: "POST_PULL_LOCKED" } : { kind: "IDLE" };
        other.pluckUnlockAt = nowMs + POST_RELEASE_PLUCK_COOLDOWN_MS;
      }
    }
  }

  private findClosestUnclaimedEndpoint(
    point: Point2D,
    viewW: number,
    viewH: number,
    hitRadius: number
  ): { string: AirString; end: "a" | "b"; dist: number } | null {
    let best: { string: AirString; end: "a" | "b"; dist: number } | null = null;
    for (const s of this.strings) {
      if (s.isDraft) continue;
      for (const end of ["a", "b"] as const) {
        if (s.draggedBy[end] !== null) continue;
        const norm = end === "a" ? s.aNorm : s.bNorm;
        const d = dist2D(point, { x: norm.x * viewW, y: norm.y * viewH });
        if (d <= hitRadius && (!best || d < best.dist)) {
          best = { string: s, end, dist: d };
        }
      }
    }
    return best;
  }

  /**
   * Advances the bimanual FSM, endpoint hover hints, and swept-segment pluck detection.
   */
  updateHands(
    hands: TrackedHandState[],
    viewW: number,
    viewH: number,
    nowMs: number,
    videoW = 1280,
    videoH = 720
  ): void {
    const safeW = Math.max(viewW, 1);
    const safeH = Math.max(viewH, 1);
    const thresholds = getResponsiveThresholds(safeW, safeH);

    // 1. Update endpoint hover list for visual affordances
    this.hoveredEndpoints = [];
    for (const hand of hands) {
      if (hand.role.kind === "IDLE" || hand.role.kind === "PINCHING_WAITING") {
        const hit = this.findClosestUnclaimedEndpoint(
          hand.pinchMidpoint,
          safeW,
          safeH,
          thresholds.endpointHitRadius
        );
        if (
          hit &&
          !this.hoveredEndpoints.some(
            (h) => h.stringId === hit.string.id && h.end === hit.end
          )
        ) {
          this.hoveredEndpoints.push({ stringId: hit.string.id, end: hit.end });
        }
      }
    }

    // 2. Per-hand role transitions
    for (const hand of hands) {
      if (hand.role.kind === "POST_PULL_LOCKED") {
        if (!hand.isPinching) {
          hand.role = { kind: "IDLE" };
          hand.pluckUnlockAt = nowMs + POST_RELEASE_PLUCK_COOLDOWN_MS;
        }
        continue;
      }

      if (hand.role.kind === "DRAGGING_ENDPOINT") {
        if (!hand.isPinching) {
          this.releaseDraggedEndpoint(hand, hands, safeW, safeH, nowMs);
          continue;
        }
        const s = this.findStringById(hand.role.stringId);
        if (!s) {
          hand.role = { kind: "IDLE" };
          continue;
        }
        const clampedNorm: Point2D = {
          x: clamp(hand.pinchMidpoint.x / safeW, 0.02, 0.98),
          y: clamp(hand.pinchMidpoint.y / safeH, 0.02, 0.98),
        };
        if (hand.role.end === "a") {
          s.aNorm = clampedNorm;
        } else {
          s.bNorm = clampedNorm;
        }
        this.updateStringPitch(s, safeW, safeH, true);
        continue;
      }

      if (hand.role.kind === "PULLING_NEW_STRING") {
        if (!hand.isPinching) {
          this.finishPullDraft(hand, hands, safeW, safeH, nowMs);
        }
        continue;
      }

      if (hand.role.kind === "PINCHING_WAITING") {
        if (!hand.isPinching) {
          hand.role = { kind: "IDLE" };
          hand.pluckUnlockAt = nowMs + POST_RELEASE_PLUCK_COOLDOWN_MS;
        }
        continue;
      }

      // Role is IDLE
      if (hand.isPinching) {
        const hit = this.findClosestUnclaimedEndpoint(
          hand.pinchMidpoint,
          safeW,
          safeH,
          thresholds.endpointHitRadius
        );
        if (hit) {
          hit.string.draggedBy[hit.end] = hand.id;
          hand.role = {
            kind: "DRAGGING_ENDPOINT",
            stringId: hit.string.id,
            end: hit.end,
          };
          this.emitLog(
            `fingers touch, gap ${hand.pinchGap.toFixed(2)}`,
            `grab string ${hit.string.id}`,
            "cyan"
          );
        } else {
          hand.role = { kind: "PINCHING_WAITING", enteredAt: nowMs };
          this.emitLog(
            `fingers touch, gap ${hand.pinchGap.toFixed(2)}`,
            "pinch",
            "cyan"
          );
        }
      }
    }

    // 3. Bimanual draft creation when two hands are in PINCHING_WAITING past dwell
    const waiting = hands.filter(
      (h) =>
        h.role.kind === "PINCHING_WAITING" &&
        nowMs - h.role.enteredAt >= PINCH_DWELL_MS
    );
    const activeAnchoredCount = this.strings.filter((s) => !s.isDraft).length;

    if (
      waiting.length >= 2 &&
      !this.findDraft() &&
      activeAnchoredCount < this.maxStrings
    ) {
      const h0 = waiting[0]!;
      const h1 = waiting[1]!;
      const dist = dist2D(h0.pinchMidpoint, h1.pinchMidpoint);
      if (dist >= thresholds.minDraftLength) {
        const { color, colorIndex } = this.nextColor();
        const aNorm: Point2D = {
          x: clamp(h0.pinchMidpoint.x / safeW, 0.02, 0.98),
          y: clamp(h0.pinchMidpoint.y / safeH, 0.02, 0.98),
        };
        const bNorm: Point2D = {
          x: clamp(h1.pinchMidpoint.x / safeW, 0.02, 0.98),
          y: clamp(h1.pinchMidpoint.y / safeH, 0.02, 0.98),
        };
        const q = quantizeLengthToPitch(dist, safeW, safeH, this.scaleId);
        const draft: AirString = {
          id: this.nextStringId++,
          aNorm,
          bNorm,
          lengthPx: dist,
          midi: q.midi,
          scaleIndex: q.scaleIndex,
          noteName: q.noteName,
          freqHz: q.freqHz,
          color,
          colorIndex,
          waveAmplitude: 0,
          wavePhase: 0,
          isDraft: true,
          draggedBy: { a: h0.id, b: h1.id },
        };
        this.strings.push(draft);
        h0.role = { kind: "PULLING_NEW_STRING" };
        h1.role = { kind: "PULLING_NEW_STRING" };
        this.emitLog("both hands pinch", "pull a string", "cyan");
      }
    }

    // 4. Update active draft string endpoints while pulling
    const draft = this.findDraft();
    if (draft) {
      const hA = hands.find((h) => h.id === draft.draggedBy.a);
      const hB = hands.find((h) => h.id === draft.draggedBy.b);
      if (hA && hB && hA.isPinching && hB.isPinching) {
        draft.aNorm = {
          x: clamp(hA.pinchMidpoint.x / safeW, 0.02, 0.98),
          y: clamp(hA.pinchMidpoint.y / safeH, 0.02, 0.98),
        };
        draft.bNorm = {
          x: clamp(hB.pinchMidpoint.x / safeW, 0.02, 0.98),
          y: clamp(hB.pinchMidpoint.y / safeH, 0.02, 0.98),
        };
        this.updateStringPitch(draft, safeW, safeH, true);
      } else {
        const releaser = !hA || !hA.isPinching ? hA : hB;
        if (releaser) {
          this.finishPullDraft(releaser, hands, safeW, safeH, nowMs);
        } else {
          this.removeString(draft.id);
        }
      }
    }

    // 5. Swept-segment pluck detection (strictly gated to IDLE non-pinching hands)
    for (const hand of hands) {
      const pluckEligible =
        hand.role.kind === "IDLE" &&
        !hand.isPinching &&
        nowMs >= hand.pluckUnlockAt &&
        !hand.justAcquired &&
        hand.missedFrames === 0;

      const activeTips: number[] = [8];
      for (const f of EXTRA_PLUCK_FINGERS) {
        if (
          isFingerExtended3D(
            f.tip,
            f.pip,
            f.mcp,
            hand.worldLandmarks,
            hand.landmarksNorm,
            videoW,
            videoH
          )
        ) {
          activeTips.push(f.tip);
        }
      }

      if (pluckEligible) {
        for (const tipIdx of activeTips) {
          const curr = hand.landmarksScreen[tipIdx];
          const prev = hand.prevFingertips[tipIdx];
          if (!curr || !prev) continue;
          const dtSec = (nowMs - prev.ts) / 1000;
          if (dtSec <= 0.001 || dtSec > 0.25) continue;
          const speed = dist2D(prev, curr) / dtSec;
          if (speed < thresholds.minPluckSpeed || speed > thresholds.maxSanitySpeed) {
            continue;
          }
          this.checkSegmentPlucks(
            prev,
            curr,
            speed,
            `h${hand.id}f${tipIdx}`,
            nowMs,
            safeW,
            safeH,
            thresholds.minPluckSpeed,
            thresholds.maxPluckGainSpeed,
            thresholds.waveScale
          );
        }
      }

      // Refresh fingertip history regardless so next frame has clean delta
      for (const tipIdx of [8, 12, 16, 20]) {
        const curr = hand.landmarksScreen[tipIdx];
        if (curr) {
          hand.prevFingertips[tipIdx] = { x: curr.x, y: curr.y, ts: nowMs };
        }
      }
    }
  }

  /**
   * Pointer/touch swept-segment strum helper for the `/` Landing Page hero
   * and `/play/` fallback mouse/touch interaction.
   */
  pluckByPointerSegment(
    prev: Point2D,
    curr: Point2D,
    dtSec: number,
    pointerKey: string,
    nowMs: number,
    viewW: number,
    viewH: number,
    minSpeed = 80
  ): void {
    const safeDt = Math.max(dtSec, 1 / 240);
    const speed = dist2D(prev, curr) / safeDt;
    if (speed < minSpeed) return;

    const thresholds = getResponsiveThresholds(viewW, viewH);
    this.checkSegmentPlucks(
      prev,
      curr,
      speed,
      `ptr_${pointerKey}`,
      nowMs,
      viewW,
      viewH,
      minSpeed,
      Math.max(1800, thresholds.maxPluckGainSpeed * 0.75),
      thresholds.waveScale
    );
  }

  /**
   * Directly plucks a string by index (used for keyboard 1-4 accessibility on Landing hero).
   */
  pluckStringByIndex(
    index: number,
    viewW: number,
    viewH: number,
    gain = 0.72
  ): void {
    const s = this.strings[index];
    if (!s) return;
    const ax = s.aNorm.x * viewW;
    const ay = s.aNorm.y * viewH;
    const bx = s.bNorm.x * viewW;
    const by = s.bNorm.y * viewH;
    const impact = { x: (ax + bx) / 2, y: (ay + by) / 2 };
    const thresholds = getResponsiveThresholds(viewW, viewH);
    this.triggerPluck(s, impact, 1, gain, 2200, thresholds.waveScale);
  }

  private checkSegmentPlucks(
    prev: Point2D,
    curr: Point2D,
    speed: number,
    fingerKey: string,
    nowMs: number,
    viewW: number,
    viewH: number,
    minSpeed: number,
    maxGainSpeed: number,
    waveScale: number
  ): void {
    for (const s of this.strings) {
      if (s.isDraft) continue;
      const cooldownKey = `${s.id}:${fingerKey}`;
      const last = this.lastPluckMs.get(cooldownKey) ?? -Infinity;
      if (nowMs - last < PER_FINGER_PLUCK_COOLDOWN_MS) continue;

      const q1 = { x: s.aNorm.x * viewW, y: s.aNorm.y * viewH };
      const q2 = { x: s.bNorm.x * viewW, y: s.bNorm.y * viewH };
      const res = segmentsIntersect(prev, curr, q1, q2);
      if (!res.hit) continue;

      this.lastPluckMs.set(cooldownKey, nowMs);
      const gain = clamp(
        (speed - minSpeed) / Math.max(maxGainSpeed - minSpeed, 1),
        0.18,
        1.0
      );
      this.triggerPluck(s, res.point, res.sign, gain, speed, waveScale);
    }
  }

  private triggerPluck(
    s: AirString,
    impact: Point2D,
    sign: 1 | -1,
    gain: number,
    speedPx: number,
    waveScale: number
  ): void {
    const motionFactor = this.reducedMotion ? 0.35 : 1;
    s.waveAmplitude = sign * (8 + 26 * gain) * waveScale * motionFactor;
    s.wavePhase = 0;

    // Derive unit tangent/normal for spark spray direction
    const len = Math.max(s.lengthPx, 1);
    const dx = s.bNorm.x - s.aNorm.x;
    const dy = s.bNorm.y - s.aNorm.y;
    const rawLen = Math.hypot(dx, dy) || 1;
    const tangent = { x: dx / rawLen, y: dy / rawLen };
    const normal = { x: -tangent.y, y: tangent.x };
    const sparkCount = Math.floor(10 + 18 * gain);

    if (len > 0) {
      this.particles.spawnBurst(
        impact,
        tangent,
        normal,
        s.colorIndex,
        sparkCount,
        sign,
        this.reducedMotion
      );
    }

    const tone: HudLogEntry["tone"] =
      speedPx < 1800 ? "flickLow" : speedPx <= 3200 ? "flickMid" : "flickHigh";
    this.emitLog(`flick ${Math.round(speedPx)} px/s`, `play ${s.noteName}`, tone);

    this.callbacks.onPluck?.({
      stringId: s.id,
      midi: s.midi,
      freqHz: s.freqHz,
      noteName: s.noteName,
      gain,
      speedPx,
      impact,
      colorIndex: s.colorIndex,
    });
  }

  stepPhysics(dtSec: number): void {
    const dt = Math.min(Math.max(dtSec, 0), 0.05);
    const decay = Math.exp(-5.8 * dt);
    for (const s of this.strings) {
      if (Math.abs(s.waveAmplitude) >= 0.25) {
        s.wavePhase += 34 * dt;
        s.waveAmplitude *= decay;
      } else {
        s.waveAmplitude = 0;
      }
    }
    this.particles.step(dt);
  }
}
