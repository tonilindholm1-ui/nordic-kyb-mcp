import { fetchJson, sanitizeOptional, sanitizeText, ToolError, type ToolErrorCode } from "@jarvis-marketplace/mcp-kit";
import type { NormalizedNoId } from "../core/validators.js";
import type { CompanySearchHit } from "./prh-ytj.js";
import {
  evaluateFinancialCompleteness,
  type NormalizedCompanyProfile,
  type NormalizedFinancials,
  type ProviderContext
} from "./types.js";

const BRREG_ENHET_URL = "https://data.brreg.no/enhetsregisteret/api/enheter";
const BRREG_REGNSKAP_URL = "https://data.brreg.no/regnskapsregisteret/regnskap";

interface BrregEnhetRaw {
  organisasjonsnummer?: string;
  navn?: string;
  organisasjonsform?: { kode?: string; beskrivelse?: string };
  naeringskode1?: { kode?: string; beskrivelse?: string };
  forretningsadresse?: {
    adresse?: string[];
    postnummer?: string;
    poststed?: string;
    landkode?: string;
  };
  registreringsdatoEnhetsregisteret?: string;
  registrertIMvaregisteret?: boolean;
  konkurs?: boolean;
  underAvvikling?: boolean;
  underTvangsavviklingEllerTvangsopplosning?: boolean;
  slettedato?: string;
}

interface BrregRegnskapRaw {
  valuta?: string;
  regnskapsperiode?: { fraDato?: string; tilDato?: string };
  resultatregnskapResultat?: {
    ordinaertResultatFoerSkattekostnad?: number;
    aarsresultat?: number;
    driftsresultat?: {
      driftsresultat?: number;
      driftsinntekter?: { sumDriftsinntekter?: number; salgsinntekter?: number };
    };
  };
  eiendeler?: { sumEiendeler?: number };
  egenkapitalGjeld?: {
    egenkapital?: { sumEgenkapital?: number };
    gjeldOversikt?: { sumGjeld?: number };
  };
}

export function parseBrregCompany(raw: BrregEnhetRaw, id: NormalizedNoId): NormalizedCompanyProfile {
  if (typeof raw.navn !== "string" || !raw.navn.trim()) {
    throw new ToolError({
      code: "UPSTREAM_INVALID_RESPONSE" as ToolErrorCode,
      message: `Brreg entity record for ${id.orgNumber} is missing a valid non-empty name (navn).`,
      recoveryHint: "Retry shortly or verify Brreg API response.",
      httpStatus: 502
    });
  }

  const hasActiveEvidence =
    !raw.slettedato &&
    (Boolean(raw.registreringsdatoEnhetsregisteret) ||
      Boolean(raw.organisasjonsform?.kode || raw.organisasjonsform?.beskrivelse) ||
      raw.konkurs === false);

  let status: NormalizedCompanyProfile["status"] = "UNKNOWN";
  if (raw.konkurs || raw.underAvvikling || raw.underTvangsavviklingEllerTvangsopplosning) {
    status = "BANKRUPTCY_OR_LIQUIDATION";
  } else if (raw.slettedato) {
    status = "INACTIVE_OR_DISSOLVED";
  } else if (hasActiveEvidence) {
    status = "ACTIVE";
  }

  const street = raw.forretningsadresse?.adresse?.filter(Boolean).join(", ");
  return {
    country: "NO",
    companyId: id.orgNumber,
    vatId: id.vatId,
    name: sanitizeText(raw.navn, 160),
    legalForm: sanitizeOptional(
      raw.organisasjonsform?.beskrivelse ?? raw.organisasjonsform?.kode,
      80
    ),
    status,
    registrationDate: raw.registreringsdatoEnhetsregisteret ?? null,
    industry: {
      code: raw.naeringskode1?.kode ?? null,
      description: sanitizeOptional(raw.naeringskode1?.beskrivelse, 160)
    },
    address: {
      street: sanitizeOptional(street, 120),
      postalCode: raw.forretningsadresse?.postnummer ?? null,
      city: sanitizeOptional(raw.forretningsadresse?.poststed, 80),
      country: raw.forretningsadresse?.landkode ?? "NO"
    },
    registers: {
      tradeRegister: !raw.slettedato,
      vatRegister: raw.registrertIMvaregisteret ?? null,
      prepaymentRegister: null, // Finnish-specific concept
      employerRegister: null
    }
  };
}

export function parseBrregFinancials(
  items: BrregRegnskapRaw[],
  companyName: string | null
): NormalizedFinancials {
  if (!items || items.length === 0) {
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
    return {
      companyName,
      available: false,
      completeness: completenessEval.completeness,
      missingMetrics: completenessEval.missingMetrics,
      note: "No annual accounts found in Brreg Regnskapsregisteret.",
      currency: null,
      periodStart: null,
      periodEnd: null,
      metrics: emptyMetrics,
      source: "BRREG_REGNSKAP_V3"
    };
  }

  const sorted = [...items].sort((a, b) =>
    (b.regnskapsperiode?.tilDato ?? "").localeCompare(a.regnskapsperiode?.tilDato ?? "")
  );
  const r = sorted[0]!;
  const drifts = r.resultatregnskapResultat?.driftsresultat;
  const revenue =
    drifts?.driftsinntekter?.sumDriftsinntekter ?? drifts?.driftsinntekter?.salgsinntekter ?? null;
  const operatingProfit = drifts?.driftsresultat ?? null;
  const profitBeforeTax = r.resultatregnskapResultat?.ordinaertResultatFoerSkattekostnad ?? null;
  const netProfit = r.resultatregnskapResultat?.aarsresultat ?? null;
  const totalAssets = r.eiendeler?.sumEiendeler ?? null;
  const totalEquity = r.egenkapitalGjeld?.egenkapital?.sumEgenkapital ?? null;
  const totalLiabilities = r.egenkapitalGjeld?.gjeldOversikt?.sumGjeld ?? null;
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
    currency: r.valuta ?? "NOK",
    periodStart: r.regnskapsperiode?.fraDato ?? null,
    periodEnd: r.regnskapsperiode?.tilDato ?? null,
    metrics,
    source: "BRREG_REGNSKAP_V3"
  };
}

export async function fetchBrregCompany(
  id: NormalizedNoId,
  ctx: ProviderContext
): Promise<{ profile: NormalizedCompanyProfile; cached: boolean }> {
  const cacheKey = `brreg:enhet:v2:${id.orgNumber}`;
  const cached = await ctx.cache.get<NormalizedCompanyProfile>(cacheKey);
  if (cached) return { profile: cached, cached: true };

  const url = `${BRREG_ENHET_URL}/${encodeURIComponent(id.orgNumber)}`;
  const { status, data } = await fetchJson<BrregEnhetRaw>(url, {
    timeoutMs: 4000,
    fetchImpl: ctx.fetchImpl
  });

  if (status === 404) {
    throw new ToolError({
      code: "ENTITY_NOT_FOUND",
      message: `No Norwegian entity found in Brreg for org.nr ${id.orgNumber}.`,
      recoveryHint: "Verify the 9-digit Norwegian organization number."
    });
  }
  if (status >= 400 || status === 0) {
    throw new ToolError({
      code: "UPSTREAM_UNAVAILABLE",
      message: `Brreg returned HTTP ${status}`,
      recoveryHint: "Retry shortly.",
      retryable: true
    });
  }
  if (!data || typeof data !== "object" || Array.isArray(data) || Object.keys(data).length === 0) {
    throw new ToolError({
      code: "UPSTREAM_INVALID_RESPONSE" as ToolErrorCode,
      message: "Brreg returned an empty or invalid entity payload.",
      recoveryHint: "Retry shortly or verify Brreg API response.",
      httpStatus: 502
    });
  }

  const returnedOrgNr = typeof data.organisasjonsnummer === "string" ? data.organisasjonsnummer.trim() : "";
  if (returnedOrgNr !== id.orgNumber) {
    throw new ToolError({
      code: "UPSTREAM_IDENTITY_MISMATCH" as ToolErrorCode,
      message: `Brreg returned organisasjonsnummer "${returnedOrgNr || "missing"}" which does not match requested "${id.orgNumber}".`,
      recoveryHint: "Verify the 9-digit Norwegian organization number and retry.",
      httpStatus: 502
    });
  }

  const profile = parseBrregCompany(data, id);
  if (profile.status !== "UNKNOWN") {
    await ctx.cache.set(cacheKey, profile, 86_400);
  }
  return { profile, cached: false };
}

export async function fetchBrregFinancials(
  id: NormalizedNoId,
  ctx: ProviderContext
): Promise<{ financials: NormalizedFinancials; cached: boolean }> {
  const cacheKey = `brreg:regnskap:${id.orgNumber}`;
  const cached = await ctx.cache.get<NormalizedFinancials>(cacheKey);
  if (cached) return { financials: cached, cached: true };

  const url = `${BRREG_REGNSKAP_URL}/${encodeURIComponent(id.orgNumber)}`;
  const { status, data } = await fetchJson<BrregRegnskapRaw[]>(url, {
    timeoutMs: 4500,
    fetchImpl: ctx.fetchImpl
  });

  if (status === 404) {
    const empty = parseBrregFinancials([], null);
    await ctx.cache.set(cacheKey, empty, 86_400);
    return { financials: empty, cached: false };
  }
  if (status >= 400 || !Array.isArray(data)) {
    throw new ToolError({
      code: "UPSTREAM_UNAVAILABLE",
      message: `Brreg Regnskapsregisteret returned HTTP ${status}`,
      recoveryHint: "Retry shortly.",
      retryable: true
    });
  }

  const financials = parseBrregFinancials(data, null);
  await ctx.cache.set(cacheKey, financials, 604_800);
  return { financials, cached: false };
}

interface BrregSearchResponse {
  page?: { totalElements?: number };
  _embedded?: { enheter?: BrregEnhetRaw[] };
}

export async function searchBrregCompanies(
  opts: { name?: string; location?: string; businessLine?: string; limit: number },
  ctx: ProviderContext
): Promise<{ totalResults: number; companies: CompanySearchHit[]; cached: boolean }> {
  const params = new URLSearchParams({ size: String(opts.limit) });
  if (opts.name) params.set("navn", opts.name);
  if (opts.location) params.set("forretningsadresse.poststed", opts.location.toUpperCase());
  if (opts.businessLine) params.set("naeringskode", opts.businessLine);

  const cacheKey = `brreg:search:${params.toString()}`;
  const cached = await ctx.cache.get<{ totalResults: number; companies: CompanySearchHit[] }>(cacheKey);
  if (cached) return { ...cached, cached: true };

  const { status, data } = await fetchJson<BrregSearchResponse>(
    `${BRREG_ENHET_URL}?${params.toString()}`,
    { timeoutMs: 4500, fetchImpl: ctx.fetchImpl }
  );

  if (status >= 400) {
    throw new ToolError({
      code: "UPSTREAM_UNAVAILABLE",
      message: `Brreg search returned HTTP ${status}`,
      recoveryHint: "Verify search parameters or retry shortly.",
      retryable: true
    });
  }

  const hits: CompanySearchHit[] = (data?._embedded?.enheter ?? [])
    .slice(0, opts.limit)
    .filter((e) => Boolean(e.organisasjonsnummer))
    .map((e) => ({
      country: "NO",
      companyId: e.organisasjonsnummer!,
      name: sanitizeText(e.navn ?? e.organisasjonsnummer!, 160),
      legalForm: sanitizeOptional(e.organisasjonsform?.beskrivelse ?? e.organisasjonsform?.kode, 80),
      city: sanitizeOptional(e.forretningsadresse?.poststed, 80),
      industryCode: e.naeringskode1?.kode ?? null,
      status:
        e.konkurs || e.underAvvikling || e.underTvangsavviklingEllerTvangsopplosning
          ? "BANKRUPTCY_OR_LIQUIDATION"
          : e.slettedato
            ? "INACTIVE_OR_DISSOLVED"
            : "ACTIVE"
    }));

  const payload = { totalResults: data?.page?.totalElements ?? hits.length, companies: hits };
  await ctx.cache.set(cacheKey, payload, 21_600);
  return { ...payload, cached: false };
}
