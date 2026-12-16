import type { KvNamespaceLike } from "./cache.js";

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
  keyId?: string;
  plan?: B2BPlanTier;
  reason?: string;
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
  opts: { kv?: KvNamespaceLike; envKeysCsv?: string } = {}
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
