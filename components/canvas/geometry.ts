import type { Camera, Item, Rect } from "./types";

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 4;

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export const toWorld = (cam: Camera, sx: number, sy: number) => ({
  x: (sx - cam.x) / cam.z,
  y: (sy - cam.y) / cam.z,
});

export const toScreen = (cam: Camera, r: Rect): Rect => ({
  x: r.x * cam.z + cam.x,
  y: r.y * cam.z + cam.y,
  w: r.w * cam.z,
  h: r.h * cam.z,
});

/** Zoom to `z`, keeping the world point under screen point (sx, sy) fixed. */
export const zoomAt = (cam: Camera, z: number, sx: number, sy: number): Camera => {
  const nz = clamp(z, MIN_ZOOM, MAX_ZOOM);
  const w = toWorld(cam, sx, sy);
  return { z: nz, x: sx - w.x * nz, y: sy - w.y * nz };
};

export const normalizeRect = (ax: number, ay: number, bx: number, by: number): Rect => ({
  x: Math.min(ax, bx),
  y: Math.min(ay, by),
  w: Math.abs(bx - ax),
  h: Math.abs(by - ay),
});

export const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

export const contains = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.w <= outer.x + outer.w &&
  inner.y + inner.h <= outer.y + outer.h;

export const boundsOf = (items: Rect[]): Rect | null => {
  if (!items.length) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const r of items) {
    x1 = Math.min(x1, r.x);
    y1 = Math.min(y1, r.y);
    x2 = Math.max(x2, r.x + r.w);
    y2 = Math.max(y2, r.y + r.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
};

/** Camera that fits `r` inside a viewport, with padding in screen pixels. */
export const fitCamera = (
  r: Rect,
  vw: number,
  vh: number,
  { padding = 80, maxZoom = 1, topInset = 0 }: { padding?: number; maxZoom?: number; topInset?: number } = {},
): Camera => {
  const availW = Math.max(1, vw - padding * 2);
  const availH = Math.max(1, vh - padding * 2 - topInset);
  const z = clamp(Math.min(availW / r.w, availH / r.h, maxZoom), MIN_ZOOM, MAX_ZOOM);
  return {
    z,
    x: vw / 2 - (r.x + r.w / 2) * z,
    y: (vh + topInset) / 2 - (r.y + r.h / 2) * z,
  };
};

/** Items that sit fully inside a section move with it. */
export const childrenOf = (section: Item, items: Item[]) =>
  items.filter((it) => it.id !== section.id && it.type !== "section" && contains(section, it));

/** Sections first (largest at the back), then everything else in order. */
export const paintOrder = (items: Item[]) => {
  const sections = items.filter((i) => i.type === "section").sort((a, b) => b.w * b.h - a.w * a.h);
  return [...sections, ...items.filter((i) => i.type !== "section")];
};

// Cubic-bezier easing, used for camera moves.
export const bezier = (x1: number, y1: number, x2: number, y2: number) => {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    let t = x;
    for (let i = 0; i < 6; i++) {
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= (sx(t) - x) / d;
    }
    return sy(clamp(t, 0, 1));
  };
};

export const easeInOut = bezier(0.65, 0, 0.35, 1);

export const uid = () => Math.random().toString(36).slice(2, 10);

export const detectType = (src: string): "video" | "image" | "embed" => {
  const path = src.split("?")[0].toLowerCase();
  if (/\.(mp4|webm|mov|m4v)$/.test(path)) return "video";
  if (/\.(png|jpe?g|gif|webp|avif|svg)$/.test(path)) return "image";
  return "embed";
};

export const titleFromSrc = (src: string) => {
  try {
    const u = new URL(src, "http://local");
    if (u.hostname !== "local") {
      const host = u.hostname.replace(/^www\./, "").replace(/\.vercel\.app$/, "");
      const path = u.pathname.replace(/\/$/, "");
      return path ? `${host}${path}` : host;
    }
    return decodeURIComponent(u.pathname.split("/").pop() || src).replace(/\.[a-z0-9]+$/i, "");
  } catch {
    return src;
  }
};
