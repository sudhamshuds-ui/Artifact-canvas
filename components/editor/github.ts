// Publishing talks to GitHub straight from the browser, with a key only the owner has.
// One publish is one commit, so the site rebuilds once and every version stays in git.

export const REPO = "sudhamshuds-ui/Artifact-canvas";
const DOC_PATH = "content/canvas.json";
const API = `https://api.github.com/repos/${REPO}`;

/** GitHub's form for a key that can only touch this repository's files. */
export const NEW_KEY_URL =
  "https://github.com/settings/personal-access-tokens/new?" +
  new URLSearchParams({ name: "Artifacts editor", description: "Publish from the canvas editor", expires_in: "366", contents: "write" });

export class PublishError extends Error {
  constructor(
    message: string,
    readonly kind: "key" | "changed" | "other" = "other",
  ) {
    super(message);
  }
}

async function call<T>(key: string, path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API + path, {
      ...init,
      cache: "no-store",
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${key}` },
    });
  } catch {
    throw new PublishError("Couldn't reach GitHub. Check your connection and try again.");
  }
  if (res.status === 401) throw new PublishError("GitHub didn't accept this key. It may have expired.", "key");
  if (res.status === 403 || res.status === 404) throw new PublishError("This key can't change the site's repository. Give it Contents: Read and write.", "key");
  if (res.status === 422 || res.status === 409) throw new PublishError("The site changed while publishing. Try again.");
  if (!res.ok) throw new PublishError(`GitHub returned an error (${res.status}). Try again in a minute.`);
  return (await res.json()) as T;
}

const fromBase64 = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve((r.result as string).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/** One item per line, so each change reads clearly in the history. */
export const serialize = (doc: { items: unknown[] }) =>
  `{\n  "version": 1,\n  "items": [\n${doc.items.map((i) => "    " + JSON.stringify(i)).join(",\n")}\n  ]\n}\n`;

/** Same content, whatever the formatting. */
const same = (a: string, b: string) => {
  try {
    return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  } catch {
    return false;
  }
};

export async function checkKey(key: string) {
  const repo = await call<{ permissions?: { push?: boolean } }>(key, "");
  if (!repo.permissions?.push) throw new PublishError("This key can read the repository but not change it. Give it Contents: Read and write.", "key");
}

export async function publish({
  key,
  doc,
  base,
  media,
  force,
}: {
  key: string;
  doc: { items: unknown[] };
  /** What the site looked like when this draft was started. */
  base: string;
  media: { path: string; blob: Blob }[];
  /** Publish even if the site has changed since. */
  force?: boolean;
}): Promise<{ sha: string; text: string }> {
  const { default_branch: branch } = await call<{ default_branch: string }>(key, "");
  const ref = `heads/${branch}`;
  const head = (await call<{ object: { sha: string } }>(key, `/git/ref/${ref}`)).object.sha;
  const live = fromBase64((await call<{ content: string }>(key, `/contents/${DOC_PATH}?ref=${head}`)).content);
  if (!force && !same(live, base)) throw new PublishError("The site was changed somewhere else since you started this draft.", "changed");

  const post = <T,>(path: string, body: unknown, method = "POST") => call<T>(key, path, { method, body: JSON.stringify(body) });
  const tree: { path: string; mode: "100644"; type: "blob"; sha?: string; content?: string }[] = [];
  for (const m of media) {
    const { sha } = await post<{ sha: string }>("/git/blobs", { content: await toBase64(m.blob), encoding: "base64" });
    tree.push({ path: `public${m.path}`, mode: "100644", type: "blob", sha });
  }
  const text = serialize(doc);
  tree.push({ path: DOC_PATH, mode: "100644", type: "blob", content: text });

  const parent = await call<{ tree: { sha: string } }>(key, `/git/commits/${head}`);
  const made = await post<{ sha: string }>("/git/trees", { base_tree: parent.tree.sha, tree });
  const commit = await post<{ sha: string }>("/git/commits", { message: "Update canvas from the editor", tree: made.sha, parents: [head] });
  await post(`/git/refs/${ref}`, { sha: commit.sha, force: false }, "PATCH");
  return { sha: commit.sha, text };
}

/** Resolves once the new version is up. Reads public build status, so it needs no key. */
export async function waitUntilLive(sha: string, signal: AbortSignal): Promise<"live" | "failed" | "unknown"> {
  for (let i = 0; i < 20 && !signal.aborted; i++) {
    await new Promise((r) => setTimeout(r, 8000));
    try {
      const res = await fetch(`${API}/commits/${sha}/status`, { signal });
      if (!res.ok) continue;
      const { state, total_count } = (await res.json()) as { state: string; total_count: number };
      if (state === "success") return "live";
      if (total_count && (state === "failure" || state === "error")) return "failed";
    } catch {}
  }
  return "unknown";
}
