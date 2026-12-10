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
| Move | Drag. Dragging a section moves everything inside it |
| Resize | Drag a corner or edge. Shift keeps proportions (images keep them by default) |
| Select many | Shift-click, or drag a box on empty canvas |
| Text | `T`, click, type. Double-click or Enter to edit again |
| Section | `S`, then drag out an area |
| Add a prototype or media | `+` in the toolbar, or paste a URL anywhere on the canvas |
| Add a video or image file | Drop it onto the canvas (saved into `public/media`) |
| Use a prototype | Double-click it. Click outside to go back |
| Pan / zoom | Scroll, or Space-drag / `H`. Pinch or Cmd-scroll to zoom |
| Fit all / 100% | Shift 1 / Shift 0 |
| Undo, redo, duplicate, delete | Cmd Z, Cmd Shift Z, Cmd D, Backspace |

Select an item to edit its title, tag, URL and poster in the panel on the right.

## Viewing

- Scroll to move, pinch or Cmd-scroll to zoom
- Click a prototype to fly to it and use it; click outside to leave
- Click a video to play or pause it
- Link to one item with `?focus=<item id>`, for example `/?focus=checkpoint`

## Notes

- Prototypes load in iframes. If one shows blank, its site may block embedding: allow it with a `Content-Security-Policy: frame-ancestors` header that includes this site's domain.
- Keep videos small (H.264 MP4 or WebM, around 1080p, a few MB). For large files, host them elsewhere (e.g. Vercel Blob) and paste the URL.
- `.claude/skills/` contains Emil Kowalski's design engineering skills (MIT), used to guide the motion and interaction polish.

## Structure

```
app/page.tsx               loads content/canvas.json
app/api/layout, api/upload local-only save and upload
components/canvas/
  Canvas.tsx               camera, gestures, selection, history, keyboard
  ItemViews.tsx            sections, prototypes, videos, images, text
  Overlay.tsx              labels, selection and handles (screen space)
  Chrome.tsx               toolbar, zoom chip, inspector
content/canvas.json        the layout
```

## Standalone preview

`npm run preview` builds `preview/dist/index.html`: the whole canvas as one self-contained page, with a Visitor/Editor switch. Edits there aren't saved, and prototypes show as link cards. It's for hosts that block iframes of other sites, such as a Claude artifact.
