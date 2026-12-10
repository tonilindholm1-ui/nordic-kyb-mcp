import { fetchJson, sanitizeOptional, sanitizeText } from "@jarvis-marketplace/mcp-kit";
import type { TenderItem } from "../core/schemas.js";
import type { ProviderContext } from "./types.js";

const HILMA_SEARCH_URL = "https://avoindata.hankintailmoitukset.fi/avp-read/api/v1/notices/search";

interface HilmaSearchRaw {
  value?: Array<{
    id?: string | number;
    noticeNumber?: string;
    title?: string;
    organisationName?: string;
    datePublished?: string;
    expirationDate?: string;
    cpvCodes?: string[];
  }>;
}

/**
 * Optional Finnish Hilma (avp-read) tender provider.
 * Activates automatically when HILMA_API_KEY is configured; otherwise returns "not_configured".
 */
export async function searchHilmaNotices(
  opts: { keyword?: string; cpvPrefix?: string; publishedAfter?: string; limit: number },
  ctx: ProviderContext
): Promise<{ status: "ok" | "not_configured" | "unavailable"; notices: TenderItem[] }> {
  if (!ctx.hilmaApiKey) {
    return { status: "not_configured", notices: [] };
  }

  const cacheKey = `hilma:${opts.keyword ?? ""}:${opts.cpvPrefix ?? ""}:${opts.publishedAfter ?? ""}:${opts.limit}`;
  const cached = await ctx.cache.get<TenderItem[]>(cacheKey);
  if (cached) return { status: "ok", notices: cached };

  try {
    const params = new URLSearchParams({ top: String(opts.limit) });
    if (opts.keyword) params.set("search", opts.keyword);
    const filters: string[] = [];
    if (opts.cpvPrefix) {
      const cleanCpv = opts.cpvPrefix.replace(/[^0-9]/g, "");
      if (cleanCpv) filters.push(`cpvCodes/any(c: startswith(c, '${cleanCpv}'))`);
    }
    if (opts.publishedAfter) {
      filters.push(`datePublished ge ${opts.publishedAfter}T00:00:00Z`);
    }
    if (filters.length > 0) {
      params.set("filter", filters.join(" and "));
    }

    const { status, data } = await fetchJson<HilmaSearchRaw>(`${HILMA_SEARCH_URL}?${params}`, {
      timeoutMs: 4000,
      retries: 0,
      headers: { "Ocp-Apim-Subscription-Key": ctx.hilmaApiKey },
      fetchImpl: ctx.fetchImpl
    });
    if (status >= 400) return { status: "unavailable", notices: [] };

    const notices: TenderItem[] = (data?.value ?? []).map((item) => {
      const idStr = String(item.noticeNumber ?? item.id ?? "");
      return {
        source: "FI_HILMA",
        noticeId: idStr,
        country: "FIN",
        publicationDate: sanitizeOptional(item.datePublished?.slice(0, 10), 20),
        deadlineDate: sanitizeOptional(item.expirationDate?.slice(0, 10), 20),
        title: sanitizeText(item.title ?? `Hilma ${idStr}`, 200),
        buyerName: sanitizeText(item.organisationName ?? "Finnish Public Buyer", 160),
        cpvCodes: (item.cpvCodes ?? []).slice(0, 8),
        estimatedValue: null,
        url: `https://www.hankintailmoitukset.fi/fi/public/procurement/${encodeURIComponent(idStr)}`
      };
    });
    await ctx.cache.set(cacheKey, notices, 900);
    return { status: "ok", notices };
  } catch {
    return { status: "unavailable", notices: [] };
  }
}
