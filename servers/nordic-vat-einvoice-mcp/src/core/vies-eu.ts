import { type CacheStore, fetchJson, sanitizeOptional } from "@jarvis-marketplace/mcp-kit";

const VIES_REST_BASE = "https://ec.europa.eu/taxation_customs/vies/rest-api/ms";

interface ViesRaw {
  isValid?: boolean;
  name?: string;
  address?: string;
}

export interface EuViesCheckResult {
  status: "valid" | "invalid" | "unavailable" | "not_applicable_non_eu";
  isValid: boolean | null;
  traderName: string | null;
  cached: boolean;
}

export async function checkEuVies(
  opts: { country: string; numberPart: string; isEu: boolean },
  deps: { cache: CacheStore; fetchImpl?: typeof fetch }
): Promise<EuViesCheckResult> {
  if (!opts.isEu) {
    return { status: "not_applicable_non_eu", isValid: null, traderName: null, cached: false };
  }

  const viesMs = opts.country === "GR" ? "EL" : opts.country;
  const cacheKey = `vies:${viesMs}:${opts.numberPart}`;
  const cached = await deps.cache.get<Omit<EuViesCheckResult, "cached">>(cacheKey);
  if (cached) return { ...cached, cached: true };

  const url = `${VIES_REST_BASE}/${encodeURIComponent(viesMs)}/vat/${encodeURIComponent(opts.numberPart)}`;
  try {
    const { status, data } = await fetchJson<ViesRaw>(url, {
      timeoutMs: 3500,
      retries: 0,
      fetchImpl: deps.fetchImpl
    });
    if (status >= 400 || typeof data?.isValid !== "boolean") {
      return { status: "unavailable", isValid: null, traderName: null, cached: false };
    }
    const res = {
      status: data.isValid ? ("valid" as const) : ("invalid" as const),
      isValid: data.isValid,
      traderName: sanitizeOptional(data.name, 160)
    };
    await deps.cache.set(cacheKey, res, 43_200);
    return { ...res, cached: false };
  } catch {
    return { status: "unavailable", isValid: null, traderName: null, cached: false };
  }
}
