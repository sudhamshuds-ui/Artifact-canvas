"use client";

import { toScreen } from "./geometry";
import type { Camera, Handle, Item, Rect } from "./types";

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const TEXT_HANDLES: Handle[] = ["e", "w"];

type Props = {
  cam: Camera;
  items: Item[];
  selected: string[];
  hovered: string | null;
  activeId: string | null;
  editable: boolean;
  marquee: Rect | null;
  draft: Rect | null;
};

export function Overlay({ cam, items, selected, hovered, activeId, editable, marquee, draft }: Props) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const sel = selected.map((id) => byId.get(id)).filter(Boolean) as Item[];
  const hov = hovered && !selected.includes(hovered) ? byId.get(hovered) : undefined;
  const single = sel.length === 1 ? sel[0] : null;

  return (
    <div className="overlay">
      {items.map((it) => {
        if (it.type === "text") return null;
        const s = toScreen(cam, it);
        if (s.w < 72) return null;
        const isSection = it.type === "section";
        const isActive = activeId === it.id;
        return (
          <div
            key={it.id}
            className={`label${isSection ? " label-section" : ""}${selected.includes(it.id) ? " is-selected" : ""}`}
            data-item-id={it.id}
            data-label
            style={{ transform: `translate(${s.x}px, ${s.y}px)`, width: s.w }}
          >
            <span className="label-title">{it.title || "Untitled"}</span>
            {!isSection && "tag" in it && it.tag && <span className="label-tag">{it.tag}</span>}
            {isActive && <span className="label-live">Live · click outside to exit</span>}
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

      {editable && hov && <Outline r={toScreen(cam, hov)} className="hover-outline" />}

      {editable &&
        sel.map((it) => <Outline key={it.id} r={toScreen(cam, it)} className="select-outline" />)}

      {editable && single && !activeId && (
        <Handles r={toScreen(cam, single)} handles={single.type === "text" ? TEXT_HANDLES : HANDLES} id={single.id} />
      )}

      {editable && sel.length > 1 && <GroupBox cam={cam} items={sel} />}

      {marquee && <Outline r={toScreen(cam, marquee)} className="marquee" />}
      {draft && <Outline r={toScreen(cam, draft)} className="section-draft" />}
    </div>
  );
}

function Outline({ r, className }: { r: Rect; className: string }) {
  return (
    <div
      className={className}
      style={{ transform: `translate(${r.x}px, ${r.y}px)`, width: r.w, height: r.h }}
    />
  );
}

function GroupBox({ cam, items }: { cam: Camera; items: Item[] }) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const r of items) {
    x1 = Math.min(x1, r.x); y1 = Math.min(y1, r.y);
    x2 = Math.max(x2, r.x + r.w); y2 = Math.max(y2, r.y + r.h);
  }
  return <Outline r={toScreen(cam, { x: x1, y: y1, w: x2 - x1, h: y2 - y1 })} className="group-outline" />;
}

function Handles({ r, handles, id }: { r: Rect; handles: Handle[]; id: string }) {
  const pos: Record<Handle, [number, number]> = {
    nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5],
    se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5],
  };
  return (
    <>
      {handles.map((h) => {
        const [px, py] = pos[h];
        const edge = h.length === 1;
        // Edge handles are invisible hit strips; corners are visible squares.
        const style: React.CSSProperties = edge
          ? h === "n" || h === "s"
            ? { left: r.x + 6, top: r.y + py * r.h - 4, width: Math.max(0, r.w - 12), height: 8 }
            : { left: r.x + px * r.w - 4, top: r.y + 6, width: 8, height: Math.max(0, r.h - 12) }
          : { left: r.x + px * r.w - 4.5, top: r.y + py * r.h - 4.5 };
        return <div key={h} className={`handle handle-${h}${edge ? " handle-edge" : ""}`} data-handle={h} data-handle-for={id} style={style} />;
      })}
    </>
  );
}
