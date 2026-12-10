"use client";

import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { EmbedItem, ImageItem, Item, SectionItem, TextItem, VideoItem } from "./types";

type CommonProps = {
  editable: boolean;
  active: boolean;
  /** On screen and big enough to be worth running live. */
  live: boolean;
  editingText: boolean;
  onTextCommit: (id: string, text: string) => void;
  onMeasure: (id: string, h: number) => void;
  registerToggle: (id: string, fn: (() => void) | null) => void;
  root: HTMLElement | null;
  allowEmbeds: boolean;
};

const box = (it: Item): React.CSSProperties => ({
  transform: `translate(${it.x}px, ${it.y}px)`,
  width: it.w,
  height: it.type === "text" ? undefined : it.h,
});

function SectionView({ item }: { item: SectionItem }) {
  return <div className="item section" data-item-id={item.id} style={box(item)} />;
}

function EmbedCard({ item }: { item: EmbedItem }) {
  let host = item.url;
  try {
    host = new URL(item.url).host;
  } catch {}
  return (
    <div className="item frame embed embed-card" data-item-id={item.id} style={box(item)}>
      {item.poster && <img className="poster" src={item.poster} alt="" draggable={false} />}
      <div className="embed-card-body">
        <span className="embed-card-title">{item.title}</span>
        <span className="embed-card-host">{host}</span>
        <a
          className="embed-card-open"
          href={item.url}
          target="_blank"
          rel="noreferrer"
          onPointerDown={(e) => e.stopPropagation()}
        >
          Open live ↗
        </a>
      </div>
    </div>
  );
}

/**
 * Start iframes one at a time, so several prototypes coming into view at once
 * don't all parse and boot in the same frame.
 */
const mountQueue: (() => void)[] = [];
let mountBusy = false;
function queueMount(fn: () => void) {
  mountQueue.push(fn);
  if (!mountBusy) drainMounts();
}
function drainMounts() {
  const next = mountQueue.shift();
  if (!next) {
    mountBusy = false;
    return;
  }
  mountBusy = true;
  next();
  setTimeout(drainMounts, 300);
}

function EmbedView({ item, active, live }: { item: EmbedItem; active: boolean; live: boolean }) {
  // Client-only mount: a server-rendered iframe can finish loading before React
  // attaches onLoad. Prototypes run only while they're on screen and big enough to
  // see, or being used. They unload after a few seconds otherwise, so nothing keeps
  // burning CPU as a thumbnail; the delay avoids reloading on a quick zoom out and in.
  const [mounted, setMounted] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!(live || active) || mounted) return;
    let cancelled = false;
    queueMount(() => !cancelled && setMounted(true));
    return () => {
      cancelled = true;
    };
  }, [live, active, mounted]);

  useEffect(() => {
    if (!mounted || live || active) return;
    const t = setTimeout(() => {
      setMounted(false);
      setLoaded(false);
    }, 6000);
    return () => clearTimeout(t);
  }, [mounted, live, active]);

  useEffect(() => {
    if (!mounted || loaded) return;
    const t = setTimeout(() => setLoaded(true), 5000);
    return () => clearTimeout(t);
  }, [mounted, loaded]);

  let host = item.url;
  try {
    host = new URL(item.url).host;
  } catch {}

  return (
    <div className={`item frame embed${active ? " is-active" : ""}`} data-item-id={item.id} style={box(item)}>
      {item.poster ? (
        <img className="poster" src={item.poster} alt="" draggable={false} />
      ) : (
        !loaded && (
          <div className="embed-placeholder">
            <span className="embed-card-title">{item.title}</span>
            <span className="embed-card-host">{host}</span>
          </div>
        )
      )}
      {mounted && !loaded && <div className="frame-loading" />}
      {mounted && (
        <iframe
          src={item.url}
          title={item.title}
          className={loaded ? "is-loaded" : undefined}
          onLoad={() => setLoaded(true)}
          allow="fullscreen; autoplay; clipboard-write; accelerometer; gyroscope"
        />
      )}
      {!active && (
        <div className="shield" data-item-id={item.id}>
          <span className="hint">Click to interact</span>
        </div>
      )}
    </div>
  );
}

function VideoView({
  item,
  root,
  registerToggle,
}: {
  item: VideoItem;
  root: HTMLElement | null;
  registerToggle: CommonProps["registerToggle"];
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const userPaused = useRef(false);
  const inView = useRef(false);

  // Play while on screen, pause when off screen, unless the viewer paused it.
  useEffect(() => {
    const el = ref.current;
    if (!el || !root) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        inView.current = entry.isIntersecting;
        if (entry.isIntersecting && !userPaused.current) el.play().catch(() => {});
        else el.pause();
      },
      { root, threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const toggle = () => {
      const el = ref.current;
      if (!el) return;
      if (el.paused) {
        userPaused.current = false;
        el.play().catch(() => {});
      } else {
        userPaused.current = true;
        el.pause();
      }
    };
    registerToggle(item.id, toggle);
    return () => registerToggle(item.id, null);
  }, [item.id, registerToggle]);

  const stop = (e: React.PointerEvent) => e.stopPropagation();

  return (
    <div className="item frame video" data-item-id={item.id} style={box(item)}>
      <video
        ref={ref}
        src={item.src}
        poster={item.poster}
        muted={muted}
        loop
        playsInline
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
      <div className="video-controls">
        <button
          type="button"
          aria-label={playing ? "Pause" : "Play"}
          onPointerDown={stop}
          onClick={() => {
            const el = ref.current;
            if (!el) return;
            if (el.paused) {
              userPaused.current = false;
              el.play().catch(() => {});
            } else {
              userPaused.current = true;
              el.pause();
            }
          }}
        >
          {playing ? (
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
        <button type="button" aria-label={muted ? "Unmute" : "Mute"} onPointerDown={stop} onClick={() => setMuted((m) => !m)}>
          {muted ? (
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
    </div>
  );
}

function ImageView({ item }: { item: ImageItem }) {
  return (
    <div className="item frame image" data-item-id={item.id} style={box(item)}>
      <img src={item.src} alt={item.title} draggable={false} />
    </div>
  );
}

function TextView({
  item,
  editing,
  onCommit,
  onMeasure,
}: {
  item: TextItem;
  editing: boolean;
  onCommit: CommonProps["onTextCommit"];
  onMeasure: CommonProps["onMeasure"];
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Text height follows its content, so report it back for selection and hit-testing.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const h = Math.round(el.offsetHeight);
      if (h && Math.abs(h - item.h) > 0.5) onMeasure(item.id, h);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [item.id, item.h, onMeasure]);

  // Focus in the same commit that turns editing on, so no keystroke is lost.
  // (The pointerdown that creates the box prevents its default, so focus stays here.)
  useLayoutEffect(() => {
    const el = ref.current;
    if (!editing || !el) return;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }, [editing]);

  return (
    <div
      ref={ref}
      className={`item text text-${item.size}${item.muted ? " is-muted" : ""}${editing ? " is-editing" : ""}`}
      data-item-id={item.id}
      style={box(item)}
      contentEditable={editing ? "plaintext-only" : false}
      suppressContentEditableWarning
      spellCheck={editing}
      onBlur={(e) => editing && onCommit(item.id, e.currentTarget.innerText.replace(/\n$/, ""))}
      onKeyDown={(e) => {
        if (!editing) return;
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) e.currentTarget.blur();
      }}
    >
      {item.text || (editing ? "" : "​")}
    </div>
  );
}

export const ItemView = memo(function ItemView(props: CommonProps & { item: Item }) {
  const { item } = props;
  switch (item.type) {
    case "section":
      return <SectionView item={item} />;
    case "embed":
      return props.allowEmbeds ? (
        <EmbedView item={item} active={props.active} live={props.live} />
      ) : (
        <EmbedCard item={item} />
      );
    case "video":
      return <VideoView item={item} root={props.root} registerToggle={props.registerToggle} />;
    case "image":
      return <ImageView item={item} />;
    case "text":
      return <TextView item={item} editing={props.editingText} onCommit={props.onTextCommit} onMeasure={props.onMeasure} />;
  }
});
