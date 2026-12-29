import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ROOT = path.resolve(import.meta.dirname, "..");
const WASM_SRC = path.join(ROOT, "node_modules/@mediapipe/tasks-vision/wasm");
const WASM_DEST = path.join(ROOT, "public/wasm");
const MODEL_DEST = path.join(ROOT, "public/models/hand_landmarker.task");
const ICONS_DIR = path.join(ROOT, "public/icons");
const FAVICON_DEST = path.join(ROOT, "public/favicon.svg");

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const MODEL_SHA256 =
  "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1";

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function copyWasmFiles() {
  if (!fs.existsSync(WASM_SRC)) {
    throw new Error(
      `Missing MediaPipe WASM directory at ${WASM_SRC}. Run pnpm install first.`
    );
  }
  ensureDir(WASM_DEST);
  const files = fs.readdirSync(WASM_SRC);
  let copied = 0;
  for (const name of files) {
    const src = path.join(WASM_SRC, name);
    const dest = path.join(WASM_DEST, name);
    if (fs.statSync(src).isFile()) {
      fs.copyFileSync(src, dest);
      copied++;
    }
  }
  console.log(`[setup:assets] Copied ${copied} WASM runtime files -> public/wasm/`);
}

async function downloadAndVerifyModel() {
  ensureDir(path.dirname(MODEL_DEST));
  if (fs.existsSync(MODEL_DEST)) {
    const existingHash = sha256File(MODEL_DEST);
    if (existingHash === MODEL_SHA256) {
      console.log("[setup:assets] hand_landmarker.task verified (cached).");
      return;
    }
    console.warn("[setup:assets] Existing model hash mismatch; re-downloading...");
  }

  console.log(`[setup:assets] Downloading ${MODEL_URL}...`);
  const res = await fetch(MODEL_URL);
  if (!res.ok) {
    throw new Error(`Failed to download model: HTTP ${res.status} ${res.statusText}`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  const actualHash = crypto.createHash("sha256").update(buffer).digest("hex");
  if (actualHash !== MODEL_SHA256) {
    throw new Error(
      `Model SHA-256 mismatch!\nExpected: ${MODEL_SHA256}\nActual:   ${actualHash}`
    );
  }
  fs.writeFileSync(MODEL_DEST, buffer);
  console.log(
    `[setup:assets] Saved hand_landmarker.task (${(buffer.length / (1024 * 1024)).toFixed(2)} MB, SHA-256 verified).`
  );
}

// --- Zero-dependency PNG generator for crisp PWA icons ---

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 0) {
    t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  }
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function renderIconPng(size, maskable = false) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const strings = [
    {
      a: [0.22, 0.30],
      b: [0.78, 0.24],
      rgb: [200, 244, 255],
    },
    {
      a: [0.18, 0.46],
      b: [0.82, 0.42],
      rgb: [255, 241, 168],
    },
    {
      a: [0.22, 0.62],
      b: [0.78, 0.59],
      rgb: [245, 198, 255],
    },
    {
      a: [0.28, 0.77],
      b: [0.72, 0.75],
      rgb: [196, 255, 224],
    },
  ];
  const scale = maskable ? 0.74 : 1.0;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter None
    const ny = (y + 0.5) / size;
    const sy = (ny - 0.5) / scale + 0.5;

    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size;
      const sx = (nx - 0.5) / scale + 0.5;

      // Deep obsidian base + subtle radial center lift
      const radial = Math.hypot(nx - 0.5, ny - 0.5);
      const lift = Math.max(0, 1 - radial * 1.9) * 18;
      let r = 7 + lift * 0.6;
      let g = 8 + lift * 0.8;
      let b = 10 + lift * 1.2;

      for (const s of strings) {
        const d = distToSegment(sx, sy, s.a[0], s.a[1], s.b[0], s.b[1]);
        const glow = Math.exp(-(d * d) / 0.0011) * 0.48;
        const core = Math.exp(-(d * d) / 0.000055);
        r += s.rgb[0] * glow + 255 * core;
        g += s.rgb[1] * glow + 255 * core;
        b += s.rgb[2] * glow + 255 * core;

        // End-cap anchors
        const da = Math.hypot(sx - s.a[0], sy - s.a[1]);
        const db = Math.hypot(sx - s.b[0], sy - s.b[1]);
        const cap = Math.exp(-(Math.min(da, db) ** 2) / 0.00028) * 0.65;
        r += s.rgb[0] * cap;
        g += s.rgb[1] * cap;
        b += s.rgb[2] * cap;
      }

      const idx = rowStart + 1 + x * 4;
      raw[idx] = clampByte(r);
      raw[idx + 1] = clampByte(g);
      raw[idx + 2] = clampByte(b);
      raw[idx + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function generateIcons() {
  ensureDir(ICONS_DIR);
  const targets = [
    { file: "icon-192.png", size: 192, maskable: false },
    { file: "icon-512.png", size: 512, maskable: false },
    { file: "icon-maskable-512.png", size: 512, maskable: true },
  ];
  for (const t of targets) {
    const dest = path.join(ICONS_DIR, t.file);
    if (!fs.existsSync(dest)) {
      fs.writeFileSync(dest, renderIconPng(t.size, t.maskable));
      console.log(`[setup:assets] Generated public/icons/${t.file}`);
    }
  }

  if (!fs.existsSync(FAVICON_DEST)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#07080A"/>
  <g fill="none" stroke-linecap="round">
    <path d="M13 19 Q32 13 51 15" stroke="#C8F4FF" stroke-width="5" stroke-opacity="0.28"/>
    <path d="M13 19 Q32 13 51 15" stroke="#FFFFFF" stroke-width="1.8"/>
    <path d="M11 30 Q32 25 53 27" stroke="#FFF1A8" stroke-width="5" stroke-opacity="0.28"/>
    <path d="M11 30 Q32 25 53 27" stroke="#FFFFFF" stroke-width="1.8"/>
    <path d="M13 41 Q32 37 51 39" stroke="#F5C6FF" stroke-width="5" stroke-opacity="0.28"/>
    <path d="M13 41 Q32 37 51 39" stroke="#FFFFFF" stroke-width="1.8"/>
    <path d="M18 51 Q32 49 46 50" stroke="#C4FFE0" stroke-width="5" stroke-opacity="0.28"/>
    <path d="M18 51 Q32 49 46 50" stroke="#FFFFFF" stroke-width="1.8"/>
  </g>
</svg>
`;
    fs.writeFileSync(FAVICON_DEST, svg);
    console.log("[setup:assets] Generated public/favicon.svg");
  }
}

async function main() {
  copyWasmFiles();
  generateIcons();
  await downloadAndVerifyModel();
}

main().catch((err) => {
  console.error("[setup:assets] Error:", err);
  process.exit(1);
});
