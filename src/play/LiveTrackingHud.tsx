import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { TrackingDelegate } from "../lib/vision/handTracker";
import type { HudLogEntry, HudLogTone } from "../lib/types";

export interface TelemetrySnapshot {
  fps: number;
  inferenceMs: number;
  handsCount: number;
  pointsCount: number;
  stringsCount: number;
  delegate: TrackingDelegate | null;
  logs: HudLogEntry[];
}

interface LiveTrackingHudProps {
  data: TelemetrySnapshot;
  visible: boolean;
}

const TONE_CLASSES: Record<HudLogTone, string> = {
  neutral: "text-white/90",
  green: "text-[#4ADE80]",
  cyan: "text-[#38BDF8]",
  flickLow: "text-[#F87171]",
  flickMid: "text-[#FBBF24]",
  flickHigh: "text-[#FEF08A]",
  danger: "text-red-400",
};

export function LiveTrackingHud({ data, visible }: LiveTrackingHudProps) {
  const [collapsed, setCollapsed] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 640
  );

  if (!visible) return null;

  return (
    <aside
      aria-label="Live tracking telemetry"
      aria-live="off"
      className="fixed right-4 bottom-4 z-30 w-[min(340px,calc(100vw-2rem))] overflow-hidden rounded-lg border border-white/25 bg-black/80 font-mono text-[11px] leading-snug backdrop-blur-xs"
    >
      {/* Header row */}
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
        className="flex w-full items-center justify-between px-3 py-2 text-left transition-colors hover:bg-white/5"
      >
        <span className="text-white">live tracking</span>
        <span className="flex items-center gap-2 text-[#4ADE80]">
          <span>
            {data.fps} fps&nbsp;&nbsp;{data.inferenceMs.toFixed(0)} ms
          </span>
          {data.delegate && (
            <span className="rounded bg-white/10 px-1 py-0.5 text-[9px] text-white/80">
              {data.delegate}
            </span>
          )}
          {collapsed ? (
            <ChevronUp className="h-3.5 w-3.5 text-white/70" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-white/70" aria-hidden="true" />
          )}
        </span>
      </button>

      {!collapsed && (
        <>
          {/* Metrics bar */}
          <div className="flex items-center justify-between border-y border-white/20 px-3 py-1.5 text-[10px]">
            <span>
              <span className="text-amber-300/80">hands</span>{" "}
              <span className="text-white">{data.handsCount}</span>
            </span>
            <span>
              <span className="text-amber-300/80">points</span>{" "}
              <span className="text-white">{data.pointsCount}</span>
            </span>
            <span>
              <span className="text-white/45">face</span>{" "}
              <span className="text-white/60">-</span>
            </span>
            <span>
              <span className="text-amber-300/80">strings</span>{" "}
              <span className="text-white">{data.stringsCount}</span>
            </span>
          </div>

          {/* 10-line event stream */}
          <ul className="max-h-[192px] min-h-[120px] space-y-0.5 overflow-hidden px-3 py-2">
            {data.logs.length === 0 ? (
              <li className="text-white/45">waiting for hands...</li>
            ) : (
              data.logs.map((entry) => (
                <li
                  key={entry.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2 truncate"
                >
                  <span className="truncate text-white/65">
                    &gt; {entry.leftText}
                  </span>
                  <span className={`shrink-0 ${TONE_CLASSES[entry.tone]}`}>
                    → {entry.rightText}
                  </span>
                </li>
              ))
            )}
          </ul>
        </>
      )}
    </aside>
  );
}
