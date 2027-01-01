"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { mediaUrl } from "./media";
import type { Version } from "./types";

/** Small ticks between two key steps. */
const BETWEEN = 9;
/** Distance between ticks, px. */
const PITCH = 7;

const day = (date?: string) =>
  date ? new Date(`${date}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long" }) : null;

/**
 * The design history of an open piece, as a rail of ticks. Slide over it to flip through the
 * key steps; press to stay on one. Step 0 is the live piece, older ones follow below.
 *
 * Ticks swell under the pointer. That's written straight to their style, so sliding never
 * re-renders anything but the step that changed.
 */
export function Timeline({
  title,
  versions,
  step,
  onPreview,
  onKeep,
}: {
  title: string;
  versions: Version[];
  step: number;
  /** Sliding over a step. Null when the pointer leaves. */
  onPreview: (step: number | null) => void;
  onKeep: (step: number) => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const pressed = useRef(false);
  const top = useRef(0);
  const count = versions.length * (BETWEEN + 1) + 1;

  const swell = useCallback((at: number | null) => {
    const ticks = rail.current?.querySelectorAll<HTMLElement>(".tick");
    ticks?.forEach((t, i) => {
      // at is measured in ticks; the swell fades out about 40px either side.
      const f = at == null ? 0 : Math.exp(-(((i - at) / 4) ** 2));
      t.style.transform = f > 0.01 ? `scaleX(${1 + f * (!t.dataset.key ? 3.2 : Math.abs(i - at!) <= (BETWEEN + 1) / 2 ? 0.4 : 0.9)})` : "";
    });
  }, []);

  const read = (e: React.PointerEvent) => {
    const at = Math.min(count - 1, Math.max(0, (e.clientY - top.current) / PITCH));
    swell(at);
    return Math.round(at / (BETWEEN + 1));
  };
  const measure = () => {
    const first = rail.current?.querySelector(".tick")?.getBoundingClientRect();
    if (first) top.current = first.top + first.height / 2;
  };

  useLayoutEffect(() => {
    if (!over) swell(null);
  }, [over, swell]);

  const names = [{ step: "Live", note: undefined as string | undefined, date: undefined as string | undefined }, ...versions];

  return (
    <div
      ref={rail}
      className={`timeline${over ? " is-over" : ""}${step > 0 ? " is-past" : ""}`}
      role="slider"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={`Design history of ${title}`}
      aria-valuemin={0}
      aria-valuemax={versions.length}
      aria-valuenow={step}
      aria-valuetext={[names[step].step, names[step].note, day(names[step].date)].filter(Boolean).join(", ")}
      style={{ height: (count - 1) * PITCH }}
      onPointerEnter={(e) => {
        measure();
        setOver(true);
        if (e.pointerType === "mouse") onPreview(read(e));
      }}
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse" && !pressed.current) return;
        const s = read(e);
        if (s !== step) onPreview(s);
      }}
      onPointerDown={(e) => {
        e.stopPropagation(); // the canvas would read this as a pan
        if (e.button !== 0) return;
        pressed.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        measure();
        setOver(true);
        onPreview(read(e));
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        if (!pressed.current) return;
        pressed.current = false;
        onKeep(read(e));
        if (e.pointerType !== "mouse") setOver(false);
      }}
      onPointerCancel={() => {
        pressed.current = false;
        setOver(false);
        onPreview(null);
      }}
      onPointerLeave={() => {
        if (pressed.current) return;
        setOver(false);
        onPreview(null);
      }}
    >
      {Array.from({ length: count }, (_, i) => {
        const key = i % (BETWEEN + 1) === 0;
        return (
          <span
            key={i}
            className={`tick${key && i / (BETWEEN + 1) === step ? " is-here" : ""}`}
            data-key={key || undefined}
            style={{ top: i * PITCH }}
          />
        );
      })}
      {names.map((v, i) => (
        <div key={v.step} className={`timeline-step${i === step ? " is-here" : ""}`} style={{ top: i * (BETWEEN + 1) * PITCH }}>
          <span>{v.step}</span>
          {v.note && <small>{v.note}</small>}
        </div>
      ))}
    </div>
  );
}

export const versionDay = day;

/**
 * Get a history ready before it's needed: the pictures first, then the files the versions
 * run on, one at a time so nothing else has to wait.
 */
const warmed = new Set<string>();
export function warmPictures(versions: Version[]) {
  for (const v of versions) {
    if (warmed.has(v.image)) continue;
    warmed.add(v.image);
    const img = new Image();
    img.src = mediaUrl(v.image);
    img.decode().catch(() => {});
  }
}
export async function warmBuilds(versions: Version[]) {
  for (const { url } of versions) {
    if (!url?.startsWith("/") || warmed.has(url)) continue;
    warmed.add(url);
    try {
      const html = await (await fetch(url, { priority: "low" })).text();
      for (const [, file] of html.matchAll(/(?:src|href)="(\/versions\/[^"]+\.(?:js|css|glb))"/g)) {
        if (warmed.has(file)) continue;
        warmed.add(file);
        await (await fetch(file, { priority: "low" })).arrayBuffer();
      }
    } catch {} // only a head start; the version loads by itself when opened
  }
}
