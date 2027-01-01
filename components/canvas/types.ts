export type Base = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

/** A labelled area that groups the items placed inside it. */
export type SectionItem = Base & { type: "section"; title: string };

/** An earlier version worth showing: one key design step. */
export type Version = {
  /** What was being designed, in a word: Material, Motion, Light. */
  step: string;
  /** What changed, in a few words. */
  note?: string;
  /** YYYY-MM-DD */
  date?: string;
  /** Shown while sliding. */
  image: string;
  /** The version itself, shown once you press on the step. */
  url?: string;
  /** A button in it to press first, so it doesn't open on an empty screen. */
  press?: string;
};

/** A live website or prototype, shown in an iframe. */
export type EmbedItem = Base & {
  type: "embed";
  title: string;
  url: string;
  tag?: string;
  /** One short line, shown on hover. Leave it out when the name says enough. */
  description?: string;
  /** Cover shown for the moment before the live page has drawn itself. */
  poster?: string;
  /** Show only the thumbnail, for prototypes visitors can't open (behind a sign-in, say). */
  still?: boolean;
  /** Keep the cover on until it's opened, for prototypes that start on an empty screen. */
  cover?: boolean;
  /** Key design steps, newest first. The live page is the "Now" above them. */
  versions?: Version[];
};

export type VideoItem = Base & {
  type: "video";
  title: string;
  src: string;
  tag?: string;
  /** One short line, shown on hover. Leave it out when the name says enough. */
  description?: string;
  poster?: string;
};

export type ImageItem = Base & {
  type: "image";
  title: string;
  src: string;
  tag?: string;
  /** One short line, shown on hover. Leave it out when the name says enough. */
  description?: string;
};

export type TextSize = "sm" | "md" | "lg" | "xl";

export type TextItem = Base & {
  type: "text";
  text: string;
  size: TextSize;
  muted?: boolean;
};

/** A pinned annotation. Its dot marks a point; it has no size of its own. */
export type LabelItem = Base & {
  type: "label";
  text: string;
  /** The frame it's pinned to. It moves with that frame. */
  on?: string;
};

export type Item = SectionItem | EmbedItem | VideoItem | ImageItem | TextItem | LabelItem;
export type ItemType = Item["type"];

export type CanvasDoc = { version: 1; items: Item[] };

/** screen = world * z + (x, y) */
export type Camera = { x: number; y: number; z: number };

export type Rect = { x: number; y: number; w: number; h: number };

export type Tool = "select" | "hand" | "text" | "label" | "section";

export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const isMedia = (item: Item): item is EmbedItem | VideoItem | ImageItem =>
  item.type === "embed" || item.type === "video" || item.type === "image";
