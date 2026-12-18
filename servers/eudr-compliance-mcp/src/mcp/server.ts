import {
  ConsoleJsonTelemetry,
  formatMcpError,
  type PaymentChannel,
  type TelemetrySink,
  ToolError
} from "@jarvis-marketplace/mcp-kit";
import { z } from "zod";
import { checkEudrCnScope, type EudrCommodity } from "../core/annex1-cn.js";
import { getEudrCountryRisk } from "../core/country-risk.js";
import { validateEudrGeoJson } from "../core/geojson-validator.js";

export interface EudrToolDefinition {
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

export const EUDR_TOOLS: EudrToolDefinition[] = [
  {
    name: "check_eudr_coverage",
    description:
      "Free check: returns EUDR (EU 2023/1115 & 2025/1093) regulated commodities, application deadlines (30 Dec 2026 / 30 Jun 2027), 4-hectare geolocation rule, and risk tiers.",
    priceUsd: 0,
    apifyEventName: null,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    jsonSchema: {
      type: "object",
      properties: {}
    }
  },
  {
    name: "check_eudr_cn_scope",
    description:
      "Check if a 4/6/8-digit HS/CN tariff code falls under EUDR Annex I (cattle, cocoa, coffee, oil palm, rubber, soya, wood) including 'ex' material conditions.",
    priceUsd: 0.02,
    apifyEventName: "eudr-cn-checked",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    jsonSchema: {
      type: "object",
      properties: {
        cnCode: { type: "string", description: "4 to 10 digit HS/CN tariff code (e.g. 1801, 401110, 4407)" }
      },
      required: ["cnCode"]
    }
  },
  {
    name: "get_eudr_country_risk",
    description:
      "Get official Commission Implementing Regulation (EU) 2025/1093 country risk tier (LOW 1%, STANDARD 3%, HIGH 9%) and required Due Diligence articles.",
    priceUsd: 0.02,
    apifyEventName: "eudr-risk-checked",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    jsonSchema: {
      type: "object",
      properties: {
        countryCode: { type: "string", description: "ISO-2 production country code (e.g. MY, BR, ID, FI, BY)" }
      },
      required: ["countryCode"]
    }
  },
  {
    name: "validate_eudr_geojson",
    description:
      "Validate GeoJSON against EU TRACES WGS84 rules: [lon, lat] order, >= 6 decimal precision, closed rings, self-intersection check, geodetic hectares, and 4-hectare rule.",
    priceUsd: 0.04,
    apifyEventName: "eudr-geojson-validated",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    jsonSchema: {
      type: "object",
      properties: {
        geojson: { type: "object", description: "GeoJSON FeatureCollection, Feature, Point, Polygon, or MultiPolygon" },
        commodity: {
          type: "string",
          enum: ["cattle", "cocoa", "coffee", "oil_palm", "rubber", "soya", "wood"],
          description: "Optional EUDR regulated commodity (cattle, cocoa, coffee, oil_palm, rubber, soya, or wood)."
        },
        declaredAreaHectares: { type: "number", description: "Optional declared plot area in hectares for 4-hectare threshold check." }
      },
      required: ["geojson"]
    }
  },
  {
    name: "eudr_preflight_assessment",
    description:
      "Combined EUDR pre-flight check: Annex I CN scope + (EU) 2025/1093 country risk + TRACES GeoJSON validation + company size deadline -> deterministic readiness verdict.",
    priceUsd: 0.06,
    apifyEventName: "eudr-preflight-assessed",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    jsonSchema: {
      type: "object",
      properties: {
        cnCode: { type: "string", description: "HS/CN code (e.g. 151110, 090121, 4407)" },
        countryCode: { type: "string", description: "ISO-2 production country code (e.g. MY, ID, BR, FI)" },
        geojson: { type: "object", description: "Optional GeoJSON plot geometry for TRACES validation" },
        enterpriseSize: {
          type: "string",
          enum: ["MEDIUM_OR_LARGE", "MICRO_OR_SMALL"],
          default: "MEDIUM_OR_LARGE",
          description: "Operator enterprise size tier: MEDIUM_OR_LARGE or MICRO_OR_SMALL (default MEDIUM_OR_LARGE)."
        },
        previouslyCoveredByEutr: {
          type: "boolean",
          description:
            "For MICRO_OR_SMALL wood/timber operators: whether previously covered by EUTR (Regulation (EU) 995/2010), setting deadline to 2026-12-30 instead of 2027-06-30."
        },
        declaredAreaHectares: { type: "number", description: "Optional declared plot area in hectares for 4-hectare threshold check." }
      },
      required: ["cnCode", "countryCode"]
    }
  }
];

const cnSchema = z.object({ cnCode: z.string().min(4) });
const riskSchema = z.object({ countryCode: z.string().min(2).max(2) });
const geoSchema = z.object({
  geojson: z.unknown(),
  commodity: z.enum(["cattle", "cocoa", "coffee", "oil_palm", "rubber", "soya", "wood"]).optional(),
  declaredAreaHectares: z.number().nonnegative().optional()
});
const preflightSchema = z.object({
  cnCode: z.string().min(4),
  countryCode: z.string().min(2).max(2),
  geojson: z.unknown().optional(),
  enterpriseSize: z.enum(["MEDIUM_OR_LARGE", "MICRO_OR_SMALL"]).default("MEDIUM_OR_LARGE"),
  previouslyCoveredByEutr: z.boolean().optional(),
  declaredAreaHectares: z.number().nonnegative().optional()
});

export interface ToolExecutionResult {
  ok: boolean;
  billable: boolean;
  payload: Record<string, unknown>;
}

export async function executeEudrTool(
  toolName: string,
  rawArgs: unknown,
  opts: { telemetry?: TelemetrySink; paymentChannel?: PaymentChannel } = {}
): Promise<ToolExecutionResult> {
  const started = Date.now();
  const telemetry = opts.telemetry ?? new ConsoleJsonTelemetry();
  const paymentChannel = opts.paymentChannel ?? "free";
  const toolDef = EUDR_TOOLS.find((t) => t.name === toolName);

  const record = (ok: boolean, billable: boolean, errorCode?: string) => {
    telemetry.record({
      timestamp: new Date().toISOString(),
      tool: toolName,
      durationMs: Date.now() - started,
      cacheHit: false,
      success: ok,
      errorCode,
      paymentChannel,
      amountUsd: billable ? (toolDef?.priceUsd ?? 0) : 0
    });
  };

  try {
    if (toolName === "check_eudr_coverage") {
      const payload = {
        ok: true,
        regulation: "Regulation (EU) 2023/1115 + Commission Implementing Regulation (EU) 2025/1093",
        commodities: ["cattle", "cocoa", "coffee", "oil_palm", "rubber", "soya", "wood"],
        applicationDates: {
          mediumAndLargeOperators: "2026-12-30",
          microAndSmallEnterprises: "2027-06-30"
        },
        geolocationRules: {
          crs: "WGS 84 (EPSG:4326)",
          coordinateOrder: "[longitude, latitude]",
          minDecimals: 6,
          fourHectareRule: "Plots > 4 ha require Polygon/MultiPolygon; <= 4 ha (or cattle establishments) may use Point."
        },
        disclaimer: "Informational pre-flight validation only; not official EU TRACES DDS submission or legal advice.",
        next_recommended_paid_call: {
          tool: "check_eudr_cn_scope",
          url: "https://eudr.heimostudio.com/tools/check_eudr_cn_scope",
          price_usd: 0.02,
          why: "Check whether an HS/CN product code falls under EU EUDR Annex I scope.",
          example_input: { cnCode: "440711" }
        }
      };
      record(true, false);
      return { ok: true, billable: false, payload };
    }

    if (toolName === "check_eudr_cn_scope") {
      const parsed = cnSchema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        throw new ToolError({
          code: "INVALID_INPUT",
          message: "Provide a valid 4..10 digit HS/CN code.",
          recoveryHint: "Example: 151110, 0901, 1801, 4407.",
          retryable: false
        });
      }
      const res = checkEudrCnScope(parsed.data.cnCode);
      if (!res) {
        throw new ToolError({
          code: "INVALID_INPUT",
          message: "CN code must contain 4 to 10 digits.",
          recoveryHint: "Pass 4..10 digits such as 151110.",
          retryable: false
        });
      }
      record(true, true);
      return { ok: true, billable: true, payload: res as unknown as Record<string, unknown> };
    }

    if (toolName === "get_eudr_country_risk") {
      const parsed = riskSchema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        throw new ToolError({
          code: "INVALID_INPUT",
          message: "Provide a 2-letter ISO country code.",
          recoveryHint: "Pass a 2-letter ISO code like MY, BR, ID, FI, BY.",
          retryable: false
        });
      }
      const res = getEudrCountryRisk(parsed.data.countryCode);
      if (!res) {
        throw new ToolError({
          code: "INVALID_INPUT",
          message: "Country code must be 2 ASCII letters (e.g. MY, BR, FI).",
          recoveryHint: "Use ISO-3166 alpha-2 country code.",
          retryable: false
        });
      }
      record(true, true);
      return { ok: true, billable: true, payload: res as unknown as Record<string, unknown> };
    }

    if (toolName === "validate_eudr_geojson") {
      const parsed = geoSchema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        throw new ToolError({
          code: "INVALID_INPUT",
          message: "Provide a valid geojson object.",
          recoveryHint: "Pass a GeoJSON FeatureCollection, Feature, Point, Polygon, or MultiPolygon.",
          retryable: false
        });
      }
      const res = validateEudrGeoJson(parsed.data.geojson, {
        commodity: parsed.data.commodity as EudrCommodity | undefined,
        declaredAreaHectares: parsed.data.declaredAreaHectares
      });
      record(true, true);
      return { ok: true, billable: true, payload: res as unknown as Record<string, unknown> };
    }

    if (toolName === "eudr_preflight_assessment") {
      const parsed = preflightSchema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        throw new ToolError({
          code: "INVALID_INPUT",
          message: "Provide cnCode (4..10 digits) and countryCode (ISO-2).",
          recoveryHint: "Example: { cnCode: '151110', countryCode: 'MY' }.",
          retryable: false
        });
      }
      const cn = checkEudrCnScope(parsed.data.cnCode);
      const risk = getEudrCountryRisk(parsed.data.countryCode);
      if (!cn || !risk) {
        throw new ToolError({
          code: "INVALID_INPUT",
          message: "Invalid cnCode or countryCode format.",
          recoveryHint: "Use 4..10 digit cnCode and 2-letter ISO countryCode.",
          retryable: false
        });
      }

      const geo = parsed.data.geojson
        ? validateEudrGeoJson(parsed.data.geojson, {
            commodity: cn.matchedRule?.commodity,
            declaredAreaHectares: parsed.data.declaredAreaHectares
          })
        : null;

      let technicalStatus: "OUT_OF_SCOPE" | "GEOMETRY_VALID" | "NEEDS_DATA" | "INVALID" = "NEEDS_DATA";
      const missingData: string[] = [];

      if (!cn.inScope) {
        technicalStatus = "OUT_OF_SCOPE";
      } else {
        if (!geo) {
          missingData.push("geojson_plot_geometry");
        } else if (geo.technicalStatus === "INVALID") {
          technicalStatus = "INVALID";
        } else if (geo.technicalStatus === "NEEDS_DATA") {
          technicalStatus = "NEEDS_DATA";
          missingData.push("plot_area_hectares_for_point_geometry");
        } else {
          technicalStatus = "GEOMETRY_VALID";
        }
        if (cn.requiresMaterialCheck) {
          missingData.push("ex_material_origin_confirmation");
        }
      }

      let applicableFrom: string | null;
      let applicableFromNote: string | undefined;

      if (cn.matchedRule?.effectiveFrom === "2027-12-30") {
        applicableFrom = "2027-12-30";
      } else if (parsed.data.enterpriseSize === "MICRO_OR_SMALL") {
        if (parsed.data.previouslyCoveredByEutr === true) {
          applicableFrom = "2026-12-30";
        } else if (parsed.data.previouslyCoveredByEutr === false) {
          applicableFrom = "2027-06-30";
        } else if (cn.matchedRule?.commodity === "wood") {
          applicableFrom = null;
          missingData.push("eutr_prior_coverage_confirmation");
          applicableFromNote =
            "MICRO_OR_SMALL wood/timber operator: confirm whether previouslyCoveredByEutr (Regulation (EU) 995/2010) is true (2026-12-30) or false (2027-06-30).";
        } else {
          applicableFrom = "2027-06-30";
        }
      } else {
        applicableFrom = "2026-12-30";
      }

      const payload = {
        ok: true,
        technicalStatus,
        verdict: technicalStatus,
        missingData,
        applicableFrom,
        ...(applicableFromNote ? { applicableFromNote } : {}),
        cnScope: cn,
        countryRisk: risk,
        geojsonValidation: geo,
        disclaimer:
          "Technical pre-flight check only (CN scope, country tier, and geometry syntax). Does not verify product legality, deforestation-free supply chain, or submit EU TRACES DDS."
      };
      record(true, true);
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
    record(false, false, toolErr.code);
    return { ok: false, billable: false, payload: formatMcpError(toolErr) as unknown as Record<string, unknown> };
  }
}
