import {
  type CacheStore,
  type D1DatabaseLike,
  sha256Hex,
  type TelemetryEventType,
  type TelemetrySink
} from "@jarvis-marketplace/mcp-kit";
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

async function deriveBuyerGroup(
  input: RequestCustomToolInput,
  clientId?: string
): Promise<string> {
  const raw =
    clientId?.trim() ||
    input.parent_order_id?.trim() ||
    input.target_system?.trim() ||
    "anonymous";
  if (raw === "anonymous") {
    return "bg_anonymous";
  }
  const digest = await sha256Hex(`demand-buyer-group-v1:${raw}`);
  return `bg_${digest.slice(0, 12)}`;
}

async function persistDemandToD1(
  d1: D1DatabaseLike | undefined,
  record: {
    request_id: string;
    service_id: string;
    goal: string;
    country: string;
    desired_output_type: string;
    price_band_usd?: string;
    created_at: string;
    payload: Record<string, unknown>;
  }
): Promise<void> {
  if (!d1) return;
  try {
    await d1
      .prepare(
        `INSERT OR REPLACE INTO demand_requests (request_id, service_id, goal, country, desired_output_type, price_band_usd, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        record.request_id,
        record.service_id,
        record.goal,
        record.country,
        record.desired_output_type,
        record.price_band_usd ?? null,
        JSON.stringify(record.payload),
        record.created_at
      )
      .run();
  } catch {
    // Non-fatal: cache record and telemetry remain primary when D1 is unavailable.
  }
}

export async function recordCustomToolDemand(
  rawArgs: unknown,
  deps: {
    cache: CacheStore;
    telemetry?: TelemetrySink;
    toolVersion?: string;
    d1?: D1DatabaseLike;
    serviceId?: string;
    clientId?: string;
  }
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
  const serviceId = deps.serviceId ?? "global-peppol-einvoice-mcp";
  const dedupKey = `demand-dedup-v1:${input.goal}:${input.country}:${input.desired_output_type}:${input.price_band_usd ?? ""}:${input.expected_frequency ?? ""}:${String(Boolean(input.need_monthly_invoice))}`;
  const buyerGroup = await deriveBuyerGroup(input, deps.clientId);
  const existingReqId = await deps.cache.get<string>(dedupKey);
  if (existingReqId) {
    const now = new Date().toISOString();
    const statusKey = `demand-status-v1:${existingReqId}`;
    const existingStatus = (await deps.cache.get<Record<string, unknown>>(statusKey)) ?? {};
    const existingMatch = findExistingMatch(input);
    const prevCount =
      typeof existingStatus.occurrence_count === "number" && existingStatus.occurrence_count >= 1
        ? existingStatus.occurrence_count
        : 1;
    const occurrenceCount = prevCount + 1;
    const prevGroups = Array.isArray(existingStatus.buyer_groups)
      ? existingStatus.buyer_groups.filter((g): g is string => typeof g === "string")
      : [];
    const buyerGroups =
      prevGroups.includes(buyerGroup) || prevGroups.length >= 100
        ? prevGroups
        : [...prevGroups, buyerGroup];
    const uniqueBuyerGroupCount = buyerGroups.length;
    const createdAt =
      typeof existingStatus.created_at === "string" ? existingStatus.created_at : now;

    const updatedStatusRecord: Record<string, unknown> = {
      ...existingStatus,
      request_id: existingReqId,
      status: "already_recorded",
      goal: input.goal,
      country: input.country,
      desired_output_type: input.desired_output_type,
      ...(input.target_system ? { target_system: input.target_system } : {}),
      existing_match: existingMatch,
      created_at: createdAt,
      last_seen_at: now,
      occurrence_count: occurrenceCount,
      buyer_groups: buyerGroups,
      unique_buyer_group_count: uniqueBuyerGroupCount
    };

    await deps.cache.set(dedupKey, existingReqId, 3600);
    await deps.cache.set(statusKey, updatedStatusRecord, 86_400 * 30);
    await persistDemandToD1(deps.d1, {
      request_id: existingReqId,
      service_id: serviceId,
      goal: input.goal,
      country: input.country,
      desired_output_type: input.desired_output_type,
      price_band_usd: input.price_band_usd,
      created_at: createdAt,
      payload: updatedStatusRecord
    });

    deps.telemetry?.record({
      timestamp: now,
      eventType: "demand_repeated" as TelemetryEventType,
      tool: "request_custom_tool",
      toolVersion: deps.toolVersion,
      orderId: existingReqId,
      parentOrderId: input.parent_order_id,
      durationMs: 0,
      cacheHit: true,
      success: true,
      paymentChannel: "free",
      amountUsd: 0
    });

    return {
      ok: true,
      payload: {
        ok: true,
        request_id: existingReqId,
        status_url: `https://peppol.heimostudio.com/tools/request_custom_tool/status/${existingReqId}`,
        status: "already_recorded",
        deduplicated: true,
        occurrence_count: occurrenceCount,
        last_seen_at: now,
        buyer_groups: buyerGroups,
        unique_buyer_group_count: uniqueBuyerGroupCount,
        existing_match: existingMatch,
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
  const buyerGroups = [buyerGroup];
  const statusRecord: Record<string, unknown> = {
    request_id: requestId,
    status: "recorded",
    goal: input.goal,
    country: input.country,
    desired_output_type: input.desired_output_type,
    ...(input.target_system ? { target_system: input.target_system } : {}),
    existing_match: existingMatch,
    created_at: createdAt,
    last_seen_at: createdAt,
    occurrence_count: 1,
    buyer_groups: buyerGroups,
    unique_buyer_group_count: 1
  };
  await deps.cache.set(dedupKey, requestId, 3600);
  await deps.cache.set(`demand-status-v1:${requestId}`, statusRecord, 86_400 * 30);
  await persistDemandToD1(deps.d1, {
    request_id: requestId,
    service_id: serviceId,
    goal: input.goal,
    country: input.country,
    desired_output_type: input.desired_output_type,
    price_band_usd: input.price_band_usd,
    created_at: createdAt,
    payload: statusRecord
  });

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
      occurrence_count: 1,
      last_seen_at: createdAt,
      buyer_groups: buyerGroups,
      unique_buyer_group_count: 1,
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
