import type { KvNamespaceLike } from "./cache.js";
import type { D1DatabaseLike } from "./d1-store.js";

export type B2BPlanTier = "starter" | "growth" | "enterprise";

export interface B2BApiKeyRecord {
  keyId: string;
  plan: B2BPlanTier;
  active: boolean;
  monthlyLimit?: number;
}

export interface B2BApiKeyAuthResult {
  headerPresent: boolean;
  authenticated: boolean;
  quotaExceeded?: boolean;
  statusCode?: number;
  keyId?: string;
  plan?: B2BPlanTier;
  reason?: string;
}

const KV_USAGE_LOCKS = new WeakMap<KvNamespaceLike, Map<string, Promise<unknown>>>();

async function withKvUsageLock<T>(
  kv: KvNamespaceLike,
  lockKey: string,
  fn: () => Promise<T>
): Promise<T> {
  let map = KV_USAGE_LOCKS.get(kv);
  if (!map) {
    map = new Map<string, Promise<unknown>>();
    KV_USAGE_LOCKS.set(kv, map);
  }
  const prev = map.get(lockKey) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const settled = next.then(
    () => undefined,
    () => undefined
  );
  map.set(lockKey, settled);
  try {
    return await next;
  } finally {
    if (map.get(lockKey) === settled) {
      map.delete(lockKey);
    }
  }
}

async function consumeMonthlyQuotaD1(
  d1: D1DatabaseLike,
  keyId: string,
  month: string,
  monthlyLimit: number
): Promise<{ allowed: boolean; used: number }> {
  const nowIso = new Date().toISOString();
  await d1
    .prepare("INSERT OR IGNORE INTO b2b_usage (key_id, month, count, updated_at) VALUES (?, ?, 0, ?)")
    .bind(keyId, month, nowIso)
    .run();

  const updateRes = await d1
    .prepare("UPDATE b2b_usage SET count = count + 1, updated_at = ? WHERE key_id = ? AND month = ? AND count < ?")
    .bind(nowIso, keyId, month, monthlyLimit)
    .run();

  const changes = updateRes.meta?.changes ?? 0;
  if (changes > 0) {
    return { allowed: true, used: monthlyLimit };
  }

  const row = await d1
    .prepare("SELECT count FROM b2b_usage WHERE key_id = ? AND month = ?")
    .bind(keyId, month)
    .first<{ count: number }>();
  return { allowed: false, used: row?.count ?? monthlyLimit };
}

async function consumeMonthlyQuotaKv(
  kv: KvNamespaceLike,
  keyId: string,
  month: string,
  monthlyLimit: number
): Promise<{ allowed: boolean; used: number }> {
  const usageKey = `b2b:v1:usage:${keyId}:${month}`;
  return withKvUsageLock(kv, usageKey, async () => {
    const raw = await kv.get(usageKey, "json");
    let current = 0;
    if (typeof raw === "number" && Number.isFinite(raw)) {
      current = raw;
    } else if (raw && typeof raw === "object" && typeof (raw as { count?: unknown }).count === "number") {
      current = (raw as { count: number }).count;
    }
    if (current >= monthlyLimit) {
      return { allowed: false, used: current };
    }
    const nextCount = current + 1;
    await kv.put(usageKey, JSON.stringify({ count: nextCount, updatedAt: new Date().toISOString() }), {
      expirationTtl: 35 * 24 * 3600
    });
    return { allowed: true, used: nextCount };
  });
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return toHex(digest);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function extractB2BApiKey(request: Request): string | null {
  const xApiKey = request.headers.get("x-api-key")?.trim();
  if (xApiKey) return xApiKey;

  const auth = request.headers.get("authorization")?.trim();
  if (auth && /^Bearer\s+hs_live_/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, "").trim();
  }
  return null;
}

/**
 * Verifies a B2B API key against B2B_API_KEYS env CSV (raw keys or sha256:<hex>)
 * or Cloudflare KV (`b2b:v1:key:<sha256Hex>`).
 * Returns `{ headerPresent: false, authenticated: false }` when no B2B header is sent
 * so callers can fall through cleanly to x402 micropayments.
 */
export async function verifyB2BApiKey(
  request: Request,
  opts: { kv?: KvNamespaceLike; d1?: D1DatabaseLike; envKeysCsv?: string } = {}
): Promise<B2BApiKeyAuthResult> {
  const rawKey = extractB2BApiKey(request);
  if (!rawKey) {
    return { headerPresent: false, authenticated: false };
  }

  const keyHash = await sha256Hex(rawKey);

  // 1. Check KV record if bound
  if (opts.kv) {
    try {
      const rawRecord = await opts.kv.get(`b2b:v1:key:${keyHash}`, "json");
      if (rawRecord && typeof rawRecord === "object") {
        const rec = rawRecord as Partial<B2BApiKeyRecord>;
        if (rec.active === true && typeof rec.keyId === "string" && rec.keyId.trim() !== "") {
          if (typeof rec.monthlyLimit === "number") {
            if (!Number.isFinite(rec.monthlyLimit) || rec.monthlyLimit <= 0) {
              return {
                headerPresent: true,
                authenticated: false,
                quotaExceeded: true,
                statusCode: 429,
                keyId: rec.keyId,
                plan: rec.plan ?? "growth",
                reason: "B2B API key monthly quota exceeded (limit 0)"
              };
            }
            const month = new Date().toISOString().slice(0, 7);
            const quota = opts.d1
              ? await consumeMonthlyQuotaD1(opts.d1, rec.keyId, month, rec.monthlyLimit)
              : await consumeMonthlyQuotaKv(opts.kv, rec.keyId, month, rec.monthlyLimit);
            if (!quota.allowed) {
              return {
                headerPresent: true,
                authenticated: false,
                quotaExceeded: true,
                statusCode: 429,
                keyId: rec.keyId,
                plan: rec.plan ?? "growth",
                reason: `B2B API key monthly quota exceeded (${quota.used}/${rec.monthlyLimit})`
              };
            }
          }
          return {
            headerPresent: true,
            authenticated: true,
            keyId: rec.keyId,
            plan: rec.plan ?? "growth"
          };
        }
        return {
          headerPresent: true,
          authenticated: false,
          statusCode: 401,
          reason: "B2B API key is inactive or revoked"
        };
      }
    } catch {
      // Fail-open to env fallback if KV read fails
    }
  }

  // 2. Check comma-separated envKeysCsv (supports `sha256:<hex>` or raw `hs_live_...`, optionally `keyId:plan:secret`)
  if (opts.envKeysCsv) {
    const entries = opts.envKeysCsv
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]!;
      if (entry.startsWith("sha256:")) {
        const expectedHex = entry.slice("sha256:".length).toLowerCase();
        if (constantTimeEqual(keyHash.toLowerCase(), expectedHex)) {
          return {
            headerPresent: true,
            authenticated: true,
            keyId: `env_${expectedHex.slice(0, 8)}`,
            plan: "growth"
          };
        }
      } else {
        const expectedHash = await sha256Hex(entry);
        if (constantTimeEqual(keyHash, expectedHash)) {
          return {
            headerPresent: true,
            authenticated: true,
            keyId: `env_${expectedHash.slice(0, 8)}`,
            plan: "growth"
          };
        }
      }
    }
  }

  return {
    headerPresent: true,
    authenticated: false,
    reason: "Invalid B2B API key"
  };
}
