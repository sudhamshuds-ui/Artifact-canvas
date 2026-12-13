"use client";

import { forwardRef, memo, useEffect, useRef } from "react";
import type { Guide } from "./geometry";
import type { VideoStatus } from "./ItemViews";
import type { Camera, Handle, Item, Rect } from "./types";

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const TEXT_HANDLES: Handle[] = ["e", "w"];

/** Labels narrower than this on screen are hidden. */
const MIN_LABEL_WIDTH = 72;
/** Video controls hide below this on-screen frame width. */
const MIN_VIDEO_CTRL_WIDTH = 128;

type Props = {
  items: Item[];
  selected: string[];
  hovered: string | null;
  activeId: string | null;
  renamingId: string | null;
  editable: boolean;
  allowEmbeds: boolean;
  marquee: Rect | null;
  draft: Rect | null;
  guides: Guide[];
  videoStates: Record<string, VideoStatus>;
  onVideoPlay: (id: string) => void;
  onVideoMute: (id: string) => void;
  onStartRename: (id: string) => void;
  onCommitRename: (id: string, title: string) => void;
  onCancelRename: () => void;
  onExitActive: () => void;
};

function InlineRenameInput({
  initial,
  onCommit,
  onCancel,
}: {
  initial: string;
  onCommit: (title: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  const finish = (save: boolean) => {
    if (doneRef.current) return;
    doneRef.current = true;
    if (save) onCommit(ref.current?.value.trim() || initial);
    else onCancel();
  };

  return (
    <input
      ref={ref}
      className="label-input"
      defaultValue={initial}
      spellCheck={false}
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(false);
        }
      }}
    />
  );
}

/**
 * Screen-space layer: labels, selection, handles, guides, marquee, hints, and video controls.
 *
 * It renders only when items or selection change. Every element carries its world
 * rect in `data-wr`, and `syncOverlay` positions them straight from the camera on
 * each frame, so panning and zooming never re-render React.
 */
export const Overlay = memo(
  forwardRef<HTMLDivElement, Props>(function Overlay(
    {
      items,
      selected,
      hovered,
      activeId,
      renamingId,
      editable,
      allowEmbeds,
      marquee,
      draft,
      guides,
      videoStates,
      onVideoPlay,
      onVideoMute,
      onStartRename,
      onCommitRename,
      onCancelRename,
      onExitActive,
    },
    ref,
  ) {
    const byId = new Map(items.map((i) => [i.id, i]));
    const sel = selected.map((id) => byId.get(id)).filter(Boolean) as Item[];
    const hoveredItem = hovered ? byId.get(hovered) : undefined;
    const hov = hoveredItem && !selected.includes(hoveredItem.id) ? hoveredItem : undefined;
    const single = sel.length === 1 ? sel[0] : null;
    const showHint =
      !editable && allowEmbeds && hoveredItem && hoveredItem.type === "embed" && activeId !== hoveredItem.id;

    return (
      <div className="overlay" ref={ref}>
        {items.map((it) => {
          if (it.type === "text") return null;
          const isSection = it.type === "section";
          const isActive = activeId === it.id;
          const isRenaming = editable && renamingId === it.id;
          return (
            <div
              key={it.id}
              className={`label${isSection ? " label-section" : ""}${selected.includes(it.id) || isActive ? " is-selected" : ""}`}
              data-item-id={it.id}
              data-label
              data-wr={wr(it)}
              data-k="label"
            >
              {isRenaming ? (
                <InlineRenameInput
                  initial={it.title || ""}
                  onCommit={(title) => onCommitRename(it.id, title)}
                  onCancel={onCancelRename}
                />
              ) : (
                <span
                  className="label-title"
                  onDoubleClick={(e) => {
                    if (!editable) return;
                    e.stopPropagation();
                    onStartRename(it.id);
                  }}
                >
                  {it.title || "Untitled"}
                </span>
              )}
              {!isSection && !isActive && !isRenaming && "tag" in it && it.tag && (
                <span className="label-tag">{it.tag}</span>
              )}
              {isActive && (
                <button
                  type="button"
                  className="label-live"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onExitActive();
                  }}
                >
                  <span className="label-live-dot" aria-hidden />
                  Live
                  <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden>
                    <path d="M3 3l6 6M9 3 3 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </button>
              )}
              {it.type === "embed" && !isRenaming && (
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

        {items.map((it) => {
          if (it.type !== "video") return null;
          const vs = videoStates[it.id] ?? { playing: false, muted: true };
          const visible = hovered === it.id;
          return (
            <div
              key={`vc-${it.id}`}
              className={`video-controls${visible ? " is-visible" : ""}`}
              data-item-id={it.id}
              data-wr={wr(it)}
              data-k="vctrl"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                aria-label={vs.playing ? "Pause" : "Play"}
                onClick={() => onVideoPlay(it.id)}
              >
                {vs.playing ? (
                  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
                    <rect x="3.5" y="2.5" width="3" height="11" rx="1" fill="currentColor" />
                    <rect x="9.5" y="2.5" width="3" height="11" rx="1" fill="currentColor" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
                    <path d="M4.5 2.8v10.4a.8.8 0 0 0 1.2.7l8.3-5.2a.8.8 0 0 0 0-1.4L5.7 2.1a.8.8 0 0 0-1.2.7Z" fill="currentColor" />
                  </svg>
                )}
              </button>
              <button
                type="button"
                aria-label={vs.muted ? "Unmute" : "Mute"}
                onClick={() => onVideoMute(it.id)}
              >
                {vs.muted ? (
                  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
                    <path d="M2 6h2.5L8 3v10L4.5 10H2z" fill="currentColor" />
                    <path d="m10.5 6 3.5 4m0-4-3.5 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
                    <path d="M2 6h2.5L8 3v10L4.5 10H2z" fill="currentColor" />
                    <path d="M10.5 5.5a3.5 3.5 0 0 1 0 5M12.5 3.5a6.5 6.5 0 0 1 0 9" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" />
                  </svg>
                )}
              </button>
            </div>
          );
        })}

        {showHint && (
          <div className="hover-hint" data-wr={wr(hoveredItem)} data-k="hint">
            Click to interact
          </div>
        )}

        {editable &&
          guides.map((g, idx) => (
            <div
              key={`${g.axis}-${idx}`}
              className={`snap-guide snap-guide-${g.axis}`}
              data-wr={
                g.axis === "x"
                  ? `${g.pos},${g.from},0,${Math.max(1, g.to - g.from)}`
                  : `${g.from},${g.pos},${Math.max(1, g.to - g.from)},0`
              }
              data-k={g.axis === "x" ? "gx" : "gy"}
            />
          ))}

        {editable && hov && <Box r={hov} radius={itemRadius(hov)} className="hover-outline" />}
        {editable &&
          sel.map((it) => (
            <Box
              key={it.id}
              r={it}
              radius={itemRadius(it)}
              className={activeId === it.id ? "active-outline" : "select-outline"}
            />
          ))}
        {!editable && activeId && byId.get(activeId) && (
          <Box r={byId.get(activeId)!} radius={itemRadius(byId.get(activeId)!)} className="active-outline" />
        )}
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
        {draft && <Box r={draft} radius={28} className="section-draft" />}
      </div>
    );
  }),
);

function itemRadius(it: Item): number {
  if (it.type === "section") return 28;
  if (it.type === "text") return 4;
  return 14;
}

function Box({ r, className, radius = 0 }: { r: Rect; className: string; radius?: number }) {
  return <div className={className} data-wr={wr(r)} data-br={radius || undefined} data-k="rect" />;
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
      const isSection = el.classList.contains("label-section");
      const show = w >= (isSection ? MIN_LABEL_WIDTH : 130);
      s.visibility = show ? "" : "hidden";
      if (!show) continue;
      s.transform = `translate3d(${x}px, ${y}px, 0)`;
      s.width = `${w}px`;
      const compact = w < 190;
      if (compact) el.setAttribute("data-compact", "");
      else el.removeAttribute("data-compact");
    } else if (k === "vctrl") {
      const show = w >= MIN_VIDEO_CTRL_WIDTH && h >= 72;
      s.visibility = show ? "" : "hidden";
      if (!show) continue;
      s.transform = `translate3d(${x + 10}px, ${y + h - 40}px, 0)`;
    } else if (k === "hint") {
      const show = w >= 120 && h >= 72;
      s.visibility = show ? "" : "hidden";
      if (!show) continue;
      s.transform = `translate3d(${x + w / 2}px, ${y + h / 2}px, 0)`;
    } else if (k === "gx") {
      s.transform = `translate3d(${Math.round(x)}px, ${y}px, 0)`;
      s.height = `${Math.max(1, h)}px`;
    } else if (k === "gy") {
      s.transform = `translate3d(${x}px, ${Math.round(y)}px, 0)`;
      s.width = `${Math.max(1, w)}px`;
    } else if (k === "rect") {
      s.transform = `translate3d(${x}px, ${y}px, 0)`;
      s.width = `${w}px`;
      s.height = `${h}px`;
      const br = el.dataset.br;
      if (br) s.borderRadius = `${Math.max(2, Number(br) * cam.z)}px`;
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
