import type { z } from "zod";
import { ToolError } from "@jarvis-marketplace/mcp-kit";
import { fetchBrregCompany, fetchBrregFinancials, searchBrregCompanies } from "../providers/brreg.js";
import { searchHilmaNotices } from "../providers/hilma.js";
import { fetchPeppolStatus } from "../providers/peppol.js";
import { fetchPrhXbrlFinancials } from "../providers/prh-xbrl.js";
import { fetchPrhYtjCompany, searchPrhYtjCompanies } from "../providers/prh-ytj.js";
import { searchTedNotices } from "../providers/ted-eu.js";
import type { ProviderContext } from "../providers/types.js";
import { fetchViesVatStatus } from "../providers/vies.js";
import { evaluateCompanyRiskFlags, evaluateFinancialRiskFlags } from "./risk-engine.js";
import type {
  CheckCoverageInputSchema,
  FullDueDiligenceInputSchema,
  GetFinancialsInputSchema,
  GetFinancialsOutput,
  SearchCompaniesInputSchema,
  SearchTendersInputSchema,
  SearchTendersOutput,
  VerifyCompanyInputSchema,
  VerifyCompanyOutput
} from "./schemas.js";
import {
  normalizeCpvPrefix,
  normalizeFiBusinessId,
  normalizeNoOrgNumber
} from "./validators.js";

export function checkNordicCoverage(input: z.infer<typeof CheckCoverageInputSchema>) {
  let idValidation: { valid: boolean; normalized?: string; error?: string } | null = null;
  if (input.companyId) {
    try {
      if (input.country === "FI") {
        idValidation = { valid: true, normalized: normalizeFiBusinessId(input.companyId).businessId };
      } else if (input.country === "NO") {
        idValidation = { valid: true, normalized: normalizeNoOrgNumber(input.companyId).orgNumber };
      } else {
        idValidation = {
          valid: false,
          error: `Company KYB/financials currently support FI and NO; ${input.country} is supported in search_nordic_tenders.`
        };
      }
    } catch (err) {
      idValidation = {
        valid: false,
        error: err instanceof Error ? err.message : "Invalid business ID"
      };
    }
  }

  let cpvNormalized: string | null = null;
  if (input.cpvPrefix) {
    cpvNormalized = normalizeCpvPrefix(input.cpvPrefix);
  }

  const companySupported = input.country === "FI" || input.country === "NO";
  return {
    ok: true as const,
    country: input.country,
    supported_tools: {
      search_nordic_companies: companySupported,
      verify_nordic_company: companySupported,
      get_nordic_financials: companySupported,
      full_due_diligence: companySupported,
      search_nordic_tenders: true
    },
    sources:
      input.country === "FI"
        ? ["PRH YTJ v3", "PRH XBRL v3", "EU VIES", "Peppol Directory", "EU TED v3"]
        : input.country === "NO"
          ? ["Brreg Enhetsregisteret", "Brreg Regnskapsregisteret v3", "Peppol Directory", "EU TED v3"]
          : ["EU TED v3 (public tenders only)"],
    id_validation: idValidation,
    cpv_prefix: cpvNormalized,
    pricing_usd: {
      check_nordic_coverage: 0,
      search_nordic_companies: 0.05,
      verify_nordic_company: 0.08,
      get_nordic_financials: 0.12,
      full_due_diligence: 0.15,
      search_nordic_tenders: 0.05
    },
    next_recommended_paid_call: {
      tool: "search_nordic_companies",
      url: "https://kyb.heimostudio.com/tools/search_nordic_companies",
      price_usd: 0.05,
      why: "Search official PRH (FI) or Brreg (NO) registries to resolve companyId before KYB verification.",
      example_input: { country: "FI", name: "Reaktor", limit: 3 }
    }
  };
}

export async function verifyNordicCompany(
  input: z.infer<typeof VerifyCompanyInputSchema>,
  ctx: ProviderContext
): Promise<VerifyCompanyOutput> {
  const normalized =
    input.country === "FI"
      ? normalizeFiBusinessId(input.companyId)
      : normalizeNoOrgNumber(input.companyId);

  const digits = normalized.country === "FI" ? normalized.digits : normalized.orgNumber;

  const [companyRes, viesRes, peppolRes] = await Promise.all([
    normalized.country === "FI"
      ? fetchPrhYtjCompany(normalized, ctx)
      : fetchBrregCompany(normalized, ctx),
    input.includeVies
      ? fetchViesVatStatus({ country: normalized.country, digits }, ctx)
      : Promise.resolve({ status: "skipped" as const, isValid: null, name: null }),
    input.includePeppol
      ? fetchPeppolStatus({ country: normalized.country, digits }, ctx)
      : Promise.resolve({
          status: "skipped" as const,
          registered: null,
          participantIds: [],
          supportsBisBilling3: false
        })
  ]);

  const profile = companyRes.profile;
  const risk_flags = evaluateCompanyRiskFlags({
    status: profile.status,
    vatRegister: profile.registers.vatRegister,
    prepaymentRegister: profile.registers.prepaymentRegister,
    viesStatus: viesRes.status,
    peppolStatus: peppolRes.status
  });

  return {
    ok: true,
    ...profile,
    vies: viesRes,
    peppol: peppolRes,
    risk_flags,
    sources_status: {
      primary_registry: companyRes.cached ? "ok_cached" : "ok_live",
      vies: viesRes.status,
      peppol: peppolRes.status
    },
    attribution:
      profile.country === "FI"
        ? "PRH YTJ Open Data (CC BY 4.0); EU VIES; Peppol Directory"
        : "Brønnøysundregistrene (NLOD); Peppol Directory",
    cached: companyRes.cached
  };
}

export async function getNordicFinancials(
  input: z.infer<typeof GetFinancialsInputSchema>,
  ctx: ProviderContext
): Promise<
  GetFinancialsOutput & {
    completeness: "complete" | "partial" | "empty";
    missingMetrics: string[];
  }
> {
  const normalized =
    input.country === "FI"
      ? normalizeFiBusinessId(input.companyId)
      : normalizeNoOrgNumber(input.companyId);

  const res =
    normalized.country === "FI"
      ? await fetchPrhXbrlFinancials(normalized, ctx)
      : await fetchBrregFinancials(normalized, ctx);

  const fin = res.financials;
  const risk_flags = fin.available ? evaluateFinancialRiskFlags(fin.metrics) : [];

  return {
    ok: true,
    country: normalized.country,
    companyId: normalized.country === "FI" ? normalized.businessId : normalized.orgNumber,
    companyName: fin.companyName,
    available: fin.available,
    completeness: fin.completeness ?? (fin.available ? "complete" : "empty"),
    missingMetrics: fin.missingMetrics ?? [],
    note: fin.note,
    currency: fin.currency,
    periodStart: fin.periodStart,
    periodEnd: fin.periodEnd,
    metrics: fin.metrics,
    risk_flags,
    source: fin.source,
    attribution:
      normalized.country === "FI"
        ? "PRH XBRL Open Data v3 (CC BY 4.0); iXBRL digital filings only (excludes private traders)"
        : "Brønnøysundregistrene Regnskapsregisteret v3 (NLOD)",
    cached: res.cached
  };
}

export async function searchNordicTenders(
  input: z.infer<typeof SearchTendersInputSchema>,
  ctx: ProviderContext
): Promise<SearchTendersOutput> {
  const countries = input.countries ?? ["FI", "NO"];
  const limit = input.limit ?? 10;

  const [tedRes, hilmaRes] = await Promise.all([
    searchTedNotices(
      {
        countries,
        keyword: input.keyword,
        cpvPrefix: input.cpvPrefix,
        publishedAfter: input.publishedAfter,
        limit
      },
      ctx
    ),
    countries.includes("FI")
      ? searchHilmaNotices(
          {
            keyword: input.keyword,
            cpvPrefix: input.cpvPrefix,
            publishedAfter: input.publishedAfter,
            limit
          },
          ctx
        )
      : Promise.resolve({ status: "not_configured" as const, notices: [] })
  ]);

  // Interleave TED and Hilma results so TED does not crowd out Finnish Hilma notices
  const combined: typeof tedRes.notices = [];
  const maxLen = Math.max(tedRes.notices.length, hilmaRes.notices.length);
  for (let i = 0; i < maxLen && combined.length < limit; i++) {
    if (i < tedRes.notices.length) combined.push(tedRes.notices[i]!);
    if (combined.length < limit && i < hilmaRes.notices.length) combined.push(hilmaRes.notices[i]!);
  }

  return {
    ok: true,
    totalReturned: combined.length,
    notices: combined,
    sources_status: {
      eu_ted: tedRes.cached ? "ok_cached" : "ok_live",
      fi_hilma: hilmaRes.status
    },
    cached: tedRes.cached
  };
}

export async function searchNordicCompanies(
  input: z.infer<typeof SearchCompaniesInputSchema>,
  ctx: ProviderContext
) {
  if (!input.name && !input.location && !input.businessLine) {
    throw new ToolError({
      code: "INVALID_INPUT",
      message: "At least one search filter (name, location, or businessLine) is required.",
      recoveryHint: "Provide name (e.g. 'Reaktor'), location (e.g. 'Helsinki'), or businessLine."
    });
  }

  const limit = input.limit ?? 10;
  const res =
    input.country === "FI"
      ? await searchPrhYtjCompanies(
          { name: input.name, location: input.location, businessLine: input.businessLine, limit },
          ctx
        )
      : await searchBrregCompanies(
          { name: input.name, location: input.location, businessLine: input.businessLine, limit },
          ctx
        );

  return {
    ok: true as const,
    country: input.country,
    totalMatches: res.totalResults,
    returned: res.companies.length,
    companies: res.companies,
    cached: res.cached
  };
}

export async function fullDueDiligence(
  input: z.infer<typeof FullDueDiligenceInputSchema>,
  ctx: ProviderContext
) {
  const [kyb, financials] = await Promise.all([
    verifyNordicCompany(
      { country: input.country, companyId: input.companyId, includeVies: true, includePeppol: true },
      ctx
    ),
    getNordicFinancials({ country: input.country, companyId: input.companyId }, ctx)
  ]);

  const missing_sources: string[] = [];
  if (!financials.available) missing_sources.push("financial_statements");
  if (kyb.sources_status.vies === "unavailable") missing_sources.push("eu_vies");
  if (kyb.sources_status.peppol === "unavailable") missing_sources.push("peppol_directory");

  const combinedFlags = [...kyb.risk_flags, ...financials.risk_flags];
  let rawScore = 100;
  for (const flag of combinedFlags) {
    if (flag.severity === "CRITICAL") rawScore -= 70;
    else if (flag.severity === "HIGH") rawScore -= 30;
    else if (flag.severity === "MEDIUM") rawScore -= 15;
    else if (flag.severity === "INFO") rawScore -= 5;
  }
  rawScore = Math.max(0, rawScore);

  const hasCritical = combinedFlags.some((f) => f.severity === "CRITICAL");
  const hasHigh = combinedFlags.some((f) => f.severity === "HIGH");

  // Never return PASS or a 100/100 score when mandatory sources are missing or unavailable.
  const dd_verdict: "PASS" | "REVIEW" | "HIGH_RISK" | "INCOMPLETE_DATA" = hasCritical
    ? "HIGH_RISK"
    : missing_sources.length > 0
      ? "INCOMPLETE_DATA"
      : hasHigh || rawScore < 70
        ? "REVIEW"
        : "PASS";
  const dd_score: number | null = missing_sources.length > 0 ? null : rawScore;

  return {
    ok: true as const,
    country: kyb.country,
    companyId: kyb.companyId,
    name: kyb.name,
    dd_verdict,
    dd_score,
    missing_sources,
    missing_financial_metrics: financials.missingMetrics ?? [],
    disclaimer:
      "Informational registry aggregation only; not a statutory tilaajavastuu certificate, credit decision, or sanctions check.",
    kyb,
    financials: {
      available: financials.available,
      completeness: financials.completeness,
      missingMetrics: financials.missingMetrics,
      note: financials.note,
      currency: financials.currency,
      periodEnd: financials.periodEnd,
      metrics: financials.metrics,
      source: financials.source
    },
    risk_flags: combinedFlags,
    cached: kyb.cached && financials.cached
  };
}
