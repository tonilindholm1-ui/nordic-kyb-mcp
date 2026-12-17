export interface CacheStore {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
}

interface CacheEntry {
  value: unknown;
  expiresAtMs: number;
}

/**
 * In-memory TTL cache with bounded size and lazy/LRU eviction.
 * Zero external dependencies; safe in Node.js and Cloudflare Workers.
 */
export class MemoryTtlCache implements CacheStore {
  private readonly store = new Map<string, CacheEntry>();
  private readonly maxEntries: number;
  private readonly nowMs: () => number;

  constructor(options: { maxEntries?: number; nowMs?: () => number } = {}) {
    this.maxEntries = options.maxEntries ?? 1000;
    this.nowMs = options.nowMs ?? (() => Date.now());
  }

  async get<T>(key: string): Promise<T | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (this.nowMs() >= entry.expiresAtMs) {
      this.store.delete(key);
      return null;
    }
    // Refresh insertion order for simple LRU behavior.
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value as T;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      value,
      expiresAtMs: this.nowMs() + ttlSeconds * 1000
    });
  }

  size(): number {
    return this.store.size;
  }
}

export interface KvNamespaceLike {
  get(key: string, type: "json"): Promise<unknown>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

/**
 * Thin Cloudflare KV adapter backed by an optional in-isolate MemoryTtlCache
 * so repeated hits inside the same Worker isolate avoid KV roundtrips.
 */
export class CloudflareKvCache implements CacheStore {
  public readonly backingStore: KvNamespaceLike;
  private readonly l1: MemoryTtlCache;

  constructor(kv: KvNamespaceLike, l1MaxEntries = 500) {
    this.backingStore = kv;
    this.l1 = new MemoryTtlCache({ maxEntries: l1MaxEntries });
  }

  async get<T>(key: string): Promise<T | null> {
    const local = await this.l1.get<T>(key);
    if (local !== null) return local;
    const remote = await this.backingStore.get(key, "json");
    if (remote === null || remote === undefined) return null;
    await this.l1.set(key, remote, 60);
    return remote as T;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    const effectiveTtl = Math.max(60, Math.floor(ttlSeconds));
    await this.l1.set(key, value, Math.min(ttlSeconds, 300));
    await this.backingStore.put(key, JSON.stringify(value), { expirationTtl: effectiveTtl });
  }
}
