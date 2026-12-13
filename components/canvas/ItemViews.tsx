"use client";

import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { EmbedItem, ImageItem, Item, SectionItem, TextItem, VideoItem } from "./types";

export type VideoControlHandle = {
  togglePlay: () => void;
  toggleMute: () => void;
};

export type VideoStatus = {
  playing: boolean;
  muted: boolean;
};

type CommonProps = {
  editable: boolean;
  active: boolean;
  /** On screen and big enough to be worth running live. */
  live: boolean;
  editingText: boolean;
  onTextCommit: (id: string, text: string) => void;
  onMeasure: (id: string, h: number) => void;
  registerVideo: (id: string, handle: VideoControlHandle | null) => void;
  onVideoState: (id: string, state: VideoStatus) => void;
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
  const host = formatEmbedUrl(item.url);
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

function formatEmbedUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const path = u.pathname.replace(/\/$/, "");
    return path ? `${u.host}${path}` : u.host;
  } catch {
    return raw;
  }
}

function EmbedView({ item, active, live }: { item: EmbedItem; active: boolean; live: boolean }) {
  // Client-only mount: a server-rendered iframe can finish loading before React
  // attaches onLoad. Prototypes run only while they're on screen and big enough to
  // see, or being used. They unload after a short grace period otherwise, so nothing
  // keeps burning CPU as a thumbnail while avoiding reloads on a quick zoom out/in.
  const [mounted, setMounted] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [stalled, setStalled] = useState(false);

  // Reset load state if the URL changes in the inspector.
  useEffect(() => {
    setLoaded(false);
    setStalled(false);
  }, [item.url]);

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
    // Unload immediately if it never finished loading; otherwise give a short grace
    // period so a quick zoom out/in doesn't reload the prototype.
    const delay = loaded ? 3500 : 0;
    const t = setTimeout(() => {
      setMounted(false);
      setLoaded(false);
      setStalled(false);
    }, delay);
    return () => clearTimeout(t);
  }, [mounted, live, active, loaded]);

  useEffect(() => {
    if (!mounted || loaded) return;
    // Stop the loading sheen if a slow or X-Frame-Options-blocked site never fires onLoad,
    // without hiding the poster/placeholder behind a blank white iframe.
    const t = setTimeout(() => setStalled(true), 6000);
    return () => clearTimeout(t);
  }, [mounted, loaded]);

  const urlDisplay = formatEmbedUrl(item.url);

  return (
    <div className={`item frame embed${active ? " is-active" : ""}`} data-item-id={item.id} style={box(item)}>
      {item.poster ? (
        <img className="poster" src={item.poster} alt="" draggable={false} decoding="async" />
      ) : (
        <div className="embed-placeholder">
          <span className="embed-placeholder-dot" aria-hidden />
          <span className="embed-placeholder-host">{urlDisplay}</span>
          {stalled && active && (
            <a
              className="embed-fallback-open"
              href={item.url}
              target="_blank"
              rel="noreferrer"
              onPointerDown={(e) => e.stopPropagation()}
            >
              Open live site ↗
            </a>
          )}
        </div>
      )}
      {mounted && !loaded && !stalled && <div className="frame-loading" />}
      {mounted && (
        <iframe
          src={item.url}
          title={item.title}
          className={loaded ? "is-loaded" : undefined}
          onLoad={() => {
            setLoaded(true);
            setStalled(false);
          }}
          allow="fullscreen; autoplay; clipboard-write; accelerometer; gyroscope"
        />
      )}
      {!active && <div className="shield" data-item-id={item.id} />}
    </div>
  );
}

function VideoView({
  item,
  root,
  registerVideo,
  onVideoState,
}: {
  item: VideoItem;
  root: HTMLElement | null;
  registerVideo: CommonProps["registerVideo"];
  onVideoState: CommonProps["onVideoState"];
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);
  const playingRef = useRef(false);
  const mutedRef = useRef(true);
  const userPaused = useRef(false);

  // Play while on screen, pause when off screen, unless the viewer paused it.
  useEffect(() => {
    const el = ref.current;
    if (!el || !root) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !userPaused.current) el.play().catch(() => {});
        else el.pause();
      },
      { root, threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const handle: VideoControlHandle = {
      togglePlay: () => {
        const el = ref.current;
        if (!el) return;
        if (el.paused) {
          userPaused.current = false;
          el.play().catch(() => {});
        } else {
          userPaused.current = true;
          el.pause();
        }
      },
      toggleMute: () => {
        mutedRef.current = !mutedRef.current;
        setMuted(mutedRef.current);
        onVideoState(item.id, { playing: playingRef.current, muted: mutedRef.current });
      },
    };
    registerVideo(item.id, handle);
    return () => registerVideo(item.id, null);
  }, [item.id, onVideoState, registerVideo]);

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
        onPlay={() => {
          playingRef.current = true;
          onVideoState(item.id, { playing: true, muted: mutedRef.current });
        }}
        onPause={() => {
          playingRef.current = false;
          onVideoState(item.id, { playing: false, muted: mutedRef.current });
        }}
      />
    </div>
  );
}

function ImageView({ item }: { item: ImageItem }) {
  return (
    <div className="item frame image" data-item-id={item.id} style={box(item)}>
      <img src={item.src} alt={item.title} draggable={false} decoding="async" />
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
      return (
        <VideoView
          item={item}
          root={props.root}
          registerVideo={props.registerVideo}
          onVideoState={props.onVideoState}
        />
      );
    case "image":
      return <ImageView item={item} />;
    case "text":
      return <TextView item={item} editing={props.editingText} onCommit={props.onTextCommit} onMeasure={props.onMeasure} />;
  }
});
