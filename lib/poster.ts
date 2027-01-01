import { execFile } from "node:child_process";
import { access, mkdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  // macOS
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Arc.app/Contents/MacOS/Arc",
  // Linux
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  // Windows
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
].filter((p): p is string => Boolean(p));

export async function findChromeBinary(): Promise<string | null> {
  for (const bin of CHROME_CANDIDATES) {
    try {
      await access(bin);
      return bin;
    } catch {}
  }
  return null;
}

export function sanitizePosterSlug(id: string): string {
  return (
    id
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "poster"
  );
}

async function checkReachable(url: string): Promise<void> {
  let res = await fetch(url, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(10000) }).catch(() => null);
  if (!res || res.status === 405) {
    res = await fetch(url, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(10000) }).catch(() => null);
  }
  if (!res) throw new Error("URL could not be reached.");
  if (res.status >= 400) throw new Error(`URL returned HTTP ${res.status}.`);
}

export async function capturePosterImage({
  url,
  slug,
  width,
  height,
  outDir,
}: {
  url: string;
  slug: string;
  width: number;
  height: number;
  outDir: string;
}): Promise<string> {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http(s) URLs can be captured.");
  }

  await checkReachable(parsed.toString());

  const chrome = await findChromeBinary();
  if (!chrome) {
    throw new Error("Chrome/Chromium not found. Set CHROME_PATH to capture posters locally.");
  }

  const w = Math.min(2400, Math.max(320, Math.round(width)));
  const h = Math.min(2000, Math.max(240, Math.round(height)));
  const safe = sanitizePosterSlug(slug);
  await mkdir(outDir, { recursive: true });
  const filePath = path.join(outDir, `${safe}.webp`);
  await unlink(filePath).catch(() => {});

  await execFileAsync(
    chrome,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--enable-unsafe-swiftshader",
      "--hide-scrollbars",
      // Let scripts, fonts and WebGL settle before the picture is taken.
      "--virtual-time-budget=6000",
      "--force-device-scale-factor=2",
      `--window-size=${w},${h}`,
      `--screenshot=${filePath}`,
      parsed.toString(),
    ],
    { timeout: 45000 },
  );

  const info = await stat(filePath).catch(() => null);
  if (!info || info.size === 0) {
    throw new Error("Chrome exited without writing a screenshot.");
  }

  return `/media/posters/${safe}.webp`;
}
