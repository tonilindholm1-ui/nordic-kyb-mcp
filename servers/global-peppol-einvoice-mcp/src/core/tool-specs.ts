import {
  type CanonicalServiceMeta,
  type CanonicalToolSpec
} from "@jarvis-marketplace/mcp-kit";
import { REQUEST_CUSTOM_TOOL_SCHEMA } from "./demand-capture.js";

export const GLOBAL_PEPPOL_SERVICE_VERSION = "0.5.0";
export const GLOBAL_PEPPOL_PRICE_VERSION = "2026-12-17";

export const GLOBAL_PEPPOL_SERVICE_META: CanonicalServiceMeta = {
  serviceId: "global-peppol-einvoice-mcp",
  serviceName: "Global Peppol PINT & E-Invoice SML/SMP Validator MCP",
  version: GLOBAL_PEPPOL_SERVICE_VERSION,
  provider: "Heimo Studio (Nordic Verify)",
  description:
    "Live Peppol SML/SMP participant & profile lookup (EU + APAC), Peppol PINT/BIS/XRechnung/CII XML validator, and 2026-2027 e-invoicing mandate router.",
  tags: ["peppol", "einvoice", "pint", "sml", "smp", "xrechnung", "cii", "mcp", "x402"],
  apifyUrl: "https://apify.com/nordic-verify/global-peppol-einvoice-mcp",
  freeWebToolUrl: "https://peppol.heimostudio.com/",
  iconUrl: "https://heimostudio.com/icons/peppol.svg"
};

export const GLOBAL_PEPPOL_CANONICAL_TOOLS: readonly CanonicalToolSpec[] = [
  {
    name: "check_peppol_coverage",
    description:
      "Free check: validate Peppol participant ID format (e.g. 0151:51824753556, 0192:923609016, 0230:...) and list supported APAC/EU countries and ISO 6523 ICD codes.",
    priceUsd: 0,
    priceVersion: GLOBAL_PEPPOL_PRICE_VERSION,
    tags: ["peppol", "validation", "free", "icd"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    serviceMeta: GLOBAL_PEPPOL_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        participantId: { type: "string", description: "Optional ISO 6523 Peppol ID like 0151:51824753556" },
        country: { type: "string", description: "Optional ISO-2 country code like MY, SG, AU, DE, BE, NO" }
      }
    },
    outputSchema: {
      type: "object",
      required: ["ok", "supportedIcds", "mandateCountriesCount", "participantIdValidFormat", "countryMandatePreview"],
      properties: {
        ok: { type: "boolean" },
        supportedIcds: { type: "array", items: { type: "object" } },
        mandateCountriesCount: { type: "integer" },
        participantIdParsed: { type: ["object", "null"] },
        participantIdValidFormat: { type: ["boolean", "null"] },
        countryMandatePreview: { type: ["object", "null"] },
        next_recommended_paid_call: { type: "object" }
      }
    },
    exampleInput: { country: "AU", participantId: "0151:51824753556" },
    exampleOutput: {
      ok: true,
      supportedIcds: [{ icd: "0151", country: "AU", schemeName: "ABN" }],
      mandateCountriesCount: 18,
      participantIdParsed: { icd: "0151", identifier: "51824753556" },
      participantIdValidFormat: true,
      countryMandatePreview: { country: "AU", mandateStatus: "VOLUNTARY_B2B_AND_B2G" }
    },
    negativeExampleOutput: {
      ok: true,
      supportedIcds: [{ icd: "0151", country: "AU", schemeName: "ABN" }],
      mandateCountriesCount: 18,
      participantIdParsed: null,
      participantIdValidFormat: false,
      countryMandatePreview: null
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Invalid coverage parameters",
        retryable: false
      }
    }
  },
  {
    name: "lookup_peppol_participant",
    description:
      "Can this Norwegian, EU, or APAC supplier receive a Peppol BIS Billing 3 or PINT e-invoice? Live Peppol e-invoice participant lookup (SML/SMP): returns registration status, profile support, and recommended next step. 0.02 USDC for a completed lookup, including confirmed unregistered.",
    priceUsd: 0.02,
    priceVersion: GLOBAL_PEPPOL_PRICE_VERSION,
    tags: ["peppol", "sml", "smp", "lookup", "einvoice"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: GLOBAL_PEPPOL_SERVICE_META,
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
    },
    outputSchema: {
      type: "object",
      required: ["ok", "available", "order_id", "lookupStatus", "participantId", "registered", "profiles", "recommendedNextStep"],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        order_id: { type: "string" },
        lookupStatus: { enum: ["verified_registered", "verified_not_registered", "sml_unavailable", "smp_unavailable"] },
        participantId: { type: "string" },
        registered: { type: "boolean" },
        profiles: { type: "array", items: { type: "string" } },
        requiredProfile: { type: ["string", "null"] },
        profileSupported: { type: ["boolean", "null"] },
        recommendedNextStep: { enum: ["PROCEED", "RETRY_LATER", "MANUAL_REVIEW_QUEUE"] },
        next_action: { type: "object" }
      }
    },
    exampleInput: { participantId: "0151:51824753556", requiredProfile: "PINT_ANZ", network: "production" },
    exampleOutput: {
      ok: true,
      available: true,
      order_id: "ord_7b8c9d0e1f2a3b4c",
      lookupStatus: "verified_registered",
      participantId: "0151:51824753556",
      registered: true,
      profiles: ["INVOICE_RESPONSE", "PINT_ANZ"],
      requiredProfile: "PINT_ANZ",
      profileSupported: true,
      recommendedNextStep: "PROCEED",
      sources_status: { sml_dns: "ok", smp_http: "ok", peppol_directory: "ok" }
    },
    negativeExampleOutput: {
      ok: true,
      available: true,
      order_id: "ord_9f8e7d6c5b4a3210",
      lookupStatus: "verified_not_registered",
      participantId: "0151:99999999999",
      registered: false,
      profiles: [],
      requiredProfile: "PINT_ANZ",
      profileSupported: false,
      recommendedNextStep: "MANUAL_REVIEW_QUEUE",
      sources_status: { sml_dns: "ok", smp_http: "nxdomain", peppol_directory: "ok" }
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Invalid Peppol participant ID format (expected <4-digit-ICD>:<id>)",
        retryable: false
      }
    }
  },
  {
    name: "validate_global_einvoice",
    description:
      "Validate Peppol BIS Billing 3.0, Peppol PINT (MY, SG, AU/NZ, JP), XRechnung UBL, or UN/CEFACT CII XML structure, mandatory BT fields, and line/tax math.",
    priceUsd: 0.04,
    priceVersion: GLOBAL_PEPPOL_PRICE_VERSION,
    tags: ["peppol", "xml", "validation", "pint", "xrechnung", "cii"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    serviceMeta: GLOBAL_PEPPOL_SERVICE_META,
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
    },
    outputSchema: {
      type: "object",
      required: ["ok", "valid", "detectedFormat", "errors", "summary"],
      properties: {
        ok: { type: "boolean" },
        valid: { type: "boolean" },
        detectedFormat: { type: "string" },
        errors: { type: "array", items: { type: "object" } },
        warnings: { type: "array", items: { type: "object" } },
        summary: {
          type: "object",
          properties: {
            invoiceNumber: { type: ["string", "null"] },
            currency: { type: ["string", "null"] },
            declaredGrossTotal: { type: ["number", "null"] }
          }
        }
      }
    },
    exampleInput: {
      xmlPayload: "<Invoice><cbc:CustomizationID>urn:peppol:pint:billing-1@aunz-1</cbc:CustomizationID><cbc:ID>INV-1</cbc:ID></Invoice>",
      expectedProfile: "AUTO"
    },
    exampleOutput: {
      ok: true,
      valid: true,
      detectedFormat: "PEPPOL_PINT",
      errors: [],
      warnings: [],
      summary: { invoiceNumber: "INV-1", currency: "AUD", declaredGrossTotal: 110 }
    },
    negativeExampleOutput: {
      ok: true,
      valid: false,
      detectedFormat: "PEPPOL_PINT",
      errors: [
        { code: "PROFILE_MISMATCH", field: "CustomizationID", message: "Expected BIS_3_0 but detected PEPPOL_PINT" }
      ],
      warnings: [],
      summary: { invoiceNumber: "MY-001", currency: "MYR", declaredGrossTotal: 100 }
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "xmlPayload must be between 20 and 500,000 characters.",
        retryable: false
      }
    }
  },
  {
    name: "get_einvoice_mandate_route",
    description:
      "Get 2026-2027 B2B/B2G e-invoicing mandate status, required XML format (PINT, BIS 3.0, XRechnung, KSeF), and default Peppol ICD for EU, APAC, and MEA countries.",
    priceUsd: 0.02,
    priceVersion: GLOBAL_PEPPOL_PRICE_VERSION,
    tags: ["peppol", "mandates", "compliance", "einvoice"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    serviceMeta: GLOBAL_PEPPOL_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        country: { type: "string", description: "ISO-2 country code (e.g. MY, SG, AU, DE, BE, PL, FR, NO)" }
      },
      required: ["country"]
    },
    outputSchema: {
      type: "object",
      required: ["ok", "country", "mandateStatus", "requiredProfile", "defaultIcd"],
      properties: {
        ok: { type: "boolean" },
        country: { type: "string" },
        mandateStatus: { type: "string" },
        requiredProfile: { type: ["string", "null"] },
        defaultIcd: { type: ["string", "null"] },
        effectiveDate: { type: ["string", "null"] },
        notes: { type: ["string", "null"] }
      }
    },
    exampleInput: { country: "MY" },
    exampleOutput: {
      ok: true,
      country: "MY",
      mandateStatus: "MANDATORY_PHASED",
      requiredProfile: "PINT_MY",
      defaultIcd: "0230",
      effectiveDate: "2026-07-01"
    },
    negativeExampleOutput: {
      ok: true,
      country: "AQ",
      mandateStatus: "UNSUPPORTED_OR_NONE",
      requiredProfile: null,
      defaultIcd: null,
      effectiveDate: null
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "country must be a 2-letter ISO country code.",
        retryable: false
      }
    }
  },
  {
    name: "request_custom_tool",
    description:
      "FREE ($0.00). Submit a structured missing compliance/data request (goal, country, desired_output_type, optional price_band_usd). No PII, XML, or credentials.",
    priceUsd: 0,
    priceVersion: GLOBAL_PEPPOL_PRICE_VERSION,
    tags: ["demand-capture", "free", "feedback"],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    serviceMeta: GLOBAL_PEPPOL_SERVICE_META,
    jsonSchema: REQUEST_CUSTOM_TOOL_SCHEMA as unknown as Record<string, unknown>,
    outputSchema: {
      type: "object",
      required: ["ok", "request_id", "status", "deduplicated", "occurrence_count", "unique_buyer_group_count", "policy"],
      properties: {
        ok: { type: "boolean" },
        request_id: { type: "string" },
        status_url: { type: "string" },
        status: { type: "string", enum: ["recorded", "already_recorded"] },
        deduplicated: { type: "boolean" },
        occurrence_count: { type: "integer" },
        last_seen_at: { type: "string" },
        unique_buyer_group_count: { type: "integer" },
        existing_match: { type: ["object", "null"] },
        policy: { type: "string" }
      }
    },
    exampleInput: {
      goal: "onboard_supplier",
      country: "DE",
      desired_output_type: "company_registry_status",
      price_band_usd: "0.05_to_0.15",
      expected_frequency: "weekly"
    },
    exampleOutput: {
      ok: true,
      request_id: "req_1a2b3c4d5e6f7a8b",
      status_url: "https://peppol.heimostudio.com/tools/request_custom_tool/status/req_1a2b3c4d5e6f7a8b",
      status: "recorded",
      deduplicated: false,
      occurrence_count: 1,
      last_seen_at: "2026-12-17T12:00:00.000Z",
      unique_buyer_group_count: 1,
      existing_match: null,
      policy: "Free structured demand capture only. No reservation fee or automatic billing."
    },
    negativeExampleOutput: {
      ok: true,
      request_id: "req_1a2b3c4d5e6f7a8b",
      status_url: "https://peppol.heimostudio.com/tools/request_custom_tool/status/req_1a2b3c4d5e6f7a8b",
      status: "already_recorded",
      deduplicated: true,
      occurrence_count: 2,
      last_seen_at: "2026-12-17T12:05:00.000Z",
      unique_buyer_group_count: 2,
      existing_match: null,
      policy: "Free structured demand capture only. No reservation fee or automatic billing."
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Provide only structured fields: goal, country (ISO-2/EU/GLOBAL), desired_output_type...",
        retryable: false
      }
    }
  }
];
