import {
  type CacheStore,
  ConsoleJsonTelemetry,
  formatMcpError,
  type PaymentChannel,
  type TelemetrySink,
  ToolError
} from "@jarvis-marketplace/mcp-kit";
import { z } from "zod";
import { getCountryMandateRoute, GLOBAL_EINVOICE_MANDATES } from "../core/mandate-router.js";
import { validateGlobalEInvoice } from "../core/global-xml-validator.js";
import { buildOrderFingerprint, PeppolOrderReceiptStore } from "../core/order-receipt-store.js";
import { lookupPeppolSmlSmp, parseParticipantId, PEPPOL_ICD_CATALOG } from "../core/sml-smp.js";

export interface GlobalPeppolContext {
  cache: CacheStore;
  fetchImpl?: typeof fetch;
}

export interface PeppolToolDefinition {
  name: string;
  description: string;
  priceUsd: number;
  apifyEventName: string | null;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  jsonSchema: Record<string, unknown>;
}

export const GLOBAL_PEPPOL_TOOLS: PeppolToolDefinition[] = [
  {
    name: "check_peppol_coverage",
    description:
      "Free check: validate Peppol participant ID format (e.g. 0151:51824753556, 0192:923609016, 0230:...) and list supported APAC/EU countries and ISO 6523 ICD codes.",
    priceUsd: 0,
    apifyEventName: null,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    jsonSchema: {
      type: "object",
      properties: {
        participantId: { type: "string", description: "Optional ISO 6523 Peppol ID like 0151:51824753556" },
        country: { type: "string", description: "Optional ISO-2 country code like MY, SG, AU, DE, BE, NO" }
      }
    }
  },
  {
    name: "lookup_peppol_participant",
    description:
      "Can this Norwegian, EU, or APAC supplier receive a Peppol BIS Billing 3 or PINT e-invoice? Live Peppol e-invoice participant lookup (SML/SMP): returns registration status, profile support, and recommended next step. 0.02 USDC for a completed lookup, including confirmed unregistered.",
    priceUsd: 0.02,
    apifyEventName: "peppol-smp-lookup",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    jsonSchema: {
      type: "object",
      properties: {
        participantId: {
          type: "string",
          description: "Peppol participant ID in <ICD>:<ID> format (e.g. 0151:51824753556 or 0192:923609016)"
        },
        requiredProfile: {
          type: "string",
          description: "Optional profile tag to verify (e.g. BIS_BILLING_3_0, PINT_MY, PINT_SG, PINT_ANZ, PINT_JP)"
        },
        network: {
          type: "string",
          enum: ["production", "test"],
          default: "production",
          description: "Peppol network environment to query (production or test)."
        },
        goal: {
          type: "string",
          enum: ["send_invoice", "onboard_supplier", "correct_recipient", "other", "done"],
          description: "Optional buyer task goal (e.g. onboard_supplier may return a single verified NO KYB next_action offer)."
        },
        maxTotalUsd: {
          type: "number",
          description: "Optional total USDC budget cap across initial lookup and any suggested follow-up."
        },
        orderId: {
          type: "string",
          description: "Optional opaque client order reference for idempotent replay without double-billing."
        },
        previousOrderId: {
          type: "string",
          description: "Optional opaque order_id from a prior lookup when re-checking for changes."
        }
      },
      required: ["participantId"]
    }
  },
  {
    name: "validate_global_einvoice",
    description:
      "Validate Peppol BIS Billing 3.0, Peppol PINT (MY, SG, AU/NZ, JP), XRechnung UBL, or UN/CEFACT CII XML structure, mandatory BT fields, and line/tax math.",
    priceUsd: 0.04,
    apifyEventName: "global-einvoice-validated",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    jsonSchema: {
      type: "object",
      properties: {
        xmlPayload: { type: "string", description: "Raw UBL 2.1 or CII XML invoice/credit-note string" },
        expectedProfile: {
          type: "string",
          enum: ["AUTO", "PINT", "BIS_3_0", "XRECHNUNG", "CII"],
          default: "AUTO",
          description: "Expected e-invoice profile (AUTO detects automatically, or specify PINT, BIS_3_0, XRECHNUNG, or CII)."
        }
      },
      required: ["xmlPayload"]
    }
  },
  {
    name: "get_einvoice_mandate_route",
    description:
      "Get 2026-2027 B2B/B2G e-invoicing mandate status, required XML format (PINT, BIS 3.0, XRechnung, KSeF), and default Peppol ICD for EU, APAC, and MEA countries.",
    priceUsd: 0.02,
    apifyEventName: "einvoice-mandate-routed",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    jsonSchema: {
      type: "object",
      properties: {
        country: { type: "string", description: "ISO-2 country code (e.g. MY, SG, AU, DE, BE, PL, FR, NO)" }
      },
      required: ["country"]
    }
  }
];

const coverageSchema = z.object({
  participantId: z.string().optional(),
  country: z.string().optional()
});

const lookupSchema = z.object({
  participantId: z.string().min(4),
  requiredProfile: z.string().optional(),
  network: z.enum(["production", "test"]).default("production"),
  goal: z.enum(["send_invoice", "onboard_supplier", "correct_recipient", "other", "done"]).optional(),
  maxTotalUsd: z.number().nonnegative().max(1000).optional(),
  orderId: z.string().regex(/^[a-zA-Z0-9._:-]{4,80}$/).optional(),
  previousOrderId: z.string().regex(/^[a-zA-Z0-9._:-]{4,80}$/).optional()
});

const validateXmlSchema = z.object({
  xmlPayload: z.string().min(20).max(500_000),
  expectedProfile: z.enum(["AUTO", "PINT", "BIS_3_0", "XRECHNUNG", "CII"]).default("AUTO")
});

const mandateSchema = z.object({
  country: z.string().min(2).max(4)
});

export interface ToolExecutionResult {
  ok: boolean;
  billable: boolean;
  payload: Record<string, unknown>;
  onSettlementConfirmed?: (txHash?: string) => Promise<void> | void;
  onSettlementFailed?: (reason?: string) => Promise<void> | void;
}

export async function executeGlobalPeppolTool(
  toolName: string,
  rawArgs: unknown,
  ctx: GlobalPeppolContext,
  opts: { telemetry?: TelemetrySink; paymentChannel?: PaymentChannel } = {}
): Promise<ToolExecutionResult> {
  const started = Date.now();
  const telemetry = opts.telemetry ?? new ConsoleJsonTelemetry();
  const paymentChannel = opts.paymentChannel ?? "free";
  const toolDef = GLOBAL_PEPPOL_TOOLS.find((t) => t.name === toolName);

  const record = (ok: boolean, billable: boolean, cached: boolean, errorCode?: string) => {
    telemetry.record({
      timestamp: new Date().toISOString(),
      tool: toolName,
      durationMs: Date.now() - started,
      cacheHit: cached,
      success: ok,
      errorCode,
      paymentChannel,
      amountUsd: billable ? (toolDef?.priceUsd ?? 0) : 0
    });
  };

  try {
    if (toolName === "check_peppol_coverage") {
      const parsed = coverageSchema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        throw new ToolError({
          code: "INVALID_INPUT",
          message: "Invalid coverage parameters",
          recoveryHint: "Pass optional participantId string and/or 2-letter country code.",
          retryable: false
        });
      }
      const pid = parsed.data.participantId ? parseParticipantId(parsed.data.participantId) : null;
      const country = parsed.data.country ? getCountryMandateRoute(parsed.data.country) : null;
      const payload = {
        ok: true,
        supportedIcds: Object.values(PEPPOL_ICD_CATALOG),
        mandateCountriesCount: Object.keys(GLOBAL_EINVOICE_MANDATES).length,
        participantIdParsed: pid,
        participantIdValidFormat: parsed.data.participantId ? Boolean(pid) : null,
        countryMandatePreview: country,
        next_recommended_paid_call: {
          tool: "lookup_peppol_participant",
          url: "https://peppol.heimostudio.com/tools/lookup_peppol_participant",
          price_usd: 0.02,
          why: "Verify live Peppol SML/SMP endpoint registration and supported document profiles.",
          example_input: {
            participantId: parsed.data.participantId ?? "0151:51824753556",
            requiredProfile: "PINT_ANZ",
            network: "production"
          }
        }
      };
      record(true, false, false);
      return { ok: true, billable: false, payload };
    }

    if (toolName === "lookup_peppol_participant") {
      const parsed = lookupSchema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        throw new ToolError({
          code: "INVALID_INPUT",
          message: "Provide participantId in <4-digit-ICD>:<identifier> format, e.g. 0151:51824753556",
          recoveryHint: "Check format using check_peppol_coverage.",
          retryable: false
        });
      }

      const orderId = parsed.data.orderId ?? `ord_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
      const fingerprint = buildOrderFingerprint({
        participantId: parsed.data.participantId,
        requiredProfile: parsed.data.requiredProfile,
        network: parsed.data.network,
        goal: parsed.data.goal
      });
      const receiptStore = new PeppolOrderReceiptStore(ctx.cache);
      let reservation:
        | Extract<Awaited<ReturnType<PeppolOrderReceiptStore["reserveOrder"]>>, { status: "reserved" }>
        | null = null;

      if (parsed.data.orderId) {
        const reservedOrReplay = await receiptStore.reserveOrder(orderId, fingerprint);
        if (reservedOrReplay.status === "conflict") {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: "orderId was already settled or reserved with different parameters.",
            recoveryHint: "Use a new orderId for a different participantId, profile, or goal.",
            retryable: false
          });
        }
        if (reservedOrReplay.status === "in_progress") {
          throw new ToolError({
            code: "UPSTREAM_UNAVAILABLE",
            message: "orderId is currently being processed by another request.",
            recoveryHint: "Retry shortly with the same orderId to retrieve the settled receipt.",
            retryable: true,
            httpStatus: 409
          });
        }
        if (reservedOrReplay.status === "settled") {
          const replayedPayload: Record<string, unknown> = {
            ...reservedOrReplay.receipt.payload,
            order_id: orderId,
            replayed_from_receipt: true,
            settled_tx_hash: reservedOrReplay.receipt.txHash ?? null
          };
          telemetry.record({
            timestamp: new Date().toISOString(),
            eventType: "tool_execution",
            tool: toolName,
            orderId,
            deliveryStatus: "replayed",
            durationMs: Date.now() - started,
            cacheHit: true,
            success: true,
            paymentChannel,
            amountUsd: 0,
            txHash: reservedOrReplay.receipt.txHash
          });
          return { ok: true, billable: false, payload: replayedPayload };
        }
        reservation = reservedOrReplay;
      }

      let res: Awaited<ReturnType<typeof lookupPeppolSmlSmp>>;
      try {
        res = await lookupPeppolSmlSmp(parsed.data.participantId, {
          cache: ctx.cache,
          fetchImpl: ctx.fetchImpl,
          network: parsed.data.network,
          requiredProfile: parsed.data.requiredProfile
        });
      } catch (err) {
        await reservation?.abort();
        throw err;
      }

      if (!res) {
        await reservation?.abort();
        throw new ToolError({
          code: "INVALID_INPUT",
          message: "Invalid Peppol participant ID format (expected <4-digit-ICD>:<id>)",
          recoveryHint: "Example: 0151:51824753556 or 0192:923609016",
          retryable: false
        });
      }

      const checkedAt = new Date().toISOString();
      const payload: Record<string, unknown> = {
        ...(res as unknown as Record<string, unknown>),
        order_id: orderId,
        checked_at: checkedAt,
        recommended_ttl_seconds: res.available ? 86400 : 300,
        ttl_rationale: res.available
          ? "SML/SMP recipient capabilities rarely change intra-day; re-check before a new billing cycle or after >24h."
          : "Transient SML/SMP outage; retry after 5 minutes.",
        ...(parsed.data.previousOrderId ? { previous_order_id: parsed.data.previousOrderId } : {})
      };

      const goal = parsed.data.goal;
      const isNorwegianVerified =
        res.available && res.registered && res.icd === "0192" && /^\d{9}$/.test(res.identifier);

      if (goal === "onboard_supplier" && isNorwegianVerified) {
        const remainingUsd =
          parsed.data.maxTotalUsd !== undefined
            ? Number((parsed.data.maxTotalUsd - 0.02).toFixed(6))
            : undefined;
        if (remainingUsd !== undefined && remainingUsd < 0.08) {
          payload.next_action_skipped = {
            reason: "INSUFFICIENT_REMAINING_BUDGET",
            remaining_usd: Math.max(0, remainingUsd),
            required_usd: 0.08
          };
        } else {
          const offerId = `off_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
          const validUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
          const profileLabel = res.requiredProfile ? ` for ${res.requiredProfile}` : "";
          payload.next_action = {
            offer_id: offerId,
            parent_order_id: orderId,
            tool: "verify_nordic_company",
            purpose: "Verify the supplier's legal registration in Norway",
            new_evidence: "official_registry_status",
            method: "POST",
            url: "https://kyb.heimostudio.com/tools/verify_nordic_company",
            price: {
              asset: "USDC",
              network: "eip155:8453",
              amount_atomic: "80000",
              amount_usd: 0.08
            },
            price_valid_until: validUntil,
            expires_at: validUntil,
            requires_new_payment: true,
            required_input: ["companyId"],
            human_approval_summary: `Peppol SML/SMP confirmed Norwegian participant ${res.participantId}${profileLabel}. Official Brreg legal registration status (active, bankruptcy, VAT register) is not yet verified. Approve a separate $0.08 USDC check on verify_nordic_company to verify legal registration?`,
            input_schema: {
              type: "object",
              required: ["country", "companyId"],
              properties: {
                country: { type: "string", const: "NO" },
                companyId: { type: "string", pattern: "^\\d{9}$" },
                includePeppol: { type: "boolean", default: false },
                includeVies: { type: "boolean", default: false }
              }
            },
            defaults: { country: "NO", includePeppol: false, includeVies: false },
            suggested_input: {
              country: "NO",
              companyId: res.identifier,
              includePeppol: false,
              includeVies: false,
              parentOrderId: orderId,
              offerId
            }
          };
          telemetry.record({
            timestamp: new Date().toISOString(),
            eventType: "offer_sent",
            tool: toolName,
            orderId,
            offerId,
            durationMs: Date.now() - started,
            cacheHit: res.cached,
            success: true,
            paymentChannel,
            amountUsd: 0
          });
        }
      } else if (
        goal === "other" ||
        (goal === "onboard_supplier" && res.available && res.icd !== "0192") ||
        res.profileSupported === false
      ) {
        payload.demand_capture = {
          free_tool: "request_custom_tool",
          url: "https://peppol.heimostudio.com/tools/request_custom_tool",
          prefilled_category: {
            goal: goal ?? "other",
            country: res.countryHint ?? "GLOBAL",
            desired_output_type:
              goal === "onboard_supplier" ? "company_registry_status" : "peppol_registration",
            parent_order_id: orderId
          },
          note: "Optional free structured demand notice if an automated step for this country/profile is missing."
        };
      }

      const billable = res.available;
      if (!billable) {
        await reservation?.abort();
      } else if (paymentChannel !== "x402") {
        if (reservation) {
          await reservation.commit(payload, undefined);
        } else {
          await receiptStore.confirmSettled(orderId, fingerprint, payload, undefined);
        }
      }

      if (paymentChannel !== "x402") {
        record(true, billable, res.cached);
      }

      if (reservation && billable && paymentChannel === "x402") {
        return {
          ok: true,
          billable,
          payload,
          onSettlementConfirmed: async (txHash?: string) => {
            await reservation.commit(payload, txHash);
          },
          onSettlementFailed: async () => {
            await reservation.abort();
          }
        };
      }

      return {
        ok: true,
        billable,
        payload,
        onSettlementConfirmed: async (txHash?: string) => {
          await receiptStore.confirmSettled(orderId, fingerprint, payload, txHash);
        }
      };
    }

    if (toolName === "validate_global_einvoice") {
      const parsed = validateXmlSchema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        throw new ToolError({
          code: "INVALID_INPUT",
          message: "xmlPayload must be a non-empty XML string (20..500000 chars).",
          recoveryHint: "Provide a valid UBL 2.1 or CII XML document in xmlPayload.",
          retryable: false
        });
      }
      const res = validateGlobalEInvoice(parsed.data.xmlPayload, parsed.data.expectedProfile);
      record(true, true, false);
      return { ok: true, billable: true, payload: res as unknown as Record<string, unknown> };
    }

    if (toolName === "get_einvoice_mandate_route") {
      const parsed = mandateSchema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        throw new ToolError({
          code: "INVALID_INPUT",
          message: "Provide a 2-letter ISO country code (e.g. MY, SG, AU, DE, BE, NO).",
          recoveryHint: "Pass a 2-letter ISO country code in country.",
          retryable: false
        });
      }
      const route = getCountryMandateRoute(parsed.data.country);
      const payload = { ok: true, ...route };
      record(true, true, false);
      return { ok: true, billable: true, payload };
    }

    throw new ToolError({
      code: "INVALID_INPUT",
      message: `Unknown tool: ${toolName}`,
      recoveryHint: "Call tools/list to inspect available tool names.",
      retryable: false
    });
  } catch (err) {
    const toolErr =
      err instanceof ToolError
        ? err
        : new ToolError({
            code: "UPSTREAM_UNAVAILABLE",
            message: err instanceof Error ? err.message : "Unexpected error",
            recoveryHint: "Retry shortly or verify input parameters.",
            retryable: false
          });
    record(false, false, false, toolErr.code);
    return {
      ok: false,
      billable: false,
      payload: formatMcpError(toolErr) as unknown as Record<string, unknown>
    };
  }
}
