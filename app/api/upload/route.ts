import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const ALLOWED = /\.(mp4|webm|mov|m4v|png|jpe?g|gif|webp|avif|svg)$/i;

// Saves a dropped file into public/media. Local development only.
export async function POST(req: Request) {
  if (process.env.NODE_ENV !== "development") {
    return Response.json({ error: "Uploads are only available locally." }, { status: 403 });
  }
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !ALLOWED.test(file.name)) {
    return Response.json({ error: "Unsupported file." }, { status: 400 });
  }
  const ext = path.extname(file.name).toLowerCase();
  const stem = path
    .basename(file.name, path.extname(file.name))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "file";
  const name = `${stem}-${Date.now().toString(36)}${ext}`;
  const dir = path.join(process.cwd(), "public", "media");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, name), Buffer.from(await file.arrayBuffer()));
  return Response.json({ src: `/media/${name}` });
}
