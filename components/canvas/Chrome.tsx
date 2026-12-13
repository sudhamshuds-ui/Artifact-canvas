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
  // First tooltip waits briefly; neighbours open instantly while one is showing.
  return (
    <Tooltip.Provider delay={350} closeDelay={0} timeout={400}>
      {children}
    </Tooltip.Provider>
  );
}

export type AlignKind = "left" | "centerX" | "right" | "top" | "centerY" | "bottom";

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
                className="popover-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = inputRef.current?.value.trim();
                  if (!v) return;
                  onAdd(v);
                  setAdding(false);
                }}
              >
                <input
                  ref={inputRef}
                  placeholder="Paste URL, or /media/clip.webm"
                  spellCheck={false}
                  aria-label="URL or media path"
                />
                <button type="submit" className="popover-submit">
                  Add
                </button>
              </form>
              <p className="popover-note">Prototypes load live. You can also paste a link anywhere, or drop WebM, GIF, or images onto the canvas.</p>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

export function ZoomChip({
  zoomRef,
  hasSelection,
  onFit,
  onZoomIn,
  onZoomOut,
  onZoomTo,
  onZoomSelection,
}: {
  /** The camera writes the live percentage here directly while it moves. */
  zoomRef: React.Ref<HTMLSpanElement>;
  hasSelection: boolean;
  onFit: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomTo: (z: number) => void;
  onZoomSelection: () => void;
}) {
  const [open, setOpen] = useState(false);

  const pick = (fn: () => void) => {
    fn();
    setOpen(false);
  };

  return (
    <div className="zoom-chip material">
      <Tip label="Zoom out" kbd="⌘−">
        <button type="button" className="zoom-step" aria-label="Zoom out" onClick={onZoomOut}>
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
            <path d="M3.5 8h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </Tip>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Tip label="Zoom options">
          <Popover.Trigger className={clsx("zoom-value", open && "is-open")} aria-label="Zoom options">
            {/* Text is written by the camera each frame, so React never owns it. */}
            <span ref={zoomRef} />
          </Popover.Trigger>
        </Tip>
        <Popover.Portal>
          <Popover.Positioner side="top" align="end" sideOffset={10}>
            <Popover.Popup className="zoom-menu material">
              <button type="button" onClick={() => pick(onFit)}>
                <span>Zoom to fit</span>
                <kbd>⇧1</kbd>
              </button>
              {hasSelection && (
                <button type="button" onClick={() => pick(onZoomSelection)}>
                  <span>Zoom to selection</span>
                  <kbd>⇧2</kbd>
                </button>
              )}
              <div className="menu-divider" />
              <button type="button" onClick={() => pick(() => onZoomTo(0.5))}>
                <span>50%</span>
              </button>
              <button type="button" onClick={() => pick(() => onZoomTo(1))}>
                <span>100%</span>
                <kbd>⇧0</kbd>
              </button>
              <button type="button" onClick={() => pick(() => onZoomTo(2))}>
                <span>200%</span>
              </button>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      <Tip label="Zoom in" kbd="⌘+">
        <button type="button" className="zoom-step" aria-label="Zoom in" onClick={onZoomIn}>
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
            <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </Tip>
      <span className="zoom-divider" />
      <Tip label="Fit all" kbd="⇧1">
        <button type="button" aria-label="Fit everything" onClick={onFit}>
          {Icon.fit}
        </button>
      </Tip>
    </div>
  );
}

export type NavGroup = {
  section: { id: string; title: string } | null;
  items: { id: string; title: string; tag?: string; type: Item["type"]; url?: string }[];
};

export function VisitorDock({
  groups,
  flatItems,
  focusedId,
  jumpOpen,
  setJumpOpen,
  onJumpItem,
  onJumpSection,
  onStep,
  onFitAll,
  onCopyLink,
}: {
  groups: NavGroup[];
  flatItems: { id: string; title: string; tag?: string; type: Item["type"]; url?: string }[];
  focusedId: string | null;
  jumpOpen: boolean;
  setJumpOpen: (open: boolean) => void;
  onJumpItem: (id: string) => void;
  onJumpSection: (id: string) => void;
  onStep: (dir: -1 | 1) => void;
  onFitAll: () => void;
  onCopyLink: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const idx = focusedId ? flatItems.findIndex((i) => i.id === focusedId) : -1;
  const current = idx >= 0 ? flatItems[idx] : null;
  const q = query.trim().toLowerCase();

  const filteredGroups = q
    ? groups
        .map((g) => ({
          ...g,
          items: g.items.filter(
            (i) =>
              i.title.toLowerCase().includes(q) ||
              (i.tag && i.tag.toLowerCase().includes(q)) ||
              (g.section && g.section.title.toLowerCase().includes(q)),
          ),
        }))
        .filter((g) => g.items.length > 0)
    : groups;

  const firstMatch = filteredGroups[0]?.items[0];

  return (
    <nav className="visitor-dock material" aria-label="Canvas navigation">
      <Tip label="Previous work" kbd="[">
        <button
          type="button"
          className="dock-step"
          aria-label="Previous artifact"
          disabled={!flatItems.length}
          onClick={() => onStep(-1)}
        >
          <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
            <path d="M10 3.5 5.5 8 10 12.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </Tip>

      <Popover.Root
        open={jumpOpen}
        onOpenChange={(next) => {
          setJumpOpen(next);
          if (!next) setQuery("");
        }}
      >
        <Popover.Trigger className={clsx("dock-trigger", jumpOpen && "is-open")} aria-label="Jump to artifact or section">
          <span className="dock-label">{current ? current.title : "Explore"}</span>
          <span className="dock-count">
            {current ? `${idx + 1}/${flatItems.length}` : `${flatItems.length}`}
          </span>
          <svg className="dock-chev" viewBox="0 0 16 16" width="11" height="11" aria-hidden>
            <path d="M4.5 6.5 8 3l3.5 3.5M4.5 9.5 8 13l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="top" align="center" sideOffset={12}>
            <Popover.Popup className="jump-popover material" initialFocus={flatItems.length > 5 ? searchRef : undefined}>
              {flatItems.length > 5 && (
                <div className="jump-search-wrap">
                  <input
                    ref={searchRef}
                    className="jump-search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Jump to work or section…"
                    aria-label="Filter artifacts"
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter" && firstMatch) {
                        e.preventDefault();
                        onJumpItem(firstMatch.id);
                        setJumpOpen(false);
                        setQuery("");
                      } else if (e.key === "Escape") {
                        setJumpOpen(false);
                      }
                    }}
                  />
                </div>
              )}

              <div className="jump-list">
                {!q && (
                  <button
                    type="button"
                    className={clsx("jump-row jump-overview", !focusedId && "is-on")}
                    onClick={() => {
                      onFitAll();
                      setJumpOpen(false);
                    }}
                  >
                    <span className="jump-row-title">Overview</span>
                    <kbd>⇧1</kbd>
                  </button>
                )}

                {filteredGroups.map((g, gi) => (
                  <div key={g.section?.id ?? `ungrouped-${gi}`} className="jump-group">
                    {g.section && (
                      <button
                        type="button"
                        className="jump-section-head"
                        onClick={() => {
                          onJumpSection(g.section!.id);
                          setJumpOpen(false);
                        }}
                      >
                        <span>{g.section.title}</span>
                        <span className="jump-section-go">View ↗</span>
                      </button>
                    )}
                    {g.items.map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        className={clsx("jump-row", focusedId === it.id && "is-on")}
                        onClick={() => {
                          onJumpItem(it.id);
                          setJumpOpen(false);
                        }}
                      >
                        <span className="jump-row-dot" data-type={it.type} aria-hidden />
                        <span className="jump-row-title">{it.title}</span>
                        {it.tag && <span className="jump-row-tag">{it.tag}</span>}
                      </button>
                    ))}
                  </div>
                ))}

                {!filteredGroups.length && <p className="jump-empty">No matching works</p>}
              </div>

              <div className="jump-foot">
                <span>
                  <kbd>[</kbd> <kbd>]</kbd> step
                </span>
                <span>
                  <kbd>⌘K</kbd> jump
                </span>
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>

      <Tip label="Next work" kbd="]">
        <button
          type="button"
          className="dock-step"
          aria-label="Next artifact"
          disabled={!flatItems.length}
          onClick={() => onStep(1)}
        >
          <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
            <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </Tip>

      {current && (
        <>
          <span className="dock-divider" />
          <Tip label="Copy link">
            <button
              type="button"
              className="dock-action"
              aria-label={`Copy link to ${current.title}`}
              onClick={() => onCopyLink(current.id)}
            >
              <svg viewBox="0 0 16 16" width="12.5" height="12.5" aria-hidden>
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
          {current.url && (
            <Tip label="Open live website">
              <a
                className="dock-action"
                href={current.url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${current.title} in a new tab`}
              >
                <svg viewBox="0 0 16 16" width="12.5" height="12.5" aria-hidden>
                  <path d="M6 3.5h6.5V10M12.2 3.8 4 12" stroke="currentColor" strokeWidth="1.45" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </a>
            </Tip>
          )}
        </>
      )}
    </nav>
  );
}

export function Inspector({
  item,
  active,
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
  active: boolean;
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

  const kind = { section: "Section", embed: "Prototype", video: "Video", image: "Image", text: "Text" }[item.type];
  const canPreset = item.type === "embed" || item.type === "video" || item.type === "image";

  return (
    <div className="inspector material">
      <div className="inspector-head">
        <span>{kind}</span>
        {item.type !== "text" && (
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

      <div className="dim-row">
        {dimInput("w", "W", item.w)}
        {item.type !== "text" && dimInput("h", "H", item.h)}
      </div>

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

      {item.type !== "text" && field("Title", "title", item.title)}
      {(item.type === "embed" || item.type === "video" || item.type === "image") && field("Tag", "tag", item.tag, "e.g. Prototype")}
      {item.type === "embed" && field("URL", "url", item.url)}
      {(item.type === "video" || item.type === "image") && field("Source", "src", item.src)}

      {(item.type === "embed" || item.type === "video") && (
        <div className="field">
          <div className="field-label-row">
            <span>Poster</span>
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
            placeholder="/media/posters/name.png"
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
        {item.type === "embed" && (
          <button type="button" className={active ? "is-active" : undefined} onClick={onInteract}>
            {active ? "Exit live" : "Interact"}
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
