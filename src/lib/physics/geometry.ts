import type { Point2D, Point3D } from "../types";

export interface ResponsiveThresholds {
  refSpan: number;
  diag: number;
  endpointHitRadius: number;
  deleteCollapseThreshold: number;
  minDraftLength: number;
  minPluckSpeed: number;
  maxPluckGainSpeed: number;
  maxSanitySpeed: number;
  waveScale: number;
}

export interface SegmentIntersectionResult {
  hit: boolean;
  point: Point2D;
  sign: 1 | -1;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function getResponsiveThresholds(
  viewW: number,
  viewH: number
): ResponsiveThresholds {
  const safeW = Math.max(viewW, 1);
  const safeH = Math.max(viewH, 1);
  const refSpan = Math.min(safeW, safeH);
  const diag = Math.hypot(safeW, safeH);

  return {
    refSpan,
    diag,
    endpointHitRadius: clamp(0.06 * refSpan, 28, 48),
    deleteCollapseThreshold: clamp(0.085 * refSpan, 36, 60),
    minDraftLength: clamp(0.11 * refSpan, 48, 80),
    minPluckSpeed: clamp(0.42 * refSpan, 180, 320),
    maxPluckGainSpeed: clamp(4.8 * refSpan, 2000, 3800),
    maxSanitySpeed: 8.0 * refSpan,
    waveScale: clamp(refSpan / 720, 0.55, 1.15),
  };
}

/**
 * Projects a normalized [0..1] MediaPipe image landmark onto screen CSS pixels
 * matching CSS `object-cover` video layout.
 */
export function projectLandmarkToScreen(
  normX: number,
  normY: number,
  videoW: number,
  videoH: number,
  viewW: number,
  viewH: number,
  mirrored: boolean
): Point2D {
  const safeVW = Math.max(videoW, 1);
  const safeVH = Math.max(videoH, 1);
  const scale = Math.max(viewW / safeVW, viewH / safeVH);
  const scaledW = safeVW * scale;
  const scaledH = safeVH * scale;
  const offsetX = (viewW - scaledW) / 2;
  const offsetY = (viewH - scaledH) / 2;

  const mx = mirrored ? 1 - normX : normX;
  return {
    x: mx * scaledW + offsetX,
    y: normY * scaledH + offsetY,
  };
}

export function dist2D(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function dist3D(a: Point3D, b: Point3D): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function getMetricLandmarks(
  worldLandmarks: Point3D[] | null,
  landmarksNorm: Point3D[],
  videoW: number,
  videoH: number
): Point3D[] {
  if (worldLandmarks && worldLandmarks.length >= 21) {
    return worldLandmarks;
  }
  const safeVW = Math.max(videoW, 1);
  const safeVH = Math.max(videoH, 1);
  return landmarksNorm.map((p) => ({
    x: p.x * safeVW,
    y: p.y * safeVH,
    z: p.z * safeVW,
  }));
}

/**
 * Scale-invariant 3D pinch gap: ||thumbTip(4) - indexTip(8)|| / ||wrist(0) - middleMCP(9)||.
 * Uses MediaPipe metric worldLandmarks when available to stay immune to aspect ratio and side-view foreshortening.
 */
export function computePinchGap3D(
  worldLandmarks: Point3D[] | null,
  landmarksNorm: Point3D[],
  videoW = 1280,
  videoH = 720
): number {
  const pts = getMetricLandmarks(worldLandmarks, landmarksNorm, videoW, videoH);
  const wrist = pts[0];
  const thumbTip = pts[4];
  const indexTip = pts[8];
  const middleMcp = pts[9];
  if (!wrist || !thumbTip || !indexTip || !middleMcp) return 1.0;

  const palmLen = dist3D(wrist, middleMcp);
  const pinchDist = dist3D(thumbTip, indexTip);
  return pinchDist / Math.max(palmLen, 1e-4);
}

/**
 * Returns true if the finger is extended using 3D PIP angle (> 120°)
 * or wrist-distance ratio (> 1.15x PIP distance).
 */
export function isFingerExtended3D(
  tipIdx: number,
  pipIdx: number,
  mcpIdx: number,
  worldLandmarks: Point3D[] | null,
  landmarksNorm: Point3D[],
  videoW = 1280,
  videoH = 720
): boolean {
  const pts = getMetricLandmarks(worldLandmarks, landmarksNorm, videoW, videoH);
  const wrist = pts[0];
  const mcp = pts[mcpIdx];
  const pip = pts[pipIdx];
  const tip = pts[tipIdx];
  if (!wrist || !mcp || !pip || !tip) return false;

  const wristToTip = dist3D(wrist, tip);
  const wristToPip = dist3D(wrist, pip);
  if (wristToTip > 1.15 * wristToPip) {
    return true;
  }

  // Fallback angle check at PIP joint
  const v1x = mcp.x - pip.x;
  const v1y = mcp.y - pip.y;
  const v1z = mcp.z - pip.z;
  const v2x = tip.x - pip.x;
  const v2y = tip.y - pip.y;
  const v2z = tip.z - pip.z;
  const mag1 = Math.hypot(v1x, v1y, v1z);
  const mag2 = Math.hypot(v2x, v2y, v2z);
  if (mag1 < 1e-5 || mag2 < 1e-5) return false;

  const cosTheta = clamp((v1x * v2x + v1y * v2y + v1z * v2z) / (mag1 * mag2), -1, 1);
  const angleDeg = (Math.acos(cosTheta) * 180) / Math.PI;
  return angleDeg > 120;
}

function cross2D(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

/**
 * Proper 2D swept segment intersection between motion segment p1->p2 and string segment q1->q2.
 */
export function segmentsIntersect(
  p1: Point2D,
  p2: Point2D,
  q1: Point2D,
  q2: Point2D
): SegmentIntersectionResult {
  const rx = p2.x - p1.x;
  const ry = p2.y - p1.y;
  const sx = q2.x - q1.x;
  const sy = q2.y - q1.y;

  const denom = cross2D(rx, ry, sx, sy);
  if (Math.abs(denom) < 1e-8) {
    return { hit: false, point: { x: 0, y: 0 }, sign: 1 };
  }

  const qpx = q1.x - p1.x;
  const qpy = q1.y - p1.y;
  const t = cross2D(qpx, qpy, sx, sy) / denom;
  const u = cross2D(qpx, qpy, rx, ry) / denom;

  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    const signCross = cross2D(sx, sy, rx, ry);
    return {
      hit: true,
      point: {
        x: p1.x + t * rx,
        y: p1.y + t * ry,
      },
      sign: signCross < 0 ? -1 : 1,
    };
  }

  return { hit: false, point: { x: 0, y: 0 }, sign: 1 };
}
