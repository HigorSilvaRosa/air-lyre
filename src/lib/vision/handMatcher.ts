import type { Point2D, TrackedHandState } from "../types";
import { dist2D } from "../physics/geometry";

export interface DetectedHandInput {
  wristScreen: Point2D;
  handedness: "Left" | "Right" | "Unknown";
  handednessScore: number;
}

export interface MatchAssignment {
  slotId: number;
  detectionIndex: number;
}

export interface MatchResult {
  matched: MatchAssignment[];
  unmatchedDetectionIndices: number[];
  droppedSlotIds: number[];
}

const MAX_MATCH_DIST_RATIO = 0.4;
const HANDEDNESS_MISMATCH_PENALTY = 0.25;
const HANDEDNESS_CONFIDENCE_MIN = 0.7;
export const DROPOUT_GRACE_FRAMES = 3;

function computeCost(
  slot: TrackedHandState,
  det: DetectedHandInput,
  dtSec: number,
  diag: number
): { valid: boolean; cost: number } {
  const prevWrist = slot.landmarksScreen[0];
  if (!prevWrist) {
    return { valid: false, cost: Infinity };
  }

  const predWrist: Point2D = {
    x: prevWrist.x + slot.wristVelPx.x * dtSec,
    y: prevWrist.y + slot.wristVelPx.y * dtSec,
  };

  const dNorm = dist2D(det.wristScreen, predWrist) / Math.max(diag, 1);
  if (dNorm > MAX_MATCH_DIST_RATIO) {
    return { valid: false, cost: Infinity };
  }

  let penalty = 0;
  if (
    det.handedness !== "Unknown" &&
    slot.handedness !== "Unknown" &&
    det.handednessScore >= HANDEDNESS_CONFIDENCE_MIN &&
    det.handedness !== slot.handedness
  ) {
    penalty = HANDEDNESS_MISMATCH_PENALTY;
  }

  return { valid: true, cost: dNorm + penalty };
}

/**
 * Optimal 2-hand bipartite matcher combining velocity-predicted wrist position,
 * normalized distance (<= 0.40 * diag), and handedness affinity.
 */
export function matchHandsOptimal(
  existingSlots: TrackedHandState[],
  detections: DetectedHandInput[],
  dtSec: number,
  diag: number
): MatchResult {
  const clampedDt = Math.min(Math.max(dtSec, 0), 0.12);
  const sCount = existingSlots.length;
  const dCount = detections.length;

  if (sCount === 0) {
    return {
      matched: [],
      unmatchedDetectionIndices: detections.map((_, i) => i),
      droppedSlotIds: [],
    };
  }

  if (dCount === 0) {
    return {
      matched: [],
      unmatchedDetectionIndices: [],
      droppedSlotIds: existingSlots.map((s) => s.id),
    };
  }

  let bestMatched: MatchAssignment[] = [];
  let bestScore = -Infinity;

  // Enumerate all valid partial matchings (tiny: at most 2 slots x 2 detections)
  const usedDet = new Set<number>();

  function search(slotIdx: number, current: MatchAssignment[], totalCost: number): void {
    if (slotIdx === sCount) {
      // Maximize number of matched pairs first, then minimize total cost
      const score = current.length * 10 - totalCost;
      if (score > bestScore) {
        bestScore = score;
        bestMatched = [...current];
      }
      return;
    }

    const slot = existingSlots[slotIdx]!;
    // Option A: leave slot unmatched
    search(slotIdx + 1, current, totalCost);

    // Option B: match slot to an unused detection
    for (let di = 0; di < dCount; di++) {
      if (usedDet.has(di)) continue;
      const c = computeCost(slot, detections[di]!, clampedDt, diag);
      if (!c.valid) continue;
      usedDet.add(di);
      current.push({ slotId: slot.id, detectionIndex: di });
      search(slotIdx + 1, current, totalCost + c.cost);
      current.pop();
      usedDet.delete(di);
    }
  }

  search(0, [], 0);

  const matchedSlotIds = new Set(bestMatched.map((m) => m.slotId));
  const matchedDetIndices = new Set(bestMatched.map((m) => m.detectionIndex));

  const unmatchedDetectionIndices: number[] = [];
  for (let i = 0; i < dCount; i++) {
    if (!matchedDetIndices.has(i)) {
      unmatchedDetectionIndices.push(i);
    }
  }

  const droppedSlotIds: number[] = [];
  for (const slot of existingSlots) {
    if (!matchedSlotIds.has(slot.id)) {
      droppedSlotIds.push(slot.id);
    }
  }

  return {
    matched: bestMatched,
    unmatchedDetectionIndices,
    droppedSlotIds,
  };
}
