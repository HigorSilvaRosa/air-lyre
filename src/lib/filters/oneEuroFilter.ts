import type { Point3D } from "../types";

export class OneEuroFilter {
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev: number | null = null;

  constructor(minCutoff = 1.5, beta = 8.0, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  private static alpha(cutoff: number, dt: number): number {
    const r = 2 * Math.PI * cutoff * dt;
    return r / (r + 1);
  }

  filter(value: number, timestampSec: number): number {
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = value;
      this.tPrev = timestampSec;
      this.dxPrev = 0;
      return value;
    }

    const dt = Math.max(timestampSec - this.tPrev, 1e-4);
    const aD = OneEuroFilter.alpha(this.dCutoff, dt);
    const dx = (value - this.xPrev) / dt;
    const dxHat = aD * dx + (1 - aD) * this.dxPrev;

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = OneEuroFilter.alpha(cutoff, dt);
    const xHat = a * value + (1 - a) * this.xPrev;

    this.xPrev = xHat;
    this.dxPrev = dxHat;
    this.tPrev = timestampSec;
    return xHat;
  }

  reset(): void {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }
}

interface LandmarkFilterPair {
  x: OneEuroFilter;
  y: OneEuroFilter;
}

/**
 * Smooths 21 hand landmarks per tracked hand slot in normalized [0..1] space
 * so filter tuning remains invariant across viewport resolutions.
 */
export class HandLandmarkSmoother {
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;
  private readonly slots = new Map<number, LandmarkFilterPair[]>();

  constructor(minCutoff = 1.5, beta = 8.0, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  private getSlotFilters(slotId: number, count: number): LandmarkFilterPair[] {
    let filters = this.slots.get(slotId);
    if (!filters || filters.length !== count) {
      filters = Array.from({ length: count }, () => ({
        x: new OneEuroFilter(this.minCutoff, this.beta, this.dCutoff),
        y: new OneEuroFilter(this.minCutoff, this.beta, this.dCutoff),
      }));
      this.slots.set(slotId, filters);
    }
    return filters;
  }

  filter(slotId: number, landmarks: Point3D[], timestampMs: number): Point3D[] {
    const tSec = timestampMs / 1000;
    const filters = this.getSlotFilters(slotId, landmarks.length);
    return landmarks.map((pt, i) => {
      const pair = filters[i]!;
      return {
        x: pair.x.filter(pt.x, tSec),
        y: pair.y.filter(pt.y, tSec),
        z: pt.z,
      };
    });
  }

  resetSlot(slotId: number): void {
    const filters = this.slots.get(slotId);
    if (!filters) return;
    for (const pair of filters) {
      pair.x.reset();
      pair.y.reset();
    }
  }

  resetAll(): void {
    for (const slotId of this.slots.keys()) {
      this.resetSlot(slotId);
    }
  }
}
