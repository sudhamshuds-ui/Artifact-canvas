"use client";

import { Popover } from "@base-ui/react/popover";
import { Tooltip } from "@base-ui/react/tooltip";
import clsx from "clsx";
import { useRef, useState } from "react";
import type { Item, TextSize, Tool } from "./types";

const Icon = {
  select: (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
      <path d="M5 3.5 15.5 9l-4.6 1.4L8.7 15 5 3.5Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  ),
  hand: (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
      <path
        d="M7 9.5V4.75a1.25 1.25 0 0 1 2.5 0V9m0-.5V3.75a1.25 1.25 0 0 1 2.5 0V9m0-.25v-3.5a1.25 1.25 0 0 1 2.5 0V11a6 6 0 0 1-6 6h-.4a5 5 0 0 1-3.9-1.9L3.4 13.6a1.3 1.3 0 0 1 1.9-1.8L7 13.5V9.5"
        fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"
      />
    </svg>
  ),
  text: (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
      <path d="M4.5 5.5v-1.5h11v1.5M10 4v12m-2.5 0h5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  section: (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
      <rect x="3.25" y="5.75" width="13.5" height="10.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M3.5 3.25h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  ),
  plus: (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
      <path d="M10 4.5v11M4.5 10h11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  ),
  fit: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
      <path d="M2.75 6V3.5a.75.75 0 0 1 .75-.75H6M10 2.75h2.5a.75.75 0 0 1 .75.75V6M13.25 10v2.5a.75.75 0 0 1-.75.75H10M6 13.25H3.5a.75.75 0 0 1-.75-.75V10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  ),
};

const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: "select", label: "Move", key: "V" },
  { id: "hand", label: "Hand", key: "H" },
  { id: "text", label: "Text", key: "T" },
  { id: "section", label: "Section", key: "S" },
];

/** Tooltip with an optional shortcut. Shares one delay group via the Provider in Chrome. */
function Tip({ label, kbd, children, side = "top" }: { label: string; kbd?: string; children: React.ReactElement; side?: "top" | "left" }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner side={side} sideOffset={10}>
          <Tooltip.Popup className="tooltip">
            {label}
            {kbd && <kbd>{kbd}</kbd>}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function TipProvider({ children }: { children: React.ReactNode }) {
  // First tooltip waits; neighbours open instantly while one is showing.
  return (
    <Tooltip.Provider delay={500} closeDelay={0} timeout={400}>
      {children}
    </Tooltip.Provider>
  );
}

export function Toolbar({
  tool,
  setTool,
  onAdd,
}: {
  tool: Tool;
  setTool: (t: Tool) => void;
  onAdd: (src: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="toolbar material" role="toolbar" aria-label="Canvas tools">
      {TOOLS.map((t) => (
        <Tip key={t.id} label={t.label} kbd={t.key}>
          <button
            type="button"
            className={clsx("tool", tool === t.id && "is-on")}
            aria-pressed={tool === t.id}
            aria-label={t.label}
            onClick={() => setTool(t.id)}
          >
            {Icon[t.id]}
          </button>
        </Tip>
      ))}
      <span className="toolbar-divider" />
      <Popover.Root open={adding} onOpenChange={setAdding}>
        <Tip label="Add link or media">
          <Popover.Trigger className={clsx("tool", adding && "is-open")} aria-label="Add a link or media">
            {Icon.plus}
          </Popover.Trigger>
        </Tip>
        <Popover.Portal>
          <Popover.Positioner side="top" align="end" sideOffset={12}>
            <Popover.Popup className="popover material" initialFocus={inputRef}>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = inputRef.current?.value.trim();
                  if (!v) return;
                  onAdd(v);
                  setAdding(false);
                }}
              >
                <input ref={inputRef} placeholder="Paste a URL, or /media/clip.mp4" spellCheck={false} aria-label="URL or media path" />
              </form>
              <p className="popover-note">Prototypes load live. You can also paste a link anywhere, or drop videos and images onto the canvas.</p>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

export function ZoomChip({
  zoomRef,
  onFit,
  onReset,
}: {
  /** The camera writes the live percentage here directly while it moves. */
  zoomRef: React.Ref<HTMLSpanElement>;
  onFit: () => void;
  onReset: () => void;
}) {
  return (
    <div className="zoom-chip material">
      <Tip label="Fit all" kbd="⇧1">
        <button type="button" aria-label="Fit everything" onClick={onFit}>
          {Icon.fit}
        </button>
      </Tip>
      <Tip label="Zoom to 100%" kbd="⇧0">
        <button type="button" className="zoom-value" aria-label="Reset zoom to 100%" onClick={onReset}>
          {/* Text is written by the camera each frame, so React never owns it. */}
          <span ref={zoomRef} />
        </button>
      </Tip>
    </div>
  );
}

export function Inspector({
  item,
  onChange,
  onBeginEdit,
  onDelete,
  onInteract,
}: {
  item: Item;
  onChange: (patch: Partial<Item>) => void;
  onBeginEdit: () => void;
  onDelete: () => void;
  onInteract: () => void;
}) {
  const field = (label: string, key: string, value: string | undefined, placeholder?: string) => (
    <label className="field">
      <span>{label}</span>
      <input
        value={value ?? ""}
        placeholder={placeholder}
        spellCheck={false}
        onFocus={onBeginEdit}
        onChange={(e) => onChange({ [key]: e.target.value } as Partial<Item>)}
        onKeyDown={(e) => e.stopPropagation()}
      />
    </label>
  );

  const kind = { section: "Section", embed: "Prototype", video: "Video", image: "Image", text: "Text" }[item.type];

  return (
    <div className="inspector material">
      <div className="inspector-head">
        <span>{kind}</span>
        <span className="inspector-dim">
          {Math.round(item.w)} × {Math.round(item.h)}
        </span>
      </div>

      {item.type !== "text" && field("Title", "title", item.title)}
      {(item.type === "embed" || item.type === "video" || item.type === "image") && field("Tag", "tag", item.tag, "e.g. Prototype")}
      {item.type === "embed" && field("URL", "url", item.url)}
      {(item.type === "video" || item.type === "image") && field("Source", "src", item.src)}
      {(item.type === "embed" || item.type === "video") && field("Poster", "poster", item.poster, "/media/poster.jpg")}

      {item.type === "text" && (
        <>
          <div className="field">
            <span>Size</span>
            <div className="segmented">
              {(["sm", "md", "lg", "xl"] as TextSize[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={item.size === s ? "is-on" : undefined}
                  onClick={() => {
                    onBeginEdit();
                    onChange({ size: s } as Partial<Item>);
                  }}
                >
                  {s.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
          <label className="field field-row">
            <span>Muted</span>
            <input
              type="checkbox"
              checked={!!item.muted}
              onChange={(e) => {
                onBeginEdit();
                onChange({ muted: e.target.checked } as Partial<Item>);
              }}
            />
          </label>
        </>
      )}

      <div className="inspector-actions">
        {item.type === "embed" && (
          <button type="button" onClick={onInteract}>
            Interact
          </button>
        )}
        <button type="button" className="danger" onClick={onDelete}>
          Delete
        </button>
      </div>
    </div>
  );
}
