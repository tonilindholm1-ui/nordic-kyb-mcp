import { fetchJson, sanitizeOptional, sanitizeText, ToolError, type ToolErrorCode } from "@jarvis-marketplace/mcp-kit";
import { normalizeFiBusinessId, type NormalizedFiId } from "../core/validators.js";
import type { NormalizedCompanyProfile, ProviderContext } from "./types.js";

const PRH_YTJ_URL = "https://avoindata.prh.fi/opendata-ytj-api/v3/companies";

interface PrhDescription {
  languageCode?: string;
  description?: string;
}

interface PrhYtjCompanyRaw {
  businessId?: { value?: string; registrationDate?: string };
  names?: Array<{ name?: string; type?: string; endDate?: string; version?: number }>;
  mainBusinessLine?: { type?: string; descriptions?: PrhDescription[] };
  companyForms?: Array<{ descriptions?: PrhDescription[]; endDate?: string }>;
  companySituations?: Array<{ type?: string; endDate?: string }>;
  registeredEntries?: Array<{ register?: string; type?: string; endDate?: string }>;
  addresses?: Array<{
    type?: number;
    street?: string;
    buildingNumber?: string;
    postCode?: string;
    postOffices?: Array<{ city?: string; languageCode?: string }>;
  }>;
  status?: string | number;
  tradeRegisterStatus?: string | number;
  registrationDate?: string;
}

interface PrhYtjResponseRaw {
  totalResults?: number;
  companies?: PrhYtjCompanyRaw[];
}

function pickDescription(items: PrhDescription[] | undefined): string | null {
  if (!items || items.length === 0) return null;
  const en = items.find((d) => d.languageCode === "3")?.description;
  const fi = items.find((d) => d.languageCode === "1")?.description;
  return sanitizeOptional(en ?? fi ?? items[0]?.description, 160);
}

function resolvePrhCompanyStatus(
  raw: PrhYtjCompanyRaw,
  tradeRegister: boolean
): NormalizedCompanyProfile["status"] {
  const activeSituations = (raw.companySituations ?? []).filter((s) => !s.endDate);
  if (activeSituations.length > 0) {
    return "BANKRUPTCY_OR_LIQUIDATION";
  }
  if (String(raw.status) === "4" || (!tradeRegister && String(raw.tradeRegisterStatus) === "0")) {
    return "INACTIVE_OR_DISSOLVED";
  }
  const hasActiveRegisteredEntries = (raw.registeredEntries ?? []).some((e) => !e.endDate);
  if (
    String(raw.status) === "2" ||
    String(raw.tradeRegisterStatus) === "1" ||
    hasActiveRegisteredEntries
  ) {
    return "ACTIVE";
  }
  return "UNKNOWN";
}

export function parsePrhYtjCompany(
  raw: PrhYtjCompanyRaw,
  id: NormalizedFiId
): NormalizedCompanyProfile {
  const activeName =
    raw.names?.find((n) => n.type === "1" && !n.endDate) ??
    raw.names?.find((n) => n.type === "1" && n.version === 1) ??
    raw.names?.[0];

  if (!activeName?.name || !activeName.name.trim()) {
    throw new ToolError({
      code: "UPSTREAM_INVALID_RESPONSE" as ToolErrorCode,
      message: `PRH YTJ company record for ${id.businessId} is missing a valid non-empty name.`,
      recoveryHint: "Retry shortly or verify PRH YTJ API response.",
      httpStatus: 502
    });
  }

  const activeForm = raw.companyForms?.find((f) => !f.endDate) ?? raw.companyForms?.[0];

  const hasActiveRegister = (registerCode: string, typeCode?: string): boolean => {
    const matches = (raw.registeredEntries ?? []).filter(
      (e) => e.register === registerCode && (!typeCode || e.type === typeCode)
    );
    return matches.some((e) => !e.endDate);
  };

  const tradeRegister = hasActiveRegister("1");
  const vatRegister = hasActiveRegister("6", "80");
  const prepaymentRegister = hasActiveRegister("5", "55");
  const employerRegister = hasActiveRegister("7", "41");
  const status = resolvePrhCompanyStatus(raw, tradeRegister);

  const addr = raw.addresses?.find((a) => a.type === 1) ?? raw.addresses?.[0];
  const street = addr?.street
    ? sanitizeOptional(`${addr.street} ${addr.buildingNumber ?? ""}`.trim(), 120)
    : null;
  const cityFi =
    addr?.postOffices?.find((p) => p.languageCode === "1")?.city ?? addr?.postOffices?.[0]?.city;

  return {
    country: "FI",
    companyId: id.businessId,
    vatId: id.vatId,
    name: sanitizeText(activeName.name, 160),
    legalForm: pickDescription(activeForm?.descriptions),
    status,
    registrationDate: raw.registrationDate ?? raw.businessId?.registrationDate ?? null,
    industry: {
      code: raw.mainBusinessLine?.type ?? null,
      description: pickDescription(raw.mainBusinessLine?.descriptions)
    },
    address: {
      street,
      postalCode: addr?.postCode ?? null,
      city: sanitizeOptional(cityFi, 80),
      country: "FI"
    },
    registers: {
      tradeRegister,
      vatRegister,
      prepaymentRegister,
      employerRegister
    }
  };
}

export async function fetchPrhYtjCompany(
  id: NormalizedFiId,
  ctx: ProviderContext
): Promise<{ profile: NormalizedCompanyProfile; cached: boolean }> {
  const cacheKey = `prh:ytj:v2:${id.businessId}`;
  const cached = await ctx.cache.get<NormalizedCompanyProfile>(cacheKey);
  if (cached) {
    return { profile: cached, cached: true };
  }

  const url = `${PRH_YTJ_URL}?businessId=${encodeURIComponent(id.businessId)}`;
  const { status, data } = await fetchJson<PrhYtjResponseRaw>(url, {
    timeoutMs: 4000,
    fetchImpl: ctx.fetchImpl
  });

  if (status === 404) {
    throw new ToolError({
      code: "ENTITY_NOT_FOUND",
      message: `No Finnish company found in PRH YTJ for Business ID ${id.businessId}.`,
      recoveryHint: "Verify the Finnish Y-tunnus is active and registered in PRH/YTJ."
    });
  }
  if (status >= 400 || status === 0) {
    throw new ToolError({
      code: "UPSTREAM_UNAVAILABLE",
      message: `PRH YTJ returned HTTP ${status}`,
      recoveryHint: "Retry shortly.",
      retryable: true
    });
  }
  if (!data || !Array.isArray(data.companies)) {
    throw new ToolError({
      code: "UPSTREAM_INVALID_RESPONSE" as ToolErrorCode,
      message: "PRH YTJ returned an invalid response structure (missing companies array).",
      recoveryHint: "Retry shortly or verify PRH YTJ API schema.",
      httpStatus: 502
    });
  }
  if (data.companies.length === 0) {
    throw new ToolError({
      code: "ENTITY_NOT_FOUND",
      message: `No Finnish company found in PRH YTJ for Business ID ${id.businessId}.`,
      recoveryHint: "Verify the Finnish Y-tunnus is active and registered in PRH/YTJ."
    });
  }

  const first = data.companies[0];
  if (!first || typeof first !== "object" || Object.keys(first).length === 0) {
    throw new ToolError({
      code: "UPSTREAM_INVALID_RESPONSE" as ToolErrorCode,
      message: "PRH YTJ returned an empty company object.",
      recoveryHint: "Retry shortly or verify PRH YTJ API response.",
      httpStatus: 502
    });
  }

  const matched = data.companies.find((c) => {
    const rawId = c?.businessId?.value;
    if (typeof rawId !== "string" || !rawId.trim()) return false;
    try {
      return normalizeFiBusinessId(rawId).businessId === id.businessId;
    } catch {
      return false;
    }
  });
  if (!matched) {
    throw new ToolError({
      code: "UPSTREAM_IDENTITY_MISMATCH" as ToolErrorCode,
      message: `PRH YTJ response did not contain a matching Business ID for ${id.businessId}.`,
      recoveryHint: "Verify the Finnish Y-tunnus and retry; upstream returned a mismatched or missing businessId.",
      httpStatus: 502
    });
  }

  const profile = parsePrhYtjCompany(matched, id);
  if (profile.status !== "UNKNOWN") {
    await ctx.cache.set(cacheKey, profile, 86_400);
  }
  return { profile, cached: false };
}

export interface CompanySearchHit {
  country: "FI" | "NO";
  companyId: string;
  name: string;
  legalForm: string | null;
  city: string | null;
  industryCode: string | null;
  status: string;
}

export async function searchPrhYtjCompanies(
  opts: { name?: string; location?: string; businessLine?: string; limit: number },
  ctx: ProviderContext
): Promise<{ totalResults: number; companies: CompanySearchHit[]; cached: boolean }> {
  const params = new URLSearchParams({ page: "1" });
  if (opts.name) params.set("name", opts.name);
  if (opts.location) params.set("location", opts.location);
  if (opts.businessLine) params.set("mainBusinessLine", opts.businessLine);

  const cacheKey = `prh:search:v2:${params.toString()}:${opts.limit}`;
  const cached = await ctx.cache.get<{ totalResults: number; companies: CompanySearchHit[] }>(cacheKey);
  if (cached) return { ...cached, cached: true };

  const { status, data } = await fetchJson<PrhYtjResponseRaw>(`${PRH_YTJ_URL}?${params.toString()}`, {
    timeoutMs: 4500,
    fetchImpl: ctx.fetchImpl
  });

  if (status >= 400) {
    throw new ToolError({
      code: "UPSTREAM_UNAVAILABLE",
      message: `PRH YTJ search returned HTTP ${status}`,
      recoveryHint: "Verify search parameters or retry shortly.",
      retryable: true
    });
  }

  const hits: CompanySearchHit[] = (data?.companies ?? [])
    .slice(0, opts.limit)
    .filter((c) => Boolean(c.businessId?.value))
    .map((c) => {
      const activeName =
        c.names?.find((n) => n.type === "1" && !n.endDate) ??
        c.names?.find((n) => n.type === "1" && n.version === 1) ??
        c.names?.[0];
      const activeForm = c.companyForms?.find((f) => !f.endDate) ?? c.companyForms?.[0];
      const addr = c.addresses?.find((a) => a.type === 1) ?? c.addresses?.[0];
      const cityFi =
        addr?.postOffices?.find((p) => p.languageCode === "1")?.city ?? addr?.postOffices?.[0]?.city;
      const tradeRegister = (c.registeredEntries ?? []).some(
        (e) => e.register === "1" && !e.endDate
      );

      return {
        country: "FI",
        companyId: c.businessId!.value!,
        name: sanitizeText(activeName?.name ?? c.businessId!.value!, 160),
        legalForm: pickDescription(activeForm?.descriptions),
        city: sanitizeOptional(cityFi, 80),
        industryCode: c.mainBusinessLine?.type ?? null,
        status: resolvePrhCompanyStatus(c, tradeRegister)
      };
    });

  const payload = { totalResults: data?.totalResults ?? hits.length, companies: hits };
  await ctx.cache.set(cacheKey, payload, 21_600);
  return { ...payload, cached: false };
}
