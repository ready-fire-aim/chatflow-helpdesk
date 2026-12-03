/**
 * Bounded process-local TTL cache for hot server read paths (session, RBAC, defaults).
 * Stored on globalThis to survive Next.js HMR reloads without leaking memory.
 */

interface TtlEntry<T = unknown> {
  value: T;
  expiresAt: number;
}

const MAX_ENTRIES = 1000;

const globalForServerCache = globalThis as unknown as {
  serverTtlCache?: Map<string, TtlEntry>;
};

const cacheStore =
  globalForServerCache.serverTtlCache ??
  (globalForServerCache.serverTtlCache = new Map<string, TtlEntry>());

export function getServerCached<T>(key: string): T | undefined {
  const entry = cacheStore.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    cacheStore.delete(key);
    return undefined;
  }
  return entry.value as T;
}

export function setServerCached<T>(key: string, value: T, ttlMs: number): void {
  if (ttlMs <= 0) return;
  if (cacheStore.has(key)) {
    cacheStore.delete(key);
  } else if (cacheStore.size >= MAX_ENTRIES) {
    const oldestKey = cacheStore.keys().next().value;
    if (oldestKey !== undefined) {
      cacheStore.delete(oldestKey);
    }
  }
  cacheStore.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

export function invalidateServerCachePrefix(prefix: string): void {
  for (const key of Array.from(cacheStore.keys())) {
    if (key.startsWith(prefix)) {
      cacheStore.delete(key);
    }
  }
}
