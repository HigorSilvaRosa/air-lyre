import {
  STRING_PALETTE,
  type ParticleSnapshot,
  type RenderFrameState,
  type StageRenderer,
} from "../types";

// Standard MediaPipe 21-landmark hand bone topology
const HAND_CONNECTIONS: readonly [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],       // Thumb
  [0, 5], [5, 6], [6, 7], [7, 8],       // Index
  [5, 9], [9, 10], [10, 11], [11, 12],  // Middle
  [9, 13], [13, 14], [14, 15], [15, 16], // Ring
  [13, 17], [17, 18], [18, 19], [19, 20], // Pinky
  [0, 17],                              // Palm base
];

function createSparkSprite(hexColor: string): HTMLCanvasElement {
  const size = 32;
  const off = document.createElement("canvas");
  off.width = size;
  off.height = size;
  const octx = off.getContext("2d");
  if (!octx) return off;

  const r = size / 2;
  const grad = octx.createRadialGradient(r, r, 0.5, r, r, r);
  grad.addColorStop(0, "#FFFFFF");
  grad.addColorStop(0.28, hexColor);
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");

  octx.fillStyle = grad;
  octx.fillRect(0, 0, size, size);
  return off;
}

export class Canvas2DRenderer implements StageRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly sparkSprites: HTMLCanvasElement[];
  private width = 1;
  private height = 1;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    // Standard alpha context — intentionally omit `desynchronized: true` over <video>
    // to prevent flickering / broken compositing on Chromium drivers.
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) {
      throw new Error("Could not acquire Canvas 2D rendering context.");
    }
    this.ctx = ctx;
    this.sparkSprites = STRING_PALETTE.map((hex) => createSparkSprite(hex));
  }

  resize(width: number, height: number, dpr: number): void {
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    const safeDpr = Math.max(1, Math.min(dpr, 2));

    this.width = safeW;
    this.height = safeH;
    this.dpr = safeDpr;

    this.canvas.width = Math.floor(safeW * safeDpr);
    this.canvas.height = Math.floor(safeH * safeDpr);
    this.canvas.style.width = `${safeW}px`;
    this.canvas.style.height = `${safeH}px`;
  }

  render(frame: RenderFrameState, particles: ParticleSnapshot): void {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    // 1. Optional MediaPipe skeleton overlay
    if (frame.showSkeleton && frame.hands.length > 0) {
      this.drawSkeletons(frame);
    }

    // 2. Damped standing-wave strings (3-pass additive glow, zero shadowBlur)
    this.drawStrings(frame);

    // 3. Pinch reticle rings
    if (frame.hands.length > 0) {
      this.drawPinchReticles(frame);
    }

    // 4. Pre-rendered spark particles
    if (particles.count > 0) {
      this.drawParticles(particles);
    }
  }

  private drawSkeletons(frame: RenderFrameState): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (const hand of frame.hands) {
      const lm = hand.landmarksScreen;
      if (lm.length < 21) continue;

      ctx.strokeStyle = "rgba(255, 59, 48, 0.85)";
      ctx.lineWidth = 2.25;
      ctx.beginPath();
      for (const [aIdx, bIdx] of HAND_CONNECTIONS) {
        const a = lm[aIdx];
        const b = lm[bIdx];
        if (!a || !b) continue;
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();

      ctx.fillStyle = "#39FF14";
      for (let i = 0; i < 21; i++) {
        const pt = lm[i];
        if (!pt) continue;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, i === 4 || i === 8 ? 3.8 : 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawStrings(frame: RenderFrameState): void {
    const ctx = this.ctx;
    const w = frame.width;
    const h = frame.height;

    ctx.save();
    ctx.lineCap = "round";

    for (const s of frame.strings) {
      const ax = s.aNorm.x * w;
      const ay = s.aNorm.y * h;
      const bx = s.bNorm.x * w;
      const by = s.bNorm.y * h;
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;

      const nx = -dy / len;
      const ny = dx / len;
      const displacement = s.waveAmplitude * Math.cos(s.wavePhase);
      const midX = (ax + bx) * 0.5;
      const midY = (ay + by) * 0.5;
      const ctrlX = midX + nx * displacement;
      const ctrlY = midY + ny * displacement;

      // Pass 1: Wide outer halo (additive)
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = s.color;
      ctx.globalAlpha = s.isDraft ? 0.1 : 0.14;
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo(ctrlX, ctrlY, bx, by);
      ctx.stroke();

      // Pass 2: Medium glow body (additive)
      ctx.globalAlpha = s.isDraft ? 0.28 : 0.35;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo(ctrlX, ctrlY, bx, by);
      ctx.stroke();

      // Pass 3: Crisp luminous core
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = "#FFFFFF";
      ctx.globalAlpha = s.isDraft ? 0.85 : 1.0;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo(ctrlX, ctrlY, bx, by);
      ctx.stroke();

      // Perpendicular 10px anchor end-caps
      const capHalf = 5;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.2;
      ctx.globalAlpha = s.isDraft ? 0.75 : 0.95;
      ctx.beginPath();
      ctx.moveTo(ax - nx * capHalf, ay - ny * capHalf);
      ctx.lineTo(ax + nx * capHalf, ay + ny * capHalf);
      ctx.moveTo(bx - nx * capHalf, by - ny * capHalf);
      ctx.lineTo(bx + nx * capHalf, by + ny * capHalf);
      ctx.stroke();

      // Endpoint hover / drag highlight rings
      for (const end of ["a", "b"] as const) {
        const isDragged = s.draggedBy[end] !== null;
        const isHovered = frame.hoveredEndpoints.some(
          (he) => he.stringId === s.id && he.end === end
        );
        if (isDragged || isHovered) {
          const ex = end === "a" ? ax : bx;
          const ey = end === "a" ? ay : by;
          ctx.beginPath();
          ctx.arc(ex, ey, isDragged ? 12 : 16, 0, Math.PI * 2);
          ctx.strokeStyle = isDragged ? "#38BDF8" : s.color;
          ctx.globalAlpha = isDragged ? 0.95 : 0.55;
          ctx.lineWidth = isDragged ? 2.2 : 1.5;
          ctx.stroke();
        }
      }

      // Floating note badge while drafting or actively dragging
      const activelyTuned =
        s.isDraft || s.draggedBy.a !== null || s.draggedBy.b !== null;
      if (activelyTuned) {
        this.drawNoteBadge(s.noteName, midX, midY - 18, s.color);
      }
    }

    ctx.restore();
  }

  private drawNoteBadge(
    label: string,
    x: number,
    y: number,
    accent: string
  ): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = '600 13px "JetBrains Mono Variable", "JetBrains Mono", monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const metrics = ctx.measureText(label);
    const padX = 8;
    const pillW = metrics.width + padX * 2;
    const pillH = 22;

    ctx.globalAlpha = 0.86;
    ctx.fillStyle = "#07080A";
    ctx.beginPath();
    ctx.roundRect(x - pillW / 2, y - pillH / 2, pillW, pillH, 999);
    ctx.fill();

    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.65;
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(label, x, y + 0.5);
    ctx.restore();
  }

  private drawPinchReticles(frame: RenderFrameState): void {
    const ctx = this.ctx;
    ctx.save();
    for (const hand of frame.hands) {
      const p = hand.pinchMidpoint;
      const locked = hand.role.kind === "POST_PULL_LOCKED";
      const radius = hand.isPinching ? 9 : 13;

      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = locked
        ? "#FBBF24"
        : hand.isPinching
          ? "#38BDF8"
          : "rgba(255, 255, 255, 0.35)";
      ctx.lineWidth = hand.isPinching ? 2.2 : 1.25;
      ctx.stroke();

      if (hand.isPinching) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = locked ? "#FBBF24" : "#C8F4FF";
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawParticles(particles: ParticleSnapshot): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    for (let i = 0; i < particles.count; i++) {
      const sprite = this.sparkSprites[particles.colorIndex[i]!]!;
      const r = particles.radius[i]!;
      const d = r * 2;
      ctx.globalAlpha = particles.alpha[i]!;
      ctx.drawImage(sprite, particles.x[i]! - r, particles.y[i]! - r, d, d);
    }

    ctx.restore();
  }

  dispose(): void {
    this.sparkSprites.length = 0;
  }
}
