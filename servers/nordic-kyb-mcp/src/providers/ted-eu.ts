import { fetchJson, sanitizeOptional, sanitizeText, ToolError } from "@jarvis-marketplace/mcp-kit";
import type { TenderItem } from "../core/schemas.js";
import { normalizeCpvPrefix, toTedCountryCode, type NordicCountry } from "../core/validators.js";
import type { ProviderContext } from "./types.js";

const TED_SEARCH_URL = "https://api.ted.europa.eu/v3/notices/search";

interface TedNoticeRaw {
  ND?: string;
  "publication-date"?: string;
  "notice-title"?: Record<string, string | string[]>;
  "buyer-name"?: Record<string, string | string[]>;
  "buyer-country"?: string[];
  "classification-cpv"?: string[];
  "deadline-receipt-tender-date-lot"?: string[];
  "estimated-value-proc"?: string | number;
}

interface TedResponseRaw {
  notices?: TedNoticeRaw[];
}

function pickLocalizedText(
  dict: Record<string, string | string[]> | undefined,
  fallback: string
): string {
  if (!dict) return fallback;
  const preferredOrder = ["eng", "fin", "nob", "swe", "dan", "isl", ...Object.keys(dict)];
  for (const lang of preferredOrder) {
    const val = dict[lang];
    if (Array.isArray(val) && val[0]) return sanitizeText(val[0], 200);
    if (typeof val === "string" && val.trim()) return sanitizeText(val, 200);
  }
  return fallback;
}

function defaultPublishedAfter(): string {
  const d = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

export function buildTedQuery(opts: {
  countries: NordicCountry[];
  cpvPrefix?: string;
  keyword?: string;
  publishedAfter?: string;
}): string {
  const iso3 = opts.countries.map(toTedCountryCode).join(", ");
  const dateCompact = opts.publishedAfter
    ? opts.publishedAfter.replace(/-/g, "")
    : defaultPublishedAfter();

  const clauses: string[] = [
    `buyer-country IN (${iso3})`,
    `publication-date >= ${dateCompact}`
  ];

  const cpv = normalizeCpvPrefix(opts.cpvPrefix);
  if (cpv) {
    clauses.push(`classification-cpv = ${cpv}*`);
  }

  if (opts.keyword && opts.keyword.trim()) {
    const safeKw = opts.keyword.replace(/["\\]/g, "").trim();
    if (safeKw) {
      clauses.push(`notice-title ~ "${safeKw}"`);
    }
  }

  return clauses.join(" AND ");
}

export function parseTedNotices(notices: TedNoticeRaw[]): TenderItem[] {
  return notices
    .filter((n) => Boolean(n.ND))
    .map((n) => {
      const nd = n.ND!;
      const est = n["estimated-value-proc"];
      const estNum = est !== undefined && est !== null && !Number.isNaN(Number(est)) ? Number(est) : null;
      return {
        source: "EU_TED" as const,
        noticeId: nd,
        country: n["buyer-country"]?.[0] ?? "NORDIC",
        publicationDate: sanitizeOptional(n["publication-date"]?.slice(0, 10), 20),
        deadlineDate: sanitizeOptional(n["deadline-receipt-tender-date-lot"]?.[0]?.slice(0, 10), 20),
        title: pickLocalizedText(n["notice-title"], `TED Notice ${nd}`),
        buyerName: pickLocalizedText(n["buyer-name"], "Public Buyer"),
        cpvCodes: [...new Set(n["classification-cpv"] ?? [])].slice(0, 8),
        estimatedValue: estNum,
        url: `https://ted.europa.eu/en/notice/${encodeURIComponent(nd)}`
      };
    });
}

export async function searchTedNotices(
  opts: {
    countries: NordicCountry[];
    keyword?: string;
    cpvPrefix?: string;
    publishedAfter?: string;
    limit: number;
  },
  ctx: ProviderContext
): Promise<{ notices: TenderItem[]; cached: boolean }> {
  const query = buildTedQuery(opts);
  const cacheKey = `ted:v3:${query}:${opts.limit}`;
  const cached = await ctx.cache.get<TenderItem[]>(cacheKey);
  if (cached) return { notices: cached, cached: true };

  const { status, data } = await fetchJson<TedResponseRaw>(TED_SEARCH_URL, {
    method: "POST",
    timeoutMs: 5000,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query,
      fields: [
        "ND",
        "publication-date",
        "notice-title",
        "buyer-name",
        "buyer-country",
        "classification-cpv",
        "deadline-receipt-tender-date-lot",
        "estimated-value-proc"
      ],
      scope: "ACTIVE",
      limit: opts.limit
    }),
    fetchImpl: ctx.fetchImpl
  });

  if (status >= 400) {
    throw new ToolError({
      code: "UPSTREAM_UNAVAILABLE",
      message: `EU TED API v3 returned HTTP ${status}`,
      recoveryHint: "Check query syntax or retry shortly.",
      retryable: true
    });
  }

  const parsed = parseTedNotices(data?.notices ?? []);
  await ctx.cache.set(cacheKey, parsed, 900);
  return { notices: parsed, cached: false };
}
