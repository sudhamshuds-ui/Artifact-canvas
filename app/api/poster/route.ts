import path from "node:path";
import { capturePosterImage } from "@/lib/poster";

// Captures a crisp 2x poster PNG of a prototype URL into public/media/posters.
// Local development only.
export async function POST(req: Request) {
  if (process.env.NODE_ENV !== "development") {
    return Response.json({ error: "Poster capture is only available locally." }, { status: 403 });
  }

  let body: { id?: string; url?: string; w?: number; h?: number };
  try {
    body = (await req.json()) as { id?: string; url?: string; w?: number; h?: number };
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  if (!body.url || !body.id) {
    return Response.json({ error: "Missing url or id." }, { status: 400 });
  }

  try {
    const outDir = path.join(process.cwd(), "public", "media", "posters");
    const poster = await capturePosterImage({
      url: body.url,
      slug: body.id,
      width: Number(body.w) || 1280,
      height: Number(body.h) || 800,
      outDir,
    });
    return Response.json({ poster });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to capture poster.";
    return Response.json({ error: message }, { status: 500 });
  }
}
