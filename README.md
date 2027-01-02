# Artifact Canvas

An infinite canvas for prototypes, motion studies and visual work. Visitors can pan, zoom, play videos and use live prototypes. Editing only happens locally.

## Edit it online

Open `/edit` on the live site. Drafts save in that browser as you go, added files included. **Publish** makes one commit to this repository, and the site rebuilds itself. The first time, it asks for a GitHub key (fine-grained, this repository only, *Contents: read and write*), which stays in that browser. Anyone can open `/edit` and play with their own draft; only someone with a key can publish.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000. In dev the canvas is **editable** and every change saves to `content/canvas.json`. Commit that file and deploy: the live site itself is **view-only**.

## Editing

| Action | How |
|---|---|
| Move | Drag. Snaps to other frames; hold Cmd to turn that off. A section carries what's inside it |
| Scale | Drag a corner. Works on several pieces at once |
| Change shape | Drag an edge, or Shift-drag a corner |
| Copy while dragging | Hold Alt. Cmd C, X and V work too |
| Stacking order | `]` to the front, `[` to the back |
| Select many | Shift-click, or drag a box on empty canvas. Then align, tidy into a row, or wrap in a section |
| Text | `T`, click, type. Double-click or Enter to edit again |
| Label | `L`, click a spot, type. It pins to the frame under it and moves with it |
| Section | `S`, then drag out an area |
| Add a prototype or media | `+` in the toolbar to paste a link or upload, or paste a link or image anywhere |
| Add a video or image file | Drop it onto the canvas (saved into `public/media`) |
| Set a thumbnail | Click **Capture** in the panel (uses your local Chrome), or drop an image onto a prototype |
| See it as a visitor | Edit / View switch, top left |
| Open a frame | Double-click it. Click outside or Esc to go back |
| Pan / zoom | Scroll, or Space-drag / `H`. Pinch or Cmd-scroll to zoom |
| Fit all / selection / 100% | Shift 1 / Shift 2 / Shift 0 |
| Undo, redo, duplicate, delete | Cmd Z, Cmd Shift Z, Cmd D, Backspace |

Select an item to edit its title, tag, URL and thumbnail in the panel on the right. Tick "Picture only" for prototypes visitors can't open, such as anything behind a sign-in, and "Picture until opened" for ones that start on an empty screen.

## Viewing

- Scroll to move, pinch or Cmd-scroll to zoom
- Zoom far enough into a piece and it opens, ready to use. Zoom back out to let go
- Hover a frame for its name, kind and one-line description
- Click it to open it: it flies in, the live prototype takes over from the thumbnail at a true 100%, and the rest fades back. On a phone it takes the shape of the screen
- Left and right arrows step between frames, `F` is full screen, Esc or a click outside goes back to where you were
- Click the title (or Cmd K) to jump to any piece; `[` and `]` step through them
- Labels, if you add any, appear once you zoom in
- On a phone the pieces restack into a column you scroll; the canvas layout stays as it is
- Link to one item with `?focus=<item id>`, for example `/?focus=checkpoint`

## Design history

A piece with `versions` in `content/canvas.json` gets a timeline beside it when it's open. Slide over it to flip through the key steps; move away and the live piece is back. The up and down keys work too. Past versions are films, so only the live piece can be used.

Each version has a `step` (what was being designed, in a word or two), a `note`, a `date`, and a `video`: a short silent loop in `public/media/versions/<piece>`, with its first frame beside it under the same name as `.webp`.

## Notes

- On desktop every prototype runs live (up to the 8 nearest the middle of the screen). A cover picture hides the moment before it has drawn itself. On phones, with data saver on, or if the canvas notices it is stuttering, only the open one runs.
- Prototypes load in iframes. If one shows blank, its site may block embedding: allow it with a `Content-Security-Policy: frame-ancestors` header that includes this site's domain.
- Pinching or Cmd-scrolling inside an open prototype would zoom the browser. To zoom the canvas instead, the prototype passes it on: copy the small `canvas-zoom` script from the `<head>` of any of the current ones (Field's `index.html`, say) into the new one.
- Keep videos small (H.264 MP4 or WebM, around 1080p, a few MB). For large files, host them elsewhere (e.g. Vercel Blob) and paste the URL.
- `.claude/skills/` contains Emil Kowalski's design engineering skills (MIT), used to guide the motion and interaction polish.

## Structure

```
app/page.tsx               loads content/canvas.json
app/api/                   local-only save, upload and thumbnail capture
components/editor/         the /edit page: drafts and publishing to GitHub
components/canvas/
  Canvas.tsx               camera, gestures, selection, history, keyboard
  ItemViews.tsx            sections, prototypes, videos, images, text
  Overlay.tsx              names, pinned labels, selection and handles (screen space)
  Chrome.tsx               toolbar, open-frame bar, zoom chip, inspector
lib/poster.ts              thumbnail capture
content/canvas.json        the layout
```

## Standalone preview

`npm run preview` builds `preview/dist`: the whole canvas as one page plus its media, with a Visitor/Editor switch. Edits there aren't saved, and prototypes open as thumbnails. It's for hosts that block iframes of other sites, such as a Claude artifact.
