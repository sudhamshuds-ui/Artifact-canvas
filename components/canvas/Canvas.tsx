"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { animate, type AnimationPlaybackControls } from "motion";
import clsx from "clsx";
import { CanvasMenu, FocusBar, HoverCard, Inspector, JumpMenu, MultiInspector, TipProvider, Toolbar, ZoomChip, type AlignKind, type MenuEntry } from "./Chrome";
import {
  boundsOf,
  childrenOf,
  clamp,
  detectType,
  fitCamera,
  intersects,
  contains,
  normalizeRect,
  paintOrder,
  snapEdge,
  stackForPhone,
  STACK_WIDTH,
  snapMove,
  titleFromSrc,
  toWorld,
  uid,
  zoomAt,
  type Guide,
} from "./geometry";
import { mediaUrl } from "./media";
import { ItemView } from "./ItemViews";
import { Timeline, warmHistory } from "./Timeline";
import { Overlay, syncOverlay } from "./Overlay";
import { isMedia, type Camera, type CanvasDoc, type Handle, type Item, type LabelItem, type Rect, type TextItem, type Tool } from "./types";

type Gesture =
  | { kind: "pan"; sx: number; sy: number; cam: Camera; clickId?: string; moved: boolean; samples: { x: number; y: number; t: number }[] }
  | {
      kind: "move";
      sx: number;
      sy: number;
      orig: Map<string, { x: number; y: number }>;
      movingRect: Rect;
      others: Rect[];
      before: Item[];
      moved: boolean;
      clickId: string;
    }
  | { kind: "resize"; sx: number; sy: number; handle: Handle; orig: Item; others: Rect[]; before: Item[] }
  | { kind: "scale"; sx: number; sy: number; handle: Handle; rect: Rect; orig: Item[]; before: Item[] }
  | { kind: "marquee"; start: { x: number; y: number }; base: string[] }
  | { kind: "section"; start: { x: number; y: number } }
  | { kind: "pinch"; dist: number; cx: number; cy: number; cam: Camera };

const CLICK_SLOP = 4;
const MIN_SIZE = 40;
const SNAP_PX = 6;
/** Marks canvas items on the clipboard, so copies can move between tabs. */
const CLIP = "artifacts-canvas:";
const DEFAULT_FRAME = { w: 1280, h: 800 };
/** How many prototypes run at once: the ones nearest the middle of the screen. */
const MAX_LIVE = 8;
/** A camera move whose typical frame takes longer than this (ms) counts as stuttering. */
const SLOW_FRAME = 30;
/** Space kept around an open frame, and below it for its controls. */
const OPEN_PADDING = 28;
const OPEN_BOTTOM = 64;
/** Width kept clear beside an open frame that has a timeline. */
const TIMELINE_ROOM = 250;
/** Visitors: zooming a piece to this share of its open size opens it. */
const ZOOM_OPENS = 0.85;
/** Having let go of a piece, zoom out to this share before the same gesture can open one again. */
const ZOOM_REARMS = 0.65;
/** After a zoom has been still this long (ms), the next one is a new gesture. */
const ZOOM_REST = 500;
/** At or below this width an open prototype takes the screen's shape instead of its own. */
const PHONE = 640;

/** Where the phone column starts: side margin, and room for the title above. */
const STACK_MARGIN = 16;
const STACK_TOP = 60;

/** The shape a frame takes when opened: its own, or the whole screen on a phone. */
function openRect(it: Item, vw: number, vh: number): Rect {
  if (vw > PHONE || it.type !== "embed" || it.still) return it;
  const h = Math.round((it.w * (vh - 16 - OPEN_BOTTOM - 12)) / (vw - 16));
  return { x: it.x, y: Math.round(it.y + it.h / 2 - h / 2), w: it.w, h };
}
const openCamera = (it: Item, vw: number, vh: number) => {
  // A piece with a history needs room beside it for the timeline.
  const room = vw > PHONE && it.type === "embed" && it.versions?.length ? TIMELINE_ROOM : 0;
  const centred = openFit(it, vw, vh);
  return room && (vw - it.w * centred.z) / 2 < room ? openFit(it, vw - room + OPEN_PADDING, vh) : centred;
};
const openFit = (it: Item, vw: number, vh: number) =>
  fitCamera(openRect(it, vw, vh), vw, vh, { padding: vw > PHONE ? OPEN_PADDING : 8, maxZoom: 2, bottomInset: OPEN_BOTTOM });
/** Per-millisecond decay for pan momentum, the same feel as native scrolling. */
const DECELERATION = 0.998;

type CanvasProps = {
  initial: CanvasDoc;
  editable: boolean;
  /** Save edits to content/canvas.json through the local API. */
  persist?: boolean;
  /** Load prototypes live. When false they show as link cards. */
  allowEmbeds?: boolean;
  onChange?: (doc: CanvasDoc) => void;
  /** Turns a dropped file into a URL. Defaults to the local upload API. */
  uploadFile?: (file: File) => Promise<string | null>;
  /** Extra controls beside the title, such as Publish. */
  header?: React.ReactNode;
};

async function uploadToApi(file: File) {
  const body = new FormData();
  body.append("file", file);
  const res = await fetch("/api/upload", { method: "POST", body });
  if (!res.ok) return null;
  return ((await res.json()) as { src: string }).src;
}

export default function Canvas({
  initial,
  editable,
  persist = true,
  allowEmbeds = true,
  onChange,
  uploadFile = uploadToApi,
  header,
}: CanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);

  // ---- state -------------------------------------------------------------
  const [items, setItemsState] = useState<Item[]>(initial.items);
  const itemsRef = useRef(items);
  // Counts real edits, so measuring text on load never rewrites the layout file.
  const [editSeq, setEditSeq] = useState(0);
  const setItems = useCallback((next: Item[] | ((prev: Item[]) => Item[]), markDirty = true) => {
    const value = typeof next === "function" ? next(itemsRef.current) : next;
    itemsRef.current = value;
    setItemsState(value);
    if (markDirty) setEditSeq((n) => n + 1);
  }, []);

  // ---- camera --------------------------------------------------------------
  // The live camera lives in a ref and is written straight to the DOM once per frame.
  // React only hears about it once motion settles (`cam`), for things that don't need
  // to track every frame: which prototypes to load, counter-scaled controls.
  const [cam, setSettledCam] = useState<Camera>({ x: 0, y: 0, z: 1 });
  const camRef = useRef(cam);
  const worldRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const zoomTextRef = useRef<HTMLSpanElement>(null);
  const frameRaf = useRef<number | null>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const moving = useRef(false);
  /** Viewport position, cached: reading it on every pointer event would force a layout. */
  const vpRect = useRef({ left: 0, top: 0 });

  const applyCamera = useCallback(() => {
    frameRaf.current = null;
    const c = camRef.current;
    const world = worldRef.current;
    if (world) {
      world.style.transform = `translate3d(${c.x}px, ${c.y}px, 0) scale(${c.z})`;
      if (!moving.current) {
        // Promote the world to its own layer only while it moves: panning then only
        // moves pixels. Dropping it afterwards lets the browser re-raster crisply.
        moving.current = true;
        world.style.willChange = "transform";
      }
    }
    syncOverlay(overlayRef.current, c);
    if (zoomTextRef.current) zoomTextRef.current.textContent = `${Math.round(c.z * 100)}%`;

    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => {
      moving.current = false;
      if (worldRef.current) worldRef.current.style.willChange = "";
      setSettledCam(camRef.current);
    }, 140);
  }, []);

  const setCam = useCallback(
    (c: Camera) => {
      camRef.current = c;
      // Coalesce: many wheel or pointer events can arrive within one frame.
      if (frameRaf.current == null) frameRaf.current = requestAnimationFrame(applyCamera);
    },
    [applyCamera],
  );

  /** On phones visitors get the pieces restacked as a column. Editing always uses the real layout. */
  const stacked = useRef(false);
  const applyStack = (vw: number) => {
    const want = !editable && vw <= PHONE;
    if (want === stacked.current) return false;
    stacked.current = want;
    setItems(want ? stackForPhone(initial.items) : initial.items, false);
    return true;
  };
  const stackCamera = (vw: number): Camera => ({ z: (vw - STACK_MARGIN * 2) / STACK_WIDTH, x: STACK_MARGIN, y: STACK_TOP });

  /** In the phone column, scrolling only goes up and down, and stops at its ends. */
  const keepInStack = useCallback((c: Camera): Camera => {
    const el = viewportRef.current;
    if (!stacked.current || !el) return c;
    const home = stackCamera(el.clientWidth);
    if (c.z > home.z * 1.03) return c;
    const b = boundsOf(itemsRef.current);
    const end = el.clientHeight - STACK_MARGIN - (b ? b.h * home.z : 0);
    return { z: home.z, x: home.x, y: clamp(c.y, Math.min(end, home.y), home.y) };
  }, []);

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [ready, setReady] = useState(false);
  const [asVisitor, setAsVisitor] = useState(false);
  const canEdit = editable && !asVisitor;
  const [jumpOpen, setJumpOpen] = useState(false);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [capturing, setCapturing] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((msg: string, ms = 2200) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), ms);
  }, []);
  const inspectorDirty = useRef(false);
  const lastNudge = useRef({ t: 0, key: "" });
  const [tool, setTool] = useState<Tool>("select");
  const [selected, setSelected] = useState<string[]>([]);
  const [hovered, setHovered] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [draft, setDraft] = useState<Rect | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");

  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const lastClick = useRef({ id: "", t: 0, x: 0, y: 0 });
  const toggles = useRef(new Map<string, () => void>());
  const past = useRef<Item[][]>([]);
  const future = useRef<Item[][]>([]);
  const flyAnim = useRef<AnimationPlaybackControls | null>(null);
  const glideRaf = useRef<number | null>(null);

  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  /** Where the camera was before a frame was opened, so closing puts you back. */
  const returnCam = useRef<Camera | null>(null);
  const [readyIds, setReadyIds] = useState<ReadonlySet<string>>(new Set());
  const onReady = useCallback((id: string, on: boolean) => {
    setReadyIds((prev) => {
      if (prev.has(id) === on) return prev;
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  useEffect(() => {
    inspectorDirty.current = false;
  }, [selected]);

  // ---- history -----------------------------------------------------------
  const remember = useCallback((before: Item[]) => {
    past.current.push(before);
    if (past.current.length > 200) past.current.shift();
    future.current = [];
  }, []);
  const pruneSelection = useCallback((next: Item[]) => {
    const valid = new Set(next.map((i) => i.id));
    setSelected((sel) => sel.filter((id) => valid.has(id)));
    setActiveId((id) => (id && valid.has(id) ? id : null));
    inspectorDirty.current = false;
  }, []);
  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(itemsRef.current);
    setItems(prev);
    pruneSelection(prev);
  }, [pruneSelection, setItems]);
  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(itemsRef.current);
    setItems(next);
    pruneSelection(next);
  }, [pruneSelection, setItems]);

  // ---- camera ------------------------------------------------------------
  /** Stop any camera motion: a fly-to or a momentum glide. Called on every new input. */
  const cancelFly = () => {
    flyAnim.current?.stop();
    flyAnim.current = null;
    if (glideRaf.current) cancelAnimationFrame(glideRaf.current);
    glideRaf.current = null;
  };

  // Some machines can't carry several live prototypes. Two stuttering camera moves in a row,
  // once everything has finished starting up, and only the open one runs from then on.
  const [weak, setWeak] = useState(false);
  const strikes = useRef(0);
  const allStarted = useRef(false);
  const judgeMove = (frames: number[]) => {
    if (!allStarted.current || frames.length < 2) return;
    const gaps = frames.slice(1).map((t, i) => t - frames[i]).sort((a, b) => a - b);
    strikes.current = gaps[gaps.length >> 1] > SLOW_FRAME ? strikes.current + 1 : 0;
    if (strikes.current >= 2) setWeak(true);
  };

  const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /**
   * Move the camera with a critically damped spring. It always starts from the
   * camera's current position, so a new fly-to or any input can take over mid-flight.
   */
  const flyTo = useCallback(
    (target: Camera) => {
      cancelFly();
      const el = viewportRef.current;
      if (!el || reduceMotion()) return setCam(target);
      const vw = el.clientWidth, vh = el.clientHeight;
      const from = camRef.current;
      // Blend world center in inverse-scale (1/z) space while zooming on a log scale,
      // so the target glides along a straight screen line without swinging outward first.
      const c0 = toWorld(from, vw / 2, vh / 2);
      const c1 = toWorld(target, vw / 2, vh / 2);
      const lz0 = Math.log(from.z), lz1 = Math.log(target.z);
      const inv0 = 1 / from.z, inv1 = 1 / target.z;
      const sameZoom = Math.abs(lz1 - lz0) < 1e-4;
      const frames: number[] = [];
      flyAnim.current = animate(0, 1, {
        type: "spring",
        bounce: 0,
        duration: 0.42,
        onComplete: () => judgeMove(frames),
        onUpdate: (p) => {
          frames.push(performance.now());
          const z = Math.exp(lz0 + (lz1 - lz0) * p);
          const u = sameZoom ? p : (1 / z - inv0) / (inv1 - inv0);
          const cx = c0.x + (c1.x - c0.x) * u;
          const cy = c0.y + (c1.y - c0.y) * u;
          setCam({ z, x: vw / 2 - cx * z, y: vh / 2 - cy * z });
        },
      });
    },
    [setCam],
  );

  /** Carry a pan's release velocity forward and let it decay, like a native scroll view. */
  const glide = useCallback(
    (vx: number, vy: number) => {
      cancelFly();
      if (reduceMotion()) return;
      let last = performance.now();
      const step = (now: number) => {
        const dt = Math.min(32, now - last);
        last = now;
        const c = camRef.current;
        const next = keepInStack({ ...c, x: c.x + vx * dt, y: c.y + vy * dt });
        if (next.x === c.x && next.y === c.y) {
          glideRaf.current = null; // reached the end of the column
          return;
        }
        setCam(next);
        const k = Math.pow(DECELERATION, dt);
        vx *= k;
        vy *= k;
        glideRaf.current = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : null;
      };
      glideRaf.current = requestAnimationFrame(step);
    },
    [setCam],
  );

  const fitAll = useCallback(
    (animate = true) => {
      const el = viewportRef.current;
      const b = boundsOf(itemsRef.current);
      if (!el || !b) return;
      const target = stacked.current
        ? stackCamera(el.clientWidth)
        : fitCamera(b, el.clientWidth, el.clientHeight, { padding: Math.min(96, el.clientWidth * 0.06), maxZoom: 1 });
      if (animate) flyTo(target);
      else setCam(target);
    },
    [flyTo, setCam],
  );

  const focusItem = useCallback(
    (it: Item, animate = true) => {
      const el = viewportRef.current;
      if (!el) return;
      const target = isMedia(it)
        ? openCamera(it, el.clientWidth, el.clientHeight)
        : fitCamera(it, el.clientWidth, el.clientHeight, { padding: 56, maxZoom: 1 });
      if (animate) flyTo(target);
      else setCam(target);
    },
    [flyTo, setCam],
  );

  const resetZoom = useCallback(() => {
    const el = viewportRef.current;
    if (el) setCam(zoomAt(camRef.current, 1, el.clientWidth / 2, el.clientHeight / 2));
  }, [setCam]);

  const stepZoom = (dir: 1 | -1) => {
    const el = viewportRef.current;
    if (!el) return;
    const mid = [el.clientWidth / 2, el.clientHeight / 2] as const;
    const from = camRef.current;
    const target = zoomAt(from, from.z * (dir > 0 ? 1.5 : 1 / 1.5), ...mid);
    if (dir > 0 && !canEdit) {
      if (activeRef.current) return; // already all the way in
      const it = zoomedInto(target, ...mid);
      if (it) return open(it);
    }
    leave();
    flyTo(target);
  };

  // ---- opening a frame -----------------------------------------------------
  const open = useCallback(
    (it: Item) => {
      if (!activeRef.current) returnCam.current = camRef.current;
      setHovered(null);
      setActiveId(it.id);
      focusItem(it);
    },
    [focusItem],
  );

  /** Let go of the open frame but stay where the camera is (the viewer moved it themselves). */
  const leave = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = null;
    setActiveId(null);
    returnCam.current = null;
  }, []);

  // Zooming far enough into a piece opens it, and zooming back out lets go of it.
  const zoom = useRef({ from: null as Camera | null, last: 0, openedAt: 0, armed: true });

  /** The piece a visitor has all but filled the window with, if (sx, sy) is on it. */
  const zoomedInto = (cam: Camera, sx: number, sy: number, share = ZOOM_OPENS) => {
    const el = viewportRef.current;
    if (!el || el.clientWidth <= PHONE) return;
    const p = toWorld(cam, sx, sy);
    return itemsRef.current.filter(
      (i) =>
        isMedia(i) &&
        p.x >= i.x && p.x <= i.x + i.w && p.y >= i.y && p.y <= i.y + i.h &&
        cam.z >= openCamera(i, el.clientWidth, el.clientHeight).z * share,
    ).pop();
  };

  /** Ease from a zoom into the open piece. Closing it goes back to where the zoom began. */
  const openFromZoom = (it: Item) => {
    const { from } = zoom.current;
    open(it);
    // If the zoom began up close there's nowhere useful to go back to: show everything.
    returnCam.current = from && from.z < camRef.current.z * 0.7 ? from : null;
    zoom.current.openedAt = performance.now();
  };

  /** Close the open frame and go back to where it was opened from. */
  const close = useCallback(() => {
    const back = returnCam.current;
    leave();
    if (back) flyTo(back);
    else fitAll();
  }, [leave, flyTo, fitAll]);

  /** Step through frames from left to right across the canvas. */
  const step = useCallback(
    (dir: 1 | -1) => {
      const list = itemsRef.current.filter(isMedia).sort(leftToRight);
      const i = list.findIndex((it) => it.id === activeRef.current);
      if (!list.length) return;
      open(i < 0 ? list[dir > 0 ? 0 : list.length - 1] : list[(i + dir + list.length) % list.length]);
    },
    [open],
  );

  // ---- past versions ---------------------------------------------------------
  /** The step picked with the arrow keys, and the one you're sliding over. 0 is now. */
  const [kept, setKept] = useState(0);
  const [preview, setPreview] = useState<number | null>(null);
  const pastStep = preview ?? kept;
  useEffect(() => {
    setKept(0);
    setPreview(null);
    const it = itemsRef.current.find((i) => i.id === activeId);
    if (it?.type === "embed" && it.versions && !savesData() && window.innerWidth > PHONE) warmHistory(it.versions);
  }, [activeId]);
  // Films are light, so once things have settled fetch them before anyone opens a piece.
  useEffect(() => {
    if (savesData() || window.innerWidth <= PHONE) return;
    const t = setTimeout(async () => {
      for (const it of itemsRef.current) if (it.type === "embed" && it.versions) await warmHistory(it.versions);
    }, 3500);
    return () => clearTimeout(t);
  }, []);

  const fullscreen = useCallback(() => {
    const el = activeRef.current && worldRef.current?.querySelector(`.frame[data-item-id="${activeRef.current}"]`);
    if (el) el.requestFullscreen?.().catch(() => {});
  }, []);

  // First frame: fit everything, or fly to ?focus=<id>.
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    setRoot(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    applyStack(el.clientWidth); // first: on phones it moves every piece
    const focus = new URLSearchParams(window.location.search).get("focus");
    const target = focus && itemsRef.current.find((i) => i.id === focus);
    fitAll(false);
    if (target) {
      returnCam.current = camRef.current;
      focusItem(target, false);
      if (isMedia(target)) setActiveId(target.id);
    }
    if (frameRaf.current != null) cancelAnimationFrame(frameRaf.current);
    applyCamera();
    setSettledCam(camRef.current);
    setReady(true);
    const measure = () => {
      const r = el.getBoundingClientRect();
      vpRect.current = { left: r.left, top: r.top };
    };
    measure();
    const ro = new ResizeObserver(() => {
      measure();
      if (applyStack(el.clientWidth)) {
        leave();
        fitAll(false);
      }
      // An open piece keeps filling the window, whether it was resized or the browser zoomed.
      const open = itemsRef.current.find((i) => i.id === activeRef.current);
      if (open) {
        cancelFly();
        focusItem(open, false);
      }
      setSize({ w: el.clientWidth, h: el.clientHeight });
    });
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- saving (local dev only) ---------------------------------------------
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    if (editable) onChangeRef.current?.({ version: 1, items });
  }, [items, editable]);

  useEffect(() => {
    if (!editable || !persist || editSeq === 0) return;
    setSaveState("saving");
    const t = setTimeout(async () => {
      try {
        const res = await fetch("/api/layout", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ version: 1, items: itemsRef.current } satisfies CanvasDoc),
        });
        setSaveState(res.ok ? "saved" : "error");
      } catch {
        setSaveState("error");
      }
    }, 500);
    return () => clearTimeout(t);
  }, [editSeq, editable, persist]);

  // ---- helpers -----------------------------------------------------------
  const local = (e: { clientX: number; clientY: number }) => {
    const r = vpRect.current;
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const viewportCenterWorld = () => {
    const el = viewportRef.current!;
    return toWorld(camRef.current, el.clientWidth / 2, el.clientHeight / 2);
  };

  /** Everything that travels with these ids: a section's contents, and a frame's pinned labels. */
  const withCarried = (ids: Iterable<string>, all: Item[]) => {
    const set = new Set(ids);
    for (const id of [...set]) {
      const s = all.find((i) => i.id === id);
      if (s?.type === "section") childrenOf(s, all).forEach((c) => set.add(c.id));
    }
    for (const it of all) if (it.type === "label" && it.on && set.has(it.on)) set.add(it.id);
    return set;
  };

  const patchItem = useCallback(
    (id: string, patch: Partial<Item>, markDirty = true) =>
      setItems((prev) => prev.map((it) => (it.id === id ? ({ ...it, ...patch } as Item) : it)), markDirty),
    [setItems],
  );

  const addItems = useCallback(
    (news: Item[]) => {
      remember(itemsRef.current);
      setItems((prev) => [...prev, ...news]);
      setSelected(news.map((n) => n.id));
    },
    [remember, setItems],
  );

  const deleteSelected = useCallback(() => {
    const ids = new Set(selectedRef.current);
    if (!ids.size) return;
    remember(itemsRef.current);
    // Labels go with the frame they're pinned to.
    setItems((prev) => prev.filter((i) => !ids.has(i.id) && !(i.type === "label" && i.on && ids.has(i.on))));
    setSelected([]);
    setActiveId(null);
  }, [remember, setItems]);

  /** Copies with fresh ids. Labels stay pinned to their frame's copy. */
  const copiesOf = (list: Item[], dx: number, dy: number) => {
    const ids = new Map(list.map((i) => [i.id, uid()]));
    return list.map((i) => ({
      ...i,
      id: ids.get(i.id)!,
      x: i.x + dx,
      y: i.y + dy,
      ...(i.type === "label" && i.on ? { on: ids.get(i.on) ?? i.on } : null),
    }));
  };
  const selectionWithCarriedOf = (sel: string[]) => {
    const ids = withCarried(sel, itemsRef.current);
    return itemsRef.current.filter((i) => ids.has(i.id));
  };
  const selectionWithCarried = () => selectionWithCarriedOf(selectedRef.current);
  const duplicateSelected = useCallback(() => {
    const list = selectionWithCarried();
    if (list.length) addItems(copiesOf(list, 40, 40));
  }, [addItems]);

  const copySelected = () => {
    const list = selectionWithCarried();
    if (list.length) navigator.clipboard?.writeText(CLIP + JSON.stringify(list)).catch(() => {});
  };

  /** Stacking order is list order. */
  const restack = useCallback(
    (to: "front" | "back") => {
      const ids = withCarried(selectedRef.current, itemsRef.current);
      if (!ids.size) return;
      remember(itemsRef.current);
      setItems((prev) => {
        const moved = prev.filter((i) => ids.has(i.id)), rest = prev.filter((i) => !ids.has(i.id));
        return to === "front" ? [...rest, ...moved] : [...moved, ...rest];
      });
    },
    [remember, setItems],
  );

  const alignSelected = useCallback(
    (kind: AlignKind) => {
      const selIds = new Set(selectedRef.current);
      const all = itemsRef.current;
      const targets = all.filter((i) => selIds.has(i.id) && i.type !== "label");
      const b = boundsOf(targets);
      if (targets.length < 2 || !b) return;
      const deltas = new Map<string, { dx: number; dy: number }>();
      for (const it of targets) {
        let dx = 0, dy = 0;
        if (kind === "left") dx = b.x - it.x;
        else if (kind === "centerX") dx = b.x + b.w / 2 - (it.x + it.w / 2);
        else if (kind === "right") dx = b.x + b.w - (it.x + it.w);
        else if (kind === "top") dy = b.y - it.y;
        else if (kind === "centerY") dy = b.y + b.h / 2 - (it.y + it.h / 2);
        else if (kind === "bottom") dy = b.y + b.h - (it.y + it.h);
        deltas.set(it.id, { dx: Math.round(dx), dy: Math.round(dy) });
        for (const c of withCarried([it.id], all)) {
          if (!deltas.has(c)) deltas.set(c, { dx: Math.round(dx), dy: Math.round(dy) });
        }
      }
      remember(all);
      setItems((prev) =>
        prev.map((it) => {
          const d = deltas.get(it.id);
          return d ? { ...it, x: it.x + d.dx, y: it.y + d.dy } : it;
        }),
      );
    },
    [remember, setItems],
  );

  const tidySelectedRow = useCallback(() => {
    const selIds = new Set(selectedRef.current);
    const all = itemsRef.current;
    const targets = all.filter((i) => selIds.has(i.id) && i.type !== "label").sort((a, b) => a.x - b.x || a.y - b.y);
    if (targets.length < 2) return;
    const GAP = 62; // the gap used across the layout
    const topY = Math.min(...targets.map((t) => t.y));
    let cursorX = targets[0].x;
    const deltas = new Map<string, { dx: number; dy: number }>();
    for (const it of targets) {
      const dx = Math.round(cursorX - it.x);
      const dy = Math.round(topY - it.y);
      deltas.set(it.id, { dx, dy });
      for (const c of withCarried([it.id], all)) if (!deltas.has(c)) deltas.set(c, { dx, dy });
      cursorX += it.w + GAP;
    }
    remember(all);
    setItems((prev) =>
      prev.map((it) => {
        const d = deltas.get(it.id);
        return d ? { ...it, x: it.x + d.dx, y: it.y + d.dy } : it;
      }),
    );
  }, [remember, setItems]);

  const wrapInSection = useCallback(() => {
    const selIds = new Set(selectedRef.current);
    const targets = itemsRef.current.filter((i) => selIds.has(i.id) && i.type !== "section");
    const b = boundsOf(targets);
    if (!b) return;
    const padX = 80, padTop = 120, padBottom = 80;
    const section: Item = {
      id: uid(),
      type: "section",
      title: "Section",
      x: Math.round(b.x - padX),
      y: Math.round(b.y - padTop),
      w: Math.round(b.w + padX * 2),
      h: Math.round(b.h + padTop + padBottom),
    };
    addItems([section]);
  }, [addItems]);

  const copyFocusLink = useCallback(
    (id: string) => {
      const url = `${window.location.origin}${window.location.pathname}?focus=${encodeURIComponent(id)}`;
      navigator.clipboard?.writeText(url).then(
        () => showToast("Link copied"),
        () => showToast("Couldn't copy link"),
      );
    },
    [showToast],
  );

  const capturePoster = useCallback(
    async (it: Item) => {
      const el = viewportRef.current;
      if (it.type !== "embed" || !it.url || !persist || !el) return;
      // Same page size as when it's opened, so the thumbnail matches what takes over from it.
      const z = openCamera(it, Math.max(el.clientWidth, PHONE + 1), el.clientHeight).z;
      setCapturing(it.id);
      showToast(`Capturing a thumbnail of ${it.title || "prototype"}…`, 15000);
      try {
        const res = await fetch("/api/poster", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: it.id, url: it.url, w: it.w * z, h: it.h * z }),
        });
        const data = (await res.json()) as { poster?: string; error?: string };
        if (!res.ok || !data.poster) {
          showToast(data.error || "Couldn't capture a thumbnail", 3200);
          return;
        }
        remember(itemsRef.current);
        patchItem(it.id, { poster: `${data.poster}?v=${Date.now().toString(36)}` } as Partial<Item>);
        showToast("Thumbnail captured");
      } catch {
        showToast("Couldn't capture a thumbnail", 3200);
      } finally {
        setCapturing(null);
      }
    },
    [patchItem, persist, remember, showToast],
  );

  /** Create an item from a URL or a /media path, sized from the media itself when possible. */
  const addFromSource = useCallback(
    async (src: string, at?: { x: number; y: number }) => {
      const type = detectType(src);
      const c = at ?? viewportCenterWorld();
      let { w, h } = DEFAULT_FRAME;
      if (type === "image" || type === "video") {
        const dims = await measureMedia(src, type).catch(() => null);
        if (dims) {
          const scale = Math.min(1, 960 / Math.max(dims.w, dims.h));
          w = Math.round(dims.w * scale);
          h = Math.round(dims.h * scale);
        } else {
          w = 960;
          h = 540;
        }
      }
      const base = { id: uid(), x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2), w, h, title: titleFromSrc(src) };
      const item: Item =
        type === "embed"
          ? { ...base, type, url: /^(https?:)?\/\//.test(src) || src.startsWith("/") ? src : `https://${src}` }
          : { ...base, type, src };
      addItems([item]);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [addItems],
  );

  // ---- pointer handling ----------------------------------------------------
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const vp = viewportRef.current!;
    const p = local(e);
    cancelFly();

    if (e.pointerType === "touch") {
      pointers.current.set(e.pointerId, p);
      if (pointers.current.size === 2) {
        const [a, b] = [...pointers.current.values()];
        gesture.current = { kind: "pinch", dist: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, cam: camRef.current };
        setMarquee(null);
        setDraft(null);
        vp.setPointerCapture(e.pointerId);
        return;
      }
      if (pointers.current.size > 2) return;
    }

    const target = e.target as HTMLElement;
    const handleEl = target.closest<HTMLElement>("[data-handle]");
    const itemEl = target.closest<HTMLElement>("[data-item-id]");
    const id = itemEl?.dataset.itemId;
    const item = id ? itemsRef.current.find((i) => i.id === id) : undefined;

    // Let the caret work inside a text box being edited.
    if (editingText && id === editingText && !target.closest("[data-label]")) return;
    if (editingText) (document.activeElement as HTMLElement | null)?.blur();

    const panning = e.button === 1 || tool === "hand" || spaceDown;
    if (panning || !canEdit) {
      gesture.current = {
        kind: "pan",
        sx: e.clientX,
        sy: e.clientY,
        cam: camRef.current,
        clickId: panning ? undefined : id,
        moved: false,
        samples: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }],
      };
      vp.setPointerCapture(e.pointerId);
      setDragging(true);
      return;
    }
    if (e.button === 2 && !activeId) {
      // The menu acts on what's under the pointer.
      if (id && !selectedRef.current.includes(id)) setSelected([id]);
      else if (!id) setSelected([]);
    }
    if (e.button !== 0) return;
    if (activeId) {
      if (id !== activeId) close();
      return;
    }

    const world = toWorld(camRef.current, p.x, p.y);

    if (handleEl && canEdit) {
      const hid = handleEl.dataset.handleFor!;
      if (hid === "group") {
        const list = selectionWithCarried();
        const rect = boundsOf(list.filter((i) => i.type !== "label"));
        if (!rect) return;
        gesture.current = { kind: "scale", sx: e.clientX, sy: e.clientY, handle: handleEl.dataset.handle as Handle, rect, orig: list, before: itemsRef.current };
        vp.setPointerCapture(e.pointerId);
        setDragging(true);
        return;
      }
      const orig = itemsRef.current.find((i) => i.id === hid);
      if (!orig) return;
      gesture.current = { kind: "resize", sx: e.clientX, sy: e.clientY, handle: handleEl.dataset.handle as Handle, orig, others: snapTargets(itemsRef.current, new Set([hid])), before: itemsRef.current };
      vp.setPointerCapture(e.pointerId);
      setDragging(true);
      return;
    }

    if (tool === "text") {
      e.preventDefault(); // keep focus in the new text box
      const t: TextItem = { id: uid(), type: "text", x: Math.round(world.x), y: Math.round(world.y - 26), w: 640, h: 52, text: "", size: "md" };
      addItems([t]);
      setEditingText(t.id);
      setTool("select");
      return;
    }

    if (tool === "label") {
      e.preventDefault();
      const l: LabelItem = { id: uid(), type: "label", x: Math.round(world.x), y: Math.round(world.y), w: 0, h: 0, text: "", on: frameAt(itemsRef.current, world)?.id };
      addItems([l]);
      setEditingText(l.id);
      setTool("select");
      return;
    }

    if (tool === "section") {
      gesture.current = { kind: "section", start: world };
      vp.setPointerCapture(e.pointerId);
      setDragging(true);
      return;
    }

    if (item && id) {
      // Double click: open a prototype for interaction, or edit text.
      const now = performance.now();
      const last = lastClick.current;
      const isDouble = last.id === id && now - last.t < 350 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 8;
      lastClick.current = { id, t: now, x: e.clientX, y: e.clientY };
      if (isDouble) {
        if (item.type === "text" || item.type === "label") {
          e.preventDefault();
          setSelected([id]);
          setEditingText(id);
          return;
        }
        if (isMedia(item)) {
          open(item);
          return;
        }
      }

      let sel = selectedRef.current;
      if (e.shiftKey) {
        sel = sel.includes(id) ? sel.filter((s) => s !== id) : [...sel, id];
        setSelected(sel);
        if (!sel.includes(id)) return;
      } else if (!sel.includes(id)) {
        sel = [id];
        setSelected(sel);
      }

      const before = itemsRef.current;
      // Alt-drag leaves the original behind and drags a copy.
      if (e.altKey && !e.shiftKey) {
        const list = selectionWithCarriedOf(sel);
        const copies = copiesOf(list, 0, 0);
        setItems((prev) => [...prev, ...copies], false);
        sel = copies.filter((_, i) => sel.includes(list[i].id)).map((c) => c.id);
        setSelected(sel);
      }

      // Sections carry the items that sit inside them.
      const all = itemsRef.current;
      const moving = withCarried(sel, all);
      const orig = new Map<string, { x: number; y: number }>();
      for (const it of all) if (moving.has(it.id)) orig.set(it.id, { x: it.x, y: it.y });
      const movingRect = boundsOf(all.filter((i) => moving.has(i.id) && i.type !== "label")) ?? item;
      // Labels sit anywhere on a frame, so they don't snap.
      const others = item.type === "label" ? [] : snapTargets(all, moving);
      gesture.current = { kind: "move", sx: e.clientX, sy: e.clientY, orig, movingRect, others, before, moved: false, clickId: id };
      vp.setPointerCapture(e.pointerId);
      setDragging(true);
      return;
    }

    // Empty canvas: marquee selection.
    const base = e.shiftKey ? selectedRef.current : [];
    if (!e.shiftKey) setSelected([]);
    gesture.current = { kind: "marquee", start: world, base };
    vp.setPointerCapture(e.pointerId);
  };

  const cardRef = useRef<HTMLDivElement>(null);
  const pointerAt = useRef({ x: 0, y: 0 });
  /** Keep the card beside the pointer, on whichever side has room. */
  const placeCard = useCallback(() => {
    const card = cardRef.current, vp = viewportRef.current;
    if (!card || !vp) return;
    const { x, y } = pointerAt.current;
    const w = card.offsetWidth, h = card.offsetHeight, gap = 18;
    const left = x + gap + w + 12 > vp.clientWidth ? x - gap - w : x + gap;
    const top = y + gap + h + 12 > vp.clientHeight ? y - gap - h : y + gap;
    card.style.transform = `translate3d(${Math.max(12, left)}px, ${Math.max(12, top)}px, 0)`;
  }, []);

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    pointerAt.current = local(e);
    placeCard();
    const p = local(e);
    if (e.pointerType === "touch") pointers.current.set(e.pointerId, p);

    const g = gesture.current;
    if (!g) {
      if (e.pointerType === "mouse") {
        const el = (e.target as HTMLElement).closest<HTMLElement>("[data-item-id]");
        const id = el?.dataset.itemId ?? null;
        if (id !== hovered) setHovered(id);
      }
      return;
    }

    const z = camRef.current.z;
    switch (g.kind) {
      case "pinch": {
        if (pointers.current.size < 2) return;
        const [a, b] = [...pointers.current.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        const zoomed = zoomAt(g.cam, g.cam.z * (dist / g.dist), g.cx, g.cy);
        const next = { ...zoomed, x: zoomed.x + (cx - g.cx), y: zoomed.y + (cy - g.cy) };
        const it = !canEdit && !activeRef.current && next.z > g.cam.z * 1.05 ? zoomedInto(next, cx, cy) : undefined;
        if (it) {
          pointers.current.clear();
          gesture.current = null;
          setDragging(false);
          zoom.current.from = g.cam;
          return openFromZoom(it);
        }
        setCam(next);
        return;
      }
      case "pan": {
        const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
        if (!g.moved && Math.hypot(dx, dy) < CLICK_SLOP) return;
        if (!g.moved) {
          g.moved = true;
          setHovered(null);
          leave();
        }
        g.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
        if (g.samples.length > 6) g.samples.shift();
        setCam(keepInStack({ ...g.cam, x: g.cam.x + dx, y: g.cam.y + dy }));
        return;
      }
      case "move": {
        let dx = (e.clientX - g.sx) / z, dy = (e.clientY - g.sy) / z;
        if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < CLICK_SLOP) return;
        g.moved = true;
        if (!(e.metaKey || e.ctrlKey) && g.others.length) {
          const snapped = snapMove(g.movingRect, dx, dy, g.others, SNAP_PX / z);
          dx = snapped.dx;
          dy = snapped.dy;
          setGuides(snapped.guides);
        } else {
          setGuides((prev) => (prev.length ? [] : prev));
        }
        setItems((prev) =>
          prev.map((it) => {
            const o = g.orig.get(it.id);
            return o ? { ...it, x: Math.round(o.x + dx), y: Math.round(o.y + dy) } : it;
          }),
        );
        return;
      }
      case "resize": {
        const dx = (e.clientX - g.sx) / z, dy = (e.clientY - g.sy) / z;
        const o = g.orig;
        let { x, y, w, h } = o;
        const hd = g.handle;
        if (hd.includes("e")) w = o.w + dx;
        if (hd.includes("s")) h = o.h + dy;
        if (hd.includes("w")) { w = o.w - dx; x = o.x + dx; }
        if (hd.includes("n")) { h = o.h - dy; y = o.y + dy; }
        // Corners scale a piece; edges change its shape. Shift swaps that on corners.
        const keepRatio = hd.length === 2 && e.shiftKey !== isMedia(o);
        const nextGuides: Guide[] = [];
        if (keepRatio) {
          const ratio = o.w / Math.max(1, o.h);
          if (Math.abs(dx) > Math.abs(dy)) h = w / ratio;
          else w = h * ratio;
          if (!(e.metaKey || e.ctrlKey)) {
            const right = hd.includes("e");
            const s = snapEdge(right ? o.x + w : o.x + o.w - w, "x", o.y, o.y + h, g.others, SNAP_PX / z);
            if (s.guide) {
              w = right ? s.value - o.x : o.x + o.w - s.value;
              h = w / ratio;
              nextGuides.push(s.guide);
            }
          }
          if (w < MIN_SIZE) { w = MIN_SIZE; h = w / ratio; }
          if (h < MIN_SIZE) { h = MIN_SIZE; w = h * ratio; }
          if (hd.includes("w")) x = o.x + o.w - w;
          if (hd.includes("n")) y = o.y + o.h - h;
        } else {
          if (!(e.metaKey || e.ctrlKey) && g.others.length) {
            const thresh = SNAP_PX / z;
            if (hd.includes("e")) {
              const s = snapEdge(x + w, "x", y, y + h, g.others, thresh);
              if (s.guide) { w = s.value - x; nextGuides.push(s.guide); }
            } else if (hd.includes("w")) {
              const s = snapEdge(x, "x", y, y + h, g.others, thresh);
              if (s.guide) { w = o.x + o.w - s.value; x = s.value; nextGuides.push(s.guide); }
            }
            if (o.type !== "text") {
              if (hd.includes("s")) {
                const s = snapEdge(y + h, "y", x, x + w, g.others, thresh);
                if (s.guide) { h = s.value - y; nextGuides.push(s.guide); }
              } else if (hd.includes("n")) {
                const s = snapEdge(y, "y", x, x + w, g.others, thresh);
                if (s.guide) { h = o.y + o.h - s.value; y = s.value; nextGuides.push(s.guide); }
              }
            }
          }
          if (w < MIN_SIZE) { if (hd.includes("w")) x -= MIN_SIZE - w; w = MIN_SIZE; }
          if (o.type !== "text" && h < MIN_SIZE) { if (hd.includes("n")) y -= MIN_SIZE - h; h = MIN_SIZE; }
        }
        setGuides((prev) => (nextGuides.length || prev.length ? nextGuides : prev));
        const patch = o.type === "text" ? { x, w } : { x, y, w, h };
        patchItem(o.id, Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, Math.round(v)])) as Partial<Item>);
        // Labels keep their spot on the picture.
        for (const l of g.before)
          if (l.type === "label" && l.on === o.id)
            patchItem(l.id, { x: Math.round(x + ((l.x - o.x) / o.w) * w), y: Math.round(y + ((l.y - o.y) / o.h) * h) });
        return;
      }
      case "scale": {
        const { rect: b, handle: hd } = g;
        const dx = ((e.clientX - g.sx) / z) * (hd.includes("w") ? -1 : 1);
        const dy = ((e.clientY - g.sy) / z) * (hd.includes("n") ? -1 : 1);
        const f = Math.max(MIN_SIZE / b.w, Math.abs(dx / b.w) > Math.abs(dy / b.h) ? 1 + dx / b.w : 1 + dy / b.h);
        const ax = hd.includes("w") ? b.x + b.w : b.x, ay = hd.includes("n") ? b.y + b.h : b.y;
        const next = new Map(
          g.orig.map((o) => [
            o.id,
            { ...o, x: Math.round(ax + (o.x - ax) * f), y: Math.round(ay + (o.y - ay) * f), w: Math.round(o.w * f), h: Math.round(o.h * f) } as Item,
          ]),
        );
        setItems((prev) => prev.map((it) => next.get(it.id) ?? it));
        return;
      }
      case "marquee": {
        const w = toWorld(camRef.current, p.x, p.y);
        const r = normalizeRect(g.start.x, g.start.y, w.x, w.y);
        setMarquee(r);
        const hit = itemsRef.current
          .filter((it) => (it.type === "section" ? contains(r, it) : intersects(r, it)))
          .map((it) => it.id);
        setSelected([...new Set([...g.base, ...hit])]);
        return;
      }
      case "section": {
        const w = toWorld(camRef.current, p.x, p.y);
        setDraft(normalizeRect(g.start.x, g.start.y, w.x, w.y));
        return;
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g?.kind === "pinch") {
      const settled = keepInStack(camRef.current);
      if (settled !== camRef.current) {
        pointers.current.clear();
        gesture.current = null;
        setDragging(false);
        flyTo(settled);
        return;
      }
      if (pointers.current.size === 1) {
        // Seamlessly continue panning with the remaining finger instead of stalling.
        const [rem] = [...pointers.current.values()];
        const r = vpRect.current;
        const sx = rem.x + r.left, sy = rem.y + r.top;
        gesture.current = {
          kind: "pan",
          sx,
          sy,
          cam: camRef.current,
          moved: true,
          samples: [{ x: sx, y: sy, t: e.timeStamp }],
        };
      } else if (pointers.current.size < 2) {
        gesture.current = null;
        setDragging(false);
      }
      return;
    }
    gesture.current = null;
    setDragging(false);
    setGuides((prev) => (prev.length ? [] : prev));
    if (!g) return;

    switch (g.kind) {
      case "pan": {
        if (g.moved) {
          // Hand the release velocity to a momentum glide, unless the pointer had stopped.
          const recent = g.samples.filter((p) => e.timeStamp - p.t < 100);
          const first = recent[0];
          if (first && recent.length > 1) {
            const dt = Math.max(1, e.timeStamp - first.t);
            const vx = (e.clientX - first.x) / dt, vy = (e.clientY - first.y) / dt;
            if (Math.hypot(vx, vy) > 0.15) glide(vx, vy);
          }
        }
        // A tap: open the frame under it, or close the open one.
        if (!g.moved && e.type === "pointerup" && tool !== "hand" && !spaceDown) {
          const it = itemsRef.current.find((i) => i.id === g.clickId);
          const target = it?.type === "label" ? itemsRef.current.find((i) => i.id === it.on) : it;
          if (target && target.id === activeId) {
            if (target.type === "video") toggles.current.get(target.id)?.();
          } else if (target && isMedia(target)) open(target);
          else if (activeId) close();
          else if (target?.type === "section") focusItem(target);
        }
        break;
      }
      case "move":
        if (g.moved) {
          remember(g.before);
          // A label dropped somewhere else re-pins to whatever is under it.
          const it = itemsRef.current.find((i) => i.id === g.clickId);
          if (it?.type === "label") patchItem(it.id, { on: frameAt(itemsRef.current, it)?.id } as Partial<Item>);
        }
        else if (itemsRef.current.length !== g.before.length) {
          setItems(g.before, false); // Alt-click without a drag: no copy
          setSelected([g.clickId]);
        } else if (!e.shiftKey && selectedRef.current.length > 1) setSelected([g.clickId]);
        break;
      case "resize":
      case "scale":
        if (itemsRef.current !== g.before) remember(g.before);
        break;
      case "marquee":
        setMarquee(null);
        break;
      case "section": {
        const w = toWorld(camRef.current, local(e).x, local(e).y);
        let r = normalizeRect(g.start.x, g.start.y, w.x, w.y);
        if (r.w < 24 || r.h < 24) r = { x: g.start.x, y: g.start.y, w: 1600, h: 1000 };
        const s: Item = { id: uid(), type: "section", title: "Section", ...roundRect(r) };
        setDraft(null);
        addItems([s]);
        setTool("select");
        break;
      }
    }
  };

  // ---- wheel: scroll pans, pinch / ctrl / cmd + scroll zooms --------------
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const zooming = e.ctrlKey || e.metaKey;
      if (!zooming && (e.target as HTMLElement).closest?.(".timeline, .past")) return;
      const now = performance.now();
      const fresh = now - zoom.current.last > ZOOM_REST;
      if (zooming) zoom.current.last = now;
      if (!canEdit && activeRef.current) {
        // The tail of the zoom that opened it, or zooming in when already all the way in.
        if (now - zoom.current.openedAt < 350 || (zooming && e.deltaY <= 0)) return holdOpen();
        if (zooming) zoom.current.armed = false; // letting go; don't grab it again on a wobble
      }
      cancelFly();
      leave();
      setHovered(null); // the canvas moved under the pointer
      const r = vpRect.current;
      const c = camRef.current;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      if (zooming) {
        const d = clamp(e.deltaY * unit, -60, 60);
        const sx = e.clientX - r.left, sy = e.clientY - r.top;
        const next = zoomAt(c, c.z * Math.exp(-d * 0.0085), sx, sy);
        if (!canEdit) {
          if (fresh || !zoom.current.from) zoom.current.from = c;
          const it = zoomedInto(next, sx, sy);
          if ((fresh && d < 0) || !zoomedInto(next, sx, sy, ZOOM_REARMS)) zoom.current.armed = true;
          if (it && d < 0 && zoom.current.armed) {
            openFromZoom(it);
            return holdOpen();
          }
        }
        setCam(next);
      } else {
        setCam(keepInStack({ ...c, x: c.x - e.deltaX * unit, y: c.y - e.deltaY * unit }));
      }
    };
    // Until the gesture ends, the page that just opened mustn't catch the rest of it:
    // the browser would take it as a zoom of the whole window.
    let held: ReturnType<typeof setTimeout>;
    const release = () => document.documentElement.classList.remove("is-zooming");
    const holdOpen = () => {
      document.documentElement.classList.add("is-zooming");
      clearTimeout(held);
      held = setTimeout(release, 300);
    };
    // A page that has the pointer and the keyboard hands its zooms over with a message
    // (see Notes in the README), and they count as made here.
    const onMessage = (e: MessageEvent) => {
      const m = e.data;
      if (m?.type !== "canvas-zoom" || ![m.deltaY, m.deltaMode, m.x, m.y].every(Number.isFinite)) return;
      const frame = [...el.querySelectorAll("iframe")].find((f) => f.contentWindow === e.source);
      if (!frame) return;
      const r = frame.getBoundingClientRect();
      el.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY: m.deltaY,
          deltaMode: m.deltaMode,
          ctrlKey: true,
          clientX: r.left + r.width * clamp(m.x, 0, 1),
          clientY: r.top + r.height * clamp(m.y, 0, 1),
          cancelable: true,
        }),
      );
    };
    window.addEventListener("message", onMessage);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("message", onMessage);
      el.removeEventListener("wheel", onWheel);
      clearTimeout(held);
      release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setCam, leave, canEdit]);

  // A page inside an iframe keeps its scroll events, and the browser would zoom the whole window.
  // While ctrl or cmd is held the open page lets them through, so they zoom the canvas instead.
  useEffect(() => {
    const set = (on: boolean) => document.documentElement.classList.toggle("is-zoom-key", on);
    const onKey = (e: KeyboardEvent) => set(e.ctrlKey || e.metaKey);
    const off = () => set(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", off);
      off();
    };
  }, []);

  // Stop Safari's own page zoom on trackpad pinch.
  useEffect(() => {
    const stop = (e: Event) => e.preventDefault();
    document.addEventListener("gesturestart", stop);
    document.addEventListener("gesturechange", stop);
    return () => {
      document.removeEventListener("gesturestart", stop);
      document.removeEventListener("gesturechange", stop);
    };
  }, []);

  // ---- keyboard -----------------------------------------------------------
  useEffect(() => {
    const typing = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA");

    const down = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      const el = viewportRef.current;

      if (e.code === "Space") {
        e.preventDefault();
        setSpaceDown(true);
        return;
      }
      if (e.key === "Escape") {
        if (activeId) close();
        else setSelected([]);
        setTool("select");
        return;
      }
      if (activeId && !mod) {
        if (e.key === "ArrowLeft") return step(-1);
        if (e.key === "ArrowRight") return step(1);
        if (e.key.toLowerCase() === "f") return fullscreen();
        const it = itemsRef.current.find((i) => i.id === activeId);
        const steps = it?.type === "embed" ? (it.versions?.length ?? 0) : 0;
        if (steps && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
          e.preventDefault();
          setKept((k) => clamp(k + (e.key === "ArrowDown" ? 1 : -1), 0, steps));
          return;
        }
      }
      if ((e.key === "Enter" || e.key === " ") && e.target instanceof HTMLElement && e.target.matches("[data-open]")) {
        const it = itemsRef.current.find((i) => i.id === (e.target as HTMLElement).dataset.itemId);
        if (it) {
          e.preventDefault();
          return open(it);
        }
      }
      // Keyboard actions are instant: animating something pressed this often only adds lag.
      if (e.shiftKey && e.code === "Digit1") {
        leave();
        return fitAll(false);
      }
      if (e.shiftKey && e.code === "Digit0") {
        leave();
        return resetZoom();
      }
      if (mod && (e.key === "=" || e.key === "+" || e.key === "-")) {
        e.preventDefault();
        if (!el) return;
        leave();
        const c = camRef.current;
        setCam(zoomAt(c, c.z * (e.key === "-" ? 1 / 1.5 : 1.5), el.clientWidth / 2, el.clientHeight / 2));
        return;
      }

      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setJumpOpen((o) => !o);
        return;
      }
      if (!mod && (e.key === "[" || e.key === "]") && !(canEdit && selectedRef.current.length)) return step(e.key === "[" ? -1 : 1);
      if (!canEdit || activeId) return;
      if (e.shiftKey && e.code === "Digit2") {
        const b = boundsOf(itemsRef.current.filter((i) => selectedRef.current.includes(i.id)));
        if (b && el) setCam(fitCamera(b, el.clientWidth, el.clientHeight, { padding: 72, maxZoom: 2 }));
        return;
      }
      if (e.key === "]" || e.key === "[") {
        if (mod) e.preventDefault();
        return restack(e.key === "]" ? "front" : "back");
      }
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") return redo();
      if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        return duplicateSelected();
      }
      if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        return setSelected(itemsRef.current.map((i) => i.id));
      }
      if (e.key === "Backspace" || e.key === "Delete") return deleteSelected();
      if (e.key === "Enter" && selectedRef.current.length === 1) {
        const it = itemsRef.current.find((i) => i.id === selectedRef.current[0]);
        if (it?.type === "text" || it?.type === "label") {
          e.preventDefault();
          setEditingText(it.id);
        }
        return;
      }
      if (e.key.startsWith("Arrow") && selectedRef.current.length) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        const all = itemsRef.current;
        const ids = withCarried(selectedRef.current, all);
        // A run of nudges is one undo step.
        const now = performance.now(), key = selectedRef.current.join();
        if (now - lastNudge.current.t > 600 || lastNudge.current.key !== key) remember(all);
        lastNudge.current = { t: now, key };
        setItems((prev) => prev.map((it) => (ids.has(it.id) ? { ...it, x: it.x + dx, y: it.y + dy } : it)));
        return;
      }
      if (mod || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "v") setTool("select");
      else if (k === "h") setTool("hand");
      else if (k === "t") setTool("text");
      else if (k === "l") setTool("label");
      else if (k === "s" || k === "f") setTool("section");
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceDown(false);
    };
    const blur = () => setSpaceDown(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [activeId, canEdit, fitAll, resetZoom, setCam, undo, redo, restack, duplicateSelected, deleteSelected, remember, setItems, open, close, leave, step, fullscreen]);

  // ---- paste a URL / drop a file (editing only) ---------------------------
  useEffect(() => {
    if (!canEdit) return;
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || t.tagName === "INPUT")) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) {
        e.preventDefault();
        addFilesRef.current(files);
        return;
      }
      const text = e.clipboardData?.getData("text/plain")?.trim();
      if (text?.startsWith(CLIP)) {
        e.preventDefault();
        try {
          const list = JSON.parse(text.slice(CLIP.length)) as Item[];
          const here = boundsOf(list), c = viewportCenterWorld();
          // Paste beside the originals when they're on this canvas, otherwise in the middle of the view.
          const known = list.some((i) => itemsRef.current.some((x) => x.id === i.id));
          if (here) addItems(known ? copiesOf(list, 60, 60) : copiesOf(list, Math.round(c.x - here.x - here.w / 2), Math.round(c.y - here.y - here.h / 2)));
        } catch {}
        return;
      }
      if (text && /^(https?:\/\/|\/)\S+$/.test(text)) {
        e.preventDefault();
        addFromSource(text);
      }
    };
    const onCopy = (e: ClipboardEvent) => {
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.tagName === "INPUT")) return;
      const list = selectionWithCarried();
      if (!list.length) return;
      e.preventDefault();
      e.clipboardData?.setData("text/plain", CLIP + JSON.stringify(list));
      if (e.type === "cut") deleteSelected();
    };
    window.addEventListener("copy", onCopy);
    window.addEventListener("cut", onCopy);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("cut", onCopy);
    };
  }, [canEdit, addFromSource, addItems, deleteSelected]);

  const addFiles = async (files: File[], at?: { x: number; y: number }) => {
    const world = at ?? viewportCenterWorld();
    for (const [i, file] of files.entries()) {
      const src = await uploadFile(file).catch(() => null);
      if (!src) {
        showToast(`Couldn't add ${file.name}. Use MP4, WebM, GIF, PNG, JPG or WebP, up to 45 MB`, 4000);
        continue;
      }
      // An image dropped on a prototype becomes its thumbnail.
      const under = at && frameAt(itemsRef.current, world);
      if (under?.type === "embed" && file.type.startsWith("image/")) {
        remember(itemsRef.current);
        patchItem(under.id, { poster: src });
        showToast("Cover updated");
        continue;
      }
      await addFromSource(src, { x: world.x + i * 40, y: world.y + i * 40 });
    }
  };
  const addFilesRef = useRef(addFiles);
  addFilesRef.current = addFiles;
  const onDrop = (e: React.DragEvent) => {
    if (!canEdit) return;
    e.preventDefault();
    const p = local(e);
    addFiles([...e.dataTransfer.files], toWorld(camRef.current, p.x, p.y));
  };

  // ---- callbacks for item views --------------------------------------------
  const onTextCommit = useCallback(
    (id: string, text: string) => {
      setEditingText(null);
      const it = itemsRef.current.find((i) => i.id === id);
      if (!it || (it.type !== "text" && it.type !== "label")) return;
      if (!text.trim()) {
        setItems((prev) => prev.filter((i) => i.id !== id));
        setSelected((s) => s.filter((x) => x !== id));
        return;
      }
      if (text !== it.text) {
        remember(itemsRef.current);
        patchItem(id, { text });
      }
    },
    [patchItem, remember, setItems],
  );

  const onMeasure = useCallback((id: string, h: number) => patchItem(id, { h }, false), [patchItem]);
  const registerToggle = useCallback((id: string, fn: (() => void) | null) => {
    if (fn) toggles.current.set(id, fn);
    else toggles.current.delete(id);
  }, []);

  useLayoutEffect(placeCard, [hovered, placeCard]);

  // Re-position the overlay whenever React re-renders it (new selection, moved items).
  useLayoutEffect(() => {
    syncOverlay(overlayRef.current, camRef.current);
  });

  // ---- render --------------------------------------------------------------
  const ordered = useMemo(() => paintOrder(items), [items]);
  const active = activeId ? items.find((i) => i.id === activeId) : undefined;
  // Everything nearby runs live. Phones can't carry several at once, so there only the open one does.
  const liveIds = useMemo(() => {
    if (weak || size.w <= PHONE || savesData()) return new Set<string>();
    const c = toWorld(cam, size.w / 2, size.h / 2);
    const away = (i: Item) => Math.hypot(i.x + i.w / 2 - c.x, i.y + i.h / 2 - c.y);
    const near = items.filter((i) => i.type === "embed" && !i.still).sort((a, b) => away(a) - away(b));
    return new Set(near.slice(0, MAX_LIVE).map((i) => i.id));
  }, [items, cam, size, weak]);
  allStarted.current = [...liveIds].every((id) => readyIds.has(id));

  // The title sits straight on the canvas, so it steps aside when something is under it.
  const titleCovered = useMemo(() => {
    const a = toWorld(cam, 0, 0);
    return items.some((i) => i.type !== "label" && i.type !== "section" && intersects(i, { ...a, w: 170 / cam.z, h: 52 / cam.z }));
  }, [cam, items]);

  const hoveredItem = !canEdit && !activeId && hovered ? items.find((i) => i.id === hovered) : undefined;
  const single = selected.length === 1 ? items.find((i) => i.id === selected[0]) : undefined;

  const menu: (MenuEntry | null)[] = selected.length
    ? [
        ...(single && isMedia(single) ? [{ label: "Open", kbd: "Double-click", run: () => open(single) }, null] : []),
        { label: "Copy", kbd: "⌘C", run: copySelected },
        { label: "Duplicate", kbd: "⌘D", run: duplicateSelected },
        null,
        { label: "Bring to front", kbd: "]", run: () => restack("front") },
        { label: "Send to back", kbd: "[", run: () => restack("back") },
        { label: "Put in a section", run: wrapInSection },
        ...(single && isMedia(single) ? [{ label: "Copy link", run: () => copyFocusLink(single.id) }] : []),
        null,
        { label: "Delete", kbd: "⌫", danger: true, run: deleteSelected },
      ]
    : [
        { label: "Select everything", kbd: "⌘A", run: () => setSelected(itemsRef.current.map((i) => i.id)) },
        { label: "Show everything", kbd: "⇧1", run: () => fitAll() },
        null,
        { label: "Undo", kbd: "⌘Z", run: undo },
        { label: "Redo", kbd: "⇧⌘Z", run: redo },
      ];

  const cursor =
    dragging && (gesture.current?.kind === "pan" || tool === "hand" || spaceDown)
      ? "grabbing"
      : tool === "hand" || spaceDown
        ? "grab"
        : tool === "text"
          ? "text"
          : tool === "section" || tool === "label"
            ? "crosshair"
            : undefined;

  return (
    <TipProvider>
    <div className={clsx("canvas", canEdit ? "is-editable" : "is-view", ready && "is-ready", activeId && "is-open", active?.type === "embed" && active.versions?.length && size.w > PHONE && "has-history")}>
      <CanvasMenu enabled={canEdit && !active && !editingText} entries={menu}>
      <div
        ref={viewportRef}
        className={clsx("viewport", dragging && "is-dragging", (tool !== "select" || spaceDown) && "is-tool")}
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => setHovered(null)}
        onDragOver={(e) => canEdit && e.preventDefault()}
        onDrop={onDrop}
        // Tabbing to an off-screen frame makes the browser scroll this box. The camera does that job.
        onScroll={(e) => e.currentTarget.scrollTo(0, 0)}
      >
        <div
          ref={worldRef}
          className="world"
          style={{ ["--iz" as string]: 1 / cam.z }}
        >
          {ordered.map((it) => (
            <ItemView
              key={it.id}
              item={it === active && size.w <= PHONE ? reshape(it, size.w, size.h) : it}
              editable={canEdit}
              active={activeId === it.id}
              live={liveIds.has(it.id)}
              weak={weak}
              openZoom={size.w ? openCamera(it, size.w, size.h).z : 1}
              onReady={onReady}
              history={size.w > PHONE}
              past={activeId === it.id ? pastStep : 0}
              editingText={editingText === it.id}
              onTextCommit={onTextCommit}
              onMeasure={onMeasure}
              registerToggle={registerToggle}
              root={root}
              allowEmbeds={allowEmbeds}
            />
          ))}
        </div>

        <Overlay
          ref={overlayRef}
          items={ordered}
          selected={canEdit ? selected : []}
          hovered={hovered}
          activeId={activeId}
          editable={canEdit}
          marquee={marquee}
          draft={draft}
          guides={guides}
          aside={
            active?.type === "embed" && active.versions?.length && size.w > PHONE ? (
              <Timeline
                title={active.title}
                versions={active.versions}
                step={pastStep}
                onPreview={(s) => {
                  setPreview(s);
                  if (s === null) setKept(0);
                }}
              />
            ) : null
          }
          editingText={editingText}
          onTextCommit={onTextCommit}
        />
      </div>
      </CanvasMenu>

      <header className={clsx("brand", titleCovered && "is-covered")}>
        <JumpMenu
          items={items.filter(isMedia).sort(leftToRight)}
          open={jumpOpen}
          setOpen={setJumpOpen}
          onJump={(id) => {
            const it = itemsRef.current.find((i) => i.id === id);
            if (it) open(it);
          }}
          onOverview={() => {
            leave();
            fitAll();
          }}
        />
        {editable && (
          <div className="dev-switch" role="group" aria-label="Canvas mode">
            {(["Edit", "View"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={asVisitor === (m === "View")}
                className={asVisitor === (m === "View") ? "is-on" : undefined}
                onClick={() => {
                  setAsVisitor(m === "View");
                  setSelected([]);
                  setTool("select");
                }}
              >
                {m}
              </button>
            ))}
          </div>
        )}
        {canEdit && persist && (
          <span className={`status status-${saveState}`}>
            {saveState === "saving" ? "Saving…" : saveState === "error" ? "Couldn't save" : "Saved"}
          </span>
        )}
        {header}
      </header>

      {canEdit && !active && <Toolbar tool={tool} setTool={setTool} onAdd={(src) => addFromSource(src)} onFiles={(files) => addFiles(files)} />}

      {active && isMedia(active) && (
        <FocusBar
          item={active}
          version={pastStep > 0 && active.type === "embed" ? active.versions?.[pastStep - 1] : undefined}
          onNow={preview === null ? () => setKept(0) : undefined}
          status={
            active.type !== "embed" ? null : active.still ? "private" : !allowEmbeds ? "picture" : readyIds.has(active.id) ? "live" : "loading"
          }
          onPrev={() => step(-1)}
          onNext={() => step(1)}
          onFullscreen={typeof document !== "undefined" && document.fullscreenEnabled ? fullscreen : undefined}
          onClose={close}
        />
      )}

      {canEdit && !active && !editingText && (single || selected.length > 1) &&
        (single ? (
          <Inspector
            item={single}
            capturingPoster={capturing === single.id}
            onBeginEdit={() => {
              if (inspectorDirty.current) return;
              remember(itemsRef.current);
              inspectorDirty.current = true;
            }}
            onEndEdit={() => {
              inspectorDirty.current = false;
            }}
            onChange={(patch) => patchItem(single.id, patch)}
            onDelete={deleteSelected}
            onInteract={() => open(single)}
            onCopyLink={() => copyFocusLink(single.id)}
            onCapturePoster={persist && single.type === "embed" ? () => capturePoster(single) : undefined}
          />
        ) : (
          <MultiInspector
            count={selected.length}
            onAlign={alignSelected}
            onTidyRow={tidySelectedRow}
            onWrapSection={wrapInSection}
            onDuplicate={duplicateSelected}
            onDelete={deleteSelected}
          />
        ))}

      {hoveredItem && isMedia(hoveredItem) && <HoverCard item={hoveredItem} cardRef={cardRef} />}

      {toast && (
        <div className="canvas-toast" role="status">
          {toast}
        </div>
      )}

      <ZoomChip
        zoomRef={zoomTextRef}
        onFit={() => {
          leave();
          fitAll();
        }}
        onStep={stepZoom}
      />
    </div>
    </TipProvider>
  );
}

/** The visitor's browser asks for less data. */
const savesData = () =>
  typeof navigator !== "undefined" && !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;

const leftToRight = (a: Rect, b: Rect) => a.x + a.w / 2 - (b.x + b.w / 2);

/** What a moving or resizing item can snap to. */
const snapTargets = (items: Item[], except: Set<string>) => items.filter((i) => i.type !== "label" && !except.has(i.id));

/** The topmost frame under a world point. */
const frameAt = (items: Item[], p: { x: number; y: number }) =>
  items.filter((i) => isMedia(i) && p.x >= i.x && p.x <= i.x + i.w && p.y >= i.y && p.y <= i.y + i.h).pop();

const reshape = (it: Item, vw: number, vh: number): Item => {
  const r = openRect(it, vw, vh);
  return { ...it, x: r.x, y: r.y, w: r.w, h: r.h };
};

const roundRect = (r: Rect) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) });

function measureMedia(src: string, type: "image" | "video"): Promise<{ w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), 8000);
    if (type === "image") {
      const img = new Image();
      img.onload = () => {
        clearTimeout(timer);
        resolve({ w: img.naturalWidth || 960, h: img.naturalHeight || 540 });
      };
      img.onerror = reject;
      img.src = mediaUrl(src);
    } else {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.onloadedmetadata = () => {
        clearTimeout(timer);
        resolve({ w: v.videoWidth || 960, h: v.videoHeight || 540 });
      };
      v.onerror = reject;
      v.src = mediaUrl(src);
    }
  });
}
