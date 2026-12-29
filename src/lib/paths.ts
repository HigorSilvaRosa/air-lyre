/**
 * Resolves a public/route path relative to Vite's configured `base`
 * so the app works identically at `/` (local/Caddy) and `/air-lyre/` (GitHub Pages).
 */
export function withBase(path: string): string {
  const base = import.meta.env.BASE_URL;
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  const cleanPath = path.startsWith("/") ? path.slice(1) : path;
  return `${normalizedBase}${cleanPath}`;
}
