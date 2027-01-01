import { readFile } from "node:fs/promises";
import path from "node:path";
import type { CanvasDoc } from "@/components/canvas/types";

// Read the layout from disk rather than importing it, so saving it while
// editing locally doesn't trigger a hot reload that would reset the camera.
export async function loadDoc(): Promise<CanvasDoc> {
  const file = path.join(process.cwd(), "content", "canvas.json");
  return JSON.parse(await readFile(file, "utf8")) as CanvasDoc;
}
