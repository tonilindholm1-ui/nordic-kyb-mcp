import { fetchJson, fetchText, sanitizeOptional, ToolError } from "@jarvis-marketplace/mcp-kit";
import type { NormalizedFiId } from "../core/validators.js";
import {
  evaluateFinancialCompleteness,
  type NormalizedFinancials,
  type ProviderContext
} from "./types.js";

const PRH_XBRL_BASE = "https://avoindata.prh.fi/opendata-xbrl-api/v3";

interface XbrlListResponse {
  totalResults?: number;
  financials?: Array<{ businessId?: string; financialDate?: string; registrationDate?: string }>;
}

// Live-verified Finnish SBR taxonomy dimension member codes (fi_dim:MCY)
const SBR_MEMBER_MAP = {
  revenue: "fi_MC:x673",
  operatingProfit: "fi_MC:x689",
  profitBeforeTax: "fi_MC:x738",
  netProfit: "fi_MC:x740",
  totalAssets: "fi_MC:x360",
  totalEquity: "fi_MC:x376",
  totalLiabilities: "fi_MC:x424"
} as const;

export function parsePrhSbrXbrl(xml: string, fallbackDate: string): NormalizedFinancials {
  const companyName = sanitizeOptional(
    xml.match(/<fi_met:si168[^>]*>([^<]+)<\/fi_met:si168>/)?.[1],
    160
  );
  const periodStart = xml.match(/<fi_met:di120[^>]*>([^<]+)<\/fi_met:di120>/)?.[1]?.trim() ?? null;
  const periodEnd =
    xml.match(/<fi_met:di121[^>]*>([^<]+)<\/fi_met:di121>/)?.[1]?.trim() ?? fallbackDate;

  const contexts = new Map<string, { instant: string; members: string[] }>();
  for (const match of xml.matchAll(/<context\s+id="([^"]+)">([\s\S]*?)<\/context>/g)) {
    const id = match[1]!;
    const body = match[2]!;
    const instant = body.match(/<instant>([^<]+)<\/instant>/)?.[1]?.trim() ?? "";
    const members = [...body.matchAll(/<xbrldi:explicitMember[^>]*>([^<]+)<\/xbrldi:explicitMember>/g)].map(
      (m) => m[1]!.trim()
    );
    contexts.set(id, { instant, members });
  }

  const values = new Map<string, number>();
  for (const match of xml.matchAll(
    /<(fi_met:(?:md103|mi53))\s+[^>]*contextRef="([^"]+)"[^>]*>([^<]+)<\/\1>/g
  )) {
    const ctxRef = match[2]!;
    const rawVal = Number(match[3]!.trim());
    if (!Number.isFinite(rawVal)) continue;
    const ctx = contexts.get(ctxRef);
    if (!ctx || ctx.instant !== periodEnd) continue;
    for (const member of ctx.members) {
      if (!values.has(member)) {
        values.set(member, rawVal);
      }
    }
  }

  const revenue = values.get(SBR_MEMBER_MAP.revenue) ?? null;
  const operatingProfit = values.get(SBR_MEMBER_MAP.operatingProfit) ?? null;
  const profitBeforeTax = values.get(SBR_MEMBER_MAP.profitBeforeTax) ?? null;
  const netProfit = values.get(SBR_MEMBER_MAP.netProfit) ?? null;
  const totalAssets = values.get(SBR_MEMBER_MAP.totalAssets) ?? null;
  const totalEquity = values.get(SBR_MEMBER_MAP.totalEquity) ?? null;
  const totalLiabilities = values.get(SBR_MEMBER_MAP.totalLiabilities) ?? null;

  const equityRatioPct =
    totalAssets !== null && totalAssets > 0 && totalEquity !== null
      ? Math.round((totalEquity / totalAssets) * 10000) / 100
      : null;

  const metrics = {
    revenue,
    operatingProfit,
    profitBeforeTax,
    netProfit,
    totalAssets,
    totalEquity,
    totalLiabilities,
    equityRatioPct
  };
  const completenessEval = evaluateFinancialCompleteness(metrics);

  return {
    companyName,
    available: completenessEval.available,
    completeness: completenessEval.completeness,
    missingMetrics: completenessEval.missingMetrics,
    note: completenessEval.note,
    currency: "EUR",
    periodStart,
    periodEnd,
    metrics,
    source: "PRH_XBRL_V3"
  };
}

export async function fetchPrhXbrlFinancials(
  id: NormalizedFiId,
  ctx: ProviderContext
): Promise<{ financials: NormalizedFinancials; cached: boolean }> {
  const cacheKey = `prh:xbrl:${id.businessId}`;
  const cached = await ctx.cache.get<NormalizedFinancials>(cacheKey);
  if (cached) {
    return { financials: cached, cached: true };
  }

  const listUrl = `${PRH_XBRL_BASE}/financials?businessId=${encodeURIComponent(id.businessId)}`;
  const listRes = await fetchJson<XbrlListResponse>(listUrl, {
    timeoutMs: 4500,
    fetchImpl: ctx.fetchImpl
  });

  if (listRes.status >= 400) {
    throw new ToolError({
      code: "UPSTREAM_UNAVAILABLE",
      message: `PRH XBRL returned HTTP ${listRes.status}`,
      recoveryHint: "Retry shortly.",
      retryable: true
    });
  }

  const entries = (listRes.data?.financials ?? [])
    .filter((f) => Boolean(f.financialDate))
    .sort((a, b) => (b.financialDate ?? "").localeCompare(a.financialDate ?? ""));

  if (entries.length === 0) {
    const emptyMetrics = {
      revenue: null,
      operatingProfit: null,
      profitBeforeTax: null,
      netProfit: null,
      totalAssets: null,
      totalEquity: null,
      totalLiabilities: null,
      equityRatioPct: null
    };
    const completenessEval = evaluateFinancialCompleteness(emptyMetrics);
    const empty: NormalizedFinancials = {
      companyName: null,
      available: false,
      completeness: completenessEval.completeness,
      missingMetrics: completenessEval.missingMetrics,
      note: "No digital XBRL financial statement filed in PRH open data (common for listed ESEF issuers or newly founded companies).",
      currency: null,
      periodStart: null,
      periodEnd: null,
      metrics: emptyMetrics,
      source: "PRH_XBRL_V3"
    };
    await ctx.cache.set(cacheKey, empty, 86_400);
    return { financials: empty, cached: false };
  }

  const latestDate = entries[0]!.financialDate!;
  const xmlUrl = `${PRH_XBRL_BASE}/financial?businessId=${encodeURIComponent(
    id.businessId
  )}&financialDate=${encodeURIComponent(latestDate)}`;
  const xmlRes = await fetchText(xmlUrl, {
    timeoutMs: 5000,
    fetchImpl: ctx.fetchImpl
  });

  if (xmlRes.status >= 400 || !xmlRes.data.includes("<xbrl")) {
    throw new ToolError({
      code: "UPSTREAM_UNAVAILABLE",
      message: `Failed to fetch PRH XBRL XML (HTTP ${xmlRes.status})`,
      recoveryHint: "Retry shortly.",
      retryable: true
    });
  }

  const parsed = parsePrhSbrXbrl(xmlRes.data, latestDate);
  await ctx.cache.set(cacheKey, parsed, 604_800);
  return { financials: parsed, cached: false };
}
