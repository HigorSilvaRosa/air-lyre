import { describe, expect, it } from "vitest";
import {
  computePinchGap3D,
  isFingerExtended3D,
  projectLandmarkToScreen,
  segmentsIntersect,
} from "../geometry";
import type { Point3D } from "../../types";

function makeWorldHand(pinchDistMeters: number, extended = true): Point3D[] {
  const pts: Point3D[] = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  pts[0] = { x: 0, y: 0, z: 0 }; // wrist
  pts[9] = { x: 0, y: 0.1, z: 0 }; // middle MCP (palm length = 0.1 m)
  pts[4] = { x: 0, y: 0.08, z: 0 }; // thumb tip
  pts[8] = { x: pinchDistMeters, y: 0.08, z: 0 }; // index tip

  // Middle finger landmarks
  pts[10] = { x: 0, y: 0.14, z: 0 };
  pts[12] = extended ? { x: 0, y: 0.2, z: 0 } : { x: 0, y: 0.09, z: 0.02 };
  return pts;
}

describe("geometry", () => {
  it("projects normalized landmarks with object-cover mirroring", () => {
    const mirrored = projectLandmarkToScreen(0.25, 0.5, 1280, 720, 1280, 720, true);
    expect(mirrored.x).toBeCloseTo(960, 1);
    expect(mirrored.y).toBeCloseTo(360, 1);

    const normal = projectLandmarkToScreen(0.25, 0.5, 1280, 720, 1280, 720, false);
    expect(normal.x).toBeCloseTo(320, 1);
    expect(normal.y).toBeCloseTo(360, 1);
  });

  it("computes scale-invariant 3D pinch gap from worldLandmarks", () => {
    const pinched = makeWorldHand(0.02); // 0.02 / 0.1 = 0.2
    expect(computePinchGap3D(pinched, pinched)).toBeCloseTo(0.2, 3);

    const open = makeWorldHand(0.06); // 0.06 / 0.1 = 0.6
    expect(computePinchGap3D(open, open)).toBeCloseTo(0.6, 3);
  });

  it("detects 3D extended vs curled fingers", () => {
    const ext = makeWorldHand(0.05, true);
    expect(isFingerExtended3D(12, 10, 9, ext, ext)).toBe(true);

    const curled = makeWorldHand(0.05, false);
    expect(isFingerExtended3D(12, 10, 9, curled, curled)).toBe(false);
  });

  it("detects swept segment intersections for fast diagonal strums", () => {
    const hit = segmentsIntersect(
      { x: 100, y: 20 },
      { x: 160, y: 280 },
      { x: 40, y: 150 },
      { x: 300, y: 150 }
    );
    expect(hit.hit).toBe(true);
    expect(hit.point.y).toBeCloseTo(150, 1);

    const miss = segmentsIntersect(
      { x: 100, y: 20 },
      { x: 120, y: 120 },
      { x: 40, y: 150 },
      { x: 300, y: 150 }
    );
    expect(miss.hit).toBe(false);
  });
});
