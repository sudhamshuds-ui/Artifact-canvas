# Artifact Canvas

An infinite canvas for prototypes, motion studies and visual work. Visitors can pan, zoom, play videos and use live prototypes. Editing only happens locally.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000. In dev the canvas is **editable** and every change saves to `content/canvas.json`. Commit that file and deploy: the live site is always **view-only**.

## Editing

| Action | How |
|---|---|
| Move & snap | Drag (snaps to sibling edges & centers; hold `Alt` to bypass). Dragging or nudging a section moves everything inside it |
| Resize | Drag a corner or edge, or edit `W`/`H` and frame presets in the Inspector. `Shift` keeps proportions (images keep them by default) |
| Rename inline | Double-click any frame or section label |
| Select many | `Shift`-click, or drag a box on empty canvas (unlocks Align, Tidy row, and Wrap section) |
| Text | `T`, click, type. Double-click or `Enter` to edit again |
| Section | `S`, then drag out an area |
| Add a prototype or media | `+` in the toolbar, paste a URL anywhere, or drop WebM/MP4/GIF/images onto the canvas |
| Capture crisp posters | Click **Capture** in a prototype's Inspector, or run `npm run posters` (`--all` to refresh existing ones) |
| Use a prototype | Double-click it, or click **Interact** in the Inspector. Click **Done** in the top bar (or outside) to exit |
| Preview visitor mode | Toggle **Edit / View** in the top-left pill |
| Pan / zoom | Scroll, or `Space`-drag / `H`. Pinch or `Cmd`-scroll to zoom |
| Fit all / selection / 100% | `Shift 1` / `Shift 2` / `Shift 0` |
| Undo, redo, duplicate, delete | `Cmd Z`, `Cmd Shift Z`, `Cmd D`, `Backspace` |

Select an item to edit its size, presets, title, tag, URL, poster, and shareable link in the panel on the right.

## Viewing

- Scroll to move, pinch or `Cmd`-scroll (or the zoom chip) to zoom
- Use the bottom jump dock (`[`, `]`, or `Cmd K`) to jump across sections and step through works
- Click a prototype to fly to it and interact; click **Done** or outside to exit, or **↗** to open the live website
- Click a video to play or pause it
- Link directly to any item with `?focus=<item id>`, for example `/?focus=checkpoint`

## Notes

- Prototypes load in iframes once large enough on screen and show crisp captured posters when zoomed out. If a site blocks embedding, allow it with a `Content-Security-Policy: frame-ancestors` header that includes this site's domain.
- Keep videos small (H.264 MP4 or WebM, around 1080p, a few MB). For large files, host them elsewhere (e.g. Vercel Blob) and paste the URL.
- `.claude/skills/` contains Emil Kowalski's design engineering skills (MIT), used to guide the motion and interaction polish.

## Structure

```
app/page.tsx               loads content/canvas.json
app/api/layout, upload,    local-only save, media upload, and 2x poster capture
        poster
components/canvas/
  Canvas.tsx               camera, gestures, snapping, selection, history, keyboard
  ItemViews.tsx            sections, prototypes, videos, images, text
  Overlay.tsx              labels, inline rename, guides, selection, hints, video controls (screen space)
  Chrome.tsx               toolbar, visitor jump dock, zoom chip/menu, inspector, multi-select
lib/poster.ts              cross-platform headless Chrome poster capture helper
scripts/capture-posters.mjs batch CLI poster capture (`npm run posters`)
content/canvas.json        the layout
```

## Standalone preview

`npm run preview` builds `preview/dist/index.html`: the whole canvas as one self-contained page, with a Visitor/Editor switch. Edits there aren't saved, and prototypes show as link cards. It's for hosts that block iframes of other sites, such as a Claude artifact.
