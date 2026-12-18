import {
  type CanonicalServiceMeta,
  type CanonicalToolSpec
} from "@jarvis-marketplace/mcp-kit";

export const EUDR_SERVICE_VERSION = "0.5.0";
export const EUDR_PRICE_VERSION = "2026-12-17";

export const EUDR_SERVICE_META: CanonicalServiceMeta = {
  serviceId: "eudr-compliance-mcp",
  serviceName: "EUDR Pre-Flight Compliance & TRACES GeoJSON Validator MCP",
  version: EUDR_SERVICE_VERSION,
  provider: "Heimo Studio (Nordic Verify)",
  description:
    "EU Deforestation Regulation (EU) 2023/1115 & (EU) 2025/2650 Annex I HS/CN scope, (EU) 2025/1093 country risk tiers, and EU TRACES WGS84 GeoJSON validator.",
  tags: ["eudr", "deforestation", "traces", "geojson", "esg", "compliance", "mcp", "x402"],
  apifyUrl: "https://apify.com/nordic-verify/eudr-compliance-mcp",
  freeWebToolUrl: "https://eudr.heimostudio.com/",
  iconUrl: "https://heimostudio.com/icons/eudr.svg"
};

export const EUDR_CANONICAL_TOOLS: readonly CanonicalToolSpec[] = [
  {
    name: "check_eudr_coverage",
    description:
      "Free check: returns EUDR (EU 2023/1115 & 2025/1093) regulated commodities, application deadlines (30 Dec 2026 / 30 Jun 2027), 4-hectare geolocation rule, and risk tiers.",
    priceUsd: 0,
    priceVersion: EUDR_PRICE_VERSION,
    tags: ["eudr", "coverage", "free", "compliance"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    serviceMeta: EUDR_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {}
    },
    outputSchema: {
      type: "object",
      required: ["ok", "regulation", "commodities", "applicationDates", "geolocationRules", "disclaimer"],
      properties: {
        ok: { type: "boolean" },
        regulation: { type: "string" },
        commodities: { type: "array", items: { type: "string" } },
        applicationDates: {
          type: "object",
          properties: {
            mediumAndLargeOperators: { type: "string" },
            microAndSmallEnterprises: { type: "string" }
          }
        },
        geolocationRules: {
          type: "object",
          properties: {
            crs: { type: "string" },
            coordinateOrder: { type: "string" },
            minDecimals: { type: "integer" },
            fourHectareRule: { type: "string" }
          }
        },
        disclaimer: { type: "string" },
        next_recommended_paid_call: { type: "object" }
      }
    },
    exampleInput: {},
    exampleOutput: {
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
      disclaimer: "Informational pre-flight validation only; not official EU TRACES DDS submission or legal advice."
    },
    negativeExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Unknown tool: check_eudr_unknown",
        recoveryHint: "Call tools/list to inspect available tool names.",
        retryable: false
      }
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "UPSTREAM_UNAVAILABLE",
        message: "Unexpected error",
        recoveryHint: "Retry shortly or verify input parameters.",
        retryable: false
      }
    }
  },
  {
    name: "check_eudr_cn_scope",
    description:
      "Check if a 4/6/8-digit HS/CN tariff code falls under EUDR Annex I (cattle, cocoa, coffee, oil palm, rubber, soya, wood) including 'ex' material conditions.",
    priceUsd: 0.02,
    priceVersion: EUDR_PRICE_VERSION,
    tags: ["eudr", "cn-code", "hs-code", "annex-1"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    serviceMeta: EUDR_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        cnCode: { type: "string", description: "4 to 10 digit HS/CN tariff code (e.g. 1801, 401110, 4407)" }
      },
      required: ["cnCode"]
    },
    outputSchema: {
      type: "object",
      required: [
        "ok",
        "regulationVersion",
        "normalizedCode",
        "inScope",
        "scopeStatus",
        "effectiveFrom",
        "exScopeCondition",
        "matchedRule",
        "requiresMaterialCheck",
        "guidance"
      ],
      properties: {
        ok: { type: "boolean" },
        regulationVersion: { type: "string" },
        normalizedCode: { type: "string" },
        inScope: { type: ["boolean", "null"] },
        scopeStatus: {
          type: "string",
          enum: ["in_scope_core", "in_scope_deferred_2027_12_30", "out_of_scope", "repealed", "needs_specific_code"]
        },
        effectiveFrom: { type: ["string", "null"] },
        exScopeCondition: { type: ["string", "null"] },
        matchedRule: { type: ["object", "null"] },
        requiresMaterialCheck: { type: "boolean" },
        requiresMoreSpecificCode: { type: "boolean" },
        candidateChildCodes: { type: "array", items: { type: "string" } },
        guidance: { type: "string" }
      }
    },
    exampleInput: { cnCode: "151110" },
    exampleOutput: {
      ok: true,
      regulationVersion: "Regulation (EU) 2023/1115 (as amended by (EU) 2025/2650 and (EU) 2026/2102)",
      normalizedCode: "151110",
      inScope: true,
      scopeStatus: "in_scope_core",
      effectiveFrom: "2026-12-30",
      exScopeCondition: null,
      matchedRule: {
        prefix: "1511",
        commodity: "oil_palm",
        description: "Palm oil and its fractions, whether or not refined, but not chemically modified",
        isExScope: false,
        effectiveFrom: "2026-12-30"
      },
      requiresMaterialCheck: false,
      guidance: "CN 151110 falls directly under EUDR Annex I (oil_palm). Full geolocation & DDS obligations apply."
    },
    negativeExampleOutput: {
      ok: true,
      regulationVersion: "Regulation (EU) 2023/1115 (as amended by (EU) 2025/2650 and (EU) 2026/2102)",
      normalizedCode: "854231",
      inScope: false,
      scopeStatus: "out_of_scope",
      effectiveFrom: null,
      exScopeCondition: null,
      matchedRule: null,
      requiresMaterialCheck: false,
      guidance: "CN/HS code 854231 does not match EUDR Regulation (EU) 2023/1115 Annex I (as amended by (EU) 2025/2650 and (EU) 2026/2102)."
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Provide a valid 4..10 digit HS/CN code.",
        recoveryHint: "Example: 151110, 0901, 1801, 4407.",
        retryable: false
      }
    }
  },
  {
    name: "get_eudr_country_risk",
    description:
      "Get official Commission Implementing Regulation (EU) 2025/1093 country risk tier (LOW 1%, STANDARD 3%, HIGH 9%) and required Due Diligence articles.",
    priceUsd: 0.02,
    priceVersion: EUDR_PRICE_VERSION,
    tags: ["eudr", "country-risk", "2025-1093", "due-diligence"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    serviceMeta: EUDR_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        countryCode: { type: "string", description: "ISO-2 production country code (e.g. MY, BR, ID, FI, BY)" }
      },
      required: ["countryCode"]
    },
    outputSchema: {
      type: "object",
      required: [
        "ok",
        "countryCode",
        "riskTier",
        "regulationRef",
        "authorityCheckRatePct",
        "simplifiedDueDiligenceEligible",
        "requiredArticles",
        "applicationDates",
        "notes"
      ],
      properties: {
        ok: { type: "boolean" },
        countryCode: { type: "string" },
        riskTier: { type: "string", enum: ["LOW", "STANDARD", "HIGH"] },
        regulationRef: { type: "string" },
        benchmarkListVerifiedAt: { type: "string" },
        sourceUrl: { type: "string" },
        authorityCheckRatePct: { type: "number" },
        simplifiedDueDiligenceEligible: { type: "boolean" },
        requiredArticles: { type: "array", items: { type: "string" } },
        applicationDates: {
          type: "object",
          properties: {
            mediumAndLargeOperators: { type: "string" },
            microAndSmallEnterprises: { type: "string" },
            microAndSmallEutrTimberOperators: { type: "string" }
          }
        },
        notes: { type: "string" }
      }
    },
    exampleInput: { countryCode: "MY" },
    exampleOutput: {
      ok: true,
      countryCode: "MY",
      riskTier: "STANDARD",
      regulationRef: "Commission Implementing Regulation (EU) 2025/1093",
      benchmarkListVerifiedAt: "2026-12-08",
      sourceUrl: "https://green-forum.ec.europa.eu/countries-and-partnerships/country-classification-list_en",
      authorityCheckRatePct: 3,
      simplifiedDueDiligenceEligible: false,
      requiredArticles: ["Article 9", "Article 10", "Article 11"],
      applicationDates: {
        mediumAndLargeOperators: "2026-12-30",
        microAndSmallEnterprises: "2027-06-30",
        microAndSmallEutrTimberOperators: "2026-12-30"
      },
      notes: "Standard-risk benchmark country: full due diligence (Articles 9-11) applies."
    },
    negativeExampleOutput: {
      ok: true,
      countryCode: "BY",
      riskTier: "HIGH",
      regulationRef: "Commission Implementing Regulation (EU) 2025/1093",
      benchmarkListVerifiedAt: "2026-12-08",
      sourceUrl: "https://green-forum.ec.europa.eu/countries-and-partnerships/country-classification-list_en",
      authorityCheckRatePct: 9,
      simplifiedDueDiligenceEligible: false,
      requiredArticles: ["Article 9", "Article 10", "Article 11"],
      applicationDates: {
        mediumAndLargeOperators: "2026-12-30",
        microAndSmallEnterprises: "2027-06-30",
        microAndSmallEutrTimberOperators: "2026-12-30"
      },
      notes: "High-risk benchmark country: enhanced scrutiny and 9% authority check rate apply."
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Provide a 2-letter ISO country code.",
        recoveryHint: "Pass a 2-letter ISO code like MY, BR, ID, FI, BY.",
        retryable: false
      }
    }
  },
  {
    name: "validate_eudr_geojson",
    description:
      "Validate GeoJSON against EU TRACES WGS84 rules: [lon, lat] order, >= 6 decimal precision, closed rings, self-intersection check, geodetic hectares, and 4-hectare rule.",
    priceUsd: 0.04,
    priceVersion: EUDR_PRICE_VERSION,
    tags: ["eudr", "geojson", "traces", "wgs84", "geolocation"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    serviceMeta: EUDR_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        geojson: { type: "object", description: "GeoJSON FeatureCollection, Feature, Point, Polygon, or MultiPolygon" },
        commodity: {
          type: "string",
          enum: ["cattle", "cocoa", "coffee", "oil_palm", "rubber", "soya", "wood"],
          description: "Optional EUDR regulated commodity (cattle, cocoa, coffee, oil_palm, rubber, soya, or wood)."
        },
        declaredAreaHectares: {
          type: "number",
          description: "Optional declared plot area in hectares for 4-hectare threshold check."
        }
      },
      required: ["geojson"]
    },
    outputSchema: {
      type: "object",
      required: [
        "ok",
        "valid",
        "technicalStatus",
        "tracesReady",
        "regulationVersion",
        "crs",
        "featureCount",
        "vertexCount",
        "geometryTypes",
        "totalAreaHectares",
        "minCoordinateDecimals",
        "issues",
        "errors",
        "warnings"
      ],
      properties: {
        ok: { type: "boolean" },
        valid: { type: "boolean" },
        technicalStatus: { type: "string", enum: ["GEOMETRY_VALID", "NEEDS_DATA", "INVALID"] },
        tracesReady: { type: "boolean" },
        regulationVersion: { type: "string" },
        crs: { type: "string" },
        featureCount: { type: "integer" },
        vertexCount: { type: "integer" },
        geometryTypes: { type: "array", items: { type: "string" } },
        totalAreaHectares: { type: "number" },
        minCoordinateDecimals: { type: "integer" },
        issues: { type: "array", items: { type: "object" } },
        errors: { type: "array", items: { type: "string" } },
        warnings: { type: "array", items: { type: "string" } }
      }
    },
    exampleInput: {
      commodity: "oil_palm",
      geojson: {
        type: "Polygon",
        coordinates: [
          [
            [101.686855, 3.139003],
            [101.690855, 3.139003],
            [101.690855, 3.142003],
            [101.686855, 3.142003],
            [101.686855, 3.139003]
          ]
        ]
      }
    },
    exampleOutput: {
      ok: true,
      valid: true,
      technicalStatus: "GEOMETRY_VALID",
      tracesReady: true,
      regulationVersion: "EU TRACES DDS WGS84",
      crs: "WGS84_EPSG_4326",
      featureCount: 1,
      vertexCount: 5,
      geometryTypes: ["Polygon"],
      totalAreaHectares: 14.78,
      minCoordinateDecimals: 6,
      issues: [],
      errors: [],
      warnings: []
    },
    negativeExampleOutput: {
      ok: true,
      valid: false,
      technicalStatus: "INVALID",
      tracesReady: false,
      regulationVersion: "EU TRACES DDS WGS84",
      crs: "WGS84_EPSG_4326",
      featureCount: 1,
      vertexCount: 4,
      geometryTypes: ["Polygon"],
      totalAreaHectares: 0,
      minCoordinateDecimals: 2,
      issues: [
        { featureIndex: 0, field: "coordinates", code: "UNCLOSED_RING", message: "Polygon outer ring is not closed." }
      ],
      errors: ["Polygon outer ring is not closed."],
      warnings: []
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Provide a valid geojson object.",
        recoveryHint: "Pass a GeoJSON FeatureCollection, Feature, Point, Polygon, or MultiPolygon.",
        retryable: false
      }
    }
  },
  {
    name: "eudr_preflight_assessment",
    description:
      "Combined EUDR pre-flight check: Annex I CN scope + (EU) 2025/1093 country risk + TRACES GeoJSON validation + company size deadline -> deterministic readiness verdict.",
    priceUsd: 0.06,
    priceVersion: EUDR_PRICE_VERSION,
    tags: ["eudr", "preflight", "assessment", "traces", "compliance"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    serviceMeta: EUDR_SERVICE_META,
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
        declaredAreaHectares: {
          type: "number",
          description: "Optional declared plot area in hectares for 4-hectare threshold check."
        }
      },
      required: ["cnCode", "countryCode"]
    },
    outputSchema: {
      type: "object",
      required: [
        "ok",
        "technicalStatus",
        "verdict",
        "missingData",
        "applicableFrom",
        "cnScope",
        "countryRisk",
        "geojsonValidation",
        "disclaimer"
      ],
      properties: {
        ok: { type: "boolean" },
        technicalStatus: { type: "string", enum: ["OUT_OF_SCOPE", "GEOMETRY_VALID", "NEEDS_DATA", "INVALID"] },
        verdict: { type: "string", enum: ["OUT_OF_SCOPE", "GEOMETRY_VALID", "NEEDS_DATA", "INVALID"] },
        missingData: { type: "array", items: { type: "string" } },
        applicableFrom: { type: ["string", "null"] },
        applicableFromNote: { type: "string" },
        cnScope: { type: "object" },
        countryRisk: { type: "object" },
        geojsonValidation: { type: ["object", "null"] },
        disclaimer: { type: "string" },
        next_recommended_paid_call: { type: "object" }
      }
    },
    exampleInput: { cnCode: "151110", countryCode: "MY", enterpriseSize: "MEDIUM_OR_LARGE" },
    exampleOutput: {
      ok: true,
      technicalStatus: "NEEDS_DATA",
      verdict: "NEEDS_DATA",
      missingData: ["geojson_plot_geometry"],
      applicableFrom: "2026-12-30",
      cnScope: { ok: true, normalizedCode: "151110", inScope: true, scopeStatus: "in_scope_core" },
      countryRisk: { ok: true, countryCode: "MY", riskTier: "STANDARD" },
      geojsonValidation: null,
      disclaimer:
        "Technical pre-flight check only (CN scope, country tier, and geometry syntax). Does not verify product legality, deforestation-free supply chain, or submit EU TRACES DDS."
    },
    negativeExampleOutput: {
      ok: true,
      technicalStatus: "OUT_OF_SCOPE",
      verdict: "OUT_OF_SCOPE",
      missingData: [],
      applicableFrom: "2026-12-30",
      cnScope: { ok: true, normalizedCode: "854231", inScope: false, scopeStatus: "out_of_scope" },
      countryRisk: { ok: true, countryCode: "DE", riskTier: "LOW" },
      geojsonValidation: null,
      disclaimer:
        "Technical pre-flight check only (CN scope, country tier, and geometry syntax). Does not verify product legality, deforestation-free supply chain, or submit EU TRACES DDS."
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Provide cnCode (4..10 digits) and countryCode (ISO-2).",
        recoveryHint: "Example: { cnCode: '151110', countryCode: 'MY' }.",
        retryable: false
      }
    }
  }
];
