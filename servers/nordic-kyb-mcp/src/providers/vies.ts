import { fetchJson, sanitizeOptional } from "@jarvis-marketplace/mcp-kit";
import type { ProviderContext } from "./types.js";

const VIES_REST_BASE = "https://ec.europa.eu/taxation_customs/vies/rest-api/ms";

interface ViesRawResponse {
  isValid?: boolean;
  userError?: string;
  name?: string;
}

export interface ViesResult {
  status: "valid" | "invalid" | "unavailable" | "not_applicable_non_eu";
  isValid: boolean | null;
  name: string | null;
}

export async function fetchViesVatStatus(
  opts: { country: "FI" | "NO"; digits: string },
  ctx: ProviderContext
): Promise<ViesResult> {
  if (opts.country === "NO") {
    return {
      status: "not_applicable_non_eu",
      isValid: null,
      name: null
    };
  }

  const cacheKey = `vies:FI:${opts.digits}`;
  const cached = await ctx.cache.get<ViesResult>(cacheKey);
  if (cached) return cached;

  const url = `${VIES_REST_BASE}/FI/vat/${encodeURIComponent(opts.digits)}`;
  try {
    const { status, data } = await fetchJson<ViesRawResponse>(url, {
      timeoutMs: 3500,
      retries: 0,
      fetchImpl: ctx.fetchImpl
    });

    if (status >= 400 || typeof data?.isValid !== "boolean") {
      return { status: "unavailable", isValid: null, name: null };
    }

    const result: ViesResult = {
      status: data.isValid ? "valid" : "invalid",
      isValid: data.isValid,
      name: sanitizeOptional(data.name, 160)
    };
    await ctx.cache.set(cacheKey, result, 43_200);
    return result;
  } catch {
    return { status: "unavailable", isValid: null, name: null };
  }
}
