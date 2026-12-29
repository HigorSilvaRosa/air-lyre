import { describe, expect, it } from "vitest";
import type { TrackedHandState } from "../../types";
import { matchHandsOptimal } from "../handMatcher";

function makeSlot(
  id: number,
  x: number,
  y: number,
  vx = 0,
  vy = 0,
  handedness: "Left" | "Right" = "Left"
): TrackedHandState {
  const screen = Array.from({ length: 21 }, () => ({ x, y }));
  return {
    id,
    handedness,
    landmarksScreen: screen,
    landmarksNorm: Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 })),
    worldLandmarks: null,
    wristVelPx: { x: vx, y: vy },
    missedFrames: 0,
    pinchGap: 0.5,
    isPinching: false,
    pinchMidpoint: { x, y },
    pluckUnlockAt: 0,
    prevFingertips: {},
    role: { kind: "IDLE" },
    justAcquired: false,
  };
}

describe("handMatcher", () => {
  const diag = Math.hypot(1280, 720);

  it("retains slot identity across fast >225 px/frame strums", () => {
    const slot = makeSlot(0, 400, 300, 6800, 0, "Right");
    const result = matchHandsOptimal(
      [slot],
      [{ wristScreen: { x: 630, y: 300 }, handedness: "Right", handednessScore: 0.95 }],
      1 / 30,
      diag
    );
    expect(result.matched).toEqual([{ slotId: 0, detectionIndex: 0 }]);
    expect(result.droppedSlotIds).toEqual([]);
  });

  it("avoids ID swaps when two hands cross using handedness affinity", () => {
    const left = makeSlot(0, 500, 360, 1200, 0, "Left");
    const right = makeSlot(1, 520, 360, -1200, 0, "Right");

    const result = matchHandsOptimal(
      [left, right],
      [
        { wristScreen: { x: 540, y: 360 }, handedness: "Left", handednessScore: 0.9 },
        { wristScreen: { x: 480, y: 360 }, handedness: "Right", handednessScore: 0.9 },
      ],
      1 / 30,
      diag
    );

    expect(result.matched).toContainEqual({ slotId: 0, detectionIndex: 0 });
    expect(result.matched).toContainEqual({ slotId: 1, detectionIndex: 1 });
  });

  it("reports missing slot IDs cleanly for dropout grace handling", () => {
    const slot = makeSlot(1, 400, 300);
    const result = matchHandsOptimal([slot], [], 1 / 30, diag);
    expect(result.droppedSlotIds).toEqual([1]);
    expect(result.matched).toEqual([]);
  });
});
