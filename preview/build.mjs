// Builds preview/dist/index.html: one self-contained page (inline JS and CSS).
import { build } from "esbuild";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

const js = await build({
  entryPoints: ["preview/entry.tsx"],
  bundle: true,
  minify: true,
  format: "iife",
  jsx: "automatic",
  write: false,
  define: { "process.env.NODE_ENV": '"production"' },
});
const css = await readFile("app/globals.css", "utf8");
const extra = `
:root { --font-geist-sans: "Geist"; --font-geist-mono: "Geist Mono"; }
.mode-switch { position: fixed; top: 16px; right: 16px; display: flex; gap: 2px; padding: 4px; border-radius: 12px;
  z-index: 10; }
.mode-switch button { height: 28px; padding: 0 12px; border: 0; border-radius: 8px; background: transparent; color: var(--ink-2);
  font-size: 12.5px; font-weight: 500; cursor: pointer; transition: background-color 150ms ease, color 150ms ease, transform 160ms var(--ease-out); }
@media (hover: hover) and (pointer: fine) { .mode-switch button:hover { color: var(--ink); } }
.mode-switch button:active { transform: scale(.97); }
.mode-switch button.is-on { background: var(--ink); color: #fff; }
.is-editable .inspector { top: 64px; }
`;
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<title>Playground canvas</title>
<meta name="claude:search" content="An infinite canvas for showing design prototypes, motion and visual work, like a Figma board. Visitors pan and zoom around sections of framed projects; the editor view lets you move and resize frames, add text and sections, and drop in videos or images. Plain grey canvas with real project captures and minimal floating controls.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400..600&family=Geist+Mono:wght@400;500&display=swap">
<style>${css}${extra}</style>
</head>
<body>
<div id="root"></div>
<script>${js.outputFiles[0].text.replace(/<\/script/gi, "<\\/script")}</script>
</body>
</html>
`;
await mkdir("preview/dist", { recursive: true });
await cp("public/media", "preview/dist/media", { recursive: true, filter: (f) => !f.endsWith(".gitkeep") });
await writeFile("preview/dist/index.html", html);
console.log(`preview/dist/index.html ${(html.length / 1024).toFixed(0)} KB`);
