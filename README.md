# AirLyre

> Play glowing virtual strings suspended in mid-air — an installable, offline-capable augmented-reality string instrument PWA powered by on-device MediaPipe hand tracking and fractional-delay Karplus-Strong Web Audio synthesis.

[![Deploy to GitHub Pages](https://github.com/HigorSilvaRosa/air-lyre/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/HigorSilvaRosa/air-lyre/actions/workflows/deploy-pages.yml)

**Live Demo:** [higorsilvarosa.github.io/air-lyre](https://higorsilvarosa.github.io/air-lyre/) &nbsp;|&nbsp; **AR Instrument:** [/play/](https://higorsilvarosa.github.io/air-lyre/play/)

---

## Features

- **Two-Route Static MPA (`dist/`)**
  - **`/` (Landing Page)** — Lightweight static entry (`< 4 kB` gzip JS, zero MediaPipe/WASM imports) featuring an interactive 4-string playable hero (`mouse` / `touch` / `Ab3–C5` buttons).
  - **`/play/` (AR Instrument)** — Full-viewport webcam stage, permission & audio unlock gate, no-camera preset fallback, auto-fading controls, and toggleable `live tracking` monospace telemetry HUD.
- **100% On-Device Hand Tracking**
  - Self-hosted `@mediapipe/tasks-vision` (`HandLandmarker`, `GPU` delegate with automatic `CPU` fallback).
  - Metric 3D `worldLandmarks` pinch gap and finger extension detection (immune to aspect ratio and side-view false positives).
  - Optimal 2-hand bipartite matcher with velocity prediction, handedness affinity, and a 3-frame dropout grace period.
  - Camera video never leaves your browser.
- **Bimanual String Physics & 5-Role FSM**
  - Pinch with both hands to stretch and anchor glowing strings (normalized `[0..1]` viewport coordinates survive resize and mobile rotation).
  - Drag either endpoint to retune pitch live (with simultaneous dual-endpoint dragging and `±0.35` scale-step hysteresis); collapse ends together to delete.
  - `POST_PULL_LOCKED` release guard and `180 ms` post-release cooldown prevent accidental phantom plucks.
  - Multi-finger swept 2D line-segment pluck detection (`index`, `middle`, `ring`, `pinky`) with velocity-scaled gain, damped standing-wave Bezier vibration, and additive spark bursts.
- **Fractional-Delay Karplus-Strong Synthesis**
  - 16-voice polyphonic `AudioWorkletProcessor` with 1st-order Thiran allpass phase compensation (`<= ±2 cents` tuning accuracy from `F3` to `G6`).
  - Frequency-compensated damping (`alpha(f)`) for balanced `T60` ring-out across octaves, triangle harmonic body layer, procedural room convolver, and limiter.
  - Pure Web Audio fallback synth when `AudioWorklet` is unavailable, plus iOS Safari `"interrupted"` recovery.
- **Offline-Ready PWA**
  - `vite-plugin-pwa` (Workbox) precaches both routes, audio worklet, icons, and self-hosted `@fontsource-variable` fonts; runtime `CacheFirst` caches MediaPipe WASM and `hand_landmarker.task` (`7.46 MB`, SHA-256 verified) after first load.

---

## Controls & Shortcuts (`/play/`)

| Action | Gesture / Input | Shortcut |
| :--- | :--- | :--- |
| **Create string** | Pinch with both hands in empty space, pull apart, release either hand | — |
| **Retune / Delete** | Pinch near a string endpoint and drag; collapse ends together to remove | — |
| **Pluck / Strum** | Flick or sweep open fingertips (or mouse/touch) across strings | — |
| **Spawn 4-string Harp Preset** | Tap `Preset` in top-left control bar (1-hand mobile friendly) | `P` |
| **Clear all strings** | Tap trash icon in top-left control bar | `C` / `Delete` |
| **Toggle hand skeleton** | Tap skeleton icon | `S` |
| **Toggle telemetry console** | Tap activity icon | `H` |
| **Change musical scale** | `Ab Maj / C Min`, `C Pentatonic`, `C Dorian`, `Chromatic` | Scale selector |

---

## Tech Stack

- **Build & UI**: Vite 8 (MPA), React 19, TypeScript (`strict: true`), Tailwind CSS v4, `lucide-react`, `pnpm`
- **Fonts**: Self-hosted `@fontsource-variable/space-grotesk` & `@fontsource-variable/jetbrains-mono`
- **Vision**: `@mediapipe/tasks-vision` (self-hosted WASM + float16 `hand_landmarker.task`)
- **Rendering**: HTML5 Canvas 2D (`StageRenderer` abstraction, 3-pass additive glow, pre-rendered spark sprites)
- **Audio**: Web Audio API (`AudioWorkletProcessor` + fallback)
- **PWA**: `vite-plugin-pwa` (Workbox `generateSW`, `navigateFallback: null`)
- **Testing**: Vitest 5

---

## Local Development

```bash
pnpm install
pnpm dev
```

`predev` and `prebuild` automatically run `scripts/setup-assets.mjs`, which copies the MediaPipe WASM runtime to `public/wasm/`, generates PWA icons, and downloads `public/models/hand_landmarker.task` with SHA-256 verification.

### Scripts

| Command | Description |
| :--- | :--- |
| `pnpm dev` | Start local Vite dev server (`http://localhost:5173`) |
| `pnpm test` | Run Vitest unit & DSP tuning accuracy tests |
| `pnpm build` | Type-check (`tsc --noEmit`) and build static `dist/` |
| `pnpm preview` | Preview production `dist/` (`http://localhost:4173`) |
| `pnpm run setup:assets` | Copy WASM files, generate icons, and verify model SHA-256 |

### Building with a Subpath (GitHub Pages)

```bash
VITE_BASE_PATH="/air-lyre/" pnpm build
```

### Optional Docker & Local HTTPS (LAN Mobile Testing)

```bash
docker compose up --build
```

Serves static `dist/` via `caddy:2-alpine` on HTTP `:8080` and internal TLS HTTPS `:8443` (required by mobile browsers for `getUserMedia`, `AudioWorklet`, `ServiceWorker`, and `WakeLock`).

---

## Documentation

Full technical specification (math, coordinate systems, 5-role FSM, DSP equations, and acceptance budgets): [docs/SPEC.md](docs/SPEC.md).

## Deployment

Pushes to `main` automatically run tests, build with `VITE_BASE_PATH=/air-lyre/`, and deploy to GitHub Pages via [.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml).
