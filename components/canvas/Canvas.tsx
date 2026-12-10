"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { animate, type AnimationPlaybackControls } from "motion";
import clsx from "clsx";
import { Inspector, TipProvider, Toolbar, ZoomChip } from "./Chrome";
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
  titleFromSrc,
  toWorld,
  uid,
  zoomAt,
} from "./geometry";
import { ItemView } from "./ItemViews";
import { Overlay, syncOverlay } from "./Overlay";
import type { Camera, CanvasDoc, Handle, Item, Rect, TextItem, Tool } from "./types";

type Gesture =
  | { kind: "pan"; sx: number; sy: number; cam: Camera; clickId?: string; moved: boolean; samples: { x: number; y: number; t: number }[] }
  | { kind: "move"; sx: number; sy: number; orig: Map<string, { x: number; y: number }>; before: Item[]; moved: boolean; clickId: string }
  | { kind: "resize"; sx: number; sy: number; handle: Handle; orig: Item; before: Item[] }
  | { kind: "marquee"; start: { x: number; y: number }; base: string[] }
  | { kind: "section"; start: { x: number; y: number } }
  | { kind: "pinch"; dist: number; cx: number; cy: number; cam: Camera };

const CLICK_SLOP = 4;
const MIN_SIZE = 40;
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
  const setItems = useCallback((next: Item[] | ((prev: Item[]) => Item[])) => {
    const value = typeof next === "function" ? next(itemsRef.current) : next;
    itemsRef.current = value;
    setItemsState(value);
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
  const lastClick = useRef({ id: "", t: 0 });
  const toggles = useRef(new Map<string, () => void>());
  const past = useRef<Item[][]>([]);
  const future = useRef<Item[][]>([]);
  const flyAnim = useRef<AnimationPlaybackControls | null>(null);
  const glideRaf = useRef<number | null>(null);

  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  // ---- history -----------------------------------------------------------
  const remember = useCallback((before: Item[]) => {
    past.current.push(before);
    if (past.current.length > 200) past.current.shift();
    future.current = [];
  }, []);
  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(itemsRef.current);
    setItems(prev);
  }, [setItems]);
  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(itemsRef.current);
    setItems(next);
  }, [setItems]);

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
      // Travel the world point at the screen centre in a straight line and zoom on a
      // log scale, so the move reads as one continuous motion.
      const c0 = toWorld(from, vw / 2, vh / 2);
      const c1 = toWorld(target, vw / 2, vh / 2);
      const lz0 = Math.log(from.z), lz1 = Math.log(target.z);
      flyAnim.current = animate(0, 1, {
        type: "spring",
        bounce: 0,
        duration: 0.55,
        onUpdate: (p) => {
          const z = Math.exp(lz0 + (lz1 - lz0) * p);
          const cx = c0.x + (c1.x - c0.x) * p;
          const cy = c0.y + (c1.y - c0.y) * p;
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
      const target = fitCamera(b, el.clientWidth, el.clientHeight, { padding: 72, maxZoom: 1, topInset: 24 });
      if (animate) flyTo(target);
      else setCam(target);
    },
    [flyTo, setCam],
  );

  const focusItem = useCallback(
    (it: Item, animate = true) => {
      const el = viewportRef.current;
      if (!el) return;
      const target = fitCamera(it, el.clientWidth, el.clientHeight, { padding: 56, maxZoom: 1, topInset: 40 });
      if (animate) flyTo(target);
      else setCam(target);
    },
    [flyTo, setCam],
  );

  const resetZoom = useCallback(
    (animate = true) => {
      const el = viewportRef.current;
      if (!el) return;
      const target = zoomAt(camRef.current, 1, el.clientWidth / 2, el.clientHeight / 2);
      if (animate) flyTo(target);
      else setCam(target);
    },
    [flyTo, setCam],
  );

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
  const firstSave = useRef(true);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    onChangeRef.current?.({ version: 1, items });
    if (!editable || !persist) return;
    if (firstSave.current) {
      firstSave.current = false;
      return;
    }
    setSaveState("saving");
    const t = setTimeout(async () => {
      try {
        const res = await fetch("/api/layout", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ version: 1, items } satisfies CanvasDoc),
        });
        setSaveState(res.ok ? "saved" : "error");
      } catch {
        setSaveState("error");
      }
    }, 500);
    return () => clearTimeout(t);
  }, [items, editable, persist]);

  // ---- helpers -----------------------------------------------------------
  const local = (e: { clientX: number; clientY: number }) => {
    const r = vpRect.current;
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const viewportCenterWorld = () => {
    const el = viewportRef.current!;
    return toWorld(camRef.current, el.clientWidth / 2, el.clientHeight / 2);
  };

  const patchItem = useCallback(
    (id: string, patch: Partial<Item>) =>
      setItems((prev) => prev.map((it) => (it.id === id ? ({ ...it, ...patch } as Item) : it))),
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
    const ids = new Set(selectedRef.current);
    if (!ids.size) return;
    const copies = itemsRef.current.filter((i) => ids.has(i.id)).map((i) => ({ ...i, id: uid(), x: i.x + 40, y: i.y + 40 }));
    addItems(copies);
  }, [addItems]);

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

    if (activeId && id !== activeId) setActiveId(null);

    const panning = e.button === 1 || tool === "hand" || spaceDown;
    if (panning || !editable) {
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

    if (handleEl && editable) {
      const hid = handleEl.dataset.handleFor!;
      const orig = itemsRef.current.find((i) => i.id === hid);
      if (!orig) return;
      gesture.current = { kind: "resize", sx: e.clientX, sy: e.clientY, handle: handleEl.dataset.handle as Handle, orig, before: itemsRef.current };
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

    if (tool === "section") {
      gesture.current = { kind: "section", start: world };
      vp.setPointerCapture(e.pointerId);
      setDragging(true);
      return;
    }

    if (item && id) {
      // Double click: open a prototype for interaction, or edit text.
      const now = performance.now();
      const isDouble = lastClick.current.id === id && now - lastClick.current.t < 350;
      lastClick.current = { id, t: now };
      if (isDouble) {
        if (item.type === "text") {
          e.preventDefault();
          setSelected([id]);
          setEditingText(id);
          return;
        }
        if (item.type === "embed" && allowEmbeds) {
          setActiveId(id);
          return;
        }
        if (item.type === "video") toggles.current.get(id)?.();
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
      const moving = new Set(sel);
      for (const sid of sel) {
        const s = all.find((i) => i.id === sid);
        if (s?.type === "section") childrenOf(s, all).forEach((c) => moving.add(c.id));
      }
      const orig = new Map<string, { x: number; y: number }>();
      for (const it of all) if (moving.has(it.id)) orig.set(it.id, { x: it.x, y: it.y });
      gesture.current = { kind: "move", sx: e.clientX, sy: e.clientY, orig, before: all, moved: false, clickId: id };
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
      if (editable && e.pointerType === "mouse") {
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
        const dx = (e.clientX - g.sx) / z, dy = (e.clientY - g.sy) / z;
        if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < CLICK_SLOP) return;
        g.moved = true;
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
        if (keepRatio) {
          const ratio = o.w / o.h;
          if (Math.abs(dx) > Math.abs(dy)) h = w / ratio;
          else w = h * ratio;
          if (hd.includes("w")) x = o.x + o.w - w;
          if (hd.includes("n")) y = o.y + o.h - h;
        }
        if (w < MIN_SIZE) { if (hd.includes("w")) x -= MIN_SIZE - w; w = MIN_SIZE; }
        if (o.type !== "text" && h < MIN_SIZE) { if (hd.includes("n")) y -= MIN_SIZE - h; h = MIN_SIZE; }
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
      if (pointers.current.size < 2) gesture.current = null;
      return;
    }
    gesture.current = null;
    setDragging(false);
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
          if (it.type === "video") toggles.current.get(it.id)?.();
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
        if (activeId) setActiveId(null);
        else setSelected([]);
        setTool("select");
        return;
      }
      // Keyboard actions are instant: animating something pressed this often only adds lag.
      if (e.shiftKey && e.code === "Digit1") return fitAll(false);
      if (e.shiftKey && e.code === "Digit0") return resetZoom(false);
      if (mod && (e.key === "=" || e.key === "+" || e.key === "-")) {
        e.preventDefault();
        if (!el) return;
        const c = camRef.current;
        setCam(zoomAt(c, c.z * (e.key === "-" ? 1 / 1.5 : 1.5), el.clientWidth / 2, el.clientHeight / 2));
        return;
      }

      if (!editable) return;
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
        const ids = new Set(selectedRef.current);
        remember(itemsRef.current);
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
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [activeId, editable, fitAll, resetZoom, setCam, undo, redo, duplicateSelected, deleteSelected, remember, setItems]);

  // ---- paste a URL / drop a file (editing only) ---------------------------
  useEffect(() => {
    if (!editable) return;
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || t.tagName === "INPUT")) return;
      const text = e.clipboardData?.getData("text/plain")?.trim();
      if (text && /^(https?:\/\/|\/)\S+$/.test(text)) {
        e.preventDefault();
        addFromSource(text);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [editable, addFromSource]);

  const onDrop = async (e: React.DragEvent) => {
    if (!editable) return;
    e.preventDefault();
    const files = [...e.dataTransfer.files];
    const p = local(e);
    const world = toWorld(camRef.current, p.x, p.y);
    for (const [i, file] of files.entries()) {
      const src = await uploadFile(file);
      if (!src) continue;
      await addFromSource(src, { x: world.x + i * 40, y: world.y + i * 40 });
    }
  };

  // ---- callbacks for item views --------------------------------------------
  const onTextCommit = useCallback(
    (id: string, text: string) => {
      setEditingText(null);
      const it = itemsRef.current.find((i) => i.id === id);
      if (!it || it.type !== "text") return;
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

  const onMeasure = useCallback((id: string, h: number) => patchItem(id, { h }), [patchItem]);
  const registerToggle = useCallback((id: string, fn: (() => void) | null) => {
    if (fn) toggles.current.set(id, fn);
    else toggles.current.delete(id);
  }, []);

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
  const inspectorSnap = useRef<Item[] | null>(null);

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
    <div className={clsx("canvas", editable ? "is-editable" : "is-view", ready && "is-ready")}>
      <div
        ref={viewportRef}
        className={clsx("viewport", dragging && "is-dragging", (tool !== "select" || spaceDown) && "is-tool")}
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => setHovered(null)}
        onDragOver={(e) => editable && e.preventDefault()}
        onDrop={onDrop}
      >
        <div className="grid" ref={gridARef} />
        <div className="grid" ref={gridBRef} />
        <div
          ref={worldRef}
          className="world"
          style={{ ["--iz" as string]: 1 / cam.z }}
        >
          {ordered.map((it) => (
            <ItemView
              key={it.id}
              item={it}
              editable={editable}
              active={activeId === it.id}
              live={intersects(view, it) && it.w * cam.z >= LIVE_MIN_WIDTH}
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
          selected={editable ? selected : []}
          hovered={hovered}
          activeId={activeId}
          editable={editable}
          marquee={marquee}
          draft={draft}
        />
      </div>

      <header className="brand material">
        <span className="brand-name">Playground</span>
        {editable ? (
          <span className={`status status-${saveState}`}>
            {!persist ? "Editing · changes aren't saved" : saveState === "saving" ? "Saving…" : saveState === "error" ? "Couldn't save" : "Saved"}
          </span>
        ) : (
          <span className="brand-hint">Scroll to move · pinch to zoom · click to play</span>
        )}
      </header>

      {editable && (
        <Toolbar tool={tool} setTool={setTool} onAdd={(src) => addFromSource(src)} />
      )}

      {editable && single && !editingText && (
        <Inspector
          item={single}
          onBeginEdit={() => {
            if (inspectorSnap.current !== itemsRef.current) {
              remember(itemsRef.current);
              inspectorSnap.current = itemsRef.current;
            }
          }}
          onChange={(patch) => patchItem(single.id, patch)}
          onDelete={deleteSelected}
          onInteract={() => setActiveId(single.id)}
        />
      )}

      <ZoomChip zoomRef={zoomTextRef} onFit={() => fitAll()} onReset={() => resetZoom()} />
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
