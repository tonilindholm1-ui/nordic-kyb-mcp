import { fetchJson, TokenBucketRateLimiter } from "@jarvis-marketplace/mcp-kit";
import type { ProviderContext } from "./types.js";

const PEPPOL_DIR_URL = "https://directory.peppol.eu/search/1.0/json";
const peppolLimiter = new TokenBucketRateLimiter(2); // Peppol Directory enforces max 2 req/s

interface PeppolSearchRaw {
  "total-result-count"?: number;
  matches?: Array<{
    participantID?: { scheme?: string; value?: string };
    docTypes?: Array<{ value?: string }>;
  }>;
}

export interface PeppolResult {
  status: "found" | "not_found" | "unavailable";
  registered: boolean | null;
  participantIds: string[];
  supportsBisBilling3: boolean;
}

export async function fetchPeppolStatus(
  opts: { country: "FI" | "NO"; digits: string },
  ctx: ProviderContext
): Promise<PeppolResult> {
  const cacheKey = `peppol:${opts.country}:${opts.digits}`;
  const cached = await ctx.cache.get<PeppolResult>(cacheKey);
  if (cached) return cached;

  const url =
    opts.country === "NO"
      ? `${PEPPOL_DIR_URL}?participant=${encodeURIComponent(`iso6523-actorid-upis::0192:${opts.digits}`)}`
      : `${PEPPOL_DIR_URL}?q=${encodeURIComponent(`0037${opts.digits}`)}&country=FI`;

  try {
    await peppolLimiter.waitTurn();
    const { status, data } = await fetchJson<PeppolSearchRaw>(url, {
      timeoutMs: 3500,
      retries: 0,
      fetchImpl: ctx.fetchImpl
    });

    if (status >= 400) {
      return { status: "unavailable", registered: null, participantIds: [], supportsBisBilling3: false };
    }

    const matches = data?.matches ?? [];
    const participantIds = matches
      .map((m) => m.participantID?.value)
      .filter((v): v is string => Boolean(v));
    const supportsBisBilling3 = matches.some((m) =>
      (m.docTypes ?? []).some((d) => d.value?.includes("peppol.eu:2017:poacc:billing:3.0"))
    );

    const result: PeppolResult =
      participantIds.length > 0
        ? { status: "found", registered: true, participantIds, supportsBisBilling3 }
        : { status: "not_found", registered: false, participantIds: [], supportsBisBilling3: false };

    await ctx.cache.set(cacheKey, result, 86_400);
    return result;
  } catch {
    return { status: "unavailable", registered: null, participantIds: [], supportsBisBilling3: false };
  }
}
