import { ArrowUpRight, Cpu, ShieldCheck, WifiOff } from "lucide-react";
import { withBase } from "../lib/paths";
import { PlayableHeroCanvas } from "./PlayableHeroCanvas";

const STEPS = [
  {
    title: "Pinch with both hands",
    body: "Touch thumb and index finger on each hand in empty space, then pull apart to stretch a luminous string tuned to your active scale.",
  },
  {
    title: "Drag an end to tune",
    body: "Re-grab either anchor cap to shift string length and pitch live. Collapse both ends together to remove the string.",
  },
  {
    title: "Flick or strum chords",
    body: "Swipe one finger or open your whole hand across anchored strings. Velocity controls volume, wave amplitude, and spark bursts.",
  },
];

const HOME_URL = withBase("");
const PLAY_URL = withBase("play/");

export function LandingPage() {
  return (
    <div className="min-h-dvh bg-obsidian text-ink">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <a
          href={HOME_URL}
          className="inline-flex items-center gap-2.5 text-base font-medium tracking-tight text-ink"
        >
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-full bg-string-cyan shadow-[0_0_12px_rgba(200,244,255,0.85)]"
          />
          <span>AirLyre</span>
        </a>

        <nav aria-label="Primary">
          <a
            href={PLAY_URL}
            className="touch-target inline-flex items-center gap-1.5 rounded-full border border-white/18 bg-chassis px-4 py-2 text-sm font-medium text-ink transition-colors hover:border-string-cyan/60 hover:text-string-cyan"
          >
            <span>Open Instrument</span>
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </a>
        </nav>
      </header>

      <main className="mx-auto w-full max-w-6xl px-5 pb-20 sm:px-8">
        {/* Hero — left-aligned editorial intro + full-width playable string stage */}
        <section className="pt-4 sm:pt-8">
          <div className="max-w-2xl pb-8">
            <h1 className="text-4xl leading-[1.06] font-medium tracking-[-0.03em] text-ink sm:text-6xl">
              Play glowing strings suspended in mid-air.
            </h1>
            <p className="mt-5 max-w-[60ch] text-base leading-relaxed text-slate-muted sm:text-lg">
              AirLyre turns any webcam into a polyphonic string instrument.
              Pinch, stretch, tune, and strum right inside your browser with
              zero uploads and offline playback.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-4">
              <a
                href={PLAY_URL}
                className="touch-target inline-flex items-center gap-2 rounded-full bg-ink px-6 py-3 text-sm font-medium text-obsidian transition-colors hover:bg-string-cyan"
              >
                <span>Launch Instrument</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>
              <span className="font-mono text-xs text-slate-muted">
                No camera needed to try below
              </span>
            </div>
          </div>

          <div className="h-[340px] w-full sm:h-[440px]">
            <PlayableHeroCanvas />
          </div>
        </section>

        {/* Ordered 3-step gesture sequence */}
        <section className="mt-20 border-t border-white/10 pt-12">
          <h2 className="text-xl font-medium tracking-tight text-ink sm:text-2xl">
            How to play with your webcam
          </h2>
          <ol className="mt-8 grid gap-10 md:grid-cols-3 md:gap-12">
            {STEPS.map((step, i) => (
              <li key={step.title} className="space-y-2.5">
                <span className="block font-mono text-xs text-string-cyan">
                  0{i + 1}
                </span>
                <h3 className="text-lg font-medium text-ink">{step.title}</h3>
                <p className="text-sm leading-relaxed text-slate-muted">
                  {step.body}
                </p>
              </li>
            ))}
          </ol>
        </section>

        {/* Quiet hairline specification strip */}
        <section className="mt-20 grid gap-8 border-t border-white/10 pt-10 sm:grid-cols-3">
          <div className="flex items-start gap-3">
            <ShieldCheck
              className="mt-0.5 h-5 w-5 shrink-0 text-string-mint"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-medium text-ink">
                100% on-device vision
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-slate-muted">
                Hand tracking runs locally via WebAssembly and WebGL. Camera
                video never leaves your browser.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <Cpu
              className="mt-0.5 h-5 w-5 shrink-0 text-string-gold"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-medium text-ink">
                Physical Karplus-Strong audio
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-slate-muted">
                Real-time 16-voice Web Audio synthesis with fractional-delay
                tuning and zero sample downloads.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <WifiOff
              className="mt-0.5 h-5 w-5 shrink-0 text-string-magenta"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-medium text-ink">
                Installable offline PWA
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-slate-muted">
                Add AirLyre to your home screen and play in airplane mode after
                the first load caches the model.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-6 text-xs text-slate-muted sm:px-8">
          <p>AirLyre — static client-side instrument.</p>
          <a
            href={PLAY_URL}
            className="font-mono text-ink/80 transition-colors hover:text-string-cyan"
          >
            /play/
          </a>
        </div>
      </footer>
    </div>
  );
}
