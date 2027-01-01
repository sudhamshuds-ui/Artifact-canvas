"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import { Popover } from "@base-ui/react/popover";
import { Tooltip } from "@base-ui/react/tooltip";
import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import { mediaUrl } from "./media";
import type { EmbedItem, ImageItem, Item, TextSize, Tool, Version, VideoItem } from "./types";
import { versionDay } from "./Timeline";

const Icon = {
  select: (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
      <path d="M5 3.5 15.5 9l-4.6 1.4L8.7 15 5 3.5Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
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
  label: (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
      <circle cx="4.75" cy="10" r="1.75" fill="currentColor" />
      <rect x="8.75" y="6.25" width="8.5" height="7.5" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  ),
  plus: (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
      <path d="M10 4.5v11M4.5 10h11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  ),
  minus: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
      <path d="M3.5 8h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  ),
  more: (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
      <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  ),
  prev: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
      <path d="M9.75 3.75 5.5 8l4.25 4.25" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  next: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
      <path d="M6.25 3.75 10.5 8l-4.25 4.25" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  full: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
      <path d="M9.5 3h3.5v3.5M13 3 9.25 6.75M6.5 13H3V9.5M3 13l3.75-3.75" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  open: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
      <path d="M5.5 4.25h6.25v6.25M11.5 4.5l-7 7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  close: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
      <path d="m4.25 4.25 7.5 7.5m0-7.5-7.5 7.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  ),
};

// Panning needs no button: scroll, hold Space, or press H.
const TOOLS: { id: Exclude<Tool, "hand">; label: string; key: string }[] = [
  { id: "select", label: "Move", key: "V" },
  { id: "text", label: "Text", key: "T" },
  { id: "label", label: "Label", key: "L" },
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

export type AlignKind = "left" | "centerX" | "right" | "top" | "centerY" | "bottom";

/** Past this many letters a description stops being a one-liner. */
const SHORT = 48;

const FRAME_PRESETS: { label: string; w: number; h: number }[] = [
  { label: "Desktop", w: 1440, h: 900 },
  { label: "Laptop", w: 1280, h: 800 },
  { label: "Mobile", w: 390, h: 844 },
  { label: "16:9", w: 1280, h: 720 },
  { label: "1:1", w: 800, h: 800 },
];

export function Toolbar({
  tool,
  setTool,
  onAdd,
  onFiles,
}: {
  tool: Tool;
  setTool: (t: Tool) => void;
  onAdd: (src: string) => void;
  onFiles: (files: File[]) => void;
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
              <label className="upload">
                Upload images or videos
                <input
                  type="file"
                  multiple
                  accept="image/*,video/mp4,video/webm,video/quicktime"
                  onChange={(e) => {
                    onFiles([...(e.target.files ?? [])]);
                    setAdding(false);
                  }}
                />
              </label>
              <p className="popover-note">You can also paste a link or an image anywhere, or drop files straight onto the canvas.</p>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

/** Controls for the open frame. Outside the frame, so the prototype keeps every pixel of its own. */
export function FocusBar({
  item,
  status,
  version,
  versionReady,
  versionWaiting,
  onNow,
  onPrev,
  onNext,
  onFullscreen,
  onClose,
}: {
  item: EmbedItem | VideoItem | ImageItem;
  status: "loading" | "live" | "private" | "picture" | null;
  /** Set while looking at a past version. */
  version?: Version;
  /** That version is running, not just its picture. */
  versionReady: boolean;
  /** Pressed, and still on its way. */
  versionWaiting: boolean;
  onNow: () => void;
  onPrev: () => void;
  onNext: () => void;
  /** Missing where the browser can't do it (iPhone). */
  onFullscreen?: () => void;
  onClose: () => void;
}) {
  // A page that never loads keeps its thumbnail; say so rather than "Loading" forever.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (status !== "loading") return;
    const t = setTimeout(() => setSlow(true), 10000);
    return () => clearTimeout(t);
  }, [item.id, status]);

  return (
    <div className="focus-bar material" role="toolbar" aria-label={`${item.title} controls`}>
      <Tip label="Previous" kbd="←">
        <button type="button" className="tool" aria-label="Previous" onClick={onPrev}>{Icon.prev}</button>
      </Tip>
      <Tip label="Next" kbd="→">
        <button type="button" className="tool" aria-label="Next" onClick={onNext}>{Icon.next}</button>
      </Tip>
      <div className="focus-title" aria-live="polite">
        <strong>{item.title}</strong>
        {version ? (
          <>
            {versionWaiting ? (
              <span className="is-loading">Starting</span>
            ) : (
              <span className={versionReady ? "is-running" : undefined}>{versionDay(version.date) ?? version.step}</span>
            )}
            <button type="button" className="to-now" onClick={onNow}>
              Back to live
            </button>
          </>
        ) : status === "private" ? (
          <span>Private, picture only</span>
        ) : status === "picture" ? (
          <span>Picture only in this preview</span>
        ) : status === "live" ? (
          <span className="is-live">Live</span>
        ) : status === "loading" ? (
          <span className={slow ? undefined : "is-loading"}>{slow ? "Not loading, try a new tab" : "Starting"}</span>
        ) : (
          item.tag && <span>{item.tag}</span>
        )}
      </div>
      {onFullscreen && (
        <Tip label="Full screen" kbd="F">
          <button type="button" className="tool tool-full" aria-label="Full screen" onClick={onFullscreen}>{Icon.full}</button>
        </Tip>
      )}
      {item.type === "embed" && status !== "private" && (
        <Tip label="Open in new tab">
          <a className="tool" href={item.url} target="_blank" rel="noreferrer" aria-label={`Open ${item.title} in a new tab`}>{Icon.open}</a>
        </Tip>
      )}
      <Tip label="Back to canvas" kbd="Esc">
        <button type="button" className="tool" aria-label="Back to canvas" onClick={onClose}>{Icon.close}</button>
      </Tip>
    </div>
  );
}

export function ZoomChip({
  zoomRef,
  onFit,
  onStep,
}: {
  /** The camera writes the live percentage here directly while it moves. */
  zoomRef: React.Ref<HTMLSpanElement>;
  onFit: () => void;
  onStep: (dir: 1 | -1) => void;
}) {
  return (
    <div className="zoom-chip material">
      <button type="button" className="zoom-step" aria-label="Zoom out" onClick={() => onStep(-1)}>{Icon.minus}</button>
      <Tip label="Show everything" kbd="⇧1">
        <button type="button" className="zoom-value" aria-label="Show everything" onClick={onFit}>
          {/* Text is written by the camera each frame, so React never owns it. */}
          <span ref={zoomRef} />
        </button>
      </Tip>
      <button type="button" className="zoom-step" aria-label="Zoom in" onClick={() => onStep(1)}>{Icon.more}</button>
    </div>
  );
}

/** The title doubles as an index: every piece on the canvas, one click (or Cmd K) away. */
export function JumpMenu({
  items,
  open,
  setOpen,
  onJump,
  onOverview,
}: {
  items: (EmbedItem | VideoItem | ImageItem)[];
  open: boolean;
  setOpen: (open: boolean) => void;
  onJump: (id: string) => void;
  onOverview: () => void;
}) {
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className={clsx("brand-name", open && "is-open")} aria-label="Artifacts, jump to a piece">
        Artifacts
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
          <path d="m4.5 6.5 3.5 3.5 3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={6}>
          <Popover.Popup className="popover jump-popover material">
            <button type="button" className="jump-row" onClick={() => { setOpen(false); onOverview(); }}>
              <span className="jump-row-title">Everything</span>
              <kbd>⇧1</kbd>
            </button>
            {items.map((it) => {
              const thumb = it.type === "image" ? it.src : it.poster;
              return (
                <button key={it.id} type="button" className="jump-row" onClick={() => { setOpen(false); onJump(it.id); }}>
                  <span className="jump-thumb">{thumb && <img src={mediaUrl(thumb)} alt="" />}</span>
                  <span className="jump-row-title">{it.title}</span>
                  {it.tag && <span className="jump-row-tag">{it.tag}</span>}
                </button>
              );
            })}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function Inspector({
  item,
  capturingPoster,
  onChange,
  onBeginEdit,
  onEndEdit,
  onDelete,
  onInteract,
  onCopyLink,
  onCapturePoster,
}: {
  item: Item;
  capturingPoster?: boolean;
  onChange: (patch: Partial<Item>) => void;
  onBeginEdit: () => void;
  onEndEdit: () => void;
  onDelete: () => void;
  onInteract: () => void;
  onCopyLink: () => void;
  onCapturePoster?: () => void;
}) {
  const field = (label: string, key: string, value: string | undefined, placeholder?: string) => (
    <label className="field">
      <span>{label}</span>
      <input
        value={value ?? ""}
        placeholder={placeholder}
        spellCheck={false}
        onBlur={onEndEdit}
        onChange={(e) => {
          onBeginEdit();
          onChange({ [key]: e.target.value } as Partial<Item>);
        }}
        onKeyDown={(e) => e.stopPropagation()}
      />
    </label>
  );

  const dimInput = (axis: "w" | "h", label: string, val: number) => (
    <label className="dim-field">
      <span>{label}</span>
      <input
        type="number"
        min={40}
        max={10000}
        value={Math.round(val)}
        onBlur={onEndEdit}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (!Number.isFinite(n) || n < 40) return;
          onBeginEdit();
          onChange({ [axis]: Math.round(n) } as Partial<Item>);
        }}
        onKeyDown={(e) => e.stopPropagation()}
      />
    </label>
  );

  const kind = { section: "Section", embed: "Prototype", video: "Video", image: "Image", text: "Text", label: "Label" }[item.type];
  const canPreset = item.type === "embed" || item.type === "video" || item.type === "image";

  return (
    <div className="inspector material">
      <div className="inspector-head">
        <span>{kind}</span>
        {item.type !== "text" && item.type !== "label" && (
          <Tip label="Copy link to item" side="left">
            <button type="button" className="inspector-icon-btn" aria-label="Copy focus link" onClick={onCopyLink}>
              <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
                <path
                  d="M6.7 9.3a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-1 1M9.3 6.7a3 3 0 0 0-4.2 0l-2 2a3 3 0 1 0 4.2 4.2l1-1"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </Tip>
        )}
      </div>

      {item.type !== "label" && (
        <div className="dim-row">
          {dimInput("w", "W", item.w)}
          {item.type !== "text" && dimInput("h", "H", item.h)}
        </div>
      )}

      {canPreset && (
        <div className="preset-row" role="group" aria-label="Frame size presets">
          {FRAME_PRESETS.map((p) => {
            const on = Math.round(item.w) === p.w && Math.round(item.h) === p.h;
            return (
              <button
                key={p.label}
                type="button"
                className={clsx("preset-chip", on && "is-on")}
                onClick={() => {
                  onBeginEdit();
                  onChange({ w: p.w, h: p.h } as Partial<Item>);
                  onEndEdit();
                }}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      )}

      {item.type === "label" && field("Text", "text", item.text)}
      {item.type !== "text" && item.type !== "label" && field("Title", "title", item.title)}
      {(item.type === "embed" || item.type === "video" || item.type === "image") && field("Tag", "tag", item.tag, "e.g. Prototype")}
      {canPreset && (
        <label className="field">
          <span className="field-label-row">
            Description
            <span className={clsx((item.description?.length ?? 0) > SHORT && "is-long")}>{item.description?.length || ""}</span>
          </span>
          <textarea
            rows={2}
            value={item.description ?? ""}
            placeholder="One short line, or leave it empty"
            onBlur={onEndEdit}
            onChange={(e) => {
              onBeginEdit();
              onChange({ description: e.target.value || undefined } as Partial<Item>);
            }}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>
      )}
      {item.type === "embed" && field("URL", "url", item.url)}
      {(item.type === "video" || item.type === "image") && field("Source", "src", item.src)}

      {(item.type === "embed" || item.type === "video") && (
        <div className="field">
          <div className="field-label-row">
            <span>Cover</span>
            {item.type === "embed" && onCapturePoster && (
              <button
                type="button"
                className="field-inline-btn"
                disabled={capturingPoster}
                onClick={onCapturePoster}
              >
                {capturingPoster ? "Capturing…" : "Capture"}
              </button>
            )}
          </div>
          <input
            value={item.poster ?? ""}
            placeholder="Capture, or drop an image on the frame"
            spellCheck={false}
            onBlur={onEndEdit}
            onChange={(e) => {
              onBeginEdit();
              onChange({ poster: e.target.value } as Partial<Item>);
            }}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {item.type === "embed" &&
        (
          [
            ["still", "Picture only (private)"],
            ["cover", "Picture until opened"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="field field-row">
            <span>{label}</span>
            <input
              type="checkbox"
              checked={!!item[key]}
              onChange={(e) => {
                onBeginEdit();
                onChange({ [key]: e.target.checked || undefined } as Partial<Item>);
                onEndEdit();
              }}
            />
          </label>
        ))}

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
                    onEndEdit();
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
                onEndEdit();
              }}
            />
          </label>
        </>
      )}

      <div className="inspector-actions">
        {canPreset && (
          <button type="button" onClick={onInteract}>
            Open
          </button>
        )}
        <button type="button" className="danger" onClick={onDelete}>
          Delete
        </button>
      </div>
    </div>
  );
}

export function MultiInspector({
  count,
  onAlign,
  onTidyRow,
  onWrapSection,
  onDuplicate,
  onDelete,
}: {
  count: number;
  onAlign: (kind: AlignKind) => void;
  onTidyRow: () => void;
  onWrapSection: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="inspector material">
      <div className="inspector-head">
        <span>{count} selected</span>
      </div>

      <div className="field">
        <span>Align</span>
        <div className="align-grid">
          <Tip label="Align left">
            <button type="button" aria-label="Align left" onClick={() => onAlign("left")}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
                <path d="M2.5 2v12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                <rect x="4.5" y="4" width="8.5" height="3" rx="1" fill="currentColor" />
                <rect x="4.5" y="9" width="5.5" height="3" rx="1" fill="currentColor" />
              </svg>
            </button>
          </Tip>
          <Tip label="Align horizontal center">
            <button type="button" aria-label="Align horizontal center" onClick={() => onAlign("centerX")}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
                <path d="M8 2v12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                <rect x="3" y="4" width="10" height="3" rx="1" fill="currentColor" />
                <rect x="5" y="9" width="6" height="3" rx="1" fill="currentColor" />
              </svg>
            </button>
          </Tip>
          <Tip label="Align right">
            <button type="button" aria-label="Align right" onClick={() => onAlign("right")}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
                <path d="M13.5 2v12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                <rect x="3" y="4" width="8.5" height="3" rx="1" fill="currentColor" />
                <rect x="6" y="9" width="5.5" height="3" rx="1" fill="currentColor" />
              </svg>
            </button>
          </Tip>
          <Tip label="Align top">
            <button type="button" aria-label="Align top" onClick={() => onAlign("top")}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
                <path d="M2 2.5h12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                <rect x="4" y="4.5" width="3" height="8.5" rx="1" fill="currentColor" />
                <rect x="9" y="4.5" width="3" height="5.5" rx="1" fill="currentColor" />
              </svg>
            </button>
          </Tip>
          <Tip label="Align vertical center">
            <button type="button" aria-label="Align vertical center" onClick={() => onAlign("centerY")}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
                <path d="M2 8h12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                <rect x="4" y="3" width="3" height="10" rx="1" fill="currentColor" />
                <rect x="9" y="5" width="3" height="6" rx="1" fill="currentColor" />
              </svg>
            </button>
          </Tip>
          <Tip label="Align bottom">
            <button type="button" aria-label="Align bottom" onClick={() => onAlign("bottom")}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
                <path d="M2 13.5h12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                <rect x="4" y="3" width="3" height="8.5" rx="1" fill="currentColor" />
                <rect x="9" y="6" width="3" height="5.5" rx="1" fill="currentColor" />
              </svg>
            </button>
          </Tip>
        </div>
      </div>

      <div className="inspector-actions">
        <button type="button" onClick={onTidyRow}>
          Tidy row
        </button>
        <button type="button" onClick={onWrapSection}>
          Wrap section
        </button>
      </div>

      <div className="inspector-actions">
        <button type="button" onClick={onDuplicate}>
          Duplicate
        </button>
        <button type="button" className="danger" onClick={onDelete}>
          Delete
        </button>
      </div>
    </div>
  );
}

/** Right-click menu. Wraps the canvas itself, so it opens wherever you click. */
export function CanvasMenu({
  enabled,
  entries,
  children,
}: {
  enabled: boolean;
  entries: (MenuEntry | null)[];
  children: React.ReactElement;
}) {
  return (
    <ContextMenu.Root disabled={!enabled}>
      <ContextMenu.Trigger render={children} />
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="menu-layer">
          <ContextMenu.Popup className="menu material">
            {entries.map((m, i) =>
              m ? (
                <ContextMenu.Item key={m.label} className={clsx("menu-item", m.danger && "danger")} onClick={m.run}>
                  {m.label}
                  {m.kbd && <kbd>{m.kbd}</kbd>}
                </ContextMenu.Item>
              ) : (
                <ContextMenu.Separator key={i} className="menu-line" />
              ),
            )}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
export type MenuEntry = { label: string; kbd?: string; danger?: boolean; run: () => void };

/** Name, kind and one line about the piece under the pointer. The canvas moves it, without React. */
export function HoverCard({ item, cardRef }: { item: EmbedItem | VideoItem | ImageItem; cardRef: React.Ref<HTMLDivElement> }) {
  return (
    <div ref={cardRef} className="hover-card" aria-hidden>
      <div key={item.id} className="hover-card-body">
        <div>
          <strong>{item.title}</strong>
          {item.tag && <span>{item.tag}</span>}
        </div>
        {item.description && <p>{item.description}</p>}
      </div>
    </div>
  );
}
