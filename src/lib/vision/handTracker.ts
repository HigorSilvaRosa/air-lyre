import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import { withBase } from "../paths";

export type TrackingDelegate = "GPU" | "CPU";

export interface HandTrackerHandle {
  landmarker: HandLandmarker;
  delegate: TrackingDelegate;
  offlineCached: boolean;
}

const WASM_BASE_PATH = withBase("wasm");
const MODEL_PATH = withBase("models/hand_landmarker.task");

async function fetchModelWithProgress(
  url: string,
  onProgress?: (percent: number) => void
): Promise<{ buffer: Uint8Array; fromCache: boolean }> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to load hand tracking model: HTTP ${res.status}`);
  }

  const totalHeader = res.headers.get("content-length");
  const totalBytes = totalHeader ? Number(totalHeader) : 0;
  const fromCache = res.headers.get("x-sw-cache") === "hit";

  if (!res.body) {
    const arr = new Uint8Array(await res.arrayBuffer());
    onProgress?.(100);
    return { buffer: arr, fromCache };
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      if (totalBytes > 0) {
        onProgress?.(Math.min(99, Math.round((received / totalBytes) * 100)));
      }
    }
  }

  const combined = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  onProgress?.(100);
  return { buffer: combined, fromCache };
}

let cachedHandle: HandTrackerHandle | null = null;
let initPromise: Promise<HandTrackerHandle> | null = null;

export async function isModelCachedOffline(): Promise<boolean> {
  if (!("caches" in window)) return false;
  try {
    const cache = await caches.open("airlyre-mediapipe-models-v1");
    const match = await cache.match(MODEL_PATH);
    return Boolean(match);
  } catch {
    return false;
  }
}

export async function getHandTracker(
  onProgress?: (percent: number, stage: string) => void
): Promise<HandTrackerHandle> {
  if (cachedHandle) return cachedHandle;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    onProgress?.(5, "Initializing vision runtime...");
    const vision = await FilesetResolver.forVisionTasks(WASM_BASE_PATH);

    onProgress?.(15, "Loading hand tracking model...");
    const { buffer } = await fetchModelWithProgress(MODEL_PATH, (pct) => {
      const scaled = 15 + Math.round(pct * 0.72);
      onProgress?.(scaled, `Loading model (${pct}%)...`);
    });

    onProgress?.(90, "Starting GPU delegate...");
    let landmarker: HandLandmarker;
    let delegate: TrackingDelegate = "GPU";

    try {
      landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetBuffer: buffer,
          delegate: "GPU",
        },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    } catch {
      delegate = "CPU";
      onProgress?.(94, "Falling back to CPU tracking...");
      landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetBuffer: buffer,
          delegate: "CPU",
        },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    }

    onProgress?.(100, "Ready");
    const offlineCached = await isModelCachedOffline();
    cachedHandle = { landmarker, delegate, offlineCached };
    return cachedHandle;
  })();

  try {
    return await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}

export function disposeHandTracker(): void {
  if (cachedHandle) {
    cachedHandle.landmarker.close();
    cachedHandle = null;
  }
  initPromise = null;
}
