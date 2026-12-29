import {
  Activity,
  Camera,
  Home,
  Music2,
  RefreshCw,
  Trash2,
  Wifi,
} from "lucide-react";
import { SCALE_LIST } from "../lib/physics/pitchQuantizer";
import { withBase } from "../lib/paths";
import type { ScaleId } from "../lib/types";

interface ControlBarProps {
  scaleId: ScaleId;
  onScaleChange: (scale: ScaleId) => void;
  onClear: () => void;
  onSpawnPreset: () => void;
  showSkeleton: boolean;
  onToggleSkeleton: () => void;
  showHud: boolean;
  onToggleHud: () => void;
  canFlipCamera: boolean;
  onFlipCamera: () => void;
  offlineReady: boolean;
  visible: boolean;
  onInteract: () => void;
}

export function ControlBar({
  scaleId,
  onScaleChange,
  onClear,
  onSpawnPreset,
  showSkeleton,
  onToggleSkeleton,
  showHud,
  onToggleHud,
  canFlipCamera,
  onFlipCamera,
  offlineReady,
  visible,
  onInteract,
}: ControlBarProps) {
  return (
    <nav
      aria-label="Instrument controls"
      onPointerMove={onInteract}
      onFocus={onInteract}
      className={`control-pill-fade fixed top-4 left-4 z-30 flex flex-wrap items-center gap-1.5 rounded-full border border-white/15 bg-chassis/85 p-1.5 backdrop-blur-md ${
        visible ? "opacity-100" : "opacity-35 hover:opacity-100 focus-within:opacity-100"
      }`}
    >
      <a
        href={withBase("")}
        aria-label="Back to home"
        className="touch-target inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-muted transition-colors hover:bg-white/10 hover:text-ink"
      >
        <Home className="h-4 w-4" aria-hidden="true" />
      </a>

      <button
        type="button"
        onClick={onSpawnPreset}
        aria-label="Spawn harp preset (P)"
        className="touch-target inline-flex items-center gap-1.5 rounded-full bg-white/8 px-3 py-1.5 font-mono text-xs text-ink transition-colors hover:bg-string-cyan/20 hover:text-string-cyan"
      >
        <Music2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">Preset</span>
      </button>

      <button
        type="button"
        onClick={onClear}
        aria-label="Clear all strings (C)"
        className="touch-target inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-muted transition-colors hover:bg-red-500/20 hover:text-red-300"
      >
        <Trash2 className="h-4 w-4" aria-hidden="true" />
      </button>

      <label htmlFor="airlyre-scale" className="visually-hidden">
        Musical scale
      </label>
      <select
        id="airlyre-scale"
        name="scale"
        value={scaleId}
        onChange={(e) => onScaleChange(e.target.value as ScaleId)}
        className="scale-select touch-target"
      >
        {SCALE_LIST.map((sc) => (
          <option key={sc.id} value={sc.id}>
            {sc.label}
          </option>
        ))}
      </select>

      {canFlipCamera && (
        <button
          type="button"
          onClick={onFlipCamera}
          aria-label="Switch camera"
          className="touch-target inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-muted transition-colors hover:bg-white/10 hover:text-ink"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}

      <button
        type="button"
        onClick={onToggleSkeleton}
        aria-pressed={showSkeleton}
        aria-label="Toggle hand skeleton overlay (S)"
        className={`touch-target inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
          showSkeleton
            ? "bg-string-mint/20 text-string-mint"
            : "text-slate-muted hover:bg-white/10 hover:text-ink"
        }`}
      >
        <Camera className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      <button
        type="button"
        onClick={onToggleHud}
        aria-pressed={showHud}
        aria-label="Toggle telemetry console (H)"
        className={`touch-target inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
          showHud
            ? "bg-telemetry-cyan/20 text-telemetry-cyan"
            : "text-slate-muted hover:bg-white/10 hover:text-ink"
        }`}
      >
        <Activity className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {offlineReady && (
        <span
          className="inline-flex h-8 items-center gap-1 pr-2 pl-1 font-mono text-[10px] text-telemetry-ok"
          aria-label="Offline ready"
        >
          <Wifi className="h-3 w-3" aria-hidden="true" />
          <span className="hidden md:inline">Offline</span>
        </span>
      )}
    </nav>
  );
}
