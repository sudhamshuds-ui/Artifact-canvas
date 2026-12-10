import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { CanvasDoc } from "@/components/canvas/types";

// Saves the canvas layout to content/canvas.json. Local development only.
export async function POST(req: Request) {
  if (process.env.NODE_ENV !== "development") {
    return Response.json({ error: "Editing is only available locally." }, { status: 403 });
  }
  const doc = (await req.json()) as CanvasDoc;
  if (doc?.version !== 1 || !Array.isArray(doc.items)) {
    return Response.json({ error: "Invalid layout." }, { status: 400 });
  }
  const file = path.join(process.cwd(), "content", "canvas.json");
  await writeFile(file, JSON.stringify(doc, null, 2) + "\n");
  return Response.json({ ok: true });
}
