/**
 * Lightweight in-memory client-side SWR & prefetch cache.
 * Enables instant ticket opens, hover prefetching, and zero-spinner page transitions.
 */

interface CacheEntry<T = unknown> {
  data: T;
  timestamp: number;
}

const MAX_ENTRIES = 120;
const store = new Map<string, CacheEntry>();

export function getCached<T>(
  key: string,
  staleAfterMs = 15_000
): { data: T; isFresh: boolean; ageMs: number } | null {
  const entry = store.get(key);
  if (!entry) return null;

  // Move to end for LRU
  store.delete(key);
  store.set(key, entry);

  const ageMs = Date.now() - entry.timestamp;
  return {
    data: entry.data as T,
    isFresh: ageMs < staleAfterMs,
    ageMs,
  };
}

export function setCached<T>(key: string, data: T): void {
  if (store.has(key)) {
    store.delete(key);
  } else if (store.size >= MAX_ENTRIES) {
    const oldestKey = store.keys().next().value;
    if (oldestKey !== undefined) {
      store.delete(oldestKey);
    }
  }
  store.set(key, {
    data,
    timestamp: Date.now(),
  });
}

export function invalidateCached(prefixOrKey: string): void {
  for (const key of Array.from(store.keys())) {
    if (key === prefixOrKey || key.startsWith(prefixOrKey)) {
      store.delete(key);
    }
  }
}

export function clearAllClientCache(): void {
  store.clear();
}
