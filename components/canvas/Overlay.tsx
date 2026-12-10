"use client";

import { forwardRef, memo } from "react";
import type { Camera, Handle, Item, Rect } from "./types";

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const TEXT_HANDLES: Handle[] = ["e", "w"];

/** Labels narrower than this on screen are hidden. */
const MIN_LABEL_WIDTH = 72;

type Props = {
  items: Item[];
  selected: string[];
  hovered: string | null;
  activeId: string | null;
  editable: boolean;
  marquee: Rect | null;
  draft: Rect | null;
};

/**
 * Screen-space layer: labels, selection, handles, marquee.
 *
 * It renders only when items or selection change. Every element carries its world
 * rect in `data-wr`, and `syncOverlay` positions them straight from the camera on
 * each frame, so panning and zooming never re-render React.
 */
export const Overlay = memo(
  forwardRef<HTMLDivElement, Props>(function Overlay({ items, selected, hovered, activeId, editable, marquee, draft }, ref) {
    const byId = new Map(items.map((i) => [i.id, i]));
    const sel = selected.map((id) => byId.get(id)).filter(Boolean) as Item[];
    const hov = hovered && !selected.includes(hovered) ? byId.get(hovered) : undefined;
    const single = sel.length === 1 ? sel[0] : null;

    return (
      <div className="overlay" ref={ref}>
        {items.map((it) => {
          if (it.type === "text") return null;
          const isSection = it.type === "section";
          return (
            <div
              key={it.id}
              className={`label${isSection ? " label-section" : ""}${selected.includes(it.id) ? " is-selected" : ""}`}
              data-item-id={it.id}
              data-label
              data-wr={wr(it)}
              data-k="label"
            >
              <span className="label-title">{it.title || "Untitled"}</span>
              {!isSection && "tag" in it && it.tag && <span className="label-tag">{it.tag}</span>}
              {activeId === it.id && <span className="label-live">Live · click outside to exit</span>}
              {it.type === "embed" && (
                <a
                  className="label-open"
                  href={it.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Open ${it.title} in a new tab`}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden>
                    <path d="M6 3.5h6.5V10M12.2 3.8 4 12" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </a>
              )}
            </div>
          );
        })}

        {editable && hov && <Box r={hov} className="hover-outline" />}
        {editable && sel.map((it) => <Box key={it.id} r={it} className="select-outline" />)}
        {editable && single && !activeId &&
          (single.type === "text" ? TEXT_HANDLES : HANDLES).map((h) => (
            <div
              key={h}
              className={`handle handle-${h}${h.length === 1 ? " handle-edge" : ""}`}
              data-handle={h}
              data-handle-for={single.id}
              data-wr={wr(single)}
              data-k={`h-${h}`}
            />
          ))}
        {editable && sel.length > 1 && <Box r={groupRect(sel)} className="group-outline" />}
        {marquee && <Box r={marquee} className="marquee" />}
        {draft && <Box r={draft} className="section-draft" />}
      </div>
    );
  }),
);

function Box({ r, className }: { r: Rect; className: string }) {
  return <div className={className} data-wr={wr(r)} data-k="rect" />;
}

const wr = (r: Rect) => `${r.x},${r.y},${r.w},${r.h}`;

function groupRect(items: Rect[]): Rect {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const r of items) {
    x1 = Math.min(x1, r.x); y1 = Math.min(y1, r.y);
    x2 = Math.max(x2, r.x + r.w); y2 = Math.max(y2, r.y + r.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

const HANDLE_POS: Record<Handle, [number, number]> = {
  nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5],
  se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5],
};

type Cached = HTMLElement & { __wr?: string; __r?: number[] };

/** Position every overlay element for this camera. Writes styles only; no React. */
export function syncOverlay(root: HTMLElement | null, cam: Camera) {
  if (!root) return;
  const nodes = root.querySelectorAll<Cached>("[data-wr]");
  for (const el of nodes) {
    const raw = el.dataset.wr!;
    if (el.__wr !== raw) {
      el.__wr = raw;
      el.__r = raw.split(",").map(Number);
    }
    const [wx, wy, ww, wh] = el.__r!;
    const x = wx * cam.z + cam.x, y = wy * cam.z + cam.y, w = ww * cam.z, h = wh * cam.z;
    const k = el.dataset.k!;
    const s = el.style;
    if (k === "label") {
      const show = w >= MIN_LABEL_WIDTH;
      s.visibility = show ? "" : "hidden";
      if (!show) continue;
      s.transform = `translate3d(${x}px, ${y}px, 0)`;
      s.width = `${w}px`;
    } else if (k === "rect") {
      s.transform = `translate3d(${x}px, ${y}px, 0)`;
      s.width = `${w}px`;
      s.height = `${h}px`;
    } else {
      const hd = k.slice(2) as Handle;
      const [px, py] = HANDLE_POS[hd];
      if (hd.length === 2) {
        s.transform = `translate3d(${x + px * w - 4.5}px, ${y + py * h - 4.5}px, 0)`;
      } else if (hd === "n" || hd === "s") {
        s.transform = `translate3d(${x + 6}px, ${y + py * h - 4}px, 0)`;
        s.width = `${Math.max(0, w - 12)}px`;
      } else {
        s.transform = `translate3d(${x + px * w - 4}px, ${y + 6}px, 0)`;
        s.height = `${Math.max(0, h - 12)}px`;
      }
    }
  }
}
