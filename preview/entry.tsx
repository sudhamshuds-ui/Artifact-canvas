// Standalone preview build of the canvas, for hosts that can't run the Next.js app
// (for example a Claude artifact). Editing works but nothing is saved, and
// prototypes show as thumbnails because the host blocks iframes of other sites.
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import Canvas from "../components/canvas/Canvas";
import type { CanvasDoc } from "../components/canvas/types";
import source from "../content/canvas.json";

// Media sits next to the page here, so drop the leading slash.
const doc = JSON.parse(JSON.stringify(source).replaceAll('"/media/', '"media/')) as CanvasDoc;

function Preview() {
  const latest = useRef(doc);
  const [mode, setMode] = useState<"edit" | "view">("view");
  const [snapshot, setSnapshot] = useState<CanvasDoc>(doc);

  const switchTo = (m: "edit" | "view") => {
    if (m === mode) return;
    setSnapshot(latest.current);
    setMode(m);
  };

  return (
    <>
      <Canvas
        key={mode}
        initial={snapshot}
        editable={mode === "edit"}
        persist={false}
        allowEmbeds={false}
        onChange={(d) => (latest.current = d)}
        uploadFile={async (f) => URL.createObjectURL(f)}
      />
      <div className="mode-switch material" role="group" aria-label="Preview mode">
        <button type="button" className={mode === "view" ? "is-on" : undefined} onClick={() => switchTo("view")}>
          Visitor
        </button>
        <button type="button" className={mode === "edit" ? "is-on" : undefined} onClick={() => switchTo("edit")}>
          Editor
        </button>
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Preview />);
