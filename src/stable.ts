/**
 * Returns `items` with each object replaced by the previous one when its content is unchanged (compared as JSON),
 * so a consumer that redraws per object identity (the 3D cards' canvas textures) only redraws what changed.
 * `memo` is the caller's cache from the previous call and is updated in place.
 */
export function reuseUnchanged<T extends { id: string }>(memo: Map<string, { key: string; item: T }>, items: T[]): T[] {
  const next = new Map<string, { key: string; item: T }>();
  const out = items.map(item => {
    const key = JSON.stringify(item), old = memo.get(item.id);
    const kept = old && old.key === key ? old.item : item;
    next.set(item.id, { key, item: kept });
    return kept;
  });
  memo.clear(); next.forEach((v, k) => memo.set(k, v));
  return out;
}
