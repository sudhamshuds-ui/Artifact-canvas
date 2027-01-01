// The draft lives in this browser: the layout, and any files added but not yet published.
import type { CanvasDoc } from "@/components/canvas/types";

export type Draft = { doc: CanvasDoc; base: string };
const DRAFT = "artifacts.draft";
const KEY = "artifacts.key";

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v == null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
    return true;
  } catch {
    return false;
  }
};

export const loadDraft = (): Draft | null => {
  try {
    const d = JSON.parse(read(DRAFT) ?? "null") as Draft | null;
    return d?.doc?.items ? d : null;
  } catch {
    return null;
  }
};
export const saveDraft = (d: Draft | null) => write(DRAFT, d && JSON.stringify(d));
export const loadKey = () => read(KEY);
export const saveKey = (k: string | null) => write(KEY, k);

function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("artifacts", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("media");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("media", mode);
      const req = run(tx.objectStore("media"));
      tx.oncomplete = () => {
        resolve(req.result);
        db.close();
      };
      tx.onerror = tx.onabort = () => {
        reject(tx.error);
        db.close();
      };
    };
  });
}
export const putMedia = (path: string, blob: Blob) => store("readwrite", (s) => s.put(blob, path));
export const dropMedia = (path: string) => store("readwrite", (s) => s.delete(path));
export async function allMedia(): Promise<{ path: string; blob: Blob }[]> {
  const paths = await store("readonly", (s) => s.getAllKeys());
  const blobs = await store("readonly", (s) => s.getAll() as IDBRequest<Blob[]>);
  return paths.map((p, i) => ({ path: String(p), blob: blobs[i] }));
}
