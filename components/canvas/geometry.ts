import { isMedia, type Camera, type Item, type Rect } from "./types";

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
  { padding = 80, maxZoom = 1, bottomInset = 0 }: { padding?: number; maxZoom?: number; bottomInset?: number } = {},
): Camera => {
  const availW = Math.max(1, vw - padding * 2);
  const availH = Math.max(1, vh - padding * 2 - bottomInset);
  const z = clamp(Math.min(availW / r.w, availH / r.h, maxZoom), MIN_ZOOM, MAX_ZOOM);
  return {
    z,
    x: vw / 2 - (r.x + r.w / 2) * z,
    y: (vh - bottomInset) / 2 - (r.y + r.h / 2) * z,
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

export const STACK_WIDTH = 3580;
const STACK_GAP = 60;

/**
 * Phone layout: the same pieces restacked to fill a narrow screen. Tall ones sit side by
 * side in pairs, wide ones get a full row. Sections, text and labels belong to the canvas
 * layout, so they're left out.
 */
export function stackForPhone(items: Item[]): Item[] {
  const media = items.filter(isMedia).sort((a, b) => a.x + a.w / 2 - (b.x + b.w / 2));
  const tall = media.filter((i) => i.w / i.h < 1.1);
  const rows: Item[][] = [];
  for (let i = 0; i < tall.length; i += 2) rows.push(tall.slice(i, i + 2));
  for (const it of media) if (!tall.includes(it)) rows.push([it]);

  const out: Item[] = [];
  let y = 0;
  for (const row of rows) {
    const ratios = row.reduce((sum, i) => sum + i.w / i.h, 0);
    const h = (STACK_WIDTH - STACK_GAP * (row.length - 1)) / ratios;
    let x = 0;
    for (const it of row) {
      const w = (h * it.w) / it.h;
      out.push({ ...it, x, y, w, h });
      x += w + STACK_GAP;
    }
    y += h + STACK_GAP;
  }
  return out;
}

export type Guide = {
  axis: "x" | "y";
  pos: number;
  from: number;
  to: number;
};

/**
 * Snap a moving bounding box against sibling edges and centers.
 * Returns the snapped delta and alignment guide segments in world coords.
 */
export function snapMove(
  moving: Rect,
  dx: number,
  dy: number,
  others: Rect[],
  threshold: number,
): { dx: number; dy: number; guides: Guide[] } {
  const m = { x: moving.x + dx, y: moving.y + dy, w: moving.w, h: moving.h };
  const mxs = [m.x, m.x + m.w / 2, m.x + m.w];
  const mys = [m.y, m.y + m.h / 2, m.y + m.h];

  let bestX = threshold + 1;
  let adjX = 0;
  let guideX: Guide | null = null;

  let bestY = threshold + 1;
  let adjY = 0;
  let guideY: Guide | null = null;

  for (const o of others) {
    const oxs = [o.x, o.x + o.w / 2, o.x + o.w];
    const oys = [o.y, o.y + o.h / 2, o.y + o.h];

    for (const mx of mxs) {
      for (const ox of oxs) {
        const dist = Math.abs(ox - mx);
        if (dist < bestX && dist <= threshold) {
          bestX = dist;
          adjX = ox - mx;
          guideX = {
            axis: "x",
            pos: ox,
            from: Math.min(m.y, o.y),
            to: Math.max(m.y + m.h, o.y + o.h),
          };
        }
      }
    }

    for (const my of mys) {
      for (const oy of oys) {
        const dist = Math.abs(oy - my);
        if (dist < bestY && dist <= threshold) {
          bestY = dist;
          adjY = oy - my;
          guideY = {
            axis: "y",
            pos: oy,
            from: Math.min(m.x, o.x),
            to: Math.max(m.x + m.w, o.x + o.w),
          };
        }
      }
    }
  }

  const guides: Guide[] = [];
  const finalX = dx + adjX;
  const finalY = dy + adjY;
  if (guideX) {
    guides.push({
      ...guideX,
      from: Math.min(moving.y + finalY, guideX.from),
      to: Math.max(moving.y + finalY + moving.h, guideX.to),
    });
  }
  if (guideY) {
    guides.push({
      ...guideY,
      from: Math.min(moving.x + finalX, guideY.from),
      to: Math.max(moving.x + finalX + moving.w, guideY.to),
    });
  }
  return { dx: finalX, dy: finalY, guides };
}

/** Snap an active resize edge (x or y) against sibling edges/centers. */
export function snapEdge(
  value: number,
  axis: "x" | "y",
  spanFrom: number,
  spanTo: number,
  others: Rect[],
  threshold: number,
): { value: number; guide: Guide | null } {
  let best = threshold + 1;
  let snapped = value;
  let guide: Guide | null = null;
  for (const o of others) {
    const targets = axis === "x" ? [o.x, o.x + o.w / 2, o.x + o.w] : [o.y, o.y + o.h / 2, o.y + o.h];
    for (const t of targets) {
      const dist = Math.abs(t - value);
      if (dist < best && dist <= threshold) {
        best = dist;
        snapped = t;
        guide =
          axis === "x"
            ? { axis: "x", pos: t, from: Math.min(spanFrom, o.y), to: Math.max(spanTo, o.y + o.h) }
            : { axis: "y", pos: t, from: Math.min(spanFrom, o.x), to: Math.max(spanTo, o.x + o.w) };
      }
    }
  }
  return { value: snapped, guide };
}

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
