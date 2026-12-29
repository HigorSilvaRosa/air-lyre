import { useEffect, useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { PluckSynth } from "../lib/audio/pluckSynth";
import { StringEngine } from "../lib/physics/stringEngine";
import { Canvas2DRenderer } from "../lib/renderer/canvas2dRenderer";

const HERO_MIDI_NOTES = [56, 63, 67, 72]; // Ab3, Eb4, G4, C5
const HERO_LABELS = ["Ab3", "Eb4", "G4", "C5"];

export function PlayableHeroCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<StringEngine | null>(null);
  const synthRef = useRef<PluckSynth | null>(null);
  const sizeRef = useRef({ width: 1280, height: 640 });
  const pointersRef = useRef(
    new Map<number, { x: number; y: number; ts: number }>()
  );

  const [muted, setMuted] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [lastNote, setLastNote] = useState<string | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    const synth = new PluckSynth();
    synthRef.current = synth;
    const unsubscribeSynth = synth.onStatusChange((status) => {
      setAudioUnlocked(status.isUnlocked);
    });

    const engine = new StringEngine({
      scaleId: "ab_major",
      reducedMotion,
      callbacks: {
        onPluck: (ev) => {
          synth.triggerPluck(ev.freqHz, ev.gain);
          setLastNote(ev.noteName);
        },
      },
    });
    engineRef.current = engine;

    const renderer = new Canvas2DRenderer(canvas);

    const applyResize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      sizeRef.current = { width: w, height: h };
      renderer.resize(w, h, Math.min(window.devicePixelRatio || 1, 2));
      engine.syncViewport(w, h);
    };

    applyResize();
    engine.spawnHarpPreset(
      sizeRef.current.width,
      sizeRef.current.height,
      HERO_MIDI_NOTES
    );

    const ro = new ResizeObserver(applyResize);
    ro.observe(container);

    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onMotionChange = (e: MediaQueryListEvent) => {
      engine.setReducedMotion(e.matches);
    };
    mq.addEventListener("change", onMotionChange);

    let rafId = 0;
    let prevTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min((now - prevTs) / 1000, 0.05);
      prevTs = now;
      engine.stepPhysics(dt);

      renderer.render(
        {
          width: sizeRef.current.width,
          height: sizeRef.current.height,
          strings: engine.strings,
          hands: [],
          showSkeleton: false,
          endpointHitRadius: 0,
          hoveredEndpoints: [],
        },
        engine.particles.snapshot()
      );
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      mq.removeEventListener("change", onMotionChange);
      unsubscribeSynth();
      renderer.dispose();
      synth.dispose();
    };
  }, []);

  const unlockAudio = () => {
    void synthRef.current?.unlock();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const engine = engineRef.current;
    if (!canvas || !engine) return;

    const rect = canvas.getBoundingClientRect();
    const curr = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      ts: performance.now(),
    };
    const prev = pointersRef.current.get(e.pointerId);
    pointersRef.current.set(e.pointerId, curr);

    if (prev) {
      const dtSec = (curr.ts - prev.ts) / 1000;
      if (dtSec > 0.001 && dtSec < 0.2) {
        engine.pluckByPointerSegment(
          prev,
          curr,
          dtSec,
          String(e.pointerId),
          curr.ts,
          sizeRef.current.width,
          sizeRef.current.height,
          80
        );
      }
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    unlockAudio();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    pointersRef.current.set(e.pointerId, {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      ts: performance.now(),
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
  };

  const handlePluckKey = (index: number) => {
    unlockAudio();
    engineRef.current?.pluckStringByIndex(
      index,
      sizeRef.current.width,
      sizeRef.current.height,
      0.74
    );
  };

  const toggleMute = () => {
    unlockAudio();
    const next = !muted;
    setMuted(next);
    synthRef.current?.setMuted(next);
  };

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden rounded-2xl border border-white/10 bg-[#07080a]"
    >
      {/* Subtle radial studio sheen behind the glowing strings */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 50% 48%, rgba(200,244,255,0.08) 0%, rgba(245,198,255,0.03) 38%, rgba(7,8,10,0) 72%)",
        }}
      />

      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="relative z-10 block h-full w-full cursor-crosshair touch-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerUp}
      />

      {/* Quiet bottom stage bar with accessible note buttons & audio status */}
      <div className="absolute right-4 bottom-4 left-4 z-20 flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex items-center gap-1.5"
          role="group"
          aria-label="Play hero strings"
        >
          {HERO_LABELS.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => handlePluckKey(idx)}
              className="touch-target rounded-full border border-white/15 bg-chassis/85 px-3 py-1.5 font-mono text-xs text-ink/90 backdrop-blur-xs transition-colors hover:border-string-cyan/50 hover:text-string-cyan"
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          <span className="hidden font-mono text-xs text-slate-muted sm:inline">
            {lastNote
              ? `Playing ${lastNote}`
              : audioUnlocked
                ? "Glide across strings to strum"
                : "Tap or swipe strings to play"}
          </span>
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? "Unmute hero synth" : "Mute hero synth"}
            aria-pressed={muted}
            className="touch-target inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-chassis/85 px-3 py-1.5 font-mono text-xs text-ink/90 backdrop-blur-xs transition-colors hover:border-white/35"
          >
            {muted ? (
              <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{muted ? "Muted" : "Sound"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
