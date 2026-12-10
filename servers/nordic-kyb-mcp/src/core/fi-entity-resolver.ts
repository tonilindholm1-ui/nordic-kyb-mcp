import { MemoryTtlCache, sanitizeOptional, ToolError } from "@jarvis-marketplace/mcp-kit";
import { searchPrhYtjCompanies, type CompanySearchHit } from "../providers/prh-ytj.js";
import type { ProviderContext } from "../providers/types.js";
import { normalizeFiBusinessId } from "./validators.js";

export const FI_RESOLVED_COMPANY_PRICE_USD = 0.05;
export const FI_BILLING_EVENT = "resolved-company" as const;
export const MAX_FI_BATCH_ROWS = 500;

export const ALLOWED_WRITE_FIELDS = [
  "officialName",
  "businessId",
  "registryStatus",
  "sourceRef",
  "checkedAt"
] as const;

export type AllowedWriteField = (typeof ALLOWED_WRITE_FIELDS)[number];

export type FiResolutionStatus =
  | "resolved"
  | "resolved_duplicate_entity"
  | "already_resolved"
  | "needs_review"
  | "not_found"
  | "source_error"
  | "budget_exceeded";

export type FiBillingDecision = "charge" | "free_exception" | "preview" | "budget_exceeded";

export interface FiInputRow {
  rowId?: string;
  name?: string;
  companyName?: string;
  title?: string;
  businessId?: string;
  ytunnus?: string;
  city?: string;
  address?: string;
  postalCode?: string;
  domain?: string;
  website?: string;
  [key: string]: unknown;
}

export interface FiSearchHit extends CompanySearchHit {
  auxiliaryNames?: string[];
  previousNames?: string[];
  sourceRef?: string;
}

export type FiSearchFn = (
  opts: { name?: string; location?: string; businessLine?: string; limit: number },
  ctx: ProviderContext
) => Promise<{ totalResults: number; companies: FiSearchHit[]; cached: boolean }>;

export type FiDatasetFetcher = (datasetId: string, clientId: string) => Promise<FiInputRow[]>;

export interface FiBatchInput {
  clientId: string;
  batchId?: string;
  csvText?: string;
  rows?: FiInputRow[];
  datasetId?: string;
  maxBatchBudgetUsd?: number;
  previewOnly?: boolean;
  previewLimit?: number;
  allowedWriteFields?: AllowedWriteField[];
  now?: () => Date;
}

export interface FiBatchDeps {
  searchFn?: FiSearchFn;
  datasetFetcher?: FiDatasetFetcher;
  providerContext?: ProviderContext;
}

export interface FiResolvedRow {
  rowId: string;
  officialName: string | null;
  businessId: string | null;
  registryStatus: string | null;
  sourceRef: string | null;
  checkedAt: string;
  reason: string;
  resolutionStatus: FiResolutionStatus;
  billingDecision: FiBillingDecision;
  billingEvent: typeof FI_BILLING_EVENT | null;
  chargedAmountUsd: number;
  allowedWriteFields: AllowedWriteField[];
}

export interface FiBatchSummary {
  clientId: string;
  batchId: string;
  inputTotalRows: number;
  maxBatchRows: number;
  truncated: boolean;
  skippedCount: number;
  skippedRowIds: string[];
  truncationNote: string | null;
  totalRows: number;
  processedRows: number;
  resolvedCount: number;
  billableResolvedCount: number;
  duplicateEntityCount: number;
  alreadyResolvedCount: number;
  needsReviewCount: number;
  notFoundCount: number;
  sourceErrorCount: number;
  budgetExceededCount: number;
  totalChargedUsd: number;
  previewOnly: boolean;
}

export interface FiBatchResult {
  summary: FiBatchSummary;
  rows: FiResolvedRow[];
}

const CHAIN_BRAND_PATTERNS: readonly RegExp[] = [
  /\bk-?market\b/i,
  /\bk-?supermarket\b/i,
  /\bk-?citymarket\b/i,
  /\br-?kioski\b/i,
  /\bsubway\b/i,
  /\bhesburger\b/i,
  /\bole\.?fit\b/i,
  /\bkotipizza\b/i,
  /\bs-?market\b/i,
  /\bsale\b/i,
  /\balepa\b/i,
  /\bprisma\b/i,
  /\babc\b/i,
  /\bneste\b/i,
  /\bshell\b/i,
  /\bst1\b/i,
  /\bteboil\b/i,
  /\bmcdonald'?s\b/i,
  /\bburger\s+king\b/i,
  /\bespresso\s+house\b/i,
  /\brobert'?s\s+coffee\b/i,
  /\bpicnic\b/i,
  /\btokmanni\b/i,
  /\bmotonet\b/i,
  /\bgigantti\b/i,
  /\bpower\b/i,
  /\bspecsavers\b/i,
  /\bintersport\b/i,
  /\bk-?rauta\b/i
];

const SHARED_DOMAINS = new Set<string>([
  "k-ruoka.fi",
  "kesko.fi",
  "r-kioski.fi",
  "subway.fi",
  "subway.com",
  "hesburger.fi",
  "ole.fit",
  "kotipizza.fi",
  "s-kanava.fi",
  "abcasemat.fi",
  "neste.fi",
  "st1.fi",
  "teboil.fi",
  "mcdonalds.fi",
  "burgerking.fi",
  "tokmanni.fi",
  "motonet.fi",
  "gigantti.fi",
  "power.fi",
  "facebook.com",
  "instagram.com",
  "linkedin.com",
  "gmail.com",
  "outlook.com",
  "hotmail.com",
  "icloud.com",
  "yahoo.com"
]);

const LEGAL_FORM_SUFFIX_RE =
  /\b(oyj|oy|abp|ab|ky|ay|osk|tmi|toiminimi|as\s+oy|koy|ry|rf|säätiö)\b/gi;

function normalizeText(value: string | undefined | null): string {
  if (!value) return "";
  return value
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{N}\s.-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripLegalSuffixes(value: string): string {
  return normalizeText(value)
    .replace(LEGAL_FORM_SUFFIX_RE, " ")
    .replace(/[.,-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractDomain(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  try {
    const withProto = /^https?:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
    const hostname = new URL(withProto).hostname.replace(/^www\./, "");
    return hostname || null;
  } catch {
    const clean = trimmed.replace(/^www\./, "").split("/")[0] ?? "";
    return clean.includes(".") ? clean : null;
  }
}

function hasLegalFormSuffix(name: string): boolean {
  LEGAL_FORM_SUFFIX_RE.lastIndex = 0;
  return LEGAL_FORM_SUFFIX_RE.test(name);
}

function isChainBrandName(name: string): boolean {
  return CHAIN_BRAND_PATTERNS.some((pattern) => pattern.test(name));
}

function isSharedDomain(domainOrUrl: string | undefined | null): boolean {
  const domain = extractDomain(domainOrUrl);
  return domain !== null && SHARED_DOMAINS.has(domain);
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      fields.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

/**
 * Parses CSV text into input rows using the header row.
 */
export function parseFiCsvRows(csvText: string): FiInputRow[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return [];

  const headers = parseCsvLine(lines[0]!);
  const rows: FiInputRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = parseCsvLine(lines[i]!);
    const row: FiInputRow = {};
    for (let j = 0; j < headers.length; j++) {
      const key = headers[j]!;
      if (key) {
        row[key] = values[j] ?? "";
      }
    }
    rows.push(row);
  }
  return rows;
}

function resolveWriteFieldsWhitelist(requested?: AllowedWriteField[]): AllowedWriteField[] {
  if (!requested || requested.length === 0) {
    return [...ALLOWED_WRITE_FIELDS];
  }
  const allowedSet = new Set<string>(ALLOWED_WRITE_FIELDS);
  return requested.filter((f): f is AllowedWriteField => allowedSet.has(f));
}

function getRowName(row: FiInputRow): string {
  const raw = row.name ?? row.companyName ?? row.title ?? "";
  return typeof raw === "string" ? raw.trim() : "";
}

function getRowBusinessId(row: FiInputRow): string {
  const raw = row.businessId ?? row.ytunnus ?? "";
  return typeof raw === "string" ? raw.trim() : "";
}

function getRowCity(row: FiInputRow): string {
  const raw = row.city ?? "";
  return typeof raw === "string" ? raw.trim() : "";
}

interface CandidateMatch {
  hit: FiSearchHit;
  matchType: "exact_legal" | "stripped_legal" | "auxiliary" | "previous";
  cityMatched: boolean;
}

function evaluateCandidate(
  inputName: string,
  inputCity: string,
  hit: FiSearchHit
): CandidateMatch | null {
  const normInput = normalizeText(inputName);
  const strippedInput = stripLegalSuffixes(inputName);
  const normHit = normalizeText(hit.name);
  const strippedHit = stripLegalSuffixes(hit.name);
  const normCity = normalizeText(inputCity);
  const normHitCity = normalizeText(hit.city);
  const cityMatched = Boolean(normCity && normHitCity && normCity === normHitCity);

  // If both cities are provided and differ, reject candidate to avoid false matches.
  if (normCity && normHitCity && normCity !== normHitCity) {
    return null;
  }

  if (normInput && normInput === normHit) {
    return { hit, matchType: "exact_legal", cityMatched };
  }
  if (strippedInput && strippedInput.length >= 3 && strippedInput === strippedHit) {
    return { hit, matchType: "stripped_legal", cityMatched };
  }
  if (hit.auxiliaryNames?.some((aux) => stripLegalSuffixes(aux) === strippedInput)) {
    return { hit, matchType: "auxiliary", cityMatched };
  }
  if (hit.previousNames?.some((prev) => stripLegalSuffixes(prev) === strippedInput)) {
    return { hit, matchType: "previous", cityMatched };
  }
  return null;
}

function buildResolvedRow(
  params: Omit<FiResolvedRow, "allowedWriteFields">,
  allowedWriteFields: AllowedWriteField[]
): FiResolvedRow {
  return {
    ...params,
    allowedWriteFields
  };
}

async function loadInputRows(input: FiBatchInput, deps: FiBatchDeps): Promise<FiInputRow[]> {
  if (Array.isArray(input.rows)) {
    return input.rows;
  }
  if (typeof input.csvText === "string") {
    return parseFiCsvRows(input.csvText);
  }
  if (input.datasetId) {
    if (!deps.datasetFetcher) {
      throw new ToolError({
        code: "INVALID_INPUT",
        message: "datasetFetcher dependency is required when resolving an Apify datasetId.",
        recoveryHint: "Provide deps.datasetFetcher(datasetId, clientId) or pass rows/csvText."
      });
    }
    return deps.datasetFetcher(input.datasetId, input.clientId);
  }
  throw new ToolError({
    code: "INVALID_INPUT",
    message: "Provide rows, csvText, or datasetId to resolveFiCompanyBatch.",
    recoveryHint: "Pass one of rows, csvText, or datasetId."
  });
}

/**
 * Resolves a batch of Finnish companies against PRH/YTJ with strict clientId isolation,
 * chain/franchise safety rules, per-entity billing deduplication, and budget capping.
 */
export async function resolveFiCompanyBatch(
  input: FiBatchInput,
  deps: FiBatchDeps = {}
): Promise<FiBatchResult> {
  if (!input.clientId || !input.clientId.trim()) {
    throw new ToolError({
      code: "INVALID_INPUT",
      message: "clientId is required for strict tenant isolation.",
      recoveryHint: "Provide a non-empty clientId."
    });
  }

  const clientId = input.clientId.trim();
  const batchId = input.batchId?.trim() || `batch-${Date.now()}`;
  const nowFn = input.now ?? (() => new Date());
  const previewOnly = Boolean(input.previewOnly);
  const allowedWriteFields = resolveWriteFieldsWhitelist(input.allowedWriteFields);

  const rawRows = await loadInputRows(input, deps);
  const inputTotalRows = rawRows.length;
  const truncated = inputTotalRows > MAX_FI_BATCH_ROWS;
  const cappedRows = truncated ? rawRows.slice(0, MAX_FI_BATCH_ROWS) : rawRows;
  const skippedRows = truncated ? rawRows.slice(MAX_FI_BATCH_ROWS) : [];
  const skippedRowIds = skippedRows.map(
    (row, idx) => (typeof row.rowId === "string" && row.rowId.trim()) || `row-${MAX_FI_BATCH_ROWS + idx + 1}`
  );
  const skippedCount = skippedRows.length;
  const truncationNote = truncated
    ? `Input contained ${inputTotalRows} rows; capped at MAX_FI_BATCH_ROWS (${MAX_FI_BATCH_ROWS}). ${skippedCount} row(s) were skipped before PRH lookup or billing.`
    : null;

  const DEFAULT_PREVIEW_LIMIT = 5;
  const MAX_PREVIEW_LIMIT = 10;
  const requestedPreviewLimit =
    typeof input.previewLimit === "number" && Number.isFinite(input.previewLimit) && input.previewLimit > 0
      ? Math.floor(input.previewLimit)
      : DEFAULT_PREVIEW_LIMIT;
  const limit = previewOnly
    ? Math.min(cappedRows.length, MAX_PREVIEW_LIMIT, requestedPreviewLimit)
    : cappedRows.length;
  const rowsToProcess = cappedRows.slice(0, limit);

  const searchFn: FiSearchFn = deps.searchFn ?? searchPrhYtjCompanies;
  const ctx: ProviderContext = deps.providerContext ?? {
    cache: new MemoryTtlCache()
  };

  const billedEntities = new Set<string>();
  let totalChargedUsd = 0;

  const outputRows: FiResolvedRow[] = [];

  for (let i = 0; i < rowsToProcess.length; i++) {
    const row = rowsToProcess[i]!;
    const rowId = (typeof row.rowId === "string" && row.rowId.trim()) || `row-${i + 1}`;
    const checkedAt = nowFn().toISOString();
    const rawBusinessId = getRowBusinessId(row);
    const inputName = getRowName(row);
    const inputCity = getRowCity(row);
    const inputDomain =
      (typeof row.domain === "string" ? row.domain : null) ??
      (typeof row.website === "string" ? row.website : null);

    // 1. Already resolved row (valid Y-tunnus present on input) -> free exception ($0).
    if (rawBusinessId) {
      try {
        const normalized = normalizeFiBusinessId(rawBusinessId);
        outputRows.push(
          buildResolvedRow(
            {
              rowId,
              officialName: sanitizeOptional(inputName || null, 160),
              businessId: normalized.businessId,
              registryStatus: null,
              sourceRef: `input:${normalized.businessId}`,
              checkedAt,
              reason: "Row already contains a valid Finnish Y-tunnus.",
              resolutionStatus: "already_resolved",
              billingDecision: previewOnly ? "preview" : "free_exception",
              billingEvent: null,
              chargedAmountUsd: 0
            },
            allowedWriteFields
          )
        );
        continue;
      } catch {
        // Invalid Y-tunnus on input: fall through to name/city lookup if name exists.
        if (!inputName) {
          outputRows.push(
            buildResolvedRow(
              {
                rowId,
                officialName: null,
                businessId: null,
                registryStatus: null,
                sourceRef: null,
                checkedAt,
                reason: `Invalid Y-tunnus "${rawBusinessId}" and no company name provided.`,
                resolutionStatus: "not_found",
                billingDecision: previewOnly ? "preview" : "free_exception",
                billingEvent: null,
                chargedAmountUsd: 0
              },
              allowedWriteFields
            )
          );
          continue;
        }
      }
    }

    if (!inputName) {
      outputRows.push(
        buildResolvedRow(
          {
            rowId,
            officialName: null,
            businessId: null,
            registryStatus: null,
            sourceRef: null,
            checkedAt,
            reason: "Missing company name and Y-tunnus.",
            resolutionStatus: "not_found",
            billingDecision: previewOnly ? "preview" : "free_exception",
            billingEvent: null,
            chargedAmountUsd: 0
          },
          allowedWriteFields
        )
      );
      continue;
    }

    // 2. Chain/franchise & shared domain safety gate:
    //    Chains or shared domains NEVER prove franchisee identity unless an exact legal name
    //    (with legal form suffix) + city unambiguously matches a single independent entity.
    const chainFlag = isChainBrandName(inputName);
    const sharedDomainFlag = isSharedDomain(inputDomain);
    if ((chainFlag || sharedDomainFlag) && !(hasLegalFormSuffix(inputName) && inputCity)) {
      outputRows.push(
        buildResolvedRow(
          {
            rowId,
            officialName: null,
            businessId: null,
            registryStatus: null,
            sourceRef: null,
            checkedAt,
            reason: chainFlag
              ? "Chain/franchise brand name does not prove franchisee legal entity; requires manual review."
              : "Shared domain does not prove independent legal entity; requires manual review.",
            resolutionStatus: "needs_review",
            billingDecision: previewOnly ? "preview" : "free_exception",
            billingEvent: null,
            chargedAmountUsd: 0
          },
          allowedWriteFields
        )
      );
      continue;
    }

    // 3. Query PRH/YTJ search (with graceful 503/upstream error handling).
    let hits: FiSearchHit[] = [];
    let totalResults = 0;
    try {
      const res = await searchFn(
        {
          name: inputName,
          location: inputCity || undefined,
          limit: 10
        },
        ctx
      );
      hits = res.companies;
      totalResults = res.totalResults;
    } catch (err) {
      const isUpstream =
        err instanceof ToolError &&
        (err.code === "UPSTREAM_UNAVAILABLE" || err.retryable === true);
      outputRows.push(
        buildResolvedRow(
          {
            rowId,
            officialName: null,
            businessId: null,
            registryStatus: null,
            sourceRef: null,
            checkedAt,
            reason: isUpstream
              ? `PRH source unavailable: ${err instanceof Error ? err.message : "503"}`
              : `PRH lookup error: ${err instanceof Error ? err.message : "unknown"}`,
            resolutionStatus: "source_error",
            billingDecision: previewOnly ? "preview" : "free_exception",
            billingEvent: null,
            chargedAmountUsd: 0
          },
          allowedWriteFields
        )
      );
      continue;
    }

    if (totalResults > hits.length) {
      outputRows.push(
        buildResolvedRow(
          {
            rowId,
            officialName: null,
            businessId: null,
            registryStatus: null,
            sourceRef: null,
            checkedAt,
            reason: `PRH search results truncated (${hits.length} of ${totalResults}); requires manual review.`,
            resolutionStatus: "needs_review",
            billingDecision: previewOnly ? "preview" : "free_exception",
            billingEvent: null,
            chargedAmountUsd: 0
          },
          allowedWriteFields
        )
      );
      continue;
    }

    if (hits.length === 0) {
      outputRows.push(
        buildResolvedRow(
          {
            rowId,
            officialName: null,
            businessId: null,
            registryStatus: null,
            sourceRef: null,
            checkedAt,
            reason: `No PRH YTJ candidates found for "${inputName}".`,
            resolutionStatus: "not_found",
            billingDecision: previewOnly ? "preview" : "free_exception",
            billingEvent: null,
            chargedAmountUsd: 0
          },
          allowedWriteFields
        )
      );
      continue;
    }

    const candidates = hits
      .map((hit) => evaluateCandidate(inputName, inputCity, hit))
      .filter((c): c is CandidateMatch => c !== null);

    // Deduplicate candidates by normalized businessId.
    const byId = new Map<string, CandidateMatch>();
    for (const candidate of candidates) {
      try {
        const norm = normalizeFiBusinessId(candidate.hit.companyId);
        if (!byId.has(norm.businessId)) {
          byId.set(norm.businessId, {
            ...candidate,
            hit: { ...candidate.hit, companyId: norm.businessId }
          });
        }
      } catch {
        // Ignore malformed IDs from search results
      }
    }

    const uniqueCandidates = [...byId.values()];
    if (uniqueCandidates.length === 0) {
      outputRows.push(
        buildResolvedRow(
          {
            rowId,
            officialName: null,
            businessId: null,
            registryStatus: null,
            sourceRef: null,
            checkedAt,
            reason: `PRH returned ${hits.length} candidate(s), none matched "${inputName}" unambiguously.`,
            resolutionStatus: "needs_review",
            billingDecision: previewOnly ? "preview" : "free_exception",
            billingEvent: null,
            chargedAmountUsd: 0
          },
          allowedWriteFields
        )
      );
      continue;
    }

    // If multiple distinct entities matched, check if exactly one is ACTIVE while others are dissolved
    // AND exact legal name matched; otherwise mark needs_review ($0) to guarantee zero false matches.
    let chosen: CandidateMatch | null = null;
    if (uniqueCandidates.length === 1) {
      chosen = uniqueCandidates[0]!;
    } else {
      const activeExact = uniqueCandidates.filter(
        (c) => c.hit.status === "ACTIVE" && c.matchType === "exact_legal"
      );
      if (activeExact.length === 1 && inputCity) {
        chosen = activeExact[0]!;
      }
    }

    if (!chosen) {
      outputRows.push(
        buildResolvedRow(
          {
            rowId,
            officialName: null,
            businessId: null,
            registryStatus: null,
            sourceRef: null,
            checkedAt,
            reason: `Ambiguous match: ${uniqueCandidates.length} distinct entities matched "${inputName}".`,
            resolutionStatus: "needs_review",
            billingDecision: previewOnly ? "preview" : "free_exception",
            billingEvent: null,
            chargedAmountUsd: 0
          },
          allowedWriteFields
        )
      );
      continue;
    }

    // If chain/shared-domain flagged and chosen match was not exact legal + city, block to needs_review.
    if ((chainFlag || sharedDomainFlag) && !(chosen.matchType === "exact_legal" && chosen.cityMatched)) {
      outputRows.push(
        buildResolvedRow(
          {
            rowId,
            officialName: null,
            businessId: null,
            registryStatus: null,
            sourceRef: null,
            checkedAt,
            reason: "Chain or shared-domain candidate lacked exact legal name + city confirmation.",
            resolutionStatus: "needs_review",
            billingDecision: previewOnly ? "preview" : "free_exception",
            billingEvent: null,
            chargedAmountUsd: 0
          },
          allowedWriteFields
        )
      );
      continue;
    }

    const resolvedId = chosen.hit.companyId;
    const dedupKey = `${clientId}:${batchId}:${resolvedId}`;
    const sourceRef = chosen.hit.sourceRef ?? `prh-ytj:${resolvedId}`;

    // 4. Per-entity billing deduplication within (clientId, batchId, resolvedBusinessId).
    if (billedEntities.has(dedupKey)) {
      outputRows.push(
        buildResolvedRow(
          {
            rowId,
            officialName: chosen.hit.name,
            businessId: resolvedId,
            registryStatus: chosen.hit.status,
            sourceRef,
            checkedAt,
            reason: `Duplicate legal entity ${resolvedId} in same batch (already billed once).`,
            resolutionStatus: "resolved_duplicate_entity",
            billingDecision: previewOnly ? "preview" : "free_exception",
            billingEvent: null,
            chargedAmountUsd: 0
          },
          allowedWriteFields
        )
      );
      continue;
    }

    // 5. Preview mode check.
    if (previewOnly) {
      billedEntities.add(dedupKey);
      outputRows.push(
        buildResolvedRow(
          {
            rowId,
            officialName: chosen.hit.name,
            businessId: resolvedId,
            registryStatus: chosen.hit.status,
            sourceRef,
            checkedAt,
            reason: `Preview match (${chosen.matchType}); not billed in previewOnly mode.`,
            resolutionStatus: "resolved",
            billingDecision: "preview",
            billingEvent: null,
            chargedAmountUsd: 0
          },
          allowedWriteFields
        )
      );
      continue;
    }

    // 6. Batch budget cap check.
    if (
      typeof input.maxBatchBudgetUsd === "number" &&
      totalChargedUsd + FI_RESOLVED_COMPANY_PRICE_USD > input.maxBatchBudgetUsd + 1e-9
    ) {
      outputRows.push(
        buildResolvedRow(
          {
            rowId,
            officialName: null,
            businessId: null,
            registryStatus: null,
            sourceRef: null,
            checkedAt,
            reason: `Batch budget cap ($${input.maxBatchBudgetUsd.toFixed(2)}) reached before resolving row.`,
            resolutionStatus: "budget_exceeded",
            billingDecision: "budget_exceeded",
            billingEvent: null,
            chargedAmountUsd: 0
          },
          allowedWriteFields
        )
      );
      continue;
    }

    billedEntities.add(dedupKey);
    totalChargedUsd = Math.round((totalChargedUsd + FI_RESOLVED_COMPANY_PRICE_USD) * 100) / 100;

    outputRows.push(
      buildResolvedRow(
        {
          rowId,
          officialName: chosen.hit.name,
          businessId: resolvedId,
          registryStatus: chosen.hit.status,
          sourceRef,
          checkedAt,
          reason: `Unambiguously resolved via PRH (${chosen.matchType}).`,
          resolutionStatus: "resolved",
          billingDecision: "charge",
          billingEvent: FI_BILLING_EVENT,
          chargedAmountUsd: FI_RESOLVED_COMPANY_PRICE_USD
        },
        allowedWriteFields
      )
    );
  }

  const summary: FiBatchSummary = {
    clientId,
    batchId,
    inputTotalRows,
    maxBatchRows: MAX_FI_BATCH_ROWS,
    truncated,
    skippedCount,
    skippedRowIds,
    truncationNote,
    totalRows: cappedRows.length,
    processedRows: outputRows.length,
    resolvedCount: outputRows.filter(
      (r) => r.resolutionStatus === "resolved" || r.resolutionStatus === "resolved_duplicate_entity"
    ).length,
    billableResolvedCount: outputRows.filter(
      (r) => r.resolutionStatus === "resolved" && r.billingDecision === "charge"
    ).length,
    duplicateEntityCount: outputRows.filter((r) => r.resolutionStatus === "resolved_duplicate_entity")
      .length,
    alreadyResolvedCount: outputRows.filter((r) => r.resolutionStatus === "already_resolved").length,
    needsReviewCount: outputRows.filter((r) => r.resolutionStatus === "needs_review").length,
    notFoundCount: outputRows.filter((r) => r.resolutionStatus === "not_found").length,
    sourceErrorCount: outputRows.filter((r) => r.resolutionStatus === "source_error").length,
    budgetExceededCount: outputRows.filter((r) => r.resolutionStatus === "budget_exceeded").length,
    totalChargedUsd,
    previewOnly
  };

  return { summary, rows: outputRows };
}
