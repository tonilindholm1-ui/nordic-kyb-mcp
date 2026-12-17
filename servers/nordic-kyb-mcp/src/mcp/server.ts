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
import { createFiBatchQuote, executeFiBatchJob } from "../core/fi-batch-job.js";
import {
  CheckCoverageInputSchema,
  EuSupplierOnboardingAuditInputSchema,
  FullDueDiligenceInputSchema,
  GetFinancialsInputSchema,
  PreviewFiCompanyBatchInputSchema,
  QuoteFiCompanyBatchInputSchema,
  ResolveFiCompanyBatchInputSchema,
  SearchCompaniesInputSchema,
  SearchTendersInputSchema,
  VerifyCompanyInputSchema
} from "../core/schemas.js";
import { runEuSupplierOnboardingAudit } from "../core/onboarding-audit.js";
import { NORDIC_KYB_CANONICAL_TOOLS } from "../core/tool-specs.js";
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
    | "preview_fi_company_batch"
    | "quote_fi_company_batch"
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
  outputSchema: Record<string, unknown>;
}

const CANONICAL_BY_NAME = new Map(NORDIC_KYB_CANONICAL_TOOLS.map((spec) => [spec.name, spec]));

function buildKybToolEntry(
  name: ToolCatalogEntry["name"],
  apifyEvent: string | null,
  inputSchema: z.ZodTypeAny
): ToolCatalogEntry {
  const canonical = CANONICAL_BY_NAME.get(name);
  if (!canonical) {
    throw new Error(`Missing CanonicalToolSpec for ${name}`);
  }
  return {
    name,
    priceUsd: canonical.priceUsd,
    apifyEvent,
    description: canonical.description,
    annotations: canonical.annotations,
    inputSchema,
    jsonSchema: canonical.jsonSchema,
    outputSchema: canonical.outputSchema
  };
}

/**
 * Concise (< 150 token) agent-optimized tool descriptions with front-loaded intent
 * and explicit DO NOT USE boundaries, derived from CanonicalToolSpec.
 */
export const NORDIC_KYB_TOOLS: ToolCatalogEntry[] = [
  buildKybToolEntry("check_nordic_coverage", null, CheckCoverageInputSchema),
  buildKybToolEntry("search_nordic_companies", "company-search", SearchCompaniesInputSchema),
  buildKybToolEntry("verify_nordic_company", "company-kyb-verified", VerifyCompanyInputSchema),
  buildKybToolEntry("get_nordic_financials", "company-financials", GetFinancialsInputSchema),
  buildKybToolEntry("full_due_diligence", "company-full-dd", FullDueDiligenceInputSchema),
  buildKybToolEntry("search_nordic_tenders", "tender-search", SearchTendersInputSchema),
  buildKybToolEntry("preview_fi_company_batch", null, PreviewFiCompanyBatchInputSchema),
  buildKybToolEntry("quote_fi_company_batch", null, QuoteFiCompanyBatchInputSchema),
  buildKybToolEntry("resolve_fi_company_batch", FI_BILLING_EVENT, ResolveFiCompanyBatchInputSchema),
  buildKybToolEntry("eu_supplier_onboarding_audit", "eu-supplier-onboarding-audit", EuSupplierOnboardingAuditInputSchema)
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

  if (toolName === "eu_supplier_onboarding_audit") {
    const incompleteSources = Array.isArray(payload.incomplete_sources)
      ? (payload.incomplete_sources as unknown[]).map(String)
      : [];
    if (payload.available === false || incompleteSources.length > 0) {
      return {
        billable: false,
        priceUsd: 0,
        reason: `incomplete_data:${incompleteSources.length > 0 ? incompleteSources.join(",") : "outage"}`
      };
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
      case "preview_fi_company_batch": {
        const previewArgs = parsed.data as z.infer<typeof PreviewFiCompanyBatchInputSchema>;
        const parsedRows = Array.isArray(previewArgs.rows)
          ? (previewArgs.rows as FiInputRow[])
          : typeof previewArgs.csvText === "string"
            ? parseFiCsvRows(previewArgs.csvText)
            : null;
        if (!parsedRows || parsedRows.length === 0) {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: "Provide 1-5 rows or csvText to preview_fi_company_batch.",
            recoveryHint: "Pass rows (1-5 items) or csvText."
          });
        }
        if (parsedRows.length > 5) {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: `preview_fi_company_batch supports 1-5 rows (received ${parsedRows.length}).`,
            recoveryHint: "Send at most 5 rows per preview call."
          });
        }
        const batchResult = await resolveFiCompanyBatch(
          {
            clientId: previewArgs.clientId ?? "preview-client",
            rows: parsedRows,
            previewOnly: true,
            previewLimit: previewArgs.previewLimit ?? 5,
            allowedWriteFields: previewArgs.allowedWriteFields
          },
          { providerContext: ctx }
        );
        result = {
          ok: true,
          ...(batchResult as unknown as Record<string, unknown>)
        };
        break;
      }
      case "quote_fi_company_batch": {
        const quoteArgs = parsed.data as z.infer<typeof QuoteFiCompanyBatchInputSchema>;
        const quoted = await createFiBatchQuote(
          {
            clientId: quoteArgs.clientId,
            batchId: quoteArgs.batchId,
            rows: quoteArgs.rows as FiInputRow[] | undefined,
            csvText: quoteArgs.csvText,
            maxBatchBudgetUsd: quoteArgs.maxBatchBudgetUsd,
            allowedWriteFields: quoteArgs.allowedWriteFields
          },
          { providerContext: ctx, cache: ctx.cache }
        );
        if (!quoted.ok) {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: `BUDGET_EXCEEDED: quoted $${quoted.error.quotedUsd} exceeds maxBatchBudgetUsd $${quoted.error.maxBatchBudgetUsd}`,
            recoveryHint: "Increase maxBatchBudgetUsd or reduce batch size."
          });
        }
        result = quoted as unknown as Record<string, unknown>;
        break;
      }
      case "resolve_fi_company_batch": {
        const batchArgs = parsed.data as z.infer<typeof ResolveFiCompanyBatchInputSchema>;
        if (batchArgs.jobId) {
          const jobRes = await executeFiBatchJob(
            {
              clientId: batchArgs.clientId,
              jobId: batchArgs.jobId,
              priceVersion: batchArgs.priceVersion,
              idempotencyKey: batchArgs.idempotencyKey,
              maxBatchBudgetUsd: batchArgs.maxBatchBudgetUsd,
              rows: batchArgs.rows as FiInputRow[] | undefined,
              csvText: batchArgs.csvText,
              allowedWriteFields: batchArgs.allowedWriteFields
            },
            { providerContext: ctx, cache: ctx.cache }
          );
          result = jobRes as unknown as Record<string, unknown>;
          break;
        }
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
        if (!batchArgs.previewOnly && parsedRows.length > 1) {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: `Fixed-price MCP/x402 call ($0.05) supports 1 company per request (received ${parsedRows.length}). Stage B will add bounded 5-20 row paid batches.`,
            recoveryHint: "Send 1 row per call, use preview_fi_company_batch (1-5 rows, $0.00), or use Apify Actor action resolve_fi_company_batch (up to 500 rows, $0.05/resolved)."
          });
        }
        if (parsedRows.length > 5) {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: `Single MCP/x402 call supports up to 5 rows (received ${parsedRows.length}).`,
            recoveryHint: "Use preview_fi_company_batch (1-5 rows, $0.00) or Apify Actor action resolve_fi_company_batch (up to 500 rows)."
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
      result.available = result.status !== "UNKNOWN";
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

  const previewTool = NORDIC_KYB_TOOLS.find((t) => t.name === "preview_fi_company_batch")!;
  server.tool(
    "preview_fi_company_batch",
    previewTool.description,
    PreviewFiCompanyBatchInputSchema.shape,
    async (args) => {
      const res = await executeTool("preview_fi_company_batch", args, ctx, { telemetry, paymentChannel: "free" });
      return { content: [{ type: "text", text: JSON.stringify(res.payload) }], isError: !res.ok };
    }
  );

  const resolveBatchTool = NORDIC_KYB_TOOLS.find((t) => t.name === "resolve_fi_company_batch")!;
  server.tool(
    "resolve_fi_company_batch",
    resolveBatchTool.description,
    ResolveFiCompanyBatchInputSchema.shape,
    async (args) => {
      const res = await executeTool("resolve_fi_company_batch", args, ctx, { telemetry });
      return { content: [{ type: "text", text: JSON.stringify(res.payload) }], isError: !res.ok };
    }
  );

  const auditTool = NORDIC_KYB_TOOLS.find((t) => t.name === "eu_supplier_onboarding_audit")!;
  server.tool(
    "eu_supplier_onboarding_audit",
    auditTool.description,
    EuSupplierOnboardingAuditInputSchema.shape,
    async (args) => {
      const res = await executeTool("eu_supplier_onboarding_audit", args, ctx, { telemetry });
      return { content: [{ type: "text", text: JSON.stringify(res.payload) }], isError: !res.ok };
    }
  );

  return server;
}
