"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { animate, type AnimationPlaybackControls } from "motion";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import clsx from "clsx";
import { Inspector, MultiInspector, TipProvider, Toolbar, VisitorDock, ZoomChip, type AlignKind, type NavGroup } from "./Chrome";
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
  snapMove,
  titleFromSrc,
  toWorld,
  uid,
  zoomAt,
  type Guide,
} from "./geometry";
import { ItemView, type VideoControlHandle, type VideoStatus } from "./ItemViews";
import { Overlay, syncOverlay } from "./Overlay";
import type { Camera, CanvasDoc, Handle, Item, Rect, TextItem, Tool } from "./types";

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
  | { kind: "marquee"; start: { x: number; y: number }; base: string[] }
  | { kind: "section"; start: { x: number; y: number } }
  | { kind: "pinch"; dist: number; cx: number; cy: number; cam: Camera };

const CLICK_SLOP = 4;
const MIN_SIZE = 40;
const SNAP_PX = 6;
const DEFAULT_FRAME = { w: 1280, h: 800 };
/** A prototype runs live once it's at least this wide on screen (px). */
const LIVE_MIN_WIDTH = 360;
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
}: CanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);

  // ---- state -------------------------------------------------------------
  const [items, setItemsState] = useState<Item[]>(initial.items);
  const itemsRef = useRef(items);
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
  const gridARef = useRef<HTMLDivElement>(null);
  const gridBRef = useRef<HTMLDivElement>(null);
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
    syncGrid(gridARef.current, gridBRef.current, c);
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

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [ready, setReady] = useState(false);
  const [previewAsVisitor, setPreviewAsVisitor] = useState(false);
  const canEdit = editable && !previewAsVisitor;
  const [tool, setTool] = useState<Tool>("select");
  const [selected, setSelected] = useState<string[]>([]);
  const [hovered, setHovered] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [editingText, setEditingText] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [draft, setDraft] = useState<Rect | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [spaceDown, setSpaceDown] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dropHover, setDropHover] = useState(false);
  const [capturingPosterId, setCapturingPosterId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");

  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const lastClick = useRef({ id: "", t: 0 });
  const videos = useRef(new Map<string, VideoControlHandle>());
  const [videoStates, setVideoStates] = useState<Record<string, VideoStatus>>({});
  const past = useRef<Item[][]>([]);
  const future = useRef<Item[][]>([]);
  const flyAnim = useRef<AnimationPlaybackControls | null>(null);
  const glideRaf = useRef<number | null>(null);
  const inspectorDirty = useRef(false);
  const lastNudge = useRef({ t: 0, key: "" });
  const createdTextId = useRef<string | null>(null);
  const dragDepth = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const showToast = useCallback((msg: string, ms = 2200) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), ms);
  }, []);

  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  // Clear hover highlight when switching away from select or holding Space.
  useEffect(() => {
    if (tool !== "select" || spaceDown || activeId) setHovered(null);
  }, [tool, spaceDown, activeId]);

  useEffect(() => {
    inspectorDirty.current = false;
  }, [selected]);

  useEffect(() => {
    if (previewAsVisitor) {
      setSelected([]);
      setEditingText(null);
      setRenamingId(null);
      setTool("select");
      setGuides([]);
    }
  }, [previewAsVisitor]);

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
      flyAnim.current = animate(0, 1, {
        type: "spring",
        bounce: 0,
        duration: 0.42,
        onUpdate: (p) => {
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
        setCam({ ...c, x: c.x + vx * dt, y: c.y + vy * dt });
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
      setActiveId(null);
      setFocusedId(null);
      const target = fitCamera(b, el.clientWidth, el.clientHeight, {
        padding: 56,
        maxZoom: 1,
        topInset: 52,
        bottomInset: 84,
      });
      if (animate) flyTo(target);
      else setCam(target);
    },
    [flyTo, setCam],
  );

  const focusItem = useCallback(
    (it: Item, animate = true) => {
      const el = viewportRef.current;
      if (!el) return;
      if (it.type !== "section" && it.type !== "text") setFocusedId(it.id);
      const target = fitCamera(it, el.clientWidth, el.clientHeight, {
        padding: 44,
        maxZoom: 1,
        topInset: 64,
        bottomInset: 88,
      });
      if (animate) flyTo(target);
      else setCam(target);
    },
    [flyTo, setCam],
  );

  const zoomToSelection = useCallback(
    (animate = true) => {
      const el = viewportRef.current;
      if (!el) return;
      const selIds = new Set(selectedRef.current);
      const targets = itemsRef.current.filter((i) => selIds.has(i.id));
      const b = boundsOf(targets);
      if (!b) return;
      const target = fitCamera(b, el.clientWidth, el.clientHeight, {
        padding: 56,
        maxZoom: 2,
        topInset: 64,
        bottomInset: 88,
      });
      if (animate) flyTo(target);
      else setCam(target);
    },
    [flyTo, setCam],
  );

  const zoomTo = useCallback(
    (z: number, animate = true) => {
      const el = viewportRef.current;
      if (!el) return;
      // Center on current selection (or focused visitor item) when zooming to a preset like 100%.
      const selIds = new Set(selectedRef.current);
      const focusTargets = selIds.size
        ? itemsRef.current.filter((i) => selIds.has(i.id))
        : focusedId
          ? itemsRef.current.filter((i) => i.id === focusedId)
          : [];
      const b = boundsOf(focusTargets);
      const target = b
        ? {
            z,
            x: el.clientWidth / 2 - (b.x + b.w / 2) * z,
            y: el.clientHeight / 2 - (b.y + b.h / 2) * z,
          }
        : zoomAt(camRef.current, z, el.clientWidth / 2, el.clientHeight / 2);
      if (animate) flyTo(target);
      else setCam(target);
    },
    [flyTo, focusedId, setCam],
  );

  const zoomStep = useCallback(
    (factor: number, animate = true) => {
      const el = viewportRef.current;
      if (!el) return;
      const c = camRef.current;
      const target = zoomAt(c, c.z * factor, el.clientWidth / 2, el.clientHeight / 2);
      if (animate) flyTo(target);
      else setCam(target);
    },
    [flyTo, setCam],
  );

  const resetZoom = useCallback((animate = true) => zoomTo(1, animate), [zoomTo]);

  // First frame: fit everything, or fly to ?focus=<id>.
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    setRoot(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    const focus = new URLSearchParams(window.location.search).get("focus");
    const target = focus && itemsRef.current.find((i) => i.id === focus);
    if (target) focusItem(target, false);
    else fitAll(false);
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
    onChangeRef.current?.({ version: 1, items });
  }, [items]);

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

  const withSectionChildren = (ids: Iterable<string>, all: Item[]) => {
    const set = new Set(ids);
    for (const sid of [...set]) {
      const s = all.find((i) => i.id === sid);
      if (s?.type === "section") childrenOf(s, all).forEach((c) => set.add(c.id));
    }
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
    setItems((prev) => prev.filter((i) => !ids.has(i.id)));
    setSelected([]);
    setActiveId(null);
  }, [remember, setItems]);

  const duplicateSelected = useCallback(() => {
    const sel = selectedRef.current;
    if (!sel.length) return;
    const all = itemsRef.current;
    const toCopy = withSectionChildren(sel, all);
    const copies = all.filter((i) => toCopy.has(i.id)).map((i) => ({ ...i, id: uid(), x: i.x + 40, y: i.y + 40 }));
    addItems(copies);
  }, [addItems]);

  const alignSelected = useCallback(
    (kind: AlignKind) => {
      const selIds = new Set(selectedRef.current);
      const all = itemsRef.current;
      const targets = all.filter((i) => selIds.has(i.id));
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
        if (it.type === "section") {
          for (const c of childrenOf(it, all)) {
            if (!deltas.has(c.id)) deltas.set(c.id, { dx: Math.round(dx), dy: Math.round(dy) });
          }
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
    const targets = all.filter((i) => selIds.has(i.id)).sort((a, b) => a.x - b.x || a.y - b.y);
    if (targets.length < 2) return;
    const GAP = 80;
    const topY = Math.min(...targets.map((t) => t.y));
    let cursorX = targets[0].x;
    const deltas = new Map<string, { dx: number; dy: number }>();
    for (const it of targets) {
      const dx = Math.round(cursorX - it.x);
      const dy = Math.round(topY - it.y);
      deltas.set(it.id, { dx, dy });
      if (it.type === "section") {
        for (const c of childrenOf(it, all)) {
          if (!deltas.has(c.id)) deltas.set(c.id, { dx, dy });
        }
      }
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
      if (it.type !== "embed" || !it.url || !persist) return;
      setCapturingPosterId(it.id);
      showToast(`Capturing poster for ${it.title || "prototype"}…`, 15000);
      try {
        const res = await fetch("/api/poster", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: it.id, url: it.url, w: it.w, h: it.h }),
        });
        const data = (await res.json()) as { poster?: string; error?: string };
        if (!res.ok || !data.poster) {
          showToast(data.error || "Couldn't capture poster", 3200);
          return;
        }
        remember(itemsRef.current);
        patchItem(it.id, { poster: `${data.poster}?v=${Date.now().toString(36)}` } as Partial<Item>);
        showToast("Poster captured");
      } catch {
        showToast("Couldn't capture poster", 3200);
      } finally {
        setCapturingPosterId(null);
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
    setHovered(null);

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

    if (activeId && id !== activeId) setActiveId(null);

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
    if (e.button !== 0) return;

    const world = toWorld(camRef.current, p.x, p.y);

    if (handleEl && canEdit) {
      const hid = handleEl.dataset.handleFor!;
      const orig = itemsRef.current.find((i) => i.id === hid);
      if (!orig) return;
      const others = itemsRef.current.filter((i) => i.id !== hid);
      gesture.current = {
        kind: "resize",
        sx: e.clientX,
        sy: e.clientY,
        handle: handleEl.dataset.handle as Handle,
        orig,
        others,
        before: itemsRef.current,
      };
      vp.setPointerCapture(e.pointerId);
      setDragging(true);
      return;
    }

    if (tool === "text") {
      e.preventDefault(); // keep focus in the new text box
      const t: TextItem = { id: uid(), type: "text", x: Math.round(world.x), y: Math.round(world.y - 26), w: 640, h: 52, text: "", size: "md" };
      createdTextId.current = t.id;
      addItems([t]);
      setEditingText(t.id);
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
      const isOnLabel = Boolean(target.closest("[data-label]"));
      // Double click: rename on label, open a prototype on frame, or edit text.
      const now = performance.now();
      const isDouble = lastClick.current.id === id && now - lastClick.current.t < 350;
      lastClick.current = { id, t: now };
      if (isDouble) {
        if (isOnLabel && item.type !== "text") {
          e.preventDefault();
          setSelected([id]);
          setRenamingId(id);
          return;
        }
        if (item.type === "text") {
          e.preventDefault();
          setSelected([id]);
          setEditingText(id);
          return;
        }
        if (item.type === "embed" && allowEmbeds) {
          focusItem(item);
          setActiveId(id);
          return;
        }
        if (item.type === "video") videos.current.get(id)?.togglePlay();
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

      // Sections carry the items that sit inside them.
      const all = itemsRef.current;
      const moving = withSectionChildren(sel, all);
      const orig = new Map<string, { x: number; y: number }>();
      const movingItems: Rect[] = [];
      const others: Rect[] = [];
      for (const it of all) {
        if (moving.has(it.id)) {
          orig.set(it.id, { x: it.x, y: it.y });
          movingItems.push(it);
        } else {
          others.push(it);
        }
      }
      const movingRect = boundsOf(movingItems) ?? item;
      gesture.current = {
        kind: "move",
        sx: e.clientX,
        sy: e.clientY,
        orig,
        movingRect,
        others,
        before: all,
        moved: false,
        clickId: id,
      };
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

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = local(e);
    if (e.pointerType === "touch") pointers.current.set(e.pointerId, p);

    const g = gesture.current;
    if (!g) {
      if (e.pointerType === "mouse" && !spaceDown && !activeId && (!canEdit || tool === "select")) {
        const el = (e.target as HTMLElement).closest<HTMLElement>("[data-item-id]");
        const id = el?.dataset.itemId ?? null;
        if (id !== hovered) setHovered(id);
      } else if (hovered !== null) {
        setHovered(null);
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
        setCam({ ...zoomed, x: zoomed.x + (cx - g.cx), y: zoomed.y + (cy - g.cy) });
        return;
      }
      case "pan": {
        const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
        if (!g.moved && Math.hypot(dx, dy) < CLICK_SLOP) return;
        g.moved = true;
        g.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
        if (g.samples.length > 6) g.samples.shift();
        setCam({ ...g.cam, x: g.cam.x + dx, y: g.cam.y + dy });
        return;
      }
      case "move": {
        let dx = (e.clientX - g.sx) / z, dy = (e.clientY - g.sy) / z;
        if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < CLICK_SLOP) return;
        g.moved = true;
        if (!e.altKey && g.others.length) {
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
        // Shift keeps proportions on corner handles. Images keep them by default.
        const keepRatio = hd.length === 2 && (e.shiftKey !== (o.type === "image"));
        const nextGuides: Guide[] = [];
        if (keepRatio) {
          const ratio = o.w / Math.max(1, o.h);
          if (Math.abs(dx) > Math.abs(dy)) h = w / ratio;
          else w = h * ratio;
          if (w < MIN_SIZE) { w = MIN_SIZE; h = w / ratio; }
          if (h < MIN_SIZE) { h = MIN_SIZE; w = h * ratio; }
          if (hd.includes("w")) x = o.x + o.w - w;
          if (hd.includes("n")) y = o.y + o.h - h;
        } else {
          if (!e.altKey && g.others.length) {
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
        // A tap in view mode: play/pause videos, open prototypes, zoom into everything else.
        if (!g.moved && g.clickId) {
          const it = itemsRef.current.find((i) => i.id === g.clickId);
          if (!it) break;
          if (it.type === "video") videos.current.get(it.id)?.togglePlay();
          else if (it.type === "embed") {
            focusItem(it);
            if (allowEmbeds) setActiveId(it.id);
          } else if (it.type !== "text") focusItem(it);
        }
        break;
      }
      case "move":
        if (g.moved) remember(g.before);
        else if (!e.shiftKey && selectedRef.current.length > 1) setSelected([g.clickId]);
        break;
      case "resize":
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
      cancelFly();
      const r = vpRect.current;
      const c = camRef.current;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      if (e.ctrlKey || e.metaKey) {
        const d = clamp(e.deltaY * unit, -60, 60);
        setCam(zoomAt(c, c.z * Math.exp(-d * 0.0085), e.clientX - r.left, e.clientY - r.top));
      } else {
        setCam({ ...c, x: c.x - e.deltaX * unit, y: c.y - e.deltaY * unit });
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [setCam]);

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

  // ---- visitor reading-order index (sections -> artifacts) ----------------
  const { navGroups, navFlat } = useMemo(() => {
    const sortSpatial = <T extends Rect>(list: T[]) =>
      [...list].sort((a, b) => (Math.abs(a.y - b.y) > 180 ? a.y - b.y : a.x - b.x));
    const toEntry = (it: Item) => ({
      id: it.id,
      title: it.type === "text" ? it.text.slice(0, 32) : it.title || "Untitled",
      tag: "tag" in it ? it.tag : undefined,
      type: it.type,
      url: it.type === "embed" ? it.url : undefined,
    });

    const sections = sortSpatial(items.filter((i) => i.type === "section"));
    const media = items.filter((i) => i.type === "embed" || i.type === "video" || i.type === "image");
    const claimed = new Set<string>();
    const groups: NavGroup[] = [];

    for (const sec of sections) {
      const kids = sortSpatial(media.filter((m) => !claimed.has(m.id) && contains(sec, m)));
      kids.forEach((k) => claimed.add(k.id));
      if (kids.length) {
        groups.push({ section: { id: sec.id, title: sec.title || "Section" }, items: kids.map(toEntry) });
      }
    }
    const ungrouped = sortSpatial(media.filter((m) => !claimed.has(m.id)));
    if (ungrouped.length) {
      groups.push({ section: null, items: ungrouped.map(toEntry) });
    }
    return { navGroups: groups, navFlat: groups.flatMap((g) => g.items) };
  }, [items]);

  const jumpToItem = useCallback(
    (id: string) => {
      const it = itemsRef.current.find((i) => i.id === id);
      if (!it) return;
      setActiveId(null);
      focusItem(it);
    },
    [focusItem],
  );

  const jumpToSection = useCallback(
    (id: string) => {
      const sec = itemsRef.current.find((i) => i.id === id);
      if (!sec) return;
      setActiveId(null);
      setFocusedId(null);
      focusItem(sec);
    },
    [focusItem],
  );

  const stepWork = useCallback(
    (dir: -1 | 1) => {
      if (!navFlat.length) return;
      const idx = focusedId ? navFlat.findIndex((i) => i.id === focusedId) : -1;
      const nextIdx =
        idx < 0
          ? dir > 0
            ? 0
            : navFlat.length - 1
          : (idx + dir + navFlat.length) % navFlat.length;
      jumpToItem(navFlat[nextIdx].id);
    },
    [focusedId, jumpToItem, navFlat],
  );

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
        if (jumpOpen) setJumpOpen(false);
        else if (activeId) setActiveId(null);
        else setSelected([]);
        setTool("select");
        return;
      }
      // Keyboard actions are instant: animating something pressed this often only adds lag.
      if (e.shiftKey && e.code === "Digit1") return fitAll(false);
      if (e.shiftKey && e.code === "Digit2") return zoomToSelection(false);
      if (e.shiftKey && e.code === "Digit0") return resetZoom(false);
      if (mod && (e.key === "=" || e.key === "+" || e.key === "-")) {
        e.preventDefault();
        if (!el) return;
        const c = camRef.current;
        setCam(zoomAt(c, c.z * (e.key === "-" ? 1 / 1.5 : 1.5), el.clientWidth / 2, el.clientHeight / 2));
        return;
      }

      if (!canEdit) {
        if (mod && e.key.toLowerCase() === "k") {
          e.preventDefault();
          setJumpOpen((o) => !o);
          return;
        }
        if (!mod && !e.altKey) {
          if (e.key === "[") { e.preventDefault(); return stepWork(-1); }
          if (e.key === "]") { e.preventDefault(); return stepWork(1); }
        }
        return;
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
        if (it?.type === "text") {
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
        const ids = withSectionChildren(selectedRef.current, all);
        const now = performance.now();
        const selKey = selectedRef.current.join(",");
        if (now - lastNudge.current.t > 600 || lastNudge.current.key !== selKey) {
          remember(all);
        }
        lastNudge.current = { t: now, key: selKey };
        setItems((prev) => prev.map((it) => (ids.has(it.id) ? { ...it, x: it.x + dx, y: it.y + dy } : it)));
        return;
      }
      if (mod || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "v") setTool("select");
      else if (k === "h") setTool("hand");
      else if (k === "t") setTool("text");
      else if (k === "s" || k === "f") setTool("section");
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceDown(false);
    };
    const resetKeys = () => setSpaceDown(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", resetKeys);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", resetKeys);
    };
  }, [
    activeId,
    canEdit,
    jumpOpen,
    fitAll,
    zoomToSelection,
    resetZoom,
    setCam,
    stepWork,
    undo,
    redo,
    duplicateSelected,
    deleteSelected,
    remember,
    setItems,
  ]);

  // ---- paste a URL / drop a file (editing only) ---------------------------
  useEffect(() => {
    if (!canEdit) return;
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || t.tagName === "INPUT")) return;
      const text = e.clipboardData?.getData("text/plain")?.trim();
      if (text && /^(https?:\/\/|\/)\S+$/.test(text)) {
        e.preventDefault();
        addFromSource(text);
        showToast("Added to canvas");
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [canEdit, addFromSource, showToast]);

  const onDragEnter = (e: React.DragEvent) => {
    if (!canEdit || !e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDropHover(true);
  };
  const onDragLeave = (e: React.DragEvent) => {
    if (!canEdit) return;
    e.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDropHover(false);
  };
  const onDrop = async (e: React.DragEvent) => {
    if (!canEdit) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDropHover(false);
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    const p = local(e);
    const world = toWorld(camRef.current, p.x, p.y);
    showToast(files.length > 1 ? `Uploading ${files.length} files…` : `Uploading ${files[0].name}…`, 8000);
    let added = 0;
    let failed = 0;
    for (const [i, file] of files.entries()) {
      const src = await uploadFile(file).catch(() => null);
      if (!src) {
        failed += 1;
        continue;
      }
      await addFromSource(src, { x: world.x + i * 40, y: world.y + i * 40 });
      added += 1;
    }
    if (failed && !added) showToast("Unsupported file — drop WebM, MP4, GIF, or PNG", 3000);
    else if (failed) showToast(`Added ${added}, skipped ${failed} unsupported`, 2800);
    else if (added) showToast(added === 1 ? "Added to canvas" : `Added ${added} items`);
  };

  // ---- callbacks for item views --------------------------------------------
  const onTextCommit = useCallback(
    (id: string, text: string) => {
      setEditingText(null);
      const wasNew = createdTextId.current === id;
      if (wasNew) createdTextId.current = null;
      const it = itemsRef.current.find((i) => i.id === id);
      if (!it || it.type !== "text") return;
      if (!text.trim()) {
        if (wasNew) {
          // Cancel a newly placed empty text box cleanly without leaving a phantom undo step.
          past.current.pop();
          setItems((prev) => prev.filter((i) => i.id !== id), false);
        } else {
          remember(itemsRef.current);
          setItems((prev) => prev.filter((i) => i.id !== id));
        }
        setSelected((s) => s.filter((x) => x !== id));
        return;
      }
      if (text !== it.text) {
        if (!wasNew) remember(itemsRef.current);
        patchItem(id, { text });
      }
    },
    [patchItem, remember, setItems],
  );

  // Passive DOM measurement updates hit/selection rects without dirtying disk layout.
  const onMeasure = useCallback((id: string, h: number) => patchItem(id, { h }, false), [patchItem]);
  const registerVideo = useCallback((id: string, handle: VideoControlHandle | null) => {
    if (handle) videos.current.set(id, handle);
    else videos.current.delete(id);
  }, []);
  const onVideoState = useCallback((id: string, state: VideoStatus) => {
    setVideoStates((prev) => {
      const cur = prev[id];
      if (cur && cur.playing === state.playing && cur.muted === state.muted) return prev;
      return { ...prev, [id]: state };
    });
  }, []);
  const onVideoPlay = useCallback((id: string) => videos.current.get(id)?.togglePlay(), []);
  const onVideoMute = useCallback((id: string) => videos.current.get(id)?.toggleMute(), []);

  const onStartRename = useCallback((id: string) => setRenamingId(id), []);
  const onCancelRename = useCallback(() => setRenamingId(null), []);
  const onCommitRename = useCallback(
    (id: string, title: string) => {
      setRenamingId(null);
      const it = itemsRef.current.find((i) => i.id === id);
      if (!it || it.type === "text" || it.title === title) return;
      remember(itemsRef.current);
      patchItem(id, { title } as Partial<Item>);
    },
    [patchItem, remember],
  );

  // Re-position the overlay whenever React re-renders it (new selection, moved items).
  useLayoutEffect(() => {
    syncOverlay(overlayRef.current, camRef.current);
  });

  // ---- render --------------------------------------------------------------
  const ordered = useMemo(() => paintOrder(items), [items]);
  // What's on screen, by the settled camera.
  const view = useMemo(
    () => ({ x: -cam.x / cam.z, y: -cam.y / cam.z, w: size.w / cam.z, h: size.h / cam.z }),
    [cam, size],
  );

  const single = selected.length === 1 ? items.find((i) => i.id === selected[0]) : undefined;
  const activeItem = activeId ? items.find((i) => i.id === activeId) : undefined;
  const exitActive = useCallback(() => setActiveId(null), []);
  const showInspectorPanel = canEdit && !editingText && !renamingId && (Boolean(single) || selected.length >= 2);

  const cursor =
    dragging && (gesture.current?.kind === "pan" || tool === "hand" || spaceDown)
      ? "grabbing"
      : tool === "hand" || spaceDown
        ? "grab"
        : tool === "text"
          ? "text"
          : tool === "section"
            ? "crosshair"
            : undefined;

  return (
    <TipProvider>
    <div className={clsx("canvas", canEdit ? "is-editable" : "is-view", ready && "is-ready")}>
      <div
        ref={viewportRef}
        className={clsx("viewport", dragging && "is-dragging", (tool !== "select" || spaceDown) && "is-tool")}
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => setHovered(null)}
        onDragEnter={onDragEnter}
        onDragLeave={onDragLeave}
        onDragOver={(e) => canEdit && e.preventDefault()}
        onDrop={onDrop}
      >
        <div className="grid" ref={gridARef} />
        <div className="grid" ref={gridBRef} />
        <div ref={worldRef} className="world">
          {ordered.map((it) => (
            <ItemView
              key={it.id}
              item={it}
              editable={canEdit}
              active={activeId === it.id}
              live={intersects(view, it) && it.w * cam.z >= LIVE_MIN_WIDTH}
              editingText={editingText === it.id}
              onTextCommit={onTextCommit}
              onMeasure={onMeasure}
              registerVideo={registerVideo}
              onVideoState={onVideoState}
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
          renamingId={renamingId}
          editable={canEdit}
          allowEmbeds={allowEmbeds}
          marquee={marquee}
          draft={draft}
          guides={guides}
          videoStates={videoStates}
          onVideoPlay={onVideoPlay}
          onVideoMute={onVideoMute}
          onStartRename={onStartRename}
          onCommitRename={onCommitRename}
          onCancelRename={onCancelRename}
          onExitActive={exitActive}
        />
      </div>

      <header className="brand material">
        <span className="brand-mark" aria-hidden />
        <span className="brand-name">Playground</span>
        {editable && persist && (
          <div className="dev-switch" role="group" aria-label="Canvas mode">
            <button
              type="button"
              className={!previewAsVisitor ? "is-on" : undefined}
              onClick={() => setPreviewAsVisitor(false)}
            >
              Edit
            </button>
            <button
              type="button"
              className={previewAsVisitor ? "is-on" : undefined}
              onClick={() => setPreviewAsVisitor(true)}
            >
              View
            </button>
          </div>
        )}
        {canEdit && (
          <span className={`status status-${saveState}`}>
            {!persist ? "Preview" : saveState === "saving" ? "Saving…" : saveState === "error" ? "Couldn't save" : "Saved"}
          </span>
        )}
      </header>

      <AnimatePresence>
        {dropHover && (
          <motion.div
            key="drop-zone"
            className="drop-zone"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
          >
            <div className="drop-pill material">Drop WebM, GIF, or image onto canvas</div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {activeItem && activeItem.type === "embed" && (
          <motion.div
            key="live-banner"
            className="live-banner material"
            role="status"
            aria-live="polite"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={
              prefersReducedMotion
                ? { opacity: 0, transition: { duration: 0.12 } }
                : { opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.13, ease: [0.23, 1, 0.32, 1] } }
            }
            transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
          >
            <span className="live-banner-dot" aria-hidden />
            <span className="live-banner-title">{activeItem.title || "Prototype"}</span>
            <a
              className="live-banner-link"
              href={activeItem.url}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open ${activeItem.title} in a new tab`}
            >
              Open ↗
            </a>
            <button type="button" className="live-banner-done" onClick={exitActive}>
              Done
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && !activeItem && (
          <motion.div
            key="toast"
            className="canvas-toast material"
            role="status"
            aria-live="polite"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={
              prefersReducedMotion
                ? { opacity: 0, transition: { duration: 0.12 } }
                : { opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.13, ease: [0.23, 1, 0.32, 1] } }
            }
            transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>

      {canEdit ? (
        <Toolbar tool={tool} setTool={setTool} onAdd={(src) => addFromSource(src)} />
      ) : (
        navFlat.length > 0 && (
          <VisitorDock
            groups={navGroups}
            flatItems={navFlat}
            focusedId={focusedId}
            jumpOpen={jumpOpen}
            setJumpOpen={setJumpOpen}
            onJumpItem={jumpToItem}
            onJumpSection={jumpToSection}
            onStep={stepWork}
            onFitAll={() => fitAll()}
            onCopyLink={copyFocusLink}
          />
        )
      )}

      <AnimatePresence>
        {showInspectorPanel && (
          <motion.div
            key="inspector"
            className="inspector-wrap"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: 8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={
              prefersReducedMotion
                ? { opacity: 0, transition: { duration: 0.12 } }
                : { opacity: 0, x: 8, transition: { duration: 0.14, ease: [0.23, 1, 0.32, 1] } }
            }
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
          >
            {single ? (
              <Inspector
                item={single}
                active={activeId === single.id}
                capturingPoster={capturingPosterId === single.id}
                onBeginEdit={() => {
                  if (!inspectorDirty.current) {
                    remember(itemsRef.current);
                    inspectorDirty.current = true;
                  }
                }}
                onEndEdit={() => {
                  inspectorDirty.current = false;
                }}
                onChange={(patch) => patchItem(single.id, patch)}
                onDelete={deleteSelected}
                onCopyLink={() => copyFocusLink(single.id)}
                onCapturePoster={persist && single.type === "embed" ? () => capturePoster(single) : undefined}
                onInteract={() => {
                  if (activeId === single.id) {
                    setActiveId(null);
                  } else {
                    focusItem(single);
                    setActiveId(single.id);
                  }
                }}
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
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <ZoomChip
        zoomRef={zoomTextRef}
        hasSelection={canEdit && selected.length > 0}
        onFit={() => fitAll()}
        onZoomIn={() => zoomStep(1.4)}
        onZoomOut={() => zoomStep(1 / 1.4)}
        onZoomTo={(z) => zoomTo(z)}
        onZoomSelection={() => zoomToSelection()}
      />
    </div>
    </TipProvider>
  );
}

/**
 * Two dot grids, one twice as dense. As you zoom the spacing doubles and the denser
 * layer fades out, so the grid never jumps. Each layer is one tile larger than the
 * screen and moved with transform, so panning repaints nothing.
 */
const GRID = 24;
function syncGrid(a: HTMLDivElement | null, b: HTMLDivElement | null, cam: Camera) {
  if (!a || !b) return;
  const level = Math.log2(cam.z);
  const t = level - Math.floor(level);
  const size = GRID * Math.pow(2, t); // 24..48 screen px
  const place = (el: HTMLDivElement, s: number, opacity: number) => {
    const key = s.toFixed(2);
    if (el.dataset.s !== key) {
      el.dataset.s = key;
      el.style.backgroundSize = `${s}px ${s}px`;
      el.style.inset = `-${Math.ceil(s)}px`;
    }
    const ox = mod(cam.x, s), oy = mod(cam.y, s);
    el.style.transform = `translate3d(${ox}px, ${oy}px, 0)`;
    el.style.opacity = String(opacity);
  };
  place(a, size, 0.35 + 0.65 * t);
  place(b, size / 2, 1 - t);
}
const mod = (n: number, m: number) => ((n % m) + m) % m;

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
      img.src = src;
    } else {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.onloadedmetadata = () => {
        clearTimeout(timer);
        resolve({ w: v.videoWidth || 960, h: v.videoHeight || 540 });
      };
      v.onerror = reject;
      v.src = src;
    }
  });
}
