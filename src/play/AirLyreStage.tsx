import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Camera, Music2, Volume2 } from "lucide-react";
import { PluckSynth } from "../lib/audio/pluckSynth";
import { withBase } from "../lib/paths";
import { HandLandmarkSmoother } from "../lib/filters/oneEuroFilter";
import {
  computePinchGap3D,
  getResponsiveThresholds,
  projectLandmarkToScreen,
} from "../lib/physics/geometry";
import { StringEngine } from "../lib/physics/stringEngine";
import { Canvas2DRenderer } from "../lib/renderer/canvas2dRenderer";
import type {
  FacingMode,
  HudLogEntry,
  Point2D,
  Point3D,
  ScaleId,
  TrackedHandState,
} from "../lib/types";
import {
  DROPOUT_GRACE_FRAMES,
  matchHandsOptimal,
  type DetectedHandInput,
} from "../lib/vision/handMatcher";
import {
  disposeHandTracker,
  getHandTracker,
  isModelCachedOffline,
  type TrackingDelegate,
} from "../lib/vision/handTracker";
import { ControlBar } from "./ControlBar";
import { LiveTrackingHud, type TelemetrySnapshot } from "./LiveTrackingHud";

const PINCH_ENTER_GAP = 0.28;
const PINCH_EXIT_GAP = 0.35;
const MAX_LOGS = 10;
const HUD_FLUSH_INTERVAL_MS = 100; // 10 Hz
const IDLE_LOG_SAMPLE_MS = 250; // 4 Hz

type StageMode = "gate" | "loading" | "camera" | "touch";

export function AirLyreStage() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const rendererRef = useRef<Canvas2DRenderer | null>(null);
  const engineRef = useRef<StringEngine | null>(null);
  const synthRef = useRef<PluckSynth | null>(null);
  const smootherRef = useRef<HandLandmarkSmoother>(new HandLandmarkSmoother());
  const handsRef = useRef<TrackedHandState[]>([]);
  const nextLogIdRef = useRef(1);
  const logsBufferRef = useRef<HudLogEntry[]>([]);
  const pointersRef = useRef(
    new Map<number, { x: number; y: number; ts: number }>()
  );
  const metricsRef = useRef({
    fps: 0,
    inferenceMs: 0,
    lastVideoTime: -1,
    lastVisionTs: 0,
    lastIdleLogTs: 0,
    lastHudFlushTs: 0,
    frameCount: 0,
    fpsWindowStart: 0,
  });
  const fadeTimerRef = useRef<number | null>(null);

  const [mode, setMode] = useState<StageMode>("gate");
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadStage, setLoadStage] = useState("Preparing...");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [scaleId, setScaleId] = useState<ScaleId>("ab_major");
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [showHud, setShowHud] = useState(true);
  const [facingMode, setFacingMode] = useState<FacingMode>("user");
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [delegate, setDelegate] = useState<TrackingDelegate | null>(null);
  const [offlineReady, setOfflineReady] = useState(false);
  const [needsAudioResume, setNeedsAudioResume] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [announcement, setAnnouncement] = useState("");
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>({
    fps: 0,
    inferenceMs: 0,
    handsCount: 0,
    pointsCount: 0,
    stringsCount: 0,
    delegate: null,
    logs: [],
  });

  const showSkeletonRef = useRef(showSkeleton);
  showSkeletonRef.current = showSkeleton;
  const facingModeRef = useRef(facingMode);
  facingModeRef.current = facingMode;
  const delegateRef = useRef(delegate);
  delegateRef.current = delegate;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const pushLog = useCallback((entry: HudLogEntry) => {
    const next = [...logsBufferRef.current, entry];
    if (next.length > MAX_LOGS) {
      next.splice(0, next.length - MAX_LOGS);
    }
    logsBufferRef.current = next;
  }, []);

  const pushLocalLog = useCallback(
    (leftText: string, rightText: string, tone: HudLogEntry["tone"]) => {
      pushLog({
        id: nextLogIdRef.current++,
        leftText,
        rightText,
        tone,
      });
    },
    [pushLog]
  );

  const wakeControls = useCallback(() => {
    setControlsVisible(true);
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
    }
    fadeTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 4500);
  }, []);

  const requestWakeLock = useCallback(async () => {
    if (!("wakeLock" in navigator)) return;
    try {
      if (wakeLockRef.current) return;
      wakeLockRef.current = await navigator.wakeLock.request("screen");
      wakeLockRef.current.addEventListener("release", () => {
        wakeLockRef.current = null;
      });
    } catch {
      // Ignore unsupported / battery-saver rejections
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
      } catch {
        // ignore
      }
      wakeLockRef.current = null;
    }
  }, []);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCameraStream = useCallback(
    async (desiredFacing: FacingMode, deviceId?: string | null) => {
      stopCameraStream();
      const isMobile =
        window.innerWidth < 768 ||
        window.matchMedia("(pointer: coarse)").matches;

      const videoConstraints: MediaTrackConstraints = deviceId
        ? {
            deviceId: { exact: deviceId },
            width: { ideal: isMobile ? 640 : 1280 },
            height: { ideal: isMobile ? 480 : 720 },
            frameRate: { ideal: 30, max: 30 },
          }
        : {
            facingMode: { ideal: desiredFacing },
            width: { ideal: isMobile ? 640 : 1280 },
            height: { ideal: isMobile ? 480 : 720 },
            frameRate: { ideal: 30, max: 30 },
          };

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: videoConstraints,
      });
      streamRef.current = stream;

      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
      }

      if (navigator.mediaDevices?.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const cams = devices.filter((d) => d.kind === "videoinput");
        setVideoDevices(cams);
        const activeTrack = stream.getVideoTracks()[0];
        const settings = activeTrack?.getSettings();
        if (settings?.deviceId) {
          setActiveDeviceId(settings.deviceId);
        }
      }
    },
    [stopCameraStream]
  );

  // Initialize shared synth, physics engine, and Canvas 2D renderer
  useEffect(() => {
    const synth = new PluckSynth();
    synthRef.current = synth;
    const unsubSynth = synth.onStatusChange((status) => {
      setNeedsAudioResume(status.needsResume);
    });

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    const engine = new StringEngine({
      scaleId: "ab_major",
      reducedMotion,
      callbacks: {
        onPluck: (ev) => synth.triggerPluck(ev.freqHz, ev.gain),
        onLog: (entry) => pushLog(entry),
      },
    });
    engineRef.current = engine;

    const canvas = canvasRef.current;
    if (canvas) {
      const renderer = new Canvas2DRenderer(canvas);
      rendererRef.current = renderer;
      renderer.resize(
        window.innerWidth,
        window.innerHeight,
        Math.min(window.devicePixelRatio || 1, 2)
      );
    }

    void isModelCachedOffline().then(setOfflineReady);

    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      rendererRef.current?.resize(w, h, Math.min(window.devicePixelRatio || 1, 2));
      engineRef.current?.syncViewport(w, h);
    };
    window.addEventListener("resize", onResize);

    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onMotion = (e: MediaQueryListEvent) => {
      engine.setReducedMotion(e.matches);
    };
    mq.addEventListener("change", onMotion);

    const onVisibility = () => {
      if (document.hidden) {
        void releaseWakeLock();
      } else {
        void synth.resumeIfNeeded();
        if (modeRef.current === "camera") {
          void requestWakeLock();
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.removeEventListener("resize", onResize);
      mq.removeEventListener("change", onMotion);
      document.removeEventListener("visibilitychange", onVisibility);
      if (fadeTimerRef.current !== null) window.clearTimeout(fadeTimerRef.current);
      void releaseWakeLock();
      stopCameraStream();
      disposeHandTracker();
      rendererRef.current?.dispose();
      unsubSynth();
      synth.dispose();
    };
  }, [pushLog, releaseWakeLock, requestWakeLock, stopCameraStream]);

  // Main render + decoupled vision loop
  useEffect(() => {
    if (mode !== "camera" && mode !== "touch") return;

    let rafId = 0;
    let lastFrameTs = performance.now();
    metricsRef.current.fpsWindowStart = lastFrameTs;
    metricsRef.current.frameCount = 0;

    const tick = async (now: number) => {
      if (document.hidden) {
        lastFrameTs = now;
        rafId = requestAnimationFrame(tick);
        return;
      }

      const dtSec = Math.min((now - lastFrameTs) / 1000, 0.05);
      lastFrameTs = now;

      const viewW = window.innerWidth;
      const viewH = window.innerHeight;
      const engine = engineRef.current;
      const renderer = rendererRef.current;
      const video = videoRef.current;

      // Vision inference (~30 Hz, gated on new video frame timestamp)
      if (
        mode === "camera" &&
        video &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.currentTime !== metricsRef.current.lastVideoTime
      ) {
        metricsRef.current.lastVideoTime = video.currentTime;
        const tracker = await getHandTracker().catch(() => null);

        if (tracker && engine) {
          const infStart = performance.now();
          const result = tracker.landmarker.detectForVideo(video, now);
          const infMs = performance.now() - infStart;
          metricsRef.current.inferenceMs = infMs;

          const mirrored = facingModeRef.current === "user";
          const videoW = video.videoWidth;
          const videoH = video.videoHeight;
          const thresholds = getResponsiveThresholds(viewW, viewH);
          const visionDt =
            metricsRef.current.lastVisionTs > 0
              ? (now - metricsRef.current.lastVisionTs) / 1000
              : 1 / 30;
          metricsRef.current.lastVisionTs = now;

          const rawLandmarks = result.landmarks ?? [];
          const rawWorld = result.worldLandmarks ?? [];
          const rawHandedness = result.handedness ?? [];

          const detections: DetectedHandInput[] = rawLandmarks.map((lm, i) => {
            const wrist = lm[0]!;
            const wristScreen = projectLandmarkToScreen(
              wrist.x,
              wrist.y,
              videoW,
              videoH,
              viewW,
              viewH,
              mirrored
            );
            const hCat = rawHandedness[i]?.[0];
            const label =
              hCat?.categoryName === "Left" || hCat?.categoryName === "Right"
                ? hCat.categoryName
                : "Unknown";
            return {
              wristScreen,
              handedness: label,
              handednessScore: hCat?.score ?? 0,
            };
          });

          const existing = handsRef.current;
          const match = matchHandsOptimal(
            existing,
            detections,
            visionDt,
            thresholds.diag
          );

          const nextHands: TrackedHandState[] = [];

          // 1. Update matched existing slots
          for (const pair of match.matched) {
            const slot = existing.find((h) => h.id === pair.slotId)!;
            const detIdx = pair.detectionIndex;
            const normRaw = rawLandmarks[detIdx] as Point3D[];
            const worldPts = (rawWorld[detIdx] as Point3D[] | undefined) ?? null;

            const smoothedNorm = smootherRef.current.filter(slot.id, normRaw, now);
            const screenPts: Point2D[] = smoothedNorm.map((p) =>
              projectLandmarkToScreen(
                p.x,
                p.y,
                videoW,
                videoH,
                viewW,
                viewH,
                mirrored
              )
            );
            const rawScreenPts: Point2D[] = normRaw.map((p) =>
              projectLandmarkToScreen(
                p.x,
                p.y,
                videoW,
                videoH,
                viewW,
                viewH,
                mirrored
              )
            );
            // Keep swept fingertip positions unfiltered for zero-lag pluck attacks
            for (const tipIdx of [8, 12, 16, 20]) {
              if (rawScreenPts[tipIdx]) {
                screenPts[tipIdx] = rawScreenPts[tipIdx]!;
              }
            }

            const prevWrist = slot.landmarksScreen[0];
            const currWrist = screenPts[0];
            if (prevWrist && currWrist && visionDt > 0.004) {
              slot.wristVelPx = {
                x: (currWrist.x - prevWrist.x) / visionDt,
                y: (currWrist.y - prevWrist.y) / visionDt,
              };
            }

            const gap = computePinchGap3D(worldPts, normRaw, videoW, videoH);
            const wasPinching = slot.isPinching;
            const isPinching = wasPinching
              ? gap < PINCH_EXIT_GAP
              : gap <= PINCH_ENTER_GAP;

            const thumb = screenPts[4] ?? { x: 0, y: 0 };
            const index = screenPts[8] ?? { x: 0, y: 0 };

            slot.handedness = detections[detIdx]!.handedness;
            slot.landmarksNorm = smoothedNorm;
            slot.landmarksScreen = screenPts;
            slot.worldLandmarks = worldPts;
            slot.pinchGap = gap;
            slot.isPinching = isPinching;
            slot.pinchMidpoint = {
              x: (thumb.x + index.x) * 0.5,
              y: (thumb.y + index.y) * 0.5,
            };
            slot.missedFrames = 0;
            slot.justAcquired = false;
            nextHands.push(slot);
          }

          // 2. Apply grace period to dropped slots
          for (const droppedId of match.droppedSlotIds) {
            const slot = existing.find((h) => h.id === droppedId)!;
            slot.missedFrames++;
            if (slot.missedFrames <= DROPOUT_GRACE_FRAMES) {
              nextHands.push(slot);
            } else {
              engine.handleHandDropped(slot, existing, viewW, viewH, now);
              smootherRef.current.resetSlot(slot.id);
            }
          }

          // 3. Allocate slots (0 or 1) for new detections
          for (const detIdx of match.unmatchedDetectionIndices) {
            const freeSlotId = [0, 1].find(
              (id) => !nextHands.some((h) => h.id === id)
            );
            if (freeSlotId === undefined) continue;

            const normRaw = rawLandmarks[detIdx] as Point3D[];
            const worldPts = (rawWorld[detIdx] as Point3D[] | undefined) ?? null;
            smootherRef.current.resetSlot(freeSlotId);
            const smoothedNorm = smootherRef.current.filter(
              freeSlotId,
              normRaw,
              now
            );
            const screenPts = smoothedNorm.map((p) =>
              projectLandmarkToScreen(
                p.x,
                p.y,
                videoW,
                videoH,
                viewW,
                viewH,
                mirrored
              )
            );
            const gap = computePinchGap3D(worldPts, normRaw, videoW, videoH);
            const thumb = screenPts[4] ?? { x: 0, y: 0 };
            const index = screenPts[8] ?? { x: 0, y: 0 };

            const newHand: TrackedHandState = {
              id: freeSlotId,
              handedness: detections[detIdx]!.handedness,
              landmarksScreen: screenPts,
              landmarksNorm: smoothedNorm,
              worldLandmarks: worldPts,
              wristVelPx: { x: 0, y: 0 },
              missedFrames: 0,
              pinchGap: gap,
              isPinching: gap <= PINCH_ENTER_GAP,
              pinchMidpoint: {
                x: (thumb.x + index.x) * 0.5,
                y: (thumb.y + index.y) * 0.5,
              },
              pluckUnlockAt: 0,
              prevFingertips: {},
              role: { kind: "IDLE" },
              justAcquired: true,
            };
            nextHands.push(newHand);
            pushLocalLog("new hand, 21 points", "follow it", "green");
          }

          handsRef.current = nextHands;
          engine.updateHands(nextHands, viewW, viewH, now, videoW, videoH);

          // Sample idle index-tip coordinate log at max 4 Hz
          if (
            nextHands.length > 0 &&
            now - metricsRef.current.lastIdleLogTs >= IDLE_LOG_SAMPLE_MS
          ) {
            const first = nextHands[0]!;
            const tip = first.landmarksNorm[8];
            if (tip && !first.isPinching && first.role.kind === "IDLE") {
              metricsRef.current.lastIdleLogTs = now;
              pushLocalLog(
                `index tip ${tip.x.toFixed(3)}, ${tip.y.toFixed(3)}`,
                `gap ${first.pinchGap.toFixed(2)}`,
                "neutral"
              );
            }
          }
        }
      }

      // Physics & Canvas 2D render at 60 Hz
      if (engine && renderer) {
        engine.stepPhysics(dtSec);
        const thresholds = getResponsiveThresholds(viewW, viewH);
        renderer.render(
          {
            width: viewW,
            height: viewH,
            strings: engine.strings,
            hands: handsRef.current,
            showSkeleton: showSkeletonRef.current && mode === "camera",
            endpointHitRadius: thresholds.endpointHitRadius,
            hoveredEndpoints: engine.hoveredEndpoints,
          },
          engine.particles.snapshot()
        );
      }

      // FPS counter
      metricsRef.current.frameCount++;
      const elapsed = now - metricsRef.current.fpsWindowStart;
      if (elapsed >= 500) {
        metricsRef.current.fps = Math.round(
          (metricsRef.current.frameCount * 1000) / elapsed
        );
        metricsRef.current.frameCount = 0;
        metricsRef.current.fpsWindowStart = now;
      }

      // Throttled 10 Hz HUD snapshot update
      if (now - metricsRef.current.lastHudFlushTs >= HUD_FLUSH_INTERVAL_MS) {
        metricsRef.current.lastHudFlushTs = now;
        const activeHands = handsRef.current.filter((h) => h.missedFrames === 0);
        setTelemetry({
          fps: metricsRef.current.fps,
          inferenceMs: metricsRef.current.inferenceMs,
          handsCount: activeHands.length,
          pointsCount: activeHands.length * 21,
          stringsCount: engine?.strings.length ?? 0,
          delegate: delegateRef.current,
          logs: [...logsBufferRef.current],
        });
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [mode, pushLocalLog]);

  const handleEnableCamera = async () => {
    setErrorMsg(null);
    setMode("loading");
    setLoadProgress(5);
    setLoadStage("Unlocking audio...");

    try {
      await synthRef.current?.unlock();
      setLoadProgress(12);
      setLoadStage("Requesting camera access...");
      await startCameraStream(facingMode);

      const tracker = await getHandTracker((pct, stage) => {
        setLoadProgress(pct);
        setLoadStage(stage);
      });
      setDelegate(tracker.delegate);
      setOfflineReady(tracker.offlineCached || (await isModelCachedOffline()));
      if (tracker.delegate === "CPU") {
        setAnnouncement(
          "GPU tracking unavailable. Running on CPU with reduced frame rate."
        );
      }

      await requestWakeLock();
      setMode("camera");
      wakeControls();
    } catch (err) {
      stopCameraStream();
      const message =
        err instanceof Error
          ? err.message
          : "Camera access was denied or unavailable.";
      setErrorMsg(message);
      setMode("gate");
    }
  };

  const handleStartTouchMode = async () => {
    setErrorMsg(null);
    await synthRef.current?.unlock();
    engineRef.current?.spawnHarpPreset(window.innerWidth, window.innerHeight);
    setMode("touch");
    wakeControls();
    setAnnouncement("Touch harp preset active. Swipe across strings to play.");
  };

  const handleScaleChange = useCallback((nextScale: ScaleId) => {
    setScaleId(nextScale);
    engineRef.current?.setScale(
      nextScale,
      window.innerWidth,
      window.innerHeight
    );
    setAnnouncement(`Scale changed to ${nextScale.replace("_", " ")}.`);
  }, []);

  const handleClear = useCallback(() => {
    engineRef.current?.clear();
    pushLocalLog("clear", "all strings removed", "neutral");
    setAnnouncement("All strings cleared.");
  }, [pushLocalLog]);

  const handleSpawnPreset = useCallback(() => {
    engineRef.current?.spawnHarpPreset(window.innerWidth, window.innerHeight);
    pushLocalLog("preset", "4-string harp spawned", "cyan");
    setAnnouncement("Spawned 4-string harp preset.");
  }, [pushLocalLog]);

  const handleFlipCamera = useCallback(async () => {
    if (videoDevices.length > 1 && !window.matchMedia("(pointer: coarse)").matches) {
      const idx = videoDevices.findIndex((d) => d.deviceId === activeDeviceId);
      const nextDev = videoDevices[(idx + 1) % videoDevices.length];
      if (nextDev) {
        await startCameraStream(facingMode, nextDev.deviceId);
        setActiveDeviceId(nextDev.deviceId);
        setAnnouncement("Switched camera input.");
        return;
      }
    }
    const nextFacing: FacingMode = facingMode === "user" ? "environment" : "user";
    setFacingMode(nextFacing);
    await startCameraStream(nextFacing);
    setAnnouncement(
      nextFacing === "user" ? "Front camera active." : "Rear camera active."
    );
  }, [activeDeviceId, facingMode, startCameraStream, videoDevices]);

  // Keyboard shortcuts (safe: ignores inputs/selects, never binds Space)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (modeRef.current !== "camera" && modeRef.current !== "touch") return;

      const key = e.key.toLowerCase();
      if (key === "p") {
        handleSpawnPreset();
      } else if (key === "c" || key === "delete") {
        handleClear();
      } else if (key === "s") {
        setShowSkeleton((v) => !v);
      } else if (key === "h") {
        setShowHud((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleClear, handleSpawnPreset]);

  // Allow pointer/touch strumming on the canvas (great for 1-hand mobile & no-camera fallback)
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    wakeControls();
    void synthRef.current?.resumeIfNeeded();
    pointersRef.current.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      ts: performance.now(),
    });
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const curr = {
      x: e.clientX,
      y: e.clientY,
      ts: performance.now(),
    };
    const prev = pointersRef.current.get(e.pointerId);
    pointersRef.current.set(e.pointerId, curr);
    if (!prev || !engineRef.current) return;
    const dtSec = (curr.ts - prev.ts) / 1000;
    if (dtSec > 0.001 && dtSec < 0.2) {
      engineRef.current.pluckByPointerSegment(
        prev,
        curr,
        dtSec,
        String(e.pointerId),
        curr.ts,
        window.innerWidth,
        window.innerHeight,
        80
      );
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
  };

  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-obsidian select-none">
      {/* Centralized polite screen-reader announcer */}
      <div role="status" aria-live="polite" className="visually-hidden">
        {announcement}
      </div>

      {/* Webcam feed (object-cover, mirrored only for front camera) */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 h-full w-full object-cover ${
          facingMode === "user" ? "scale-x-[-1]" : ""
        } ${mode === "camera" ? "opacity-100" : "opacity-0"}`}
      />

      {/* Ambient dark backdrop when running without camera */}
      {mode !== "camera" && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 50% 45%, rgba(200,244,255,0.09) 0%, rgba(16,18,23,0.4) 45%, #07080a 80%)",
          }}
        />
      )}

      {/* AR Canvas 2D overlay */}
      <canvas
        ref={canvasRef}
        aria-label="AirLyre interactive string stage"
        className="absolute inset-0 z-10 block h-full w-full touch-none"
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
      />

      {/* Active controls & telemetry HUD */}
      {(mode === "camera" || mode === "touch") && (
        <>
          <ControlBar
            scaleId={scaleId}
            onScaleChange={handleScaleChange}
            onClear={handleClear}
            onSpawnPreset={handleSpawnPreset}
            showSkeleton={showSkeleton}
            onToggleSkeleton={() => setShowSkeleton((v) => !v)}
            showHud={showHud}
            onToggleHud={() => setShowHud((v) => !v)}
            canFlipCamera={mode === "camera" && videoDevices.length > 1}
            onFlipCamera={() => void handleFlipCamera()}
            offlineReady={offlineReady}
            visible={controlsVisible}
            onInteract={wakeControls}
          />

          <LiveTrackingHud data={telemetry} visible={showHud} />

          {/* CPU fallback warning */}
          {mode === "camera" && delegate === "CPU" && (
            <div className="fixed top-16 left-4 z-30 rounded-full border border-amber-400/35 bg-black/75 px-3 py-1 font-mono text-[11px] text-amber-300 backdrop-blur-xs">
              CPU tracking active — frame rate may be lower
            </div>
          )}

          {/* iOS interrupted audio resume pill */}
          {needsAudioResume && (
            <button
              type="button"
              onClick={() => void synthRef.current?.resumeIfNeeded()}
              className="touch-target fixed top-4 right-4 z-30 inline-flex items-center gap-1.5 rounded-full border border-string-gold/40 bg-black/80 px-3.5 py-2 font-mono text-xs text-string-gold backdrop-blur-xs"
            >
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Tap to resume audio</span>
            </button>
          )}

          {/* Subtle onboarding hint when no strings exist yet */}
          {telemetry.stringsCount === 0 && (
            <div className="pointer-events-none fixed inset-x-0 bottom-24 z-20 flex justify-center px-4 sm:bottom-12">
              <p className="rounded-full border border-white/15 bg-black/65 px-4 py-2 font-mono text-xs text-ink/90 backdrop-blur-xs">
                Pinch both hands to pull a string — or press P for Harp Preset
              </p>
            </div>
          )}
        </>
      )}

      {/* Permission & Audio Unlock Gate */}
      {mode === "gate" && (
        <section className="relative z-40 flex h-full w-full items-center justify-center p-5">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-chassis/92 p-7 backdrop-blur-xl">
            <a
              href={withBase("")}
              className="inline-flex items-center gap-1.5 font-mono text-xs text-slate-muted transition-colors hover:text-ink"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>AirLyre</span>
            </a>

            <h1 className="mt-5 text-2xl font-medium tracking-tight text-ink sm:text-3xl">
              Enable camera &amp; play
            </h1>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-muted">
              Video stays 100% on your device. Tapping below grants webcam
              access, unlocks Web Audio, and loads the local hand-tracking
              model once for offline use.
            </p>

            {errorMsg && (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-red-400/35 bg-red-950/40 px-3.5 py-2.5 text-xs text-red-200"
              >
                {errorMsg}
              </div>
            )}

            <div className="mt-6 flex flex-col gap-3">
              <button
                type="button"
                onClick={() => void handleEnableCamera()}
                className="touch-target inline-flex w-full items-center justify-center gap-2 rounded-full bg-ink px-5 py-3 text-sm font-medium text-obsidian transition-colors hover:bg-string-cyan"
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
                <span>Enable Camera &amp; Play</span>
              </button>

              <button
                type="button"
                onClick={() => void handleStartTouchMode()}
                className="touch-target inline-flex w-full items-center justify-center gap-2 rounded-full border border-white/18 bg-white/5 px-5 py-3 text-sm font-medium text-ink transition-colors hover:bg-white/10"
              >
                <Music2 className="h-4 w-4" aria-hidden="true" />
                <span>Play with preset (no camera)</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Asset Download & Initialization Progress */}
      {mode === "loading" && (
        <section className="relative z-40 flex h-full w-full items-center justify-center p-5">
          <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-chassis/92 p-7 text-center backdrop-blur-xl">
            <h1 className="text-lg font-medium text-ink">Starting AirLyre</h1>
            <p className="mt-2 font-mono text-xs text-slate-muted">{loadStage}</p>
            <progress
              value={loadProgress}
              max={100}
              aria-label="Loading hand tracking model"
              className="mt-5 h-2 w-full overflow-hidden rounded-full bg-white/10 accent-string-cyan"
            />
            <p className="mt-2 font-mono text-[11px] text-string-cyan">
              {loadProgress}%
            </p>
          </div>
        </section>
      )}
    </main>
  );
}
