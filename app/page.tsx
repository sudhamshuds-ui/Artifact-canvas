import { readFile } from "node:fs/promises";
import path from "node:path";
import { preconnect, preload } from "react-dom";
import Canvas from "@/components/canvas/Canvas";
import type { CanvasDoc } from "@/components/canvas/types";

// Read the layout from disk rather than importing it, so saving it while
// editing doesn't trigger a hot reload that would reset the camera.
async function loadDoc(): Promise<CanvasDoc> {
  const file = path.join(process.cwd(), "content", "canvas.json");
  return JSON.parse(await readFile(file, "utf8")) as CanvasDoc;
}

export default async function Page() {
  const doc = await loadDoc();
  // Covers arrive with the page, and the prototypes' hosts are already connected to.
  for (const it of doc.items) {
    if (it.type !== "embed") continue;
    if (it.poster) preload(it.poster, { as: "image", fetchPriority: "high" });
    if (!it.still && URL.canParse(it.url)) preconnect(new URL(it.url).origin);
  }
  // Editing is only switched on while running locally (`npm run dev`).
  // The deployed site is always view-only.
  const editable = process.env.NODE_ENV === "development";
  return <Canvas initial={doc} editable={editable} />;
}
