"use client";

import { Popover } from "@base-ui/react/popover";
import { useCallback, useEffect, useRef, useState } from "react";
import Canvas from "@/components/canvas/Canvas";
import { setLocalMedia } from "@/components/canvas/media";
import type { CanvasDoc } from "@/components/canvas/types";
import { rebase } from "./merge";
import { allMedia, dropMedia, loadDraft, loadKey, putMedia, saveDraft, saveKey } from "./draft";
import { checkKey, NEW_KEY_URL, publish, PublishError, REPO, serialize, waitUntilLive } from "./github";

const MAX_BYTES = 45 * 1024 * 1024;
const ALLOWED = /\.(mp4|webm|mov|m4v|png|jpe?g|gif|webp|avif|svg)$/i;

type State =
  | { at: "idle" }
  | { at: "publishing" }
  | { at: "building" }
  | { at: "live" }
  | { at: "error"; message: string; changed?: boolean };

/** The canvas, editable anywhere. Drafts stay in this browser until they're published. */
export default function Editor({ published }: { published: CanvasDoc }) {
  const [start, setStart] = useState<{ doc: CanvasDoc; n: number } | null>(null);
  const base = useRef(serialize(published));
  const latest = useRef(published);
  const [dirty, setDirty] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [state, setState] = useState<State>({ at: "idle" });
  const [open, setOpen] = useState(false);
  const [hasKey, setHasKey] = useState(false);
  const keyInput = useRef<HTMLInputElement>(null);
  const watching = useRef<AbortController | null>(null);

  // Pick up where this browser left off.
  useEffect(() => {
    (async () => {
      for (const m of await allMedia().catch(() => [])) setLocalMedia(m.path, URL.createObjectURL(m.blob));
      const draft = loadDraft();
      if (draft && serialize(draft.doc) !== draft.base) {
        latest.current = draft.base === base.current ? draft.doc : rebase(draft.doc, JSON.parse(draft.base) as CanvasDoc, published);
        setDirty(serialize(latest.current) !== base.current);
      }
      setHasKey(!!loadKey());
      setStart({ doc: latest.current, n: 0 });
    })();
    return () => watching.current?.abort();
  }, [published]);

  const onChange = useCallback((doc: CanvasDoc) => {
    latest.current = doc;
    setDirty(serialize(doc) !== base.current);
    setUnsaved(!saveDraft({ doc, base: base.current }));
    setState((s) => (s.at === "live" || s.at === "error" ? { at: "idle" } : s));
  }, []);

  const uploadFile = useCallback(async (file: File) => {
    if (!ALLOWED.test(file.name) || file.size > MAX_BYTES) return null;
    const dot = file.name.lastIndexOf(".");
    const stem = file.name.slice(0, dot).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "file";
    const path = `/media/${stem}-${Date.now().toString(36)}${file.name.slice(dot).toLowerCase()}`;
    await putMedia(path, file);
    setLocalMedia(path, URL.createObjectURL(file));
    return path;
  }, []);

  const go = async () => {
    const key = loadKey();
    if (!key) return setOpen(true);
    setState({ at: "publishing" });
    try {
      const doc = latest.current;
      const text = JSON.stringify(doc);
      const stored = await allMedia();
      const media = stored.filter((m) => text.includes(m.path));
      const done = await publish({ key, doc, base: base.current, media });
      base.current = done.text;
      saveDraft({ doc: latest.current, base: done.text });
      setDirty(serialize(latest.current) !== done.text);
      setOpen(false);
      setState({ at: "building" });
      watching.current?.abort();
      watching.current = new AbortController();
      const result = await waitUntilLive(done.sha, watching.current.signal);
      if (watching.current.signal.aborted) return;
      if (result === "failed") return setState({ at: "error", message: "Saved, but the site couldn't rebuild. The old version is still up." });
      if (result === "live") for (const m of media) await dropMedia(m.path).catch(() => {});
      setState({ at: "live" });
    } catch (e) {
      const err = e instanceof PublishError ? e : new PublishError("Something went wrong while publishing. Your draft is safe.");
      if (err.kind === "key") {
        saveKey(null);
        setHasKey(false);
      }
      setState({ at: "error", message: err.message, changed: err.kind === "changed" });
      setOpen(true);
    }
  };

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = keyInput.current?.value.trim();
    if (!key) return;
    setState({ at: "publishing" });
    try {
      await checkKey(key);
      saveKey(key);
      setHasKey(true);
      setState({ at: "idle" });
      if (dirty) await go();
      else setOpen(false);
    } catch (err) {
      setState({ at: "error", message: err instanceof PublishError ? err.message : "Couldn't check this key." });
    }
  };

  const discard = () => {
    saveDraft(null);
    base.current = serialize(published);
    latest.current = published;
    setDirty(false);
    setOpen(false);
    setState({ at: "idle" });
    setStart((s) => ({ doc: published, n: (s?.n ?? 0) + 1 }));
  };

  if (!start) return null;
  const busy = state.at === "publishing";
  const note =
    unsaved ? "Draft couldn't be saved in this browser"
    : state.at === "publishing" ? "Publishing"
    : state.at === "building" ? "Published, live in about a minute"
    : state.at === "live" ? "Live"
    : dirty ? "Draft saved here"
    : "Up to date";

  return (
    <Canvas
      key={start.n}
      initial={start.doc}
      editable
      persist={false}
      onChange={onChange}
      uploadFile={uploadFile}
      header={
        <>
          <span className="status" role="status">{note}</span>
          <Popover.Root open={open} onOpenChange={setOpen}>
            <div className="publish">
              <button type="button" disabled={busy || (hasKey && !dirty)} onClick={() => (hasKey ? go() : setOpen(true))}>
                {hasKey ? "Publish" : "Connect to publish"}
              </button>
              {hasKey && (
                <Popover.Trigger className="publish-more" aria-label="Publishing options">
                  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
                    <path d="m4.5 6.5 3.5 3.5 3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </Popover.Trigger>
              )}
            </div>
            <Popover.Portal>
              <Popover.Positioner side="bottom" align="start" sideOffset={8} anchor={() => document.querySelector(".publish")}>
                <Popover.Popup className="popover publish-popover material" initialFocus={keyInput}>
                  {state.at === "error" && <p className="publish-error" role="alert">{state.message}</p>}
                  {!hasKey ? (
                    <form onSubmit={connect}>
                      <p>
                        Publishing saves to your GitHub repository. <a href={NEW_KEY_URL} target="_blank" rel="noreferrer">Create a key on GitHub</a>, choose
                        “Only select repositories” and pick <strong>{REPO.split("/")[1]}</strong>, then paste it here. You do this once.
                      </p>
                      <input ref={keyInput} type="password" placeholder="github_pat_…" autoComplete="off" spellCheck={false} aria-label="GitHub key" />
                      <button type="submit" disabled={busy}>{busy ? "Checking" : "Connect"}</button>
                      <p className="publish-fine">The key stays in this browser and is only ever sent to GitHub.</p>
                    </form>
                  ) : (
                    <div className="publish-list">
                      {state.at === "error" && state.changed && (
                        <button type="button" onClick={() => window.location.reload()}>Reload and bring in those changes</button>
                      )}
                      <a href="/" target="_blank" rel="noreferrer">See the live site</a>
                      <a href={`https://github.com/${REPO}/commits/HEAD/content/canvas.json`} target="_blank" rel="noreferrer">Past versions</a>
                      {dirty && <button type="button" className="danger" onClick={discard}>Discard this draft</button>}
                      <button
                        type="button"
                        onClick={() => {
                          saveKey(null);
                          setHasKey(false);
                          setOpen(false);
                        }}
                      >
                        Forget the key on this browser
                      </button>
                    </div>
                  )}
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        </>
      }
    />
  );
}
