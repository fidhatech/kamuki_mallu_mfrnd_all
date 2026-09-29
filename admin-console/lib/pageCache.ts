/**
 * The last response each page loaded, kept for the life of the tab, so navigating back to a
 * page shows what it had a moment ago and refreshes quietly underneath instead of dropping to
 * skeletons and blinking. Keys include the filters, so a cached list is only ever shown for
 * the exact query that produced it.
 *
 * ponytail: unbounded Map in module memory — fine for a console with a handful of pages and
 * filter combinations; add an LRU cap if keys ever start carrying free text at scale.
 */
const store = new Map<string, unknown>();

export const cacheKey = (...parts: unknown[]) => JSON.stringify(parts);

export function cacheGet<T>(key: string): T | undefined {
  return store.get(key) as T | undefined;
}

export function cacheSet(key: string, value: unknown) {
  store.set(key, value);
}

/** Dropped on sign-out so the next person at this browser never sees the last one's data. */
export function cacheClear() {
  store.clear();
}
