"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { mediaUrl } from "./media";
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
  weak: boolean;
  openZoom: number;
  onReady: (id: string, ready: boolean) => void;
  past: number;
  /** Pressed, rather than just passing over. */
  pastKept: boolean;
  onPastReady: (ready: boolean) => void;
};

const box = (it: Item): React.CSSProperties => ({
  transform: `translate(${it.x}px, ${it.y}px)`,
  width: it.w,
  height: it.type === "text" ? undefined : it.h,
});

function SectionView({ item }: { item: SectionItem }) {
  return <div className="item section" data-item-id={item.id} style={box(item)} />;
}

/** Start prototypes one after another, so their first loads don't compete. */
const mountQueue: (() => void)[] = [];
let mountBusy = false;
function queueMount(fn: () => void) {
  mountQueue.push(fn);
  if (!mountBusy) drainMounts();
}
function drainMounts() {
  const next = mountQueue.shift();
  mountBusy = !!next;
  if (!next) return;
  next();
  setTimeout(drainMounts, 200);
}

/** After a page has loaded, how long it gets to draw before the cover comes off. */
const DRAW_TIME = 600;
/** When someone is waiting on an open prototype, the longest the cover stays after its page arrives. */
const MAX_WAIT = 2500;
/** How long a prototype stays loaded once it's no longer one of the nearest. */
const KEEP_LOADED = 45000;

type EmbedProps = {
  item: EmbedItem;
  active: boolean;
  live: boolean;
  /** This machine struggles: let go as soon as the cover is back. */
  weak: boolean;
  allowEmbeds: boolean;
  /** Camera zoom when this frame is open. The page is laid out at that size, so it opens at a true 100%. */
  openZoom: number;
  onReady: CommonProps["onReady"];
  /** Which past version to show, counting back from 1. 0 is the live page. */
  past: number;
  pastKept: boolean;
  onPastReady: (ready: boolean) => void;
};

function EmbedView({ item, active, live, weak, allowEmbeds, openZoom, onReady, past, pastKept, onPastReady }: EmbedProps) {
  const [mounted, setMounted] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const wanted = allowEmbeds && !item.still && (live || active);

  useEffect(() => {
    if (!wanted || mounted) return;
    if (active) return setMounted(true);
    let cancelled = false;
    queueMount(() => !cancelled && setMounted(true));
    return () => {
      cancelled = true;
    };
  }, [wanted, mounted, active]);

  // Someone is waiting: `load` can trail the page by seconds, so cap the wait from the moment
  // the page arrives. Another site's document reads as null from here once it's in place.
  useEffect(() => {
    if (!mounted || loaded || !active) return;
    let t: ReturnType<typeof setTimeout>;
    const check = () => {
      let arrived = false;
      try {
        arrived = frameRef.current?.contentDocument === null;
      } catch {
        arrived = true;
      }
      t = arrived ? setTimeout(() => setLoaded(true), MAX_WAIT) : setTimeout(check, 80);
    };
    check();
    return () => clearTimeout(t);
  }, [mounted, loaded, active, item.url]);

  // The page's own size. While a frame is being resized it just stretches, and the page
  // re-lays out once at the end.
  const want = { w: Math.round(item.w * openZoom), h: Math.round(item.h * openZoom) };
  const [page, setPage] = useState(want);
  useEffect(() => {
    if (!mounted) return setPage({ w: want.w, h: want.h });
    const t = setTimeout(() => setPage({ w: want.w, h: want.h }), 160);
    return () => clearTimeout(t);
  }, [mounted, want.w, want.h]);

  useEffect(() => setLoaded(false), [item.url]);

  // Unload a while after leaving, so nothing keeps burning CPU as a thumbnail.
  useEffect(() => {
    if (!mounted || wanted) return;
    const t = setTimeout(() => {
      setMounted(false);
      setLoaded(false);
    }, weak ? 400 : KEEP_LOADED);
    return () => clearTimeout(t);
  }, [mounted, wanted, weak]);

  useEffect(() => {
    onReady(item.id, mounted && loaded);
  }, [item.id, mounted, loaded, onReady]);

  return (
    <div className={`item frame embed${active ? " is-active" : ""}`} data-item-id={item.id} style={box(item)}>
      {item.poster ? (
        <img className="poster" src={mediaUrl(item.poster)} alt="" draggable={false} decoding="async" />
      ) : (
        <div className="embed-placeholder">
          <span className="embed-placeholder-title">{item.title}</span>
          <span className="embed-placeholder-host">{hostOf(item.url)}</span>
        </div>
      )}
      {mounted && (
        <iframe
          ref={frameRef}
          src={item.url}
          title={item.title}
          className={loaded && (active || (!item.cover && !(weak && !live))) ? "is-loaded" : undefined}
          tabIndex={active ? 0 : -1}
          style={{ width: page.w, height: page.h, transform: `scale(${item.w / page.w}, ${item.h / page.h})` }}
          onLoad={() => setTimeout(() => setLoaded(true), DRAW_TIME)}
          allow="fullscreen; autoplay; clipboard-write; accelerometer; gyroscope; camera"
        />
      )}
      {active && item.versions && <PastVersions item={item} past={past} kept={pastKept} page={page} allowEmbeds={allowEmbeds} onReady={onPastReady} />}
      {!(active && loaded) && <Shield item={item} />}
      {active && !loaded && allowEmbeds && !item.still && (
        <div className="starting" style={{ transform: `translate(-50%, -50%) scale(${1 / openZoom})` }}>
          <span className="spinner" />
          Starting {item.title}
        </div>
      )}
    </div>
  );
}

/** Resting on a step this long starts that version behind its picture. */
const DWELL = 110;
/** After pressing its start button, how long a version gets to fill up before it shows. */
const FILL_TIME = 1100;
/** Versions kept running: the one you're on and the one before it. */
const KEEP_PAST = 2;

/**
 * Past versions, over the live page. Pictures while sliding, all loaded and switched without a
 * fade so it flips like a book. The real version starts behind the picture as soon as you
 * rest on a step, and takes over when you press to stay there.
 */
function PastVersions({
  item,
  past,
  kept,
  page,
  allowEmbeds,
  onReady,
}: {
  item: EmbedItem;
  past: number;
  kept: boolean;
  page: { w: number; h: number };
  allowEmbeds: boolean;
  onReady: (ready: boolean) => void;
}) {
  const versions = item.versions ?? [];
  const url = past > 0 && allowEmbeds ? versions[past - 1]?.url : undefined;
  const [running, setRunning] = useState<string[]>([]);
  const [drawn, setDrawn] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!url) return;
    const t = setTimeout(() => setRunning((r) => [...r.filter((u) => u !== url), url].slice(-KEEP_PAST)), DWELL);
    return () => clearTimeout(t);
  }, [url]);

  const onDrawn = useCallback((u: string, yes: boolean) => {
    setDrawn((prev) => {
      const next = new Set(prev);
      if (yes) next.add(u);
      else next.delete(u);
      return next;
    });
  }, []);
  const ready = kept && !!url && drawn.has(url);
  useEffect(() => onReady(ready), [ready, onReady]);

  return (
    <div className={`past${past > 0 ? " is-on" : ""}`}>
      {versions.map((v, i) => (
        <img key={v.image} src={mediaUrl(v.image)} alt="" draggable={false} className={i === past - 1 ? "is-on" : undefined} />
      ))}
      {running.map((u) => (
        <PastFrame
          key={u}
          url={u}
          title={`${item.title}, ${versions.find((v) => v.url === u)?.step ?? "earlier version"}`}
          press={versions.find((v) => v.url === u)?.press}
          show={u === url && ready}
          onDrawn={onDrawn}
          style={{ width: page.w, height: page.h, transform: `scale(${item.w / page.w}, ${item.h / page.h})` }}
        />
      ))}
    </div>
  );
}

function PastFrame({
  url,
  title,
  press,
  show,
  onDrawn,
  style,
}: {
  url: string;
  title: string;
  press?: string;
  show: boolean;
  onDrawn: (url: string, yes: boolean) => void;
  style: React.CSSProperties;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const started = Date.now();
    const check = () => {
      // Versions are served from this site, so we can see when one has a canvas to draw on,
      // and set it going.
      let up = false, pressed = false;
      try {
        const doc = ref.current?.contentDocument;
        up = !!doc?.querySelector("canvas");
        if (up && press) {
          const button = [...doc!.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(press));
          button?.click();
          pressed = !!button;
          up = pressed;
        }
      } catch {}
      if (up || Date.now() - started > 6000) t = setTimeout(() => onDrawn(url, true), pressed ? FILL_TIME : 350);
      else t = setTimeout(check, 60);
    };
    check();
    return () => {
      clearTimeout(t);
      onDrawn(url, false);
    };
  }, [url, press, onDrawn]);
  return <iframe ref={ref} src={url} title={title} className={show ? "is-loaded" : undefined} style={style} />;
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** Keeps the pointer on the canvas, and makes the frame reachable by keyboard. */
function Shield({ item }: { item: { id: string; title: string; description?: string } }) {
  return <div className="shield" data-item-id={item.id} data-open tabIndex={0} role="button" aria-label={`Open ${item.title}`} aria-description={item.description} />;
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
        src={mediaUrl(item.src)}
        poster={mediaUrl(item.poster)}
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
      <img src={mediaUrl(item.src)} alt={item.title} draggable={false} decoding="async" />
      <Shield item={item} />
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
      return (
        <EmbedView
          item={item}
          active={props.active}
          live={props.live}
          weak={props.weak}
          allowEmbeds={props.allowEmbeds}
          openZoom={props.openZoom}
          onReady={props.onReady}
          past={props.past}
          pastKept={props.pastKept}
          onPastReady={props.onPastReady}
        />
      );
    case "video":
      return <VideoView item={item} root={props.root} registerToggle={props.registerToggle} />;
    case "image":
      return <ImageView item={item} />;
    case "text":
      return <TextView item={item} editing={props.editingText} onCommit={props.onTextCommit} onMeasure={props.onMeasure} />;
    case "label":
      return null; // drawn in the overlay, at a constant size
  }
});
