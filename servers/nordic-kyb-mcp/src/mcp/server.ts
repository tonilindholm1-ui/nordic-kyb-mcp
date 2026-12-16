import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  formatMcpError,
  type PaymentChannel,
  type TelemetrySink,
  ToolError
} from "@jarvis-marketplace/mcp-kit";
import type { z } from "zod";
import {
  checkNordicCoverage,
  fullDueDiligence,
  getNordicFinancials,
  searchNordicCompanies,
  searchNordicTenders,
  verifyNordicCompany
} from "../core/aggregator.js";
import {
  FI_BILLING_EVENT,
  FI_RESOLVED_COMPANY_PRICE_USD,
  type FiInputRow,
  parseFiCsvRows,
  resolveFiCompanyBatch
} from "../core/fi-entity-resolver.js";
import {
  computeSourceDataHash,
  FiIdempotencyError,
  InMemoryFiResolverIdempotencyStore
} from "../core/fi-resolver-idempotency.js";
import {
  CheckCoverageInputSchema,
  EuSupplierOnboardingAuditInputSchema,
  FullDueDiligenceInputSchema,
  GetFinancialsInputSchema,
  ResolveFiCompanyBatchInputSchema,
  SearchCompaniesInputSchema,
  SearchTendersInputSchema,
  VerifyCompanyInputSchema
} from "../core/schemas.js";
import { runEuSupplierOnboardingAudit } from "../core/onboarding-audit.js";
import type { ProviderContext } from "../providers/types.js";

const fiIdempotencyStore = new InMemoryFiResolverIdempotencyStore();

export interface ToolCatalogEntry {
  name:
    | "check_nordic_coverage"
    | "search_nordic_companies"
    | "verify_nordic_company"
    | "get_nordic_financials"
    | "full_due_diligence"
    | "search_nordic_tenders"
    | "resolve_fi_company_batch"
    | "eu_supplier_onboarding_audit";
  priceUsd: number;
  apifyEvent: string | null;
  description: string;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  inputSchema: z.ZodTypeAny;
  jsonSchema: Record<string, unknown>;
}

/**
 * Concise (< 150 token) agent-optimized tool descriptions with front-loaded intent
 * and explicit DO NOT USE boundaries.
 */
export const NORDIC_KYB_TOOLS: ToolCatalogEntry[] = [
  {
    name: "check_nordic_coverage",
    priceUsd: 0,
    apifyEvent: null,
    description:
      "FREE ($0.00). Validate a Finnish Y-tunnus, Norwegian org.nr, or CPV prefix and check registry coverage before calling paid tools. USE FIRST to verify ID checksums. DO NOT USE to fetch full company data.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: CheckCoverageInputSchema,
    jsonSchema: {
      type: "object",
      properties: {
        country: { type: "string", enum: ["FI", "NO", "SE", "DK", "IS"], description: "ISO-2 Nordic country code (FI, NO, SE, DK, or IS)." },
        companyId: { type: "string", description: "Optional Finnish Y-tunnus or Norwegian Org.nr to validate format and checksum." },
        cpvPrefix: { type: "string", description: "Optional CPV procurement code prefix (e.g. 4531) to validate." }
      },
      required: ["country"]
    }
  },
  {
    name: "search_nordic_companies",
    priceUsd: 0.05,
    apifyEvent: "company-search",
    description:
      "PAID ($0.05). Search Finnish (PRH YTJ) or Norwegian (Brreg) companies by name, city, or NACE industry code. Returns companyId list for KYB or due diligence. DO NOT USE when you already know the exact companyId.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: SearchCompaniesInputSchema,
    jsonSchema: {
      type: "object",
      properties: {
        country: { type: "string", enum: ["FI", "NO"], description: "ISO-2 country code (FI or NO)." },
        name: { type: "string", description: "Company name or partial name to search." },
        location: { type: "string", description: "City or municipality filter." },
        businessLine: { type: "string", description: "NACE industry code or business line filter." },
        limit: { type: "integer", minimum: 1, maximum: 25, default: 10, description: "Maximum number of results to return (1-25, default 10)." }
      },
      required: ["country"]
    }
  },
  {
    name: "verify_nordic_company",
    priceUsd: 0.08,
    apifyEvent: "company-kyb-verified",
    description:
      "PAID ($0.08). Fetch deterministic KYB compliance profile for a Finnish (PRH YTJ) or Norwegian (Brreg) company: legal status, tax/VAT/prepayment registers, live EU VIES, Peppol e-invoicing, and risk_flags. DO NOT USE for financial statements.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: VerifyCompanyInputSchema,
    jsonSchema: {
      type: "object",
      properties: {
        country: { type: "string", enum: ["FI", "NO"], description: "ISO-2 country code (FI or NO)." },
        companyId: { type: "string", description: "Finnish Y-tunnus (e.g. 0112038-9) or Norwegian Org.nr (9 digits)." },
        includeVies: { type: "boolean", default: true, description: "Whether to perform live EU VIES VAT verification (default true)." },
        includePeppol: { type: "boolean", default: true, description: "Whether to check Peppol Directory registration (default true)." },
        parentOrderId: { type: "string", description: "Optional opaque parent order reference." },
        offerId: { type: "string", description: "Optional opaque offer_id from prior step." }
      },
      required: ["country", "companyId"]
    }
  },
  {
    name: "get_nordic_financials",
    priceUsd: 0.12,
    apifyEvent: "company-financials",
    description:
      "PAID ($0.12). Fetch official latest financial statement metrics (revenue, operating profit, net profit, assets, equity, equityRatioPct) from PRH XBRL (FI) or Brreg Regnskap (NO). DO NOT USE for basic registration status or tenders.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: GetFinancialsInputSchema,
    jsonSchema: {
      type: "object",
      properties: {
        country: { type: "string", enum: ["FI", "NO"], description: "ISO-2 country code (FI or NO)." },
        companyId: { type: "string", description: "Finnish Y-tunnus or Norwegian Org.nr." }
      },
      required: ["country", "companyId"]
    }
  },
  {
    name: "full_due_diligence",
    priceUsd: 0.15,
    apifyEvent: "company-full-dd",
    description:
      "PAID ($0.15). One-call complete B2B due diligence for FI/NO companies: combines KYB registers, EU VIES, Peppol, official financial statements, risk_flags, and deterministic dd_verdict (PASS/REVIEW/HIGH_RISK) + dd_score. Best value when both KYB and financials are needed.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: FullDueDiligenceInputSchema,
    jsonSchema: {
      type: "object",
      properties: {
        country: { type: "string", enum: ["FI", "NO"], description: "ISO-2 country code (FI or NO)." },
        companyId: { type: "string", description: "Finnish Y-tunnus or Norwegian Org.nr." }
      },
      required: ["country", "companyId"]
    }
  },
  {
    name: "search_nordic_tenders",
    priceUsd: 0.05,
    apifyEvent: "tender-search",
    description:
      "PAID ($0.05). Search active Nordic public procurement notices (FI, NO, SE, DK, IS) via EU TED API v3 (+ Finnish Hilma when configured). Filter by CPV prefix, keyword, and date. DO NOT USE for private company KYB checks.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: SearchTendersInputSchema,
    jsonSchema: {
      type: "object",
      properties: {
        countries: {
          type: "array",
          items: { type: "string", enum: ["FI", "NO", "SE", "DK", "IS"] },
          default: ["FI", "NO"],
          description: "List of Nordic ISO-2 country codes to search (default ['FI', 'NO'])."
        },
        keyword: { type: "string", description: "Optional search keyword for tender title or description." },
        cpvPrefix: { type: "string", description: "Optional CPV procurement category prefix (e.g. 4531)." },
        publishedAfter: { type: "string", description: "Optional earliest publication date (YYYY-MM-DD)." },
        limit: { type: "integer", minimum: 1, maximum: 25, default: 10, description: "Maximum number of tender notices to return (1-25, default 10)." }
      }
    }
  },
  {
    name: "resolve_fi_company_batch",
    priceUsd: FI_RESOLVED_COMPANY_PRICE_USD,
    apifyEvent: FI_BILLING_EVENT,
    description:
      "PAID ($0.05 per resolved company; $0.00 for preview/chains/not_found/already_resolved). Resolve Finnish companies (name/city/domain -> official PRH Y-tunnus) with zero false matches, chain/franchise safety, and per-entity dedup. MCP/x402 single call supports up to 5 rows; use Apify Actor batch for up to 500 rows or Apify datasetId.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: ResolveFiCompanyBatchInputSchema,
    jsonSchema: {
      type: "object",
      properties: {
        clientId: { type: "string", description: "Caller client identifier for idempotency and audit isolation." },
        batchId: { type: "string", description: "Optional batch identifier for grouping and replay." },
        idempotencyKey: { type: "string", description: "Optional idempotency key to safely replay a batch without double-billing." },
        rows: {
          type: "array",
          maxItems: 5,
          items: { type: "object", additionalProperties: true },
          description: "Array of up to 5 company input objects (name, city, domain, etc.) to resolve."
        },
        csvText: { type: "string", description: "Optional CSV text containing company rows when rows array is not provided." },
        maxBatchBudgetUsd: { type: "number", minimum: 0, description: "Optional maximum USDC budget cap for this batch." },
        previewOnly: { type: "boolean", default: false, description: "If true, returns resolution preview without billing (default false)." },
        previewLimit: { type: "integer", minimum: 1, maximum: 10, default: 5, description: "Maximum number of preview rows to return (1-10, default 5)." },
        allowedWriteFields: {
          type: "array",
          items: {
            type: "string",
            enum: ["officialName", "businessId", "registryStatus", "sourceRef", "checkedAt"]
          },
          description: "Optional whitelist of output fields to include in resolved records."
        }
      },
      required: ["clientId"]
    }
  },
  {
    name: "eu_supplier_onboarding_audit",
    priceUsd: 0.45,
    apifyEvent: "eu-supplier-onboarding-audit",
    description:
      "Composite EU & Nordic supplier onboarding audit ($0.45): official PRH/Brreg KYB, EU VIES, Peppol readiness, latest financials, optional IBAN MOD-97 check, and a signed GO/HOLD/REJECT audit receipt ($0.00 on mandatory outage).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: EuSupplierOnboardingAuditInputSchema,
    jsonSchema: {
      type: "object",
      properties: {
        country: { type: "string", enum: ["FI", "NO"], description: "Supplier country code: FI or NO." },
        companyId: { type: "string", description: "Finnish Y-tunnus (0112038-9) or Norwegian org.nr (923609016)." },
        iban: { type: "string", description: "Optional supplier IBAN for MOD-97 checksum and country match check." },
        requiredPeppolProfile: { type: "string", description: "Optional expected Peppol profile (e.g. BIS_BILLING_3_0)." },
        includeFinancials: { type: "boolean", default: true, description: "Include latest PRH XBRL / Brreg Regnskap financials (default true)." }
      },
      required: ["country", "companyId"]
    }
  }
];

export interface KybBillingDecision {
  billable: boolean;
  priceUsd: number;
  reason: string;
}

export function evaluateKybBillingDecision(
  toolName: string,
  ok: boolean,
  payload: Record<string, unknown>,
  priceUsd: number
): KybBillingDecision {
  if (!ok) {
    return { billable: false, priceUsd: 0, reason: "tool_error" };
  }
  if (priceUsd <= 0) {
    return { billable: false, priceUsd: 0, reason: "free_tool" };
  }

  if (toolName === "resolve_fi_company_batch") {
    const summary = payload.summary as
      | { billableResolvedCount?: number; totalChargedUsd?: number }
      | undefined;
    const billableCount = Number(summary?.billableResolvedCount ?? 0);
    if (Boolean(payload.fromCache)) {
      return { billable: false, priceUsd: 0, reason: "cached_idempotent_replay" };
    }
    if (billableCount <= 0) {
      return { billable: false, priceUsd: 0, reason: "no_billable_resolutions" };
    }
    const totalCharged = Number(summary?.totalChargedUsd ?? priceUsd);
    return {
      billable: true,
      priceUsd: totalCharged > 0 ? totalCharged : priceUsd,
      reason: "delivered"
    };
  }

  if (toolName === "full_due_diligence") {
    const missingSources = Array.isArray(payload.missing_sources)
      ? (payload.missing_sources as unknown[]).map(String)
      : [];
    const financialsAvailable =
      (payload.financials as { available?: boolean } | undefined)?.available !== false;
    const viesStatus = (payload.kyb as { sources_status?: { vies?: string } } | undefined)
      ?.sources_status?.vies;

    const reasons = [...missingSources];
    if (!financialsAvailable && !reasons.includes("financial_statements")) {
      reasons.push("financial_statements");
    }
    if (viesStatus === "unavailable" && !reasons.includes("eu_vies")) {
      reasons.push("eu_vies");
    }

    if (
      payload.dd_verdict === "INCOMPLETE_DATA" ||
      missingSources.length > 0 ||
      !financialsAvailable ||
      viesStatus === "unavailable"
    ) {
      return {
        billable: false,
        priceUsd: 0,
        reason: `incomplete_data:${reasons.length > 0 ? reasons.join(",") : "unknown"}`
      };
    }
    return { billable: true, priceUsd, reason: "delivered" };
  }

  if (toolName === "verify_nordic_company") {
    if (payload.status === "UNKNOWN") {
      return { billable: false, priceUsd: 0, reason: "unknown_company_status" };
    }
    const viesStatus = (payload.sources_status as { vies?: string } | undefined)?.vies;
    if (viesStatus === "unavailable") {
      return { billable: false, priceUsd: 0, reason: "vies_unavailable" };
    }
    return { billable: true, priceUsd, reason: "delivered" };
  }

  if (toolName === "get_nordic_financials") {
    if (payload.available === false) {
      return { billable: false, priceUsd: 0, reason: "financials_unavailable" };
    }
    return { billable: true, priceUsd, reason: "delivered" };
  }

  if (payload.available === false) {
    return { billable: false, priceUsd: 0, reason: "data_unavailable" };
  }

  return { billable: true, priceUsd, reason: "delivered" };
}

export async function executeTool(
  toolName: string,
  rawArgs: unknown,
  ctx: ProviderContext,
  opts: { telemetry?: TelemetrySink; paymentChannel?: PaymentChannel; txHash?: string; signingSecret?: string } = {}
): Promise<{
  ok: boolean;
  billable: boolean;
  payload: Record<string, unknown>;
  priceUsd: number;
  apifyEvent: string | null;
  onSettlementConfirmed?: (txHash?: string) => Promise<void> | void;
  onSettlementFailed?: (reason?: string) => Promise<void> | void;
}> {
  const started = Date.now();
  const entry = NORDIC_KYB_TOOLS.find((t) => t.name === toolName);
  if (!entry) {
    const errOut = formatMcpError(
      new ToolError({
        code: "INVALID_INPUT",
        message: `Unknown tool: ${toolName}`,
        recoveryHint: "Call tools/list to inspect available tools."
      })
    );
    return {
      ok: false,
      billable: false,
      payload: errOut as unknown as Record<string, unknown>,
      priceUsd: 0,
      apifyEvent: null
    };
  }

  try {
    const parsed = entry.inputSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      throw new ToolError({
        code: "INVALID_INPUT",
        message: `Invalid tool arguments: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
        recoveryHint: "Fix parameter types/format according to tool inputSchema."
      });
    }

    let result: Record<string, unknown>;
    let onSettlementConfirmed: ((txHash?: string) => Promise<void> | void) | undefined;
    let onSettlementFailed: ((reason?: string) => Promise<void> | void) | undefined;
    switch (entry.name) {
      case "check_nordic_coverage":
        result = checkNordicCoverage(parsed.data);
        break;
      case "search_nordic_companies":
        result = await searchNordicCompanies(parsed.data, ctx);
        break;
      case "verify_nordic_company":
        result = await verifyNordicCompany(parsed.data, ctx);
        break;
      case "get_nordic_financials":
        result = await getNordicFinancials(parsed.data, ctx);
        break;
      case "full_due_diligence":
        result = await fullDueDiligence(parsed.data, ctx);
        break;
      case "search_nordic_tenders":
        result = await searchNordicTenders(parsed.data, ctx);
        break;
      case "resolve_fi_company_batch": {
        const batchArgs = parsed.data as z.infer<typeof ResolveFiCompanyBatchInputSchema>;
        const parsedRows = Array.isArray(batchArgs.rows)
          ? (batchArgs.rows as FiInputRow[])
          : typeof batchArgs.csvText === "string"
            ? parseFiCsvRows(batchArgs.csvText)
            : null;
        if (!parsedRows) {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: "Provide rows or csvText to resolve_fi_company_batch.",
            recoveryHint: "Pass rows (up to 5) or csvText, or use the Apify Actor batch mode for datasetId / up to 500 rows."
          });
        }
        if (opts.paymentChannel === "x402" && !batchArgs.previewOnly && parsedRows.length > 1) {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: `Fixed-price x402 call ($0.05) supports 1 company per request so charge matches summary.totalChargedUsd (received ${parsedRows.length}).`,
            recoveryHint: "Send 1 row per x402 call, set previewOnly:true (up to 5 rows, $0), or use Apify Actor action resolve_fi_company_batch (up to 500 rows, $0.05/resolved)."
          });
        }
        if (parsedRows.length > 5) {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: `Single MCP/x402 call supports up to 5 rows (received ${parsedRows.length}).`,
            recoveryHint: "Use Apify Actor action resolve_fi_company_batch for batches up to 500 rows or Apify datasetId."
          });
        }

        const runBatch = () =>
          resolveFiCompanyBatch(
            {
              clientId: batchArgs.clientId,
              batchId: batchArgs.batchId,
              rows: parsedRows,
              maxBatchBudgetUsd: batchArgs.maxBatchBudgetUsd,
              previewOnly: batchArgs.previewOnly,
              previewLimit: batchArgs.previewLimit,
              allowedWriteFields: batchArgs.allowedWriteFields
            },
            { providerContext: ctx }
          );

        if (batchArgs.idempotencyKey) {
          const sourceDataHash = computeSourceDataHash({
            rows: parsedRows,
            previewOnly: batchArgs.previewOnly,
            previewLimit: batchArgs.previewLimit,
            maxBatchBudgetUsd: batchArgs.maxBatchBudgetUsd
          });
          try {
            const prep = await fiIdempotencyStore.preparePendingOrder(
              batchArgs.clientId,
              batchArgs.idempotencyKey,
              sourceDataHash
            );
            if (prep.status === "settled") {
              result = {
                ok: true,
                fromCache: true,
                joinedInFlight: prep.joinedInFlight,
                ...(prep.record.result as unknown as Record<string, unknown>)
              };
            } else {
              let batchResult;
              try {
                batchResult = await runBatch();
              } catch (batchErr) {
                await prep.abort();
                throw batchErr;
              }
              const billableCount = Number(batchResult.summary.billableResolvedCount ?? 0);
              if (opts.paymentChannel === "x402" && billableCount > 0) {
                onSettlementConfirmed = async (txHash) => {
                  await prep.commit(batchResult, txHash?.trim() || "x402-settled");
                };
                onSettlementFailed = async () => {
                  await prep.abort();
                };
              } else {
                await prep.commit(
                  batchResult,
                  billableCount > 0 ? (opts.txHash ?? "mcp-exec") : null
                );
              }
              result = {
                ok: true,
                fromCache: false,
                joinedInFlight: false,
                ...(batchResult as unknown as Record<string, unknown>)
              };
            }
          } catch (idempErr) {
            if (idempErr instanceof FiIdempotencyError) {
              throw new ToolError({
                code: "INVALID_INPUT",
                message: `${idempErr.code}: ${idempErr.message}`,
                recoveryHint: "Use a new idempotencyKey when changing input rows or check client budget."
              });
            }
            throw idempErr;
          }
        } else {
          const batchResult = await runBatch();
          result = {
            ok: true,
            ...(batchResult as unknown as Record<string, unknown>)
          };
        }
        break;
      }
      case "eu_supplier_onboarding_audit": {
        result = (await runEuSupplierOnboardingAudit(
          parsed.data as z.infer<typeof EuSupplierOnboardingAuditInputSchema>,
          ctx,
          { signingSecret: opts.signingSecret }
        )) as unknown as Record<string, unknown>;
        break;
      }
    }

    const decision = evaluateKybBillingDecision(entry.name, true, result, entry.priceUsd);
    if (result.available === undefined) {
      result.available = decision.billable;
    }
    result.billing_decision = {
      billable: decision.billable,
      price_usd: decision.priceUsd,
      reason: decision.reason
    };

    opts.telemetry?.record({
      timestamp: new Date().toISOString(),
      tool: entry.name,
      durationMs: Date.now() - started,
      cacheHit: Boolean(result.cached || result.fromCache),
      success: true,
      paymentChannel: entry.priceUsd === 0 ? "free" : (opts.paymentChannel ?? "disabled_dev"),
      amountUsd: decision.priceUsd,
      txHash: opts.txHash
    });

    return {
      ok: true,
      billable: decision.billable,
      payload: result,
      priceUsd: decision.priceUsd,
      apifyEvent: entry.apifyEvent,
      onSettlementConfirmed,
      onSettlementFailed
    };
  } catch (err) {
    const formatted = formatMcpError(err);
    opts.telemetry?.record({
      timestamp: new Date().toISOString(),
      tool: entry.name,
      durationMs: Date.now() - started,
      cacheHit: false,
      success: false,
      errorCode: formatted.error.code,
      paymentChannel: entry.priceUsd === 0 ? "free" : (opts.paymentChannel ?? "disabled_dev"),
      amountUsd: 0
    });
    return {
      ok: false,
      billable: false,
      payload: formatted as unknown as Record<string, unknown>,
      priceUsd: entry.priceUsd,
      apifyEvent: entry.apifyEvent
    };
  }
}

export function createNordicKybMcpServer(ctx: ProviderContext, telemetry?: TelemetrySink): McpServer {
  const server = new McpServer({
    name: "nordic-kyb-mcp",
    version: "0.4.1"
  });

  server.tool(
    "check_nordic_coverage",
    NORDIC_KYB_TOOLS[0]!.description,
    CheckCoverageInputSchema.shape,
    async (args) => {
      const res = await executeTool("check_nordic_coverage", args, ctx, { telemetry, paymentChannel: "free" });
      return { content: [{ type: "text", text: JSON.stringify(res.payload) }], isError: !res.ok };
    }
  );

  server.tool(
    "search_nordic_companies",
    NORDIC_KYB_TOOLS[1]!.description,
    SearchCompaniesInputSchema.shape,
    async (args) => {
      const res = await executeTool("search_nordic_companies", args, ctx, { telemetry });
      return { content: [{ type: "text", text: JSON.stringify(res.payload) }], isError: !res.ok };
    }
  );

  server.tool(
    "verify_nordic_company",
    NORDIC_KYB_TOOLS[2]!.description,
    VerifyCompanyInputSchema.shape,
    async (args) => {
      const res = await executeTool("verify_nordic_company", args, ctx, { telemetry });
      return { content: [{ type: "text", text: JSON.stringify(res.payload) }], isError: !res.ok };
    }
  );

  server.tool(
    "get_nordic_financials",
    NORDIC_KYB_TOOLS[3]!.description,
    GetFinancialsInputSchema.shape,
    async (args) => {
      const res = await executeTool("get_nordic_financials", args, ctx, { telemetry });
      return { content: [{ type: "text", text: JSON.stringify(res.payload) }], isError: !res.ok };
    }
  );

  server.tool(
    "full_due_diligence",
    NORDIC_KYB_TOOLS[4]!.description,
    FullDueDiligenceInputSchema.shape,
    async (args) => {
      const res = await executeTool("full_due_diligence", args, ctx, { telemetry });
      return { content: [{ type: "text", text: JSON.stringify(res.payload) }], isError: !res.ok };
    }
  );

  server.tool(
    "search_nordic_tenders",
    NORDIC_KYB_TOOLS[5]!.description,
    SearchTendersInputSchema.shape,
    async (args) => {
      const res = await executeTool("search_nordic_tenders", args, ctx, { telemetry });
      return { content: [{ type: "text", text: JSON.stringify(res.payload) }], isError: !res.ok };
    }
  );

  server.tool(
    "resolve_fi_company_batch",
    NORDIC_KYB_TOOLS[6]!.description,
    ResolveFiCompanyBatchInputSchema.shape,
    async (args) => {
      const res = await executeTool("resolve_fi_company_batch", args, ctx, { telemetry });
      return { content: [{ type: "text", text: JSON.stringify(res.payload) }], isError: !res.ok };
    }
  );

  server.tool(
    "eu_supplier_onboarding_audit",
    NORDIC_KYB_TOOLS[7]!.description,
    EuSupplierOnboardingAuditInputSchema.shape,
    async (args) => {
      const res = await executeTool("eu_supplier_onboarding_audit", args, ctx, { telemetry });
      return { content: [{ type: "text", text: JSON.stringify(res.payload) }], isError: !res.ok };
    }
  );

  return server;
}
