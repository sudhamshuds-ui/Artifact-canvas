import type { CanvasDoc, Item } from "@/components/canvas/types";

/**
 * Bring changes made to the site since a draft began into that draft. Anything you changed
 * wins, field by field; everything you didn't touch takes the site's current value.
 */
export function rebase(draft: CanvasDoc, base: CanvasDoc, site: CanvasDoc): CanvasDoc {
  const before = new Map(base.items.map((i) => [i.id, i as Record<string, unknown>]));
  const now = new Map(site.items.map((i) => [i.id, i as Record<string, unknown>]));
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

  const items: Item[] = [];
  const kept = new Set<string>();
  for (const mine of draft.items as (Item & Record<string, unknown>)[]) {
    const old = before.get(mine.id), current = now.get(mine.id);
    kept.add(mine.id);
    if (!old) items.push(mine); // you added it
    else if (!current) {
      if (!same(mine, old)) items.push(mine); // removed from the site, but you've worked on it
    } else {
      const merged: Record<string, unknown> = { ...current };
      for (const k of new Set([...Object.keys(old), ...Object.keys(mine)])) {
        if (same(mine[k], old[k])) continue;
        if (mine[k] === undefined) delete merged[k];
        else merged[k] = mine[k];
      }
      items.push(merged as Item);
    }
  }
  for (const i of site.items) if (!kept.has(i.id) && !before.has(i.id)) items.push(i); // new on the site
  return { version: 1, items };
}
