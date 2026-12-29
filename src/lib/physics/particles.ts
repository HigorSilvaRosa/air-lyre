import { MAX_PARTICLES, type ParticleSnapshot, type Point2D } from "../types";

export class ParticlePool {
  private readonly capacity: number;
  private readonly x: Float32Array;
  private readonly y: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly radius: Float32Array;
  private readonly alpha: Float32Array;
  private readonly colorIndex: Uint8Array;
  private count = 0;
  private readonly gravity = 220; // px/s²

  constructor(capacity = MAX_PARTICLES) {
    this.capacity = capacity;
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.vx = new Float32Array(capacity);
    this.vy = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.radius = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.colorIndex = new Uint8Array(capacity);
  }

  spawnBurst(
    impact: Point2D,
    tangent: Point2D,
    normal: Point2D,
    colorIndex: number,
    requestedCount: number,
    directionSign: 1 | -1,
    reducedMotion = false
  ): void {
    const count = reducedMotion
      ? Math.max(2, Math.floor(requestedCount * 0.25))
      : requestedCount;

    for (let i = 0; i < count; i++) {
      let idx = this.count;
      if (idx >= this.capacity) {
        // Overwrite oldest-like slot deterministically when full
        idx = i % this.capacity;
      } else {
        this.count++;
      }

      const spread = (Math.random() - 0.5) * 70;
      const perpSpeed = (40 + Math.random() * 120) * directionSign * (Math.random() < 0.2 ? -0.6 : 1);
      const tangSpeed = (Math.random() - 0.5) * 110;
      const lifetime = 0.35 + Math.random() * 0.3;

      this.x[idx] = impact.x + tangent.x * spread;
      this.y[idx] = impact.y + tangent.y * spread;
      this.vx[idx] = normal.x * perpSpeed + tangent.x * tangSpeed;
      this.vy[idx] = normal.y * perpSpeed + tangent.y * tangSpeed;
      this.life[idx] = lifetime;
      this.maxLife[idx] = lifetime;
      this.radius[idx] = 4 + Math.random() * 5.5;
      this.alpha[idx] = 1;
      this.colorIndex[idx] = colorIndex & 3;
    }
  }

  step(dt: number): void {
    const clampedDt = Math.min(dt, 0.05);
    let i = 0;
    while (i < this.count) {
      const nextLife = this.life[i]! - clampedDt;
      if (nextLife <= 0) {
        // Swap-remove with last active particle
        const last = this.count - 1;
        this.x[i] = this.x[last]!;
        this.y[i] = this.y[last]!;
        this.vx[i] = this.vx[last]!;
        this.vy[i] = this.vy[last]!;
        this.life[i] = this.life[last]!;
        this.maxLife[i] = this.maxLife[last]!;
        this.radius[i] = this.radius[last]!;
        this.alpha[i] = this.alpha[last]!;
        this.colorIndex[i] = this.colorIndex[last]!;
        this.count = last;
        continue;
      }

      this.life[i] = nextLife;
      this.vy[i] = this.vy[i]! + this.gravity * clampedDt;
      this.x[i] = this.x[i]! + this.vx[i]! * clampedDt;
      this.y[i] = this.y[i]! + this.vy[i]! * clampedDt;
      this.alpha[i] = nextLife / Math.max(this.maxLife[i]!, 0.001);
      i++;
    }
  }

  clear(): void {
    this.count = 0;
  }

  snapshot(): ParticleSnapshot {
    return {
      count: this.count,
      x: this.x,
      y: this.y,
      alpha: this.alpha,
      radius: this.radius,
      colorIndex: this.colorIndex,
    };
  }
}
