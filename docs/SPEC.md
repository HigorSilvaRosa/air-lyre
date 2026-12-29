# AirLyre PWA — Technical Specification (v2)

> **Status**: Ready for implementation  
> **Architecture**: 100% static Multi-Page App (2 routes: `/` and `/play/`), offline-capable PWA, zero backend  
> **Supersedes**: `Air_Strings_Pwa_Mvp_Spec-eqdeby.md` (v1)

## 1. Product Summary & Static 2-Route Architecture

**AirLyre** (`air-lyre`) is an installable, offline-capable Progressive Web App (PWA) that turns any front- or rear-facing webcam into an augmented-reality virtual string instrument. Users pinch with both hands in mid-air to stretch and anchor glowing virtual strings across the screen, drag string endpoints to retune pitch in real time, and flick or strum across strings with their fingertips to synthesize polyphonic plucked notes with damped standing-wave physics and spark particles.

### 1.1 Static Two-Route Layout

The app builds via **Vite 8 Multi-Page App (MPA)** (`index.html` → `/` and `play/index.html` → `/play/`) into a pure static `dist/` folder with zero Node.js server dependency. It can be deployed directly to Cloudflare Pages, Vercel, Netlify, GitHub Pages, Firebase Hosting, or an optional static `caddy:alpine` container.

| Route | Entry File | Purpose & Bundle Strategy |
| :--- | :--- | :--- |
| **`/`** | `index.html` | **Landing Page.** Lightweight initial bundle with **zero MediaPipe/WASM imports**. Features an **interactive playable hero** (4 glowing strings strummed via mouse or touch, reusing the exact shared Canvas 2D renderer and Karplus-Strong Web Audio synth — no camera required), a 3-step visual gesture guide, privacy badge (*100% on-device — video never leaves the browser*), offline PWA install highlights, and primary CTA linking to `/play/`. |
| **`/play/`** | `play/index.html` | **AR Instrument App.** Full-viewport webcam stage, explicit camera permission + audio unlock gate, first-run asset download progress indicator (WASM + model), AR Canvas 2D overlay, minimal auto-fading controls (including 1-hand harp preset), and toggleable `live tracking` telemetry HUD. PWA manifest sets `start_url: "/play/"` and `scope: "/"`. |

### 1.2 Reverse-Engineered Mechanics (Updated for v2)

| Subsystem | Observed Behavior in Reference | v2 Target Specification |
| :--- | :--- | :--- |
| **Video & Tracking** | Mirrored webcam at `30 fps`, `11–12 ms` inference latency; up to `2` hands (`42` landmarks); face tracking disabled (`face -`). | Adaptive `getUserMedia` (`1280×720 @ 30fps` desktop; `640×480` / `960×540 @ 30fps` mobile) + `@mediapipe/tasks-vision` `HandLandmarker` (`GPU` delegate with automatic `CPU` fallback, `numHands: 2`). |
| **Skeleton Overlay** | Red bone connections (`#FF3B30`) with bright lime-green joint nodes (`#39FF14`) across all 21 hand landmarks. | Toggleable Canvas 2D skeleton overlay (`S`) matching MediaPipe `HAND_CONNECTIONS`. |
| **Pinch Detection** | Logged as `fingers touch, gap 0.01..0.24 → pinch`; open tracking logged as `index tip X, Y → gap 0.28..0.99`. | Metric 3D thumb-to-index distance from `worldLandmarks` normalized by 3D palm length (immune to aspect ratio and side-view false positives) with hysteresis (`enter <= 0.28`, `exit >= 0.35`). |
| **Hand Identity** | Tracks up to 2 continuous hands across fast strums without losing history. | Optimal 2-hand bipartite matching combining velocity-predicted wrist position, normalized distance (`<= 0.40 * diag`), `handedness` affinity, and a 3-frame dropout grace period. |
| **String Creation** | `both hands pinch → pull a string`; releasing logs `let go, 397 px → string 1 is G4`. Live note label floats at midpoint. | Bimanual FSM with `60 ms` dwell debounce and `POST_PULL_LOCKED` release guard; endpoints stored in normalized viewport space `[0..1]` (`aNorm`, `bNorm`). |
| **Live Retuning** | Pinching near an endpoint re-grabs it, shifting pitch dynamically while the other hand plucks. | Responsive endpoint hit-testing with dual-end drag tracking (`draggedBy: { a, b }`), preventing both hands from grabbing the same end while allowing simultaneous two-end retuning. |
| **Length-to-Pitch** | `563 px → G3`, `517 px → Ab3`, `416 px → G4`, `345 px → C5`, `< 200 px → Eb5..G6` (Ab Major / C Minor). | Normalized against `refSpan = Math.min(viewW, viewH)` (`L_MIN = 0.18 * refSpan`, `L_MAX = 0.80 * refSpan`) so desktop landscape and mobile portrait both reach bass notes; quantized with `±0.35` step hysteresis. |
| **Pluck & Strum** | `flick 367..6823 px/s → play <Note>`. Single index flicks and open-hand 4-finger strums. | Swept 2D segment intersection per extended fingertip (`[8, 12, 16, 20]`), strictly gated to `IDLE` non-pinching hands with `180 ms` post-release unlock cooldown and `65 ms` per-string/finger cooldown. |
| **String Physics & VFX** | Pastel glowing strings oscillate as damped standing waves with gravity-affected sparks. | Quadratic Bezier damped harmonic oscillator with **3-pass additive glow** (no `shadowBlur`) + pre-rendered offscreen glow spark sprite pool (`max 250` active particles). |
| **Telemetry HUD** | Bottom-right dark terminal (`live tracking`, `30 fps 11 ms`, `hands 2 points 42 face - strings 4`, 10-line event log). | Toggleable monospace HUD (`H`), React state throttled to `10 Hz`, collapsible pill on viewports `< 640px`. |

---

## 2. Tech Stack, Rendering Strategy & Architecture

- **Build & UI**: Vite 8 (MPA build), React 19, TypeScript (`strict: true`), Tailwind CSS v4, `lucide-react`, `pnpm`, self-hosted `@fontsource-variable/space-grotesk` and `@fontsource-variable/jetbrains-mono`.
- **PWA & Offline Caching**: `vite-plugin-pwa` (Workbox) configured with:
  - **Precache**: Static HTML/JS/CSS bundles for both `/` and `/play/`, `public/worklets/pluck-processor.js`, local self-hosted font (`JetBrains Mono` `.woff2`), and PWA icons (`192×192`, `512×512`, maskable).
  - **Runtime `CacheFirst` (versioned cache name)**: `/wasm/*` and `/models/hand_landmarker.task` (~18 MB total, which exceeds Workbox's default 2 MB precache limit). On first load of `/play/`, display download progress and an explicit offline-ready indicator once cached.
  - **Manifest**: `display: "standalone"`, `start_url: "/play/"`, `scope: "/"`, `theme_color: "#09090B"`, `background_color: "#09090B"`.
- **Rendering (`StageRenderer` Abstraction)**:
  - MVP uses **HTML5 Canvas 2D** with HiDPI scaling capped at `dpr = Math.min(window.devicePixelRatio, 2)` and a standard alpha context (do **not** enable `desynchronized: true` over `<video>`, as it causes flickering and broken alpha compositing on several Chromium drivers).
  - Replace costly `ctx.shadowBlur = 16` with **3-pass additive layered strokes** (`globalCompositeOperation = "lighter"`) and draw sparks from a single pre-rendered offscreen radial-gradient sprite canvas.
  - All drawing operations sit behind a `StageRenderer` interface so a future **PixiJS v8** WebGL/WebGPU renderer can be dropped in without modifying vision, physics, or audio code.
  - *Why Canvas 2D for MVP:* avoids dual WebGL2 context contention with MediaPipe's GPU delegate (preventing `webglcontextlost` and thermal throttling on mobile Safari/Android), adds `0 KB` to the landing bundle, renders dynamic monospace labels crisply, and completes in `< 2–3 ms/frame`.
- **Computer Vision**: `@mediapipe/tasks-vision` (`HandLandmarker`). Self-hosted `/public/wasm/*` and `/public/models/hand_landmarker.task` (`~7.5 MB` float16) fetched via an explicit `pnpm run setup:assets` script (`scripts/setup-assets.mjs`) with **SHA-256 checksum verification** (invoked via `predev`/`prebuild` and Docker build stage — do **not** rely on `postinstall`, which `pnpm` v10 blocks by default).
  - Uses `GPU` delegate by default with automatic fallback to `CPU` (displaying a non-blocking low-FPS warning banner when running on `CPU`).
  - Adaptive camera constraints: `1280×720 @ 30fps` on desktop; `640×480` or `960×540 @ 30fps` on mobile viewports/touch devices to reduce GPU texture upload cost (MediaPipe downscales internally to `~224–256 px`).
- **Audio Synthesis**: Native Web Audio API (`AudioContext({ latencyHint: "interactive" })`) using a 16-voice polyphonic **Fractional-Delay Karplus-Strong `AudioWorkletProcessor`** + warm triangle body layer + pure Web Audio fallback synthesizer if `AudioWorklet` is unavailable. No external `.mp3`/`.wav` samples.
- **Device & Browser APIs**:
  - **Screen Wake Lock API**: requested while tracking is active; listen to `visibilitychange` to re-acquire when returning to the tab and automatically pause camera inference + `requestAnimationFrame` when hidden to conserve battery.
  - **iOS Safari Compatibility**: `<video playsInline muted autoPlay>`, `AudioContext` recovery from `"interrupted"` state on resume/tap, `BiquadFilterNode` cutoff clamped `< sampleRate * 0.45`, and `exponentialRampToValueAtTime` targeting `0.0001` before disconnecting.
- **Local HTTPS for Mobile Testing**: Because `getUserMedia`, `AudioWorklet`, `ServiceWorker`, and `WakeLock` require a secure context (`https://` or `localhost`), optional Docker setup uses `caddy:alpine` with `tls internal` (or documented `mkcert`/tunnel setup) for testing from mobile devices on the same LAN.

```mermaid
flowchart LR
    subgraph Landing["Route / (Static Landing)"]
        Hero["Interactive Playable Hero\n(Mouse / Touch, Zero WASM)"]
    end

    subgraph Play["Route /play/ (Static AR App)"]
        Cam["Adaptive Webcam\n(30 FPS, playsInline)"] --> MP["HandLandmarker\n(Self-Hosted WASM/GPU)"]
        MP --> Match["3D Pinch + Hand Matcher\n+ 1-Euro Smoother"]
        Match --> FSM["Bimanual String FSM\n(Normalized Space)"]
        FSM --> HUD["Telemetry HUD\n(10 Hz Throttled)"]
    end

    subgraph Shared["Shared Core Engine"]
        Phys["Wave, Pluck & Particle\nPhysics (60 FPS)"]
        Synth["Fractional-Delay\nKarplus-Strong Synth"]
        Rend["StageRenderer\n(Canvas 2D Additive Glow)"]
    end

    Hero --> Phys
    Hero --> Synth
    Hero --> Rend
    FSM --> Phys
    FSM --> Synth
    Phys --> Rend
```

---

## 3. Coordinate System, Math & Algorithms

### 3.1 Mirrored Viewport Projection (`object-cover`) & 1-Euro Filter

Video is displayed via `object-cover` math and mirrored horizontally **only when using the front-facing camera** (`mirrored = (facingMode === "user")`):

```typescript
export interface Point2D {
  x: number; // Screen CSS pixels
  y: number; // Screen CSS pixels
}

export function projectLandmarkToScreen(
  normX: number,
  normY: number,
  videoW: number,
  videoH: number,
  viewW: number,
  viewH: number,
  mirrored: boolean
): Point2D {
  const scale = Math.max(viewW / videoW, viewH / videoH);
  const scaledW = videoW * scale;
  const scaledH = videoH * scale;
  const offsetX = (viewW - scaledW) / 2;
  const offsetY = (viewH - scaledH) / 2;

  const mx = mirrored ? 1 - normX : normX;
  return {
    x: mx * scaledW + offsetX,
    y: normY * scaledH + offsetY,
  };
}
```

- **1-Euro Filter in Normalized `[0..1]` Space**: Apply independently to `(normX, normY)` **before** projecting to screen pixels so parameters are resolution-independent:
  - `minCutoff = 1.5`, `beta = 8.0`, `dCutoff = 1.0`.
  - Cutoff formula: $f_c = f_{c,\min} + \beta \cdot |\dot{\hat{x}}|$. At rest ($\sim 0.05\text{ /s}$ jitter), $f_c \approx 1.9\text{ Hz}$ for steady anchor points; during a fast `3000 px/s` flick on `1280 px` width ($\sim 2.34\text{ /s}$), $f_c \approx 20.2\text{ Hz}$ for near-zero lag.
  - For **swept-segment pluck collision** (`[8, 12, 16, 20]`), use raw (unfiltered) or high-`beta` fingertip positions to eliminate any residual phase lag on fast attacks.

### 3.2 3D Scale-Invariant Pinch Detection & Finger Extension (`worldLandmarks`)

To prevent `16:9` aspect-ratio distortion and 2D side-view foreshortening from triggering false pinches during horizontal strums, compute pinch gap and finger extension using MediaPipe's metric 3D `worldLandmarks` ($W_i = (x_i, y_i, z_i)$ in meters):

$$d_{\text{palm,3D}} = \sqrt{(W_{0,x} - W_{9,x})^2 + (W_{0,y} - W_{9,y})^2 + (W_{0,z} - W_{9,z})^2}$$

$$\text{gap} = \frac{\sqrt{(W_{4,x} - W_{8,x})^2 + (W_{4,y} - W_{8,y})^2 + (W_{4,z} - W_{8,z})^2}}{\max(d_{\text{palm,3D}}, 10^{-4})}$$

- **Fallback (if `worldLandmarks` is absent)**: compute the same 3D ratio on aspect-corrected coordinates `(normX * videoW, normY * videoH, normZ * videoW)`.
- **Pinch Hysteresis Thresholds** (configurable constants):
  - **Enter pinch**: `gap <= 0.28`
  - **Exit pinch**: `gap >= 0.35`
- **Pinch Anchor Point**: Midpoint between projected Thumb Tip (`4`) and Index Tip (`8`):
  $$P = \left(\frac{x_4 + x_8}{2},\; \frac{y_4 + y_8}{2}\right)$$
- **Finger Extension Check** (for multi-finger strums with Middle `[12]`, Ring `[16]`, Pinky `[20]`): in `worldLandmarks`, check that either the 3D PIP joint angle exceeds `120°` **or** 3D wrist-to-tip distance exceeds `1.15 *` 3D wrist-to-PIP distance.

### 3.3 Robust Hand Identity Matching

Because fast strums (`6800 px/s` at `30 fps`) displace the wrist by `~225 px` in a single frame, naive `< 180 px` Euclidean matching drops hand identity mid-strum and loses `prevFingertips`.

For the up to 2 slots (`0`, `1`) and up to 2 detections per frame:
1. Predict each existing slot's current wrist position: $\hat{w}_s = w_{s,\text{prev}} + v_{s,\text{prev}} \cdot \Delta t$.
2. Evaluate the global optimal assignment (at most 2 permutations: direct vs swapped) minimizing total cost:
   $$\text{cost}(s, d) = \frac{\|w_d - \hat{w}_s\|}{\text{diag}} + p_{\text{hand}}(s, d)$$
   where $\text{diag} = \sqrt{W^2 + H^2}$ and handedness mismatch penalty $p_{\text{hand}} = 0.25$ when MediaPipe `handedness` confidence `>= 0.7` (else `0`).
3. Accept a match only if $\frac{\|w_d - \hat{w}_s\|}{\text{diag}} \le 0.40$ (accommodates `> 580 px` per frame on `1280×720`).
4. **Dropout Grace Period**: If an active slot misses detection, retain its state (`missedFrames++`) for up to **`3` consecutive frames (`~100 ms`)** before firing `hand left the picture → let it go` and releasing any active drag/draft.
5. **Teleportation Sanity Cap**: Never generate pluck segments on a slot's first acquired frame, after a missed-frame gap, or when computed fingertip speed exceeds `8.0 * refSpan / s` (`~5,760 px/s` at `720p`; tune upward to `~10 * refSpan` during QA if ultra-fast `6,800 px/s` reference strums are clipped).

### 3.4 Bimanual String State Machine (Normalized Coordinates)

Anchored string endpoints are stored in **normalized viewport coordinates `[0..1]`** (`aNorm`, `bNorm`) and converted to screen pixels each frame (`a = aNorm * viewW`, etc.), ensuring window resizes and mobile orientation changes preserve all strings.

All spatial thresholds scale with `refSpan = Math.min(viewW, viewH)`:

| Threshold | Formula | `1280×720` (`refSpan=720`) | `390×844` (`refSpan=390`) |
| :--- | :--- | :--- | :--- |
| `endpointHitRadius` | `clamp(0.06 * refSpan, 28, 48)` | `43 px` | `28 px` |
| `deleteCollapseThreshold` | `clamp(0.085 * refSpan, 36, 60)` | `60 px` | `36 px` |
| `minDraftLength` | `clamp(0.11 * refSpan, 48, 80)` | `79 px` | `48 px` |

Each tracked hand slot maintains one of **5 explicit roles**:

1. **`IDLE`**: Hand is open (`!isPinching`). Eligible for pluck/strum collision once `now >= hand.pluckUnlockAt`.
2. **`PINCHING_WAITING`**: Hand transitioned `isPinching: false → true` in empty space (no unclaimed endpoint within `endpointHitRadius`). Waits a **`60 ms` dwell debounce** before becoming eligible to open a bimanual draft.
3. **`DRAGGING_ENDPOINT { stringId, end: "a" | "b" }`**: When transitioning `isPinching: false → true`, find the nearest endpoint `(A_i, B_i)` within `endpointHitRadius` where `string.draggedBy[end] === null`.
   - Mark `string.draggedBy[end] = hand.id` (prevents both hands from seizing the same endpoint while allowing simultaneous retuning of `a` and `b`).
   - While dragging, update `aNorm`/`bNorm`, recompute length & live quantized note (with hysteresis), show the midpoint note badge, and let the opposite `IDLE` hand pluck the string at its updated pitch.
   - On release (`!isPinching`) or slot dropout:
     - Clear `string.draggedBy[end] = null` and set `hand.pluckUnlockAt = now + 180 ms`.
     - If string length `< deleteCollapseThreshold`: remove the string (`let go, <L> px → string <id> removed`) and, if the other hand was dragging the opposite endpoint of that same string, move that hand to **`POST_PULL_LOCKED`**.
     - Otherwise commit the updated position and log `let go, <round(L)> px → string <id> is <Note>`.
4. **`PULLING_NEW_STRING`**: Entered when **both** Hand 0 and Hand 1 are in `PINCHING_WAITING` (past the `60 ms` dwell), `strings.length < MAX_STRINGS` (`8`), and $\|P_0 - P_1\| \ge \text{minDraftLength}$.
   - Spawn provisional `draft` between $P_0$ and $P_1$; log `both hands pinch → pull a string`.
   - Render live string and midpoint note badge while both hands stay pinched.
   - As soon as **either** hand exits pinch or drops out:
     - If $\|P_0 - P_1\| \ge \text{minDraftLength}$, promote `draft` to an anchored string and log `let go, <round(L)> px → string <N> is <Note>`. Otherwise discard `draft`.
     - The hand that released returns to `IDLE` with `pluckUnlockAt = now + 180 ms`.
     - **Any still-pinched partner hand transitions immediately to `POST_PULL_LOCKED` with `pluckUnlockAt = now + 180 ms`** (preventing accidental immediate re-grab of the new endpoint or starting a phantom second draft).
5. **`POST_PULL_LOCKED`**: Hand remains blocked from grabbing endpoints, creating drafts, or plucking strings until `isPinching === false`, at which point it transitions to `IDLE` (setting `pluckUnlockAt = now + 180 ms`).

### 3.5 Calibrated Length-to-Pitch Mapping & Scale Quantization

Normalize string length $L = \|B - A\|$ against `refSpan = Math.min(viewW, viewH)` so both landscape desktop and portrait mobile can comfortably span the entire register:

$$L_{\min} = 0.18 \cdot \text{refSpan}, \qquad L_{\max} = 0.80 \cdot \text{refSpan}$$

- On `1280×720` (`refSpan = 720`): `L_MIN ≈ 130 px`, `L_MAX = 576 px` (maps `563 px → G3`, `416 px → G4`, `345 px → C5`, `140 px → G6`).
- On `390×844` (`refSpan = 390`): `L_MIN ≈ 70 px`, `L_MAX = 312 px` (fits horizontally inside a `390 px` mobile viewport).

$$t = \text{clamp}\left(\frac{L - L_{\min}}{L_{\max} - L_{\min}},\; 0,\; 1\right), \qquad m_{\text{raw}} = M_{\text{high}} - t \cdot (M_{\text{high}} - M_{\text{low}})$$

Where $M_{\text{low}} = 53$ (`F3`) and $M_{\text{high}} = 91$ (`G6`). Snap $m_{\text{raw}}$ to the nearest MIDI note in the active scale:

| Scale Preset (`ScaleId`) | Pitch Classes ($m \bmod 12$) | Notes Included | Character |
| :--- | :--- | :--- | :--- |
| **`ab_major` (Default)** | `[0, 2, 3, 5, 7, 8, 10]` | `C, D, Eb, F, G, Ab, Bb` | Matches reference clip (`G3, Ab3, C4, G4, Ab4, C5, Eb5, Ab5, C6, D6, Eb6, G6`) |
| **`c_pentatonic`** | `[0, 3, 5, 7, 10]` | `C, Eb, F, G, Bb` | Zero-dissonance ambient harp |
| **`c_dorian`** | `[0, 2, 3, 5, 7, 9, 10]` | `C, D, Eb, F, G, A, Bb` | Warm cinematic chords |
| **`chromatic`** | `[0..11]` | All 12 semitones | Precision melodic play |

- **Quantization Hysteresis (`±0.35` scale step)**: While a string is actively being dragged or pulled, only change from the current scale note index $k$ to an adjacent scale note once the continuous scale-space position crosses $k \pm 0.85$ (i.e., `0.35` step hysteresis past the midpoint `0.50`). This prevents rapid note/label flicker at boundaries.
- Use flat notation (`Ab4`, `Eb5`, `Bb3`) everywhere. Frequency uses equal temperament: $f = 440 \cdot 2^{(m - 69)/12}$.

### 3.6 Swept-Segment Pluck Detection (`flick`)

- **Strict Gate**: Collisions run **only** when `hand.role.kind === "IDLE" && !hand.isPinching && now >= hand.pluckUnlockAt`. (Never pluck while pinching, pulling a draft, dragging an endpoint, or locked post-pull.)
- **Tracked Pluckers**: Index Tip (`8`), plus extended Middle (`12`), Ring (`16`), and Pinky (`20`) tips.
- **Responsive Speed Thresholds**:
  - `minPluckSpeed = clamp(0.42 * refSpan, 180, 320)` px/s (`302 px/s` at `720p`, `180 px/s` at `390w`)
  - `maxPluckGainSpeed = clamp(4.8 * refSpan, 2000, 3800)` px/s (`3456 px/s` at `720p`, `2000 px/s` at `390w`)
  - `maxSanitySpeed = 8.0 * refSpan` px/s (rejects tracking teleportation; see §3.3).
- **Collision Rule** between fingertip motion segment $F_{t-1} \to F_t$ and string segment $A \to B$:
  1. Proper 2D segment intersection (`cross(F_curr - F_prev, A - F_prev)` and `cross(F_curr - F_prev, B - F_prev)` have opposite signs, and vice versa).
  2. `minPluckSpeed <= v <= maxSanitySpeed`, where $v = \|F_t - F_{t-1}\| / \Delta t$.
  3. Cooldown: `now - lastPluck[string.id][fingerKey] >= 65 ms`.
- **Pluck Impulse**:
  - Velocity gain: $g = \text{clamp}\left(\frac{v - v_{\min}}{v_{\max} - v_{\min}},\; 0.18,\; 1.0\right)$.
  - Signed perpendicular displacement: `sign = Math.sign(cross(B - A, F_t - F_prev)) || 1`.
  - String wave amplitude: $A_0 = \text{sign} \cdot (8 + 26 \cdot g)\text{ px}$ (scaled cleanly with `refSpan / 720` on small screens).
  - Spawn $\lfloor 10 + 18 \cdot g \rfloor$ spark particles around the intersection point.
  - Trigger synth voice `(midiNote, gain = g)` and push HUD event `flick <round(v)> px/s → play <Note>`.

> **Landing Page Hero Interaction**: Route `/` feeds pointer/touch movement segments (`pointermove`) through this exact same swept-segment intersection and impulse logic with `minPluckSpeed = 80 px/s` so slow mouse glides also strum effortlessly.

---

## 4. Audio Synthesis Engine (Web Audio API)

- **Architecture**: Polyphonic voice pool (`16` voices, oldest-voice stealing) on a shared `AudioContext({ latencyHint: "interactive" })`.
- **Retuning Semantics (MVP)**: One-shot voices triggered at the string's current pitch `(midiNote, gain)`. Dragging an endpoint updates the string's pitch immediately for all subsequent plucks (continuous pitch-glide modulation of ringing voices is deferred to a future v1.5 enhancement).
- **Timbre Recipe (Fractional-Delay Karplus-Strong + Harmonic Body)**:
  1. **Karplus-Strong Delay Loop (`public/worklets/pluck-processor.js`)**:
     - The two-point averaging damping filter $y[n] = \alpha \cdot 0.5 \cdot (x[n] + x[n - 1])$ adds exactly `+0.5` samples of phase delay. Subtract it from the target period:
       $$D = \frac{\text{sampleRate}}{f} - 0.5$$
     - Split $D$ into an integer delay $N = \lfloor D - 0.5 \rfloor$ and fractional part $\mu = D - N \in [0.5, 1.5)$. Apply a 1st-order allpass fractional delay filter $A(z) = \frac{c + z^{-1}}{1 + c z^{-1}}$ with $c = \frac{1 - \mu}{1 + \mu}$ inside the loop so tuning error stays within **`±2 cents`** across `F3..G6` (eliminating `-50 cents` detuning and beating against the triangle layer).
     - Excite the delay buffer with `round(D)` samples of low-pass filtered white noise scaled by velocity gain $g$.
     - **Frequency-Compensated Decay**: calculate damping per cycle from target ring-out $T_{60}(f)$ (tapering smoothly from `2.0 s` at `F3` to `1.1 s` at `G6`):
       $$\alpha(f) = \min\left(0.9985,\; 10^{-3 / (f \cdot T_{60}(f))}\right)$$
       so bass strings never muddy chords and treble strings sustain musically.
  2. **Subtle Harmonic Body Layer**:
     - One `OscillatorNode` (`type: "triangle"`, frequency $f$) → `BiquadFilterNode` (`lowpass`, cutoff swept from `min(4.5 * f, sampleRate * 0.45)` down to `min(1.2 * f, sampleRate * 0.45)` over `180 ms`) → `GainNode` (attack `3 ms`, exponential decay to `0.0001` over `420 ms`, followed by `osc.stop()` and node disconnect), mixed at `-12 dB` under the Karplus-Strong pluck.
  3. **Master Bus**:
     - `Voices -> MasterGain (0.75) -> ConvolverNode (15% wet, 0.9s procedural noise impulse) -> DynamicsCompressorNode (threshold: -10 dB, ratio: 6, attack: 0.003 s) -> destination`.
  4. **Fallback Synthesizer**: If `audioCtx.audioWorklet` is unavailable (e.g., older embedded webviews or restricted contexts), fall back cleanly to a dual-oscillator plucked voice (`triangle` + detuned `sine` octave harmonic + fast lowpass filter envelope).
- **Audio Unlock & Recovery**:
  - Instantiate and `.resume()` `AudioContext` inside the explicit user tap handler (`"Enable Camera & Play"` on `/play/`, first pointer click/tap/strum on `/`).
  - Handle iOS Safari `"interrupted"` state via `statechange` and `visibilitychange` listeners, showing a subtle tap-to-resume audio prompt only if automatic `.resume()` stays suspended.

---

## 5. Visual Rendering, Landing Page & UI Specification

### 5.1 Landing Page (`/`)

- Dark-studio aesthetic (`#09090B` background, subtle radial ambient glow matching the string palette, crisp `JetBrains Mono` accents).
- **Interactive Playable Hero**: 4 pre-anchored glowing pastel strings across the hero viewport (`Ab3`, `Eb4`, `G4`, `C5`). Moving the cursor or swiping across strings plays real Karplus-Strong audio, animates standing waves, and spawns spark particles (with an unobtrusive `"Click or drag across strings"` hint and audio-unlock on first interaction).
- **Core Content Sections** (minimal, fast, scannable):
  1. **3-Step Gesture Guide**: *Pinch both hands to pull* → *Drag an end to tune* → *Flick to play chords*.
  2. **100% On-Device Privacy Badge**: clear note that camera video is processed locally via WASM/WebGL and never leaves the device.
  3. **Installable Offline PWA Callout**: explains desktop/mobile home-screen install and offline airplane-mode playback.
  4. **Primary CTA**: `Launch Instrument` button navigating to `/play/`.

### 5.2 AR Canvas 2D Rendering (`/play/` & Shared Renderer)

1. **String Palette Cycle**: `#C8F4FF` (Ice Cyan), `#FFF1A8` (Warm Gold), `#F5C6FF` (Soft Magenta), `#C4FFE0` (Mint Glow).
2. **Damped Standing Wave**:
   - Each frame (`dt`), clamp `dt <= 0.05 s`, update $\theta \mathrel{+}= 34 \cdot dt$, $A \leftarrow A \cdot e^{-5.8 \cdot dt}$ (zero when $|A| < 0.25\text{ px}$).
   - Midpoint control point: $C = \frac{A_{\text{pt}} + B_{\text{pt}}}{2} + \hat{n} \cdot A \cdot \cos(\theta)$.
   - **3-Pass Additive Glow (no `shadowBlur`)**:
     - Pass 1 (halo): `globalCompositeOperation = "lighter"`, `strokeStyle = color`, `globalAlpha = 0.14`, `lineWidth = 14`.
     - Pass 2 (glow): `strokeStyle = color`, `globalAlpha = 0.35`, `lineWidth = 7`.
     - Pass 3 (core): `globalCompositeOperation = "source-over"`, `strokeStyle = "#FFFFFF"`, `globalAlpha = 1.0`, `lineWidth = 2`.
   - Draw `10 px` perpendicular anchor end-caps at $A$ and $B$.
   - Display floating note badge (`14px JetBrains Mono` bold white with dark outline/pill backing) `14 px` above the midpoint when `isDraft` or actively dragged.
3. **Interactive Visual Affordances**:
   - Subtle pinch-reticle ring drawn at each hand's pinch midpoint (expanding/highlighting cyan when `isPinching` or `POST_PULL_LOCKED`).
   - Endpoint hover highlight ring whenever an open/pinching hand enters `endpointHitRadius` of an unclaimed string endpoint.
   - Dismissible onboarding hint overlay when `strings.length === 0` (*"Pinch both hands to pull a string — or tap Harp Preset"*).
4. **Spark Particles (`max 250`)**:
   - Pre-render a `32×32` radial glow sprite per palette color once into offscreen canvases; stamp particles via `drawImage` (zero per-particle gradients or `shadowBlur`).
   - Initial scatter `±35 px` along string around impact; perpendicular velocity `40..160 px/s` + tangential jitter; gravity `ay = 220 px/s²`; lifetime `0.35..0.65 s`; linear alpha fade.

### 5.3 `live tracking` Telemetry HUD

Positioned `bottom-4 right-4` (`w-[340px]`, collapsible to a compact pill `< 640px`), Tailwind v4 classes (`bg-black/80 border border-white/25 backdrop-blur-xs`), `11px` monospace. React state updates are **throttled to `10 Hz`** while the Canvas renders independently at `60 Hz`.

- **Header**: `live tracking` (left, white) | `<fps> fps  <inferenceMs> ms` (right, `#4ADE80`) + delegate badge (`GPU` / `CPU`).
- **Metrics Bar** (`border-y border-white/20`): `hands <0..2>   points <0|21|42>   face -   strings <N>`.
- **Event Stream** (last `10` entries, two-column aligned):
  - `> new hand, 21 points` | `→ follow it` (green)
  - `> hand left the picture` | `→ let it go` (muted gray)
  - `> index tip 0.324, 0.339` | `→ gap 0.52` (sampled max `4 Hz` while idle)
  - `> fingers touch, gap 0.21` | `→ pinch` (cyan `#38BDF8`)
  - `> both hands pinch` | `→ pull a string` (bright cyan)
  - `> let go, 397 px` | `→ string 1 is G4` (white)
  - `> let go, 42 px` | `→ string 1 removed` (muted red)
  - `> flick 2791 px/s` | `→ play C5` (`#F87171` `< 1800`, `#FBBF24` `1800–3200`, `#FEF08A` `> 3200 px/s`)

### 5.4 Minimal HUD Controls (Top-Left Auto-Fading Pill Bar)

- **Home (`/`):** subtle back link to the landing page.
- **Harp Preset (`P`):** spawns 4 balanced horizontal chord strings in the active scale instantly — essential for **1-handed mobile play** (when the phone cannot be propped on a stand) and quick testing.
- **Clear Strings (`C` / `Delete`):** clears all anchored strings immediately (**never bind `Space`**, which conflicts with focused UI buttons).
- **Scale Selector:** cycles `Ab Maj / C Min`, `C Pentatonic`, `C Dorian`, `Chromatic`.
- **Camera Flip** (shown after permission grant if `enumerateDevices()` reports `> 1` video input): toggles `facingMode` (`user` ↔ `environment`, updating `mirrored = (facingMode === "user")`) on mobile, and cycles `deviceId` on desktop.
- **Overlays Toggle:** `Skeleton` (`S`) and `Telemetry HUD` (`H`).

---

## 6. Project Directory Structure & Core Data Contracts

```text
air-lyre/
├── docs/
│   └── SPEC.md                         # This specification
├── index.html                          # Route /: Landing Page entry
├── play/
│   └── index.html                      # Route /play/: AR Instrument entry
├── vite.config.ts                      # MPA rollupOptions + vite-plugin-pwa + Tailwind v4
├── tsconfig.json                       # strict: true
├── package.json                        # pnpm, react 19, vite 6, @mediapipe/tasks-vision, lucide-react
├── Dockerfile                          # Optional static build -> caddy:alpine
├── docker-compose.yml                  # Optional LAN HTTPS preview (port 8443/443)
├── scripts/
│   └── setup-assets.mjs                # Copies WASM + downloads model with SHA-256 verification
├── public/
│   ├── fonts/                          # Self-hosted JetBrains Mono woff2
│   ├── icons/                          # PWA 192x192, 512x512, maskable icons
│   ├── models/
│   │   └── hand_landmarker.task        # Local MediaPipe float16 model (~7.5 MB, gitignored or cached)
│   ├── wasm/                           # Copied from @mediapipe/tasks-vision/wasm
│   └── worklets/
│       └── pluck-processor.js          # Fractional-delay Karplus-Strong AudioWorkletProcessor
└── src/
    ├── landing/
    │   ├── main.tsx                    # Entry for /
    │   ├── LandingPage.tsx             # Hero + 3-step guide + privacy + CTA
    │   └── PlayableHeroCanvas.tsx      # 4-string mouse/touch hero reusing shared engine
    ├── play/
    │   ├── main.tsx                    # Entry for /play/
    │   ├── AirLyreStage.tsx            # Webcam + Canvas + vision/render RAF coordinator
    │   ├── ControlBar.tsx              # Home, Preset, Clear, Scale, Flip, Skeleton, HUD
    │   └── LiveTrackingHud.tsx         # Bottom-right 10 Hz monospace terminal
    ├── styles/
    │   └── global.css                  # Tailwind v4 + @font-face declarations
    └── lib/
        ├── types.ts                    # Core interfaces + StageRenderer contract
        ├── filters/
        │   └── oneEuroFilter.ts        # Resolution-independent normalized 1-Euro smoother
        ├── vision/
        │   ├── handTracker.ts          # HandLandmarker singleton + GPU/CPU fallback + progress
        │   └── handMatcher.ts          # Optimal 2-hand bipartite matcher + grace period
        ├── physics/
        │   ├── geometry.ts             # Projection, 3D pinch gap, extension angle, swept intersection
        │   ├── pitchQuantizer.ts       # refSpan length -> MIDI with ±0.35 step hysteresis
        │   ├── particles.ts            # Fixed-capacity spark particle pool (max 250)
        │   └── stringEngine.ts         # Bimanual FSM, normalized anchors, wave solver, presets
        ├── renderer/
        │   └── canvas2dRenderer.ts     # StageRenderer impl (3-pass additive glow + sprite sparks)
        └── audio/
            └── pluckSynth.ts           # Web Audio context, worklet pool, body layer, fallback synth
```

### Core TypeScript Contracts (`src/lib/types.ts`)

```typescript
export type ScaleId = "ab_major" | "c_pentatonic" | "c_dorian" | "chromatic";

export interface Point2D {
  x: number;
  y: number;
}

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export interface AirString {
  id: number;
  aNorm: Point2D;                       // Normalized viewport coords [0..1]
  bNorm: Point2D;                       // Preserved across resize & rotation
  lengthPx: number;                     // Computed for current viewport
  midi: number;
  scaleIndex: number;                   // Cached index for ±0.35 step hysteresis
  noteName: string;                     // Flat notation, e.g. "Ab4", "G3", "C5"
  freqHz: number;
  color: string;
  waveAmplitude: number;                // Current perpendicular displacement in px
  wavePhase: number;                    // Harmonic phase in radians
  isDraft: boolean;
  draggedBy: { a: number | null; b: number | null };
}

export type HandRole =
  | { kind: "IDLE" }
  | { kind: "PINCHING_WAITING"; enteredAt: number }
  | { kind: "PULLING_NEW_STRING" }
  | { kind: "DRAGGING_ENDPOINT"; stringId: number; end: "a" | "b" }
  | { kind: "POST_PULL_LOCKED" };

export interface TrackedHandState {
  id: number;                           // Stable slot (0 or 1)
  handedness: "Left" | "Right" | "Unknown";
  landmarksScreen: Point2D[];
  landmarksNorm: Point3D[];
  worldLandmarks: Point3D[] | null;
  wristVelPx: Point2D;
  missedFrames: number;                 // Grace period counter (0..3)
  pinchGap: number;
  isPinching: boolean;
  pinchMidpoint: Point2D;
  pluckUnlockAt: number;                // ms timestamp (180 ms cooldown after release)
  prevFingertips: Record<number, { x: number; y: number; ts: number }>;
  role: HandRole;
}

export interface HudLogEntry {
  id: number;
  leftText: string;
  rightText: string;
  tone: "neutral" | "green" | "cyan" | "flickLow" | "flickMid" | "flickHigh" | "danger";
}

export interface RenderFrameState {
  width: number;
  height: number;
  strings: AirString[];
  hands: TrackedHandState[];
  showSkeleton: boolean;
  endpointHitRadius: number;
  hoveredEndpoints: { stringId: number; end: "a" | "b" }[];
}

export interface StageRenderer {
  resize(width: number, height: number, dpr: number): void;
  render(frame: RenderFrameState, particles: ParticleSnapshot): void;
  dispose(): void;
}
```

---

## 7. Implementation Plan & Milestones

1. **Step 1 — Scaffold, Static MPA & Verified Asset Pipeline**:
   - Initialize Vite 6 + React 19 + TypeScript (`strict: true`) + Tailwind CSS v4 + `pnpm`.
   - Configure `vite.config.ts` MPA inputs (`index.html`, `play/index.html`).
   - Create `scripts/setup-assets.mjs` (copies `@mediapipe/tasks-vision/wasm` → `public/wasm/`, downloads `hand_landmarker.task` → `public/models/` with SHA-256 verification) and wire into `predev` / `prebuild`.
2. **Step 2 — Shared Core Engine (Physics, Karplus-Strong DSP & Canvas 2D Renderer)**:
   - Implement `geometry.ts`, `pitchQuantizer.ts` (with `±0.35` hysteresis), `particles.ts`, `stringEngine.ts` (normalized anchors + 5-role FSM + harp preset), `canvas2dRenderer.ts` (3-pass additive glow + sprite cache), `public/worklets/pluck-processor.js` (fractional-delay allpass + frequency-compensated decay), and `pluckSynth.ts` (body layer + fallback + iOS unlock/recovery).
   - Add lightweight unit tests (Vitest) for `pitchQuantizer`, `geometry` (3D pinch + swept intersection), `handMatcher`, and FSM transitions (`POST_PULL_LOCKED`, dual-end drag, collapse-delete).
3. **Step 3 — Landing Page (`/`) with Playable Hero**:
   - Build `LandingPage.tsx` and `PlayableHeroCanvas.tsx` reusing `stringEngine`, `particles`, `canvas2dRenderer`, and `pluckSynth`. Verify zero MediaPipe/WASM bytes appear in the `/` bundle chunk graph.
4. **Step 4 — AR Instrument (`/play/`)**:
   - Implement `oneEuroFilter.ts`, `handTracker.ts` (GPU/CPU fallback + asset download progress), `handMatcher.ts`, `AirLyreStage.tsx` (adaptive webcam, Wake Lock + visibility pause, decoupled 30 Hz vision / 60 Hz render loop), `ControlBar.tsx`, and `LiveTrackingHud.tsx` (`10 Hz` throttled state).
5. **Step 5 — Offline PWA Packaging & HTTPS Mobile Verification**:
   - Configure `vite-plugin-pwa` (precache app shell + worklet + fonts; runtime `CacheFirst` for `/wasm/` and `/models/`), Web App Manifest (`start_url: "/play/"`), optional `Dockerfile` + `docker-compose.yml` (`caddy:alpine` with local TLS), and verify offline airplane-mode reload across desktop and mobile.

---

## 8. Acceptance Criteria & Performance Budgets

- **Frame Rate & Inference Latency**:
  - Desktop GPU: Canvas renders at **`>= 55 FPS`** (draw phase `< 3 ms`), `HandLandmarker.detectForVideo` **`<= 16 ms`**.
  - Mobile GPU (mid-range+): Canvas renders at **`>= 30 FPS`** (draw phase `< 4 ms`), inference **`<= 30 ms`**.
  - CPU fallback triggers cleanly without crashing and surfaces a performance notice.
- **Audio Quality & Latency**:
  - JS pluck trigger → Web Audio render onset **`< 25 ms`** on desktop wired headphones and iOS Safari; zero clipping during simultaneous 4-string strums.
  - Pitch accuracy **`<= ±5 cents`** across `F3..G6` (verified against a frequency analyzer/tuner) with **zero audible beating** between the Karplus-Strong loop and the triangle body layer.
- **Gesture & Responsive Reliability**:
  - Pinch detection remains stable across `40 cm – 120 cm` camera distance and side-angled hand poses (`worldLandmarks` 3D ratio).
  - Fast strums (`> 3000 px/s`) neither lose hand slot identity nor tunnel through strings.
  - Anchoring, releasing, or collapsing a string never fires phantom plucks or leaves a partner hand stuck dragging (`POST_PULL_LOCKED`).
  - Resizing the browser or rotating a mobile phone preserves all strings accurately in normalized coordinates; **Harp Preset (`P`)** enables immediate 1-hand mobile play.
- **Bundle Isolation & Offline PWA**:
  - Route `/` loads with zero `@mediapipe/tasks-vision`, WASM, or `.task` requests.
  - Both `/` and `/play/` pass installability and offline verification via **Chrome DevTools → Application → Manifest / Service Workers** and a real **airplane-mode cold reload** (note: Lighthouse removed its legacy PWA audit category in Lighthouse 12).
  - Production `dist/` contains zero server runtime requirements and serves cleanly via any static host or the optional `caddy:alpine` container.
