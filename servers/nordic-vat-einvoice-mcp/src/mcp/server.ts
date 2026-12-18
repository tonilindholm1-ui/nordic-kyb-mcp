import {
  type CacheStore,
  formatMcpError,
  type PaymentChannel,
  type TelemetrySink,
  ToolError
} from "@jarvis-marketplace/mcp-kit";
import { z } from "zod";
import { validateEInvoiceXml } from "../core/einvoice-xml.js";
import {
  fiToRfReference,
  validateFiReference,
  validateIban,
  validateNordicOcrOrKid,
  validateRfReference
} from "../core/payment-ids.js";
import {
  EU_NORDIC_VAT_TABLE,
  evaluateVatRules,
  normalizeVatId,
  VAT_RATES_EFFECTIVE_DATE,
  VAT_RATES_SOURCE
} from "../core/vat-rules.js";
import { checkEuVies } from "../core/vies-eu.js";

export interface VatValidatorContext {
  cache: CacheStore;
  fetchImpl?: typeof fetch;
}

export const CheckCoverageSchema = z.object({
  country: z.string().min(2).max(2).describe("ISO-2 country code (EU-27 or NO).")
});

export const ValidateVatRulesSchema = z.object({
  vatId: z.string().optional().describe("Optional buyer/partner VAT ID (e.g. FI01120389)."),
  sellerCountry: z.string().min(2).max(2).optional().default("FI"),
  buyerCountry: z.string().min(2).max(2).optional().default("FI"),
  buyerIsBusiness: z.boolean().optional().default(true),
  isConstructionService: z.boolean().optional().default(false),
  buyerSellsConstructionRegularly: z.boolean().optional().default(false),
  netAmountEur: z.number().nonnegative().optional(),
  laborShareEur: z.number().nonnegative().optional(),
  calculateHouseholdDeduction: z.boolean().optional().default(false),
  taxYear: z.number().int().optional().default(2026),
  invoiceDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD")
    .optional()
    .describe("Optional invoice date (YYYY-MM-DD) for historical standard VAT rate lookup."),
  checkLiveVies: z.boolean().optional().default(true)
});

export const ValidateEInvoiceSchema = z.object({
  xml: z.string().min(20).max(500_000).describe("Finvoice 3.0 or Peppol BIS 3.0 (UBL 2.1) XML string.")
});

export const ValidatePaymentIdsSchema = z.object({
  iban: z.string().optional().describe("IBAN account number to validate."),
  reference: z.string().optional().describe("Payment reference number to validate."),
  referenceType: z
    .enum(["FI_VIITE", "RF", "NO_KID", "SE_OCR"])
    .optional()
    .default("FI_VIITE"),
  convertFiToRf: z.boolean().optional().default(false)
});

export interface VatToolEntry {
  name:
    | "check_validator_coverage"
    | "validate_eu_vat_and_rules"
    | "validate_einvoice_xml"
    | "validate_nordic_payment_ids";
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

export const VAT_EINVOICE_TOOLS: VatToolEntry[] = [
  {
    name: "check_validator_coverage",
    priceUsd: 0,
    apifyEvent: null,
    description:
      "FREE ($0.00). Check EU-27 or Norway VAT rates, VAT format regex, and supported validator tools before calling paid tools. DO NOT USE for live VIES lookup or XML validation.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: CheckCoverageSchema,
    jsonSchema: {
      type: "object",
      properties: { country: { type: "string", description: "ISO-2 country code (EU-27 or NO)." } },
      required: ["country"]
    }
  },
  {
    name: "validate_eu_vat_and_rules",
    priceUsd: 0.03,
    apifyEvent: "vat-rule-validated",
    description:
      "PAID ($0.03). Live EU VIES check + deterministic EU/Nordic VAT calculation: FI 25.5%/13.5%, Finnish construction reverse charge (AVL 8c), EU B2B reverse charge, and Finnish household tax deduction. DO NOT USE for e-invoice XML.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: ValidateVatRulesSchema,
    jsonSchema: {
      type: "object",
      properties: {
        vatId: { type: "string", description: "Optional buyer or partner VAT ID (e.g. FI01120389)." },
        sellerCountry: { type: "string", default: "FI", description: "Seller ISO-2 country code (default FI)." },
        buyerCountry: { type: "string", default: "FI", description: "Buyer ISO-2 country code (default FI)." },
        buyerIsBusiness: { type: "boolean", default: true, description: "Whether the buyer is a VAT-registered business (default true)." },
        isConstructionService: { type: "boolean", default: false, description: "Whether the transaction is a construction service (AVL 8c, default false)." },
        buyerSellsConstructionRegularly: { type: "boolean", default: false, description: "Whether the buyer regularly sells construction services (default false)." },
        netAmountEur: { type: "number", description: "Optional net invoice amount in EUR for VAT and gross calculation." },
        laborShareEur: { type: "number", description: "Optional labor cost share in EUR for Finnish household tax deduction." },
        calculateHouseholdDeduction: { type: "boolean", default: false, description: "Whether to compute 2026 Finnish household tax deduction (default false)." },
        invoiceDate: { type: "string", description: "Optional invoice date (YYYY-MM-DD) for historical VAT rate lookup." },
        checkLiveVies: { type: "boolean", default: true, description: "Whether to perform live EU VIES lookup when vatId is provided (default true)." }
      }
    }
  },
  {
    name: "validate_einvoice_xml",
    priceUsd: 0.06,
    apifyEvent: "einvoice-xml-validated",
    description:
      "PAID ($0.06). Deterministic Finvoice 3.0 and Peppol BIS 3.0 (UBL 2.1) e-invoice XML validator: checks required fields, line-to-total math, net+VAT=gross, and embedded IBAN checksum. DO NOT USE for non-XML PDFs.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: ValidateEInvoiceSchema,
    jsonSchema: {
      type: "object",
      properties: { xml: { type: "string", description: "Finvoice 3.0 or Peppol BIS 3.0 (UBL 2.1) e-invoice XML string." } },
      required: ["xml"]
    }
  },
  {
    name: "validate_nordic_payment_ids",
    priceUsd: 0.02,
    apifyEvent: "payment-id-validated",
    description:
      "PAID ($0.02). Validate IBAN (ISO 13616 MOD-97), Finnish 7-3-1 reference, ISO 11649 RF reference (+ FI-to-RF conversion), Norwegian KID, and Swedish OCR. DO NOT USE for VAT IDs.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: ValidatePaymentIdsSchema,
    jsonSchema: {
      type: "object",
      properties: {
        iban: { type: "string", description: "Optional IBAN account number to validate (ISO 13616 MOD-97)." },
        reference: { type: "string", description: "Optional payment reference number to validate." },
        referenceType: {
          type: "string",
          enum: ["FI_VIITE", "RF", "NO_KID", "SE_OCR"],
          default: "FI_VIITE",
          description: "Payment reference standard: FI_VIITE, RF, NO_KID, or SE_OCR (default FI_VIITE)."
        },
        convertFiToRf: { type: "boolean", default: false, description: "If true, converts a valid FI_VIITE reference to its ISO 11649 RF equivalent (default false)." }
      }
    }
  }
];

export async function executeVatTool(
  toolName: string,
  rawArgs: unknown,
  ctx: VatValidatorContext,
  opts: { telemetry?: TelemetrySink; paymentChannel?: PaymentChannel; txHash?: string } = {}
): Promise<{
  ok: boolean;
  billable: boolean;
  payload: Record<string, unknown>;
  priceUsd: number;
  apifyEvent: string | null;
}> {
  const started = Date.now();
  const entry = VAT_EINVOICE_TOOLS.find((t) => t.name === toolName);
  if (!entry) {
    return {
      ok: false,
      billable: false,
      payload: formatMcpError(
        new ToolError({
          code: "INVALID_INPUT",
          message: `Unknown tool: ${toolName}`,
          recoveryHint: "Call tools/list to inspect available tools."
        })
      ) as unknown as Record<string, unknown>,
      priceUsd: 0,
      apifyEvent: null
    };
  }

  try {
    const parsed = entry.inputSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      throw new ToolError({
        code: "INVALID_INPUT",
        message: `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
        recoveryHint: "Check parameter types against tool schema."
      });
    }

    let result: Record<string, unknown>;
    if (entry.name === "check_validator_coverage") {
      const cc = parsed.data.country.toUpperCase();
      const info = EU_NORDIC_VAT_TABLE[cc];
      if (!info) {
        throw new ToolError({
          code: "UNSUPPORTED_COUNTRY",
          message: `Country "${cc}" is not in EU-27 or NO.`,
          recoveryHint: "Use an EU-27 ISO-2 code or NO."
        });
      }
      result = {
        ok: true,
        country: cc,
        isEu: info.isEu,
        standardVatRatePct: info.standard,
        reducedVatRatesPct: info.reduced,
        vatFormatRegex: info.vatRegex.source,
        rates_source: VAT_RATES_SOURCE,
        rates_effective_date: VAT_RATES_EFFECTIVE_DATE,
        pricing_usd: {
          check_validator_coverage: 0,
          validate_eu_vat_and_rules: 0.03,
          validate_einvoice_xml: 0.06,
          validate_nordic_payment_ids: 0.02
        },
        next_recommended_paid_call: {
          tool: "validate_nordic_payment_ids",
          url: "https://vat.heimostudio.com/tools/validate_nordic_payment_ids",
          price_usd: 0.02,
          why: "Validate IBAN and Nordic payment references (FI_VIITE/RF/KID/OCR) before payout.",
          example_input: { iban: "FI2112345600000785", reference: "1232", referenceType: "FI_VIITE" }
        }
      };
    } else if (entry.name === "validate_eu_vat_and_rules") {
      const args = parsed.data as z.infer<typeof ValidateVatRulesSchema>;
      let vies: {
        vatId: string | null;
        formatValid: boolean | null;
        status: string;
        isValid: boolean | null;
        traderName: string | null;
        cached: boolean;
      } = {
        vatId: null,
        formatValid: null,
        status: "skipped",
        isValid: null,
        traderName: null,
        cached: false
      };

      if (args.vatId) {
        const norm = normalizeVatId(args.vatId);
        const info = EU_NORDIC_VAT_TABLE[norm.country]!;
        const formatValid = info.vatRegex.test(norm.normalized);
        const viesRes =
          args.checkLiveVies && formatValid
            ? await checkEuVies(
                { country: norm.country, numberPart: norm.numberPart, isEu: info.isEu },
                ctx
              )
            : { status: formatValid ? "skipped" : "invalid", isValid: formatValid ? null : false, traderName: null, cached: false };
        vies = {
          vatId: norm.normalized,
          formatValid,
          ...viesRes
        };
      }

      const rules = evaluateVatRules({
        sellerCountry: args.sellerCountry,
        buyerCountry: args.buyerCountry,
        buyerIsBusiness: args.buyerIsBusiness,
        buyerVatValid: vies.isValid,
        isConstructionService: args.isConstructionService,
        buyerSellsConstructionRegularly: args.buyerSellsConstructionRegularly,
        netAmountEur: args.netAmountEur,
        laborShareEur: args.laborShareEur,
        calculateHouseholdDeduction: args.calculateHouseholdDeduction,
        taxYear: args.taxYear,
        invoiceDate: args.invoiceDate
      });

      const liveRequested = Boolean(args.vatId && args.checkLiveVies);
      const viesStatus: "verified" | "invalid" | "skipped" | "unavailable" = !liveRequested
        ? "skipped"
        : vies.status === "unavailable"
          ? "unavailable"
          : vies.isValid === true
            ? "verified"
            : "invalid";

      const valid = !args.vatId
        ? null
        : liveRequested
          ? vies.status === "unavailable"
            ? null
            : vies.isValid
          : vies.formatValid;

      const verificationStatus =
        viesStatus === "unavailable"
          ? "vies_unavailable"
          : viesStatus === "verified"
            ? "verified"
            : viesStatus === "invalid"
              ? "invalid"
              : "rules_only";

      result = {
        ok: true,
        available: viesStatus !== "unavailable",
        valid,
        rulesEvaluated: true,
        viesStatus,
        verificationStatus,
        formatValid: vies.formatValid,
        viesVerified: vies.isValid,
        vies,
        ...rules,
        cached: vies.cached
      };
    } else if (entry.name === "validate_einvoice_xml") {
      const args = parsed.data as z.infer<typeof ValidateEInvoiceSchema>;
      result = validateEInvoiceXml(args.xml) as unknown as Record<string, unknown>;
    } else {
      const args = parsed.data as z.infer<typeof ValidatePaymentIdsSchema>;
      if (!args.iban && !args.reference) {
        throw new ToolError({
          code: "INVALID_INPUT",
          message: "Provide at least one of 'iban' or 'reference'.",
          recoveryHint: "Pass iban (e.g. FI2112345600000785) and/or reference."
        });
      }
      const ibanRes = args.iban ? validateIban(args.iban) : null;
      let refRes: { valid: boolean; normalized: string; type: string; rfEquivalent?: string; reason?: string } | null = null;
      if (args.reference) {
        const r =
          args.referenceType === "FI_VIITE"
            ? validateFiReference(args.reference)
            : args.referenceType === "RF"
              ? validateRfReference(args.reference)
              : validateNordicOcrOrKid(args.reference, args.referenceType);
        refRes = {
          ...r,
          type: args.referenceType,
          ...(args.referenceType === "FI_VIITE" && r.valid && args.convertFiToRf
            ? { rfEquivalent: fiToRfReference(r.normalized) }
            : {})
        };
      }
      result = {
        ok: true,
        valid: (ibanRes ? ibanRes.valid : true) && (refRes ? refRes.valid : true),
        iban: ibanRes,
        reference: refRes
      };
    }

    const billable = entry.priceUsd > 0 && result.available !== false;
    opts.telemetry?.record({
      timestamp: new Date().toISOString(),
      tool: entry.name,
      durationMs: Date.now() - started,
      cacheHit: Boolean(result.cached),
      success: true,
      paymentChannel: entry.priceUsd === 0 ? "free" : (opts.paymentChannel ?? "disabled_dev"),
      amountUsd: billable ? entry.priceUsd : 0,
      txHash: opts.txHash
    });

    return { ok: true, billable, payload: result, priceUsd: entry.priceUsd, apifyEvent: entry.apifyEvent };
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
