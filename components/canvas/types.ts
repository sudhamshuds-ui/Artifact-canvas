export type Base = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

/** A labelled area that groups the items placed inside it. */
export type SectionItem = Base & { type: "section"; title: string };

/** A live website or prototype, shown in an iframe. */
export type EmbedItem = Base & {
  type: "embed";
  title: string;
  url: string;
  tag?: string;
  /** Optional still shown while the live page loads. */
  poster?: string;
};

export type VideoItem = Base & {
  type: "video";
  title: string;
  src: string;
  tag?: string;
  poster?: string;
};

export type ImageItem = Base & {
  type: "image";
  title: string;
  src: string;
  tag?: string;
};

export type TextSize = "sm" | "md" | "lg" | "xl";

export type TextItem = Base & {
  type: "text";
  text: string;
  size: TextSize;
  muted?: boolean;
};

export type Item = SectionItem | EmbedItem | VideoItem | ImageItem | TextItem;
export type ItemType = Item["type"];

export type CanvasDoc = { version: 1; items: Item[] };

/** screen = world * z + (x, y) */
export type Camera = { x: number; y: number; z: number };

export type Rect = { x: number; y: number; w: number; h: number };

export type Tool = "select" | "hand" | "text" | "section";

export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const isMedia = (item: Item): item is EmbedItem | VideoItem | ImageItem =>
  item.type === "embed" || item.type === "video" || item.type === "image";
