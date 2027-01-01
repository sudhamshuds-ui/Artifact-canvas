"use client";

import { forwardRef, memo, useLayoutEffect, useRef } from "react";
import clsx from "clsx";
import type { Guide } from "./geometry";
import type { Camera, Handle, Item, LabelItem, Rect } from "./types";

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const TEXT_HANDLES: Handle[] = ["e", "w"];

/** Section titles and name tags narrower than this on screen are hidden. */
const MIN_LABEL_WIDTH = 72;
/** A pinned label opens up once its frame is at least this wide on screen; below, it's a dot. */
const NOTE_OPEN_WIDTH = 400;

type Props = {
  items: Item[];
  selected: string[];
  hovered: string | null;
  activeId: string | null;
  editable: boolean;
  marquee: Rect | null;
  draft: Rect | null;
  guides: Guide[];
  /** Shown beside the open frame. */
  aside?: React.ReactNode;
  editingText: string | null;
  onTextCommit: (id: string, text: string) => void;
};

/**
 * Screen-space layer: labels, selection, handles, marquee.
 *
 * It renders only when items or selection change. Every element carries its world
 * rect in `data-wr`, and `syncOverlay` positions them straight from the camera on
 * each frame, so panning and zooming never re-render React.
 */
export const Overlay = memo(
  forwardRef<HTMLDivElement, Props>(function Overlay({ items, selected, hovered, activeId, editable, marquee, draft, guides, aside, editingText, onTextCommit }, ref) {
    const byId = new Map(items.map((i) => [i.id, i]));
    const sel = selected.map((id) => byId.get(id)).filter((i): i is Item => !!i && i.type !== "label");
    const hovItem = hovered && hovered !== activeId ? byId.get(hovered) : undefined;
    const hov = hovItem && hovItem.type !== "label" ? hovItem : undefined;
    const single = sel.length === 1 ? sel[0] : null;

    return (
      <div className="overlay" ref={ref}>
        {aside && activeId && byId.get(activeId) && (
          <div key={activeId} className="aside" data-wr={wr(byId.get(activeId)!)} data-k="aside">
            {aside}
          </div>
        )}

        {items.map((it) =>
          it.type === "section" ? (
            <div
              key={it.id}
              className={clsx("label", selected.includes(it.id) && "is-selected")}
              data-item-id={it.id}
              data-label
              data-wr={wr(it)}
              data-k="label"
            >
              <span className="label-title">{it.title || "Untitled"}</span>
            </div>
          ) : null,
        )}

        {/* Visitors get a card beside the pointer instead (HoverCard). */}
        {editable && !activeId && hov && hov.type !== "section" && hov.type !== "text" && (
          <div key={hov.id} className="name-tag" data-wr={wr(hov)} data-k="name">
            <span className="name-tag-pill">
              {hov.title || "Untitled"}
              {hov.tag && <span>{hov.tag}</span>}
            </span>
          </div>
        )}

        {items.map((it) => {
          if (it.type !== "label") return null;
          const parent = it.on ? byId.get(it.on) : undefined;
          // A running prototype lays itself out for the screen, so pinned spots no longer line up.
          if (activeId && (it.on !== activeId || (parent?.type === "embed" && !parent.still))) return null;
          return (
            <Note
              key={it.id}
              item={it}
              parentWidth={parent?.w ?? 0}
              flip={!!parent && (it.x - parent.x) / parent.w > 0.75}
              selected={selected.includes(it.id)}
              editing={editingText === it.id}
              onCommit={onTextCommit}
            />
          );
        })}

        {editable && !activeId && hov && !selected.includes(hov.id) && <Box r={hov} className="hover-outline" />}
        {editable && !activeId && sel.map((it) => <Box key={it.id} r={it} className="select-outline" />)}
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
        {editable && sel.length > 1 &&
          (["nw", "ne", "se", "sw"] as Handle[]).map((h) => (
            <div key={h} className={`handle handle-${h}`} data-handle={h} data-handle-for="group" data-wr={wr(groupRect(sel))} data-k={`h-${h}`} />
          ))}
        {editable && single && !activeId && (
          <div className="size-badge" data-wr={wr(single)} data-k="size">
            <span>
              {Math.round(single.w)} × {Math.round(single.h)}
            </span>
          </div>
        )}
        {marquee && <Box r={marquee} className="marquee" />}
        {guides.map((g) => (
          <div
            key={g.axis}
            className={`snap-guide snap-guide-${g.axis}`}
            data-wr={g.axis === "x" ? `${g.pos},${g.from},0,${g.to - g.from}` : `${g.from},${g.pos},${g.to - g.from},0`}
            data-k={g.axis === "x" ? "gx" : "gy"}
          />
        ))}
        {draft && <Box r={draft} className="section-draft" />}
      </div>
    );
  }),
);

function Note({
  item,
  parentWidth,
  flip,
  selected,
  editing,
  onCommit,
}: {
  item: LabelItem;
  parentWidth: number;
  flip: boolean;
  selected: boolean;
  editing: boolean;
  onCommit: (id: string, text: string) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!editing || !el) return;
    el.focus();
    window.getSelection()?.selectAllChildren(el);
  }, [editing]);
  return (
    <div
      className={clsx("note", flip && "is-flipped", selected && "is-selected", editing && "is-editing")}
      data-item-id={item.id}
      data-wr={wr(item)}
      data-pw={parentWidth}
      data-k="note"
    >
      <span className="note-dot" />
      <span
        ref={ref}
        className="note-text"
        contentEditable={editing ? "plaintext-only" : false}
        suppressContentEditableWarning
        spellCheck={editing}
        onBlur={(e) => editing && onCommit(item.id, e.currentTarget.innerText.trim())}
        onKeyDown={(e) => {
          if (!editing) return;
          e.stopPropagation();
          if (e.key === "Escape" || e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      >
        {item.text}
      </span>
    </div>
  );
}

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
    } else if (k === "name") {
      const show = w >= MIN_LABEL_WIDTH;
      s.visibility = show ? "" : "hidden";
      // Bottom-left corner of the frame, kept on screen when the frame runs past it.
      if (show) s.transform = `translate3d(${Math.max(x, 0)}px, ${Math.min(y + h, root.clientHeight)}px, 0)`;
    } else if (k === "aside") {
      s.transform = `translate3d(${Math.round(x + w)}px, ${Math.round(y + h / 2)}px, 0)`;
    } else if (k === "size") {
      s.visibility = w >= 40 ? "" : "hidden";
      s.transform = `translate3d(${x + w / 2}px, ${y + h}px, 0)`;
    } else if (k === "note") {
      s.transform = `translate3d(${x}px, ${y}px, 0)`;
      const pw = Number(el.dataset.pw);
      const compact = pw ? pw * cam.z < NOTE_OPEN_WIDTH : cam.z < 0.25;
      if (el.classList.contains("is-compact") !== compact) el.classList.toggle("is-compact", compact);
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
