#!/usr/bin/env node
// Captures crisp 2x poster PNGs for embed items in content/canvas.json using local Chrome.
// Usage:
//   npm run posters          (captures embeds missing a poster)
//   npm run posters -- --all (re-captures every embed)
import { execFile } from "node:child_process";
import { access, mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Arc.app/Contents/MacOS/Arc",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

async function findChrome() {
  for (const bin of CHROME_CANDIDATES) {
    try {
      await access(bin);
      return bin;
    } catch {}
  }
  return null;
}

async function checkReachable(url) {
  let res = await fetch(url, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(10000) }).catch(() => null);
  if (!res || res.status === 405) {
    res = await fetch(url, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(10000) }).catch(() => null);
  }
  if (!res) throw new Error("unreachable");
  if (res.status >= 400) throw new Error(`HTTP ${res.status}`);
}

const slug = (id) =>
  id
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "poster";

const forceAll = process.argv.includes("--all") || process.argv.includes("--force");
const docPath = path.join(process.cwd(), "content", "canvas.json");
const outDir = path.join(process.cwd(), "public", "media", "posters");

const chrome = await findChrome();
if (!chrome) {
  console.error("Chrome/Chromium not found. Set CHROME_PATH and re-run.");
  process.exit(1);
}

const doc = JSON.parse(await readFile(docPath, "utf8"));
await mkdir(outDir, { recursive: true });

let captured = 0;
for (const item of doc.items) {
  if (item.type !== "embed" || !item.url || item.still) continue; // private ones keep their own
  if (item.poster && !forceAll) {
    console.log(`skip  ${item.id} (already has poster)`);
    continue;
  }
  const safe = slug(item.id);
  const outFile = path.join(outDir, `${safe}.png`);
  const k = Math.min(1, 1320 / (item.w || 1280)); // big frames still show a normal page size
  const w = Math.min(2400, Math.max(320, Math.round((item.w || 1280) * k)));
  const h = Math.min(2000, Math.max(240, Math.round((item.h || 800) * k)));
  process.stdout.write(`capture ${item.id} (${w}x${h}) -> ${item.url} ... `);
  try {
    await checkReachable(item.url);
    await unlink(outFile).catch(() => {});
    await execFileAsync(
      chrome,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--enable-unsafe-swiftshader",
        "--hide-scrollbars",
        "--force-device-scale-factor=2",
        `--window-size=${w},${h}`,
        `--screenshot=${outFile}`,
        item.url,
      ],
      { timeout: 45000 },
    );
    const info = await stat(outFile).catch(() => null);
    if (!info || info.size === 0) throw new Error("empty output");
    item.poster = `/media/posters/${safe}.png`;
    captured += 1;
    console.log(`ok (${Math.round(info.size / 1024)} KB)`);
  } catch (err) {
    console.log(`skipped (${err instanceof Error ? err.message : "error"})`);
  }
}

if (captured > 0) {
  await writeFile(docPath, JSON.stringify(doc, null, 2) + "\n");
  console.log(`Updated content/canvas.json (${captured} posters captured).`);
} else {
  console.log("No posters updated.");
}
