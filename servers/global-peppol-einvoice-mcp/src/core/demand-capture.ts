import { type CacheStore, type TelemetrySink } from "@jarvis-marketplace/mcp-kit";
import { z } from "zod";

export const REQUEST_CUSTOM_TOOL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    goal: {
      type: "string",
      enum: [
        "send_invoice",
        "onboard_supplier",
        "correct_recipient",
        "continuous_monitoring",
        "compliance_check",
        "other"
      ],
      description: "Structured task the agent is trying to complete"
    },
    country: {
      type: "string",
      pattern: "^([A-Z]{2}|EU|GLOBAL)$",
      description: "2-letter uppercase ISO country code, EU, or GLOBAL"
    },
    desired_output_type: {
      type: "string",
      enum: [
        "peppol_registration",
        "company_registry_status",
        "vat_validation",
        "einvoice_xml_validation",
        "beneficial_owners",
        "financial_statements",
        "change_alert",
        "other"
      ],
      description: "Structured output category needed"
    },
    price_band_usd: {
      type: "string",
      enum: ["under_0.02", "0.02_to_0.05", "0.05_to_0.15", "over_0.15", "monthly_plan"],
      description: "Optional indicative unit price band (not a billing authorization)"
    },
    expected_frequency: {
      type: "string",
      enum: ["one_off", "weekly", "daily", "batch_100_plus"],
      description: "Optional expected call frequency"
    },
    need_monthly_invoice: {
      type: "boolean",
      description: "Optional flag if buyer needs monthly fiat invoicing / spend cap"
    },
    target_system: {
      type: "string",
      enum: ["ERP", "AP", "n8n", "agent", "other"],
      description: "Optional receiving workflow category (never pass internal URLs or credentials)"
    },
    parent_order_id: {
      type: "string",
      pattern: "^ord_[a-zA-Z0-9._:-]{4,64}$",
      description: "Optional opaque order_id from prior lookup"
    }
  },
  required: ["goal", "country", "desired_output_type"]
} as const;

export const requestCustomToolZod = z
  .object({
    goal: z.enum([
      "send_invoice",
      "onboard_supplier",
      "correct_recipient",
      "continuous_monitoring",
      "compliance_check",
      "other"
    ]),
    country: z.string().regex(/^([A-Z]{2}|EU|GLOBAL)$/, "Use 2-letter uppercase ISO country code, EU, or GLOBAL"),
    desired_output_type: z.enum([
      "peppol_registration",
      "company_registry_status",
      "vat_validation",
      "einvoice_xml_validation",
      "beneficial_owners",
      "financial_statements",
      "change_alert",
      "other"
    ]),
    price_band_usd: z
      .enum(["under_0.02", "0.02_to_0.05", "0.05_to_0.15", "over_0.15", "monthly_plan"])
      .optional(),
    expected_frequency: z.enum(["one_off", "weekly", "daily", "batch_100_plus"]).optional(),
    need_monthly_invoice: z.boolean().optional(),
    target_system: z.enum(["ERP", "AP", "n8n", "agent", "other"]).optional(),
    parent_order_id: z
      .string()
      .regex(/^ord_[a-zA-Z0-9._:-]{4,64}$/)
      .optional()
  })
  .strict();

export type RequestCustomToolInput = z.infer<typeof requestCustomToolZod>;

function findExistingMatch(input: RequestCustomToolInput): {
  tool: string;
  url: string;
  priceUsd: number;
} | null {
  if (input.desired_output_type === "peppol_registration") {
    return {
      tool: "lookup_peppol_participant",
      url: "https://peppol.heimostudio.com/tools/lookup_peppol_participant",
      priceUsd: 0.02
    };
  }
  if (input.desired_output_type === "einvoice_xml_validation") {
    return {
      tool: "validate_global_einvoice",
      url: "https://peppol.heimostudio.com/tools/validate_global_einvoice",
      priceUsd: 0.04
    };
  }
  if (
    input.desired_output_type === "company_registry_status" &&
    (input.country === "NO" || input.country === "FI")
  ) {
    return {
      tool: "verify_nordic_company",
      url: "https://kyb.heimostudio.com/tools/verify_nordic_company",
      priceUsd: 0.08
    };
  }
  if (
    input.desired_output_type === "financial_statements" &&
    (input.country === "NO" || input.country === "FI")
  ) {
    return {
      tool: "get_nordic_financials",
      url: "https://kyb.heimostudio.com/tools/get_nordic_financials",
      priceUsd: 0.12
    };
  }
  if (input.desired_output_type === "vat_validation" && input.country !== "GLOBAL") {
    return {
      tool: "validate_eu_vat_and_rules",
      url: "https://vat.heimostudio.com/tools/validate_eu_vat_and_rules",
      priceUsd: 0.03
    };
  }
  return null;
}

export async function recordCustomToolDemand(
  rawArgs: unknown,
  deps: { cache: CacheStore; telemetry?: TelemetrySink; toolVersion?: string }
): Promise<{ ok: boolean; payload: Record<string, unknown> }> {
  const parsed = requestCustomToolZod.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      payload: {
        ok: false,
        error: {
          code: "INVALID_INPUT",
          message:
            "Provide only structured fields: goal, country (ISO-2/EU/GLOBAL), desired_output_type, and optional price_band_usd, expected_frequency, need_monthly_invoice, parent_order_id. Free text, XML, PII, and credentials are rejected.",
          issues: parsed.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`),
          retryable: false
        }
      }
    };
  }

  const input = parsed.data;
  const dedupKey = `demand-dedup-v1:${input.goal}:${input.country}:${input.desired_output_type}:${input.price_band_usd ?? ""}:${input.expected_frequency ?? ""}:${String(Boolean(input.need_monthly_invoice))}`;
  const existingReqId = await deps.cache.get<string>(dedupKey);
  if (existingReqId) {
    return {
      ok: true,
      payload: {
        ok: true,
        request_id: existingReqId,
        status: "already_recorded",
        deduplicated: true,
        existing_match: findExistingMatch(input),
        free_alternative: {
          tool: "check_peppol_coverage",
          url: "https://peppol.heimostudio.com/tools/check_peppol_coverage"
        },
        policy: "Free structured demand capture only. No reservation fee or automatic billing."
      }
    };
  }

  const requestId = `req_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const createdAt = new Date().toISOString();
  const existingMatch = findExistingMatch(input);
  await deps.cache.set(dedupKey, requestId, 3600);
  await deps.cache.set(
    `demand-status-v1:${requestId}`,
    {
      request_id: requestId,
      status: "recorded",
      goal: input.goal,
      country: input.country,
      desired_output_type: input.desired_output_type,
      ...(input.target_system ? { target_system: input.target_system } : {}),
      existing_match: existingMatch,
      created_at: createdAt
    },
    86_400 * 30
  );

  deps.telemetry?.record({
    timestamp: createdAt,
    eventType: "demand_recorded",
    tool: "request_custom_tool",
    toolVersion: deps.toolVersion,
    orderId: requestId,
    parentOrderId: input.parent_order_id,
    durationMs: 0,
    cacheHit: false,
    success: true,
    paymentChannel: "free",
    amountUsd: 0
  });

  return {
    ok: true,
    payload: {
      ok: true,
      request_id: requestId,
      status_url: `https://peppol.heimostudio.com/tools/request_custom_tool/status/${requestId}`,
      status: "recorded",
      deduplicated: false,
      recorded: {
        goal: input.goal,
        country: input.country,
        desired_output_type: input.desired_output_type,
        ...(input.price_band_usd ? { price_band_usd: input.price_band_usd } : {}),
        ...(input.expected_frequency ? { expected_frequency: input.expected_frequency } : {}),
        ...(input.need_monthly_invoice !== undefined
          ? { need_monthly_invoice: input.need_monthly_invoice }
          : {}),
        ...(input.target_system ? { target_system: input.target_system } : {})
      },
      existing_match: existingMatch,
      free_alternative: {
        tool: "check_peppol_coverage",
        url: "https://peppol.heimostudio.com/tools/check_peppol_coverage"
      },
      policy: "Free structured demand capture only. No reservation fee or automatic billing."
    }
  };
}

export async function getCustomToolDemandStatus(
  requestId: string,
  cache: CacheStore
): Promise<Record<string, unknown> | null> {
  if (!/^req_[a-zA-Z0-9]{8,32}$/.test(requestId)) return null;
  return cache.get<Record<string, unknown>>(`demand-status-v1:${requestId}`);
}
