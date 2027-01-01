import { preconnect, preload } from "react-dom";
import Canvas from "@/components/canvas/Canvas";
import { loadDoc } from "@/lib/doc";

export default async function Page() {
  const doc = await loadDoc();
  // Covers arrive with the page, and the prototypes' hosts are already connected to.
  for (const it of doc.items) {
    if (it.type !== "embed") continue;
    if (it.poster) preload(it.poster, { as: "image", fetchPriority: "high" });
    if (!it.still && URL.canParse(it.url)) preconnect(new URL(it.url).origin);
  }
  // Editing is only switched on while running locally (`npm run dev`).
  // On the deployed site this page is view-only; the editor lives at /edit.
  const editable = process.env.NODE_ENV === "development";
  return <Canvas initial={doc} editable={editable} />;
}
