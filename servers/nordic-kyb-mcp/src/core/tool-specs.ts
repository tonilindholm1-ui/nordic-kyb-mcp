import {
  type CanonicalServiceMeta,
  type CanonicalToolSpec
} from "@jarvis-marketplace/mcp-kit";

export const NORDIC_KYB_SERVICE_VERSION = "0.5.0";
export const NORDIC_KYB_PRICE_VERSION = "2026-12-17";

export const NORDIC_KYB_SERVICE_META: CanonicalServiceMeta = {
  serviceId: "nordic-kyb-mcp",
  serviceName: "Nordic KYB, Financials & Public Tender MCP",
  version: NORDIC_KYB_SERVICE_VERSION,
  provider: "Heimo Studio (Nordic Verify)",
  description:
    "Deterministic KYB verification (PRH YTJ, Brreg), official financial statements (PRH XBRL, Brreg Regnskap), EU VIES, Peppol e-invoicing readiness, and Nordic public tenders (EU TED + Hilma).",
  tags: ["kyb", "nordic", "finland", "norway", "financials", "tenders", "mcp", "x402"],
  apifyUrl: "https://apify.com/nordic-verify/nordic-kyb-mcp",
  freeWebToolUrl: "https://kyb.heimostudio.com/preview",
  iconUrl: "https://heimostudio.com/icons/kyb.svg"
};

const BILLING_DECISION_SCHEMA: Record<string, unknown> = {
  type: "object",
  required: ["billable", "price_usd", "reason"],
  properties: {
    billable: { type: "boolean" },
    price_usd: { type: "number" },
    reason: { type: "string" }
  }
};

const ERROR_EXAMPLE = {
  ok: false,
  error: {
    code: "INVALID_BUSINESS_ID",
    message: "Invalid Finnish Y-tunnus checksum or format (expected NNNNNNN-C).",
    recoveryHint: "Call check_nordic_coverage first to validate the business ID checksum.",
    retryable: false
  }
};

export const NORDIC_KYB_CANONICAL_TOOLS: readonly CanonicalToolSpec[] = [
  {
    name: "check_nordic_coverage",
    description:
      "FREE ($0.00). Validate a Finnish Y-tunnus, Norwegian org.nr, or CPV prefix and check registry coverage before calling paid tools. USE FIRST to verify ID checksums. DO NOT USE to fetch full company data.",
    priceUsd: 0,
    priceVersion: NORDIC_KYB_PRICE_VERSION,
    tags: ["kyb", "validation", "free", "nordic"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    serviceMeta: NORDIC_KYB_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        country: { type: "string", enum: ["FI", "NO", "SE", "DK", "IS"], description: "ISO-2 Nordic country code (FI, NO, SE, DK, or IS)." },
        companyId: { type: "string", description: "Optional Finnish Y-tunnus or Norwegian Org.nr to validate format and checksum." },
        cpvPrefix: { type: "string", description: "Optional CPV procurement code prefix (e.g. 4531) to validate." }
      },
      required: ["country"]
    },
    outputSchema: {
      type: "object",
      required: ["ok", "country", "supportedRegistries", "idValid", "available", "billing_decision"],
      properties: {
        ok: { type: "boolean" },
        country: { type: "string", enum: ["FI", "NO", "SE", "DK", "IS"] },
        supportedRegistries: { type: "array", items: { type: "string" } },
        idValid: { type: ["boolean", "null"] },
        normalizedCompanyId: { type: ["string", "null"] },
        cpvValid: { type: ["boolean", "null"] },
        available: { type: "boolean" },
        billing_decision: BILLING_DECISION_SCHEMA,
        next_recommended_paid_call: { type: "object" }
      }
    },
    exampleInput: { country: "FI", companyId: "0112038-9" },
    exampleOutput: {
      ok: true,
      country: "FI",
      supportedRegistries: ["PRH_YTJ", "PRH_XBRL", "EU_VIES", "PEPPOL", "TED", "HILMA"],
      idValid: true,
      normalizedCompanyId: "0112038-9",
      cpvValid: null,
      available: true,
      billing_decision: { billable: false, price_usd: 0, reason: "free_tool" }
    },
    negativeExampleOutput: {
      ok: true,
      country: "FI",
      supportedRegistries: ["PRH_YTJ", "PRH_XBRL", "EU_VIES", "PEPPOL", "TED", "HILMA"],
      idValid: false,
      normalizedCompanyId: null,
      cpvValid: null,
      available: true,
      billing_decision: { billable: false, price_usd: 0, reason: "free_tool" }
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "country must be one of FI, NO, SE, DK, IS.",
        retryable: false
      }
    }
  },
  {
    name: "search_nordic_companies",
    description:
      "PAID ($0.05). Search Finnish (PRH YTJ) or Norwegian (Brreg) companies by name, city, or NACE industry code. Returns companyId list for KYB or due diligence. DO NOT USE when you already know the exact companyId.",
    priceUsd: 0.05,
    priceVersion: NORDIC_KYB_PRICE_VERSION,
    tags: ["kyb", "search", "prh", "brreg"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: NORDIC_KYB_SERVICE_META,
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
    },
    outputSchema: {
      type: "object",
      required: ["ok", "available", "country", "totalResults", "companies", "billing_decision"],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        country: { type: "string", enum: ["FI", "NO"] },
        totalResults: { type: "integer" },
        companies: {
          type: "array",
          items: {
            type: "object",
            required: ["companyId", "name", "status"],
            properties: {
              companyId: { type: "string" },
              name: { type: "string" },
              legalForm: { type: ["string", "null"] },
              city: { type: ["string", "null"] },
              status: { type: "string" }
            }
          }
        },
        billing_decision: BILLING_DECISION_SCHEMA
      }
    },
    exampleInput: { country: "FI", name: "Reaktor", limit: 5 },
    exampleOutput: {
      ok: true,
      available: true,
      country: "FI",
      totalResults: 2,
      companies: [
        { companyId: "2425818-7", name: "Reaktor Group Oy", legalForm: "OY", city: "Helsinki", status: "ACTIVE" },
        { companyId: "1607512-9", name: "Reaktor Innovations Oy", legalForm: "OY", city: "Helsinki", status: "ACTIVE" }
      ],
      billing_decision: { billable: true, price_usd: 0.05, reason: "delivered" }
    },
    negativeExampleOutput: {
      ok: true,
      available: true,
      country: "FI",
      totalResults: 0,
      companies: [],
      billing_decision: { billable: true, price_usd: 0.05, reason: "delivered" }
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "UPSTREAM_UNAVAILABLE",
        message: "PRH YTJ search endpoint timed out; no charge applied.",
        retryable: true
      }
    }
  },
  {
    name: "verify_nordic_company",
    description:
      "PAID ($0.08). Fetch deterministic KYB compliance profile for a Finnish (PRH YTJ) or Norwegian (Brreg) company: legal status, tax/VAT/prepayment registers, live EU VIES, Peppol e-invoicing, and risk_flags. DO NOT USE for financial statements.",
    priceUsd: 0.08,
    priceVersion: NORDIC_KYB_PRICE_VERSION,
    tags: ["kyb", "vies", "peppol", "prh", "brreg"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: NORDIC_KYB_SERVICE_META,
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
    },
    outputSchema: {
      type: "object",
      required: ["ok", "available", "country", "companyId", "name", "status", "risk_flags", "billing_decision"],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        country: { type: "string", enum: ["FI", "NO"] },
        companyId: { type: "string" },
        name: { type: ["string", "null"] },
        status: { type: "string" },
        vatRegistered: { type: ["boolean", "null"] },
        viesValid: { type: ["boolean", "null"] },
        peppolRegistered: { type: ["boolean", "null"] },
        risk_flags: { type: "array", items: { type: "string" } },
        billing_decision: BILLING_DECISION_SCHEMA
      }
    },
    exampleInput: { country: "FI", companyId: "0112038-9", includeVies: true, includePeppol: true },
    exampleOutput: {
      ok: true,
      available: true,
      country: "FI",
      companyId: "0112038-9",
      name: "Nokia Oyj",
      status: "ACTIVE",
      vatRegistered: true,
      viesValid: true,
      peppolRegistered: true,
      risk_flags: [],
      billing_decision: { billable: true, price_usd: 0.08, reason: "delivered" }
    },
    negativeExampleOutput: {
      ok: true,
      available: false,
      country: "FI",
      companyId: "9999999-9",
      name: null,
      status: "UNKNOWN",
      vatRegistered: null,
      viesValid: null,
      peppolRegistered: null,
      risk_flags: ["REGISTRY_NOT_FOUND"],
      billing_decision: { billable: false, price_usd: 0, reason: "unavailable" }
    },
    errorExampleOutput: ERROR_EXAMPLE
  },
  {
    name: "get_nordic_financials",
    description:
      "PAID ($0.12). Fetch official latest financial statement metrics (revenue, operating profit, net profit, assets, equity, equityRatioPct) from PRH XBRL (FI) or Brreg Regnskap (NO). DO NOT USE for basic registration status or tenders.",
    priceUsd: 0.12,
    priceVersion: NORDIC_KYB_PRICE_VERSION,
    tags: ["financials", "xbrl", "regnskap", "nordic"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: NORDIC_KYB_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        country: { type: "string", enum: ["FI", "NO"], description: "ISO-2 country code (FI or NO)." },
        companyId: { type: "string", description: "Finnish Y-tunnus or Norwegian Org.nr." }
      },
      required: ["country", "companyId"]
    },
    outputSchema: {
      type: "object",
      required: ["ok", "available", "country", "companyId", "currency", "billing_decision"],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        country: { type: "string", enum: ["FI", "NO"] },
        companyId: { type: "string" },
        fiscalYear: { type: ["integer", "null"] },
        currency: { type: "string" },
        revenue: { type: ["number", "null"] },
        operatingProfit: { type: ["number", "null"] },
        netProfit: { type: ["number", "null"] },
        totalAssets: { type: ["number", "null"] },
        equity: { type: ["number", "null"] },
        equityRatioPct: { type: ["number", "null"] },
        billing_decision: BILLING_DECISION_SCHEMA
      }
    },
    exampleInput: { country: "NO", companyId: "923609016" },
    exampleOutput: {
      ok: true,
      available: true,
      country: "NO",
      companyId: "923609016",
      fiscalYear: 2025,
      currency: "NOK",
      revenue: 1184500000000,
      operatingProfit: 342100000000,
      netProfit: 119200000000,
      totalAssets: 1495000000000,
      equity: 482000000000,
      equityRatioPct: 32.24,
      billing_decision: { billable: true, price_usd: 0.12, reason: "delivered" }
    },
    negativeExampleOutput: {
      ok: true,
      available: false,
      country: "FI",
      companyId: "0112038-9",
      fiscalYear: null,
      currency: "EUR",
      revenue: null,
      operatingProfit: null,
      netProfit: null,
      totalAssets: null,
      equity: null,
      equityRatioPct: null,
      billing_decision: { billable: false, price_usd: 0, reason: "financials_unavailable" }
    },
    errorExampleOutput: ERROR_EXAMPLE
  },
  {
    name: "full_due_diligence",
    description:
      "PAID ($0.15). One-call complete B2B due diligence for FI/NO companies: combines KYB registers, EU VIES, Peppol, official financial statements, risk_flags, and deterministic dd_verdict (PASS/REVIEW/HIGH_RISK) + dd_score. Best value when both KYB and financials are needed.",
    priceUsd: 0.15,
    priceVersion: NORDIC_KYB_PRICE_VERSION,
    tags: ["due-diligence", "kyb", "financials", "risk"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: NORDIC_KYB_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        country: { type: "string", enum: ["FI", "NO"], description: "ISO-2 country code (FI or NO)." },
        companyId: { type: "string", description: "Finnish Y-tunnus or Norwegian Org.nr." }
      },
      required: ["country", "companyId"]
    },
    outputSchema: {
      type: "object",
      required: ["ok", "available", "country", "companyId", "dd_verdict", "dd_score", "risk_flags", "billing_decision"],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        country: { type: "string", enum: ["FI", "NO"] },
        companyId: { type: "string" },
        dd_verdict: { type: "string", enum: ["PASS", "REVIEW", "HIGH_RISK", "INCOMPLETE_DATA"] },
        dd_score: { type: ["integer", "null"] },
        risk_flags: { type: "array", items: { type: "string" } },
        billing_decision: BILLING_DECISION_SCHEMA
      }
    },
    exampleInput: { country: "NO", companyId: "923609016" },
    exampleOutput: {
      ok: true,
      available: true,
      country: "NO",
      companyId: "923609016",
      dd_verdict: "PASS",
      dd_score: 94,
      risk_flags: [],
      billing_decision: { billable: true, price_usd: 0.15, reason: "delivered" }
    },
    negativeExampleOutput: {
      ok: true,
      available: false,
      country: "NO",
      companyId: "923609016",
      dd_verdict: "INCOMPLETE_DATA",
      dd_score: null,
      risk_flags: ["FINANCIALS_UNAVAILABLE"],
      billing_decision: { billable: false, price_usd: 0, reason: "incomplete_data" }
    },
    errorExampleOutput: ERROR_EXAMPLE
  },
  {
    name: "search_nordic_tenders",
    description:
      "PAID ($0.05). Search active Nordic public procurement notices (FI, NO, SE, DK, IS) via EU TED API v3 (+ Finnish Hilma when configured). Filter by CPV prefix, keyword, and date. DO NOT USE for private company KYB checks.",
    priceUsd: 0.05,
    priceVersion: NORDIC_KYB_PRICE_VERSION,
    tags: ["tenders", "procurement", "ted", "hilma"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: NORDIC_KYB_SERVICE_META,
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
    },
    outputSchema: {
      type: "object",
      required: ["ok", "available", "totalNotices", "notices", "billing_decision"],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        totalNotices: { type: "integer" },
        notices: {
          type: "array",
          items: {
            type: "object",
            required: ["noticeId", "country", "title", "source"],
            properties: {
              noticeId: { type: "string" },
              country: { type: "string" },
              title: { type: "string" },
              publishedAt: { type: ["string", "null"] },
              deadlineAt: { type: ["string", "null"] },
              source: { type: "string" }
            }
          }
        },
        billing_decision: BILLING_DECISION_SCHEMA
      }
    },
    exampleInput: { countries: ["FI", "NO"], keyword: "cloud", limit: 5 },
    exampleOutput: {
      ok: true,
      available: true,
      totalNotices: 1,
      notices: [
        {
          noticeId: "712345-2026",
          country: "FI",
          title: "Cloud Infrastructure and Managed Kubernetes Services",
          publishedAt: "2026-12-10",
          deadlineAt: "2027-01-15",
          source: "EU_TED_V3"
        }
      ],
      billing_decision: { billable: true, price_usd: 0.05, reason: "delivered" }
    },
    negativeExampleOutput: {
      ok: true,
      available: true,
      totalNotices: 0,
      notices: [],
      billing_decision: { billable: true, price_usd: 0.05, reason: "delivered" }
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "UPSTREAM_UNAVAILABLE",
        message: "EU TED API v3 returned HTTP 503; no charge applied.",
        retryable: true
      }
    }
  },
  {
    name: "preview_fi_company_batch",
    description:
      "FREE ($0.00). Preview Finnish company resolution (name/city/domain -> official PRH Y-tunnus) for 1-5 rows without billing or x402 payment. USE FIRST to test matching before calling resolve_fi_company_batch.",
    priceUsd: 0,
    priceVersion: NORDIC_KYB_PRICE_VERSION,
    tags: ["kyb", "finland", "batch", "free", "entity-resolution"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: NORDIC_KYB_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        clientId: { type: "string", default: "preview-client", description: "Optional caller/tenant identifier." },
        rows: {
          type: "array",
          minItems: 1,
          maxItems: 5,
          items: { type: "object", additionalProperties: true },
          description: "Array of 1-5 company input objects (name, city, domain, etc.) to preview."
        },
        csvText: { type: "string", description: "Optional CSV text containing 1-5 company rows when rows array is not provided." },
        previewLimit: { type: "integer", minimum: 1, maximum: 5, default: 5, description: "Maximum number of preview rows to return (1-5, default 5)." },
        allowedWriteFields: {
          type: "array",
          items: {
            type: "string",
            enum: ["officialName", "businessId", "registryStatus", "sourceRef", "checkedAt"]
          },
          description: "Optional whitelist of output fields."
        }
      }
    },
    outputSchema: {
      type: "object",
      required: ["ok", "available", "previewOnly", "summary", "results", "billing_decision"],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        previewOnly: { type: "boolean" },
        summary: {
          type: "object",
          required: ["totalRows", "resolvedCount", "unresolvedCount", "billableResolvedCount"],
          properties: {
            totalRows: { type: "integer" },
            resolvedCount: { type: "integer" },
            unresolvedCount: { type: "integer" },
            billableResolvedCount: { type: "integer" }
          }
        },
        results: { type: "array", items: { type: "object" } },
        billing_decision: BILLING_DECISION_SCHEMA
      }
    },
    exampleInput: {
      clientId: "demo-client",
      rows: [{ rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" }]
    },
    exampleOutput: {
      ok: true,
      available: true,
      previewOnly: true,
      summary: { totalRows: 1, resolvedCount: 1, unresolvedCount: 0, billableResolvedCount: 0 },
      results: [
        {
          rowId: "r1",
          status: "RESOLVED",
          businessId: "2425818-7",
          officialName: "Reaktor Group Oy",
          confidence: 0.98
        }
      ],
      billing_decision: { billable: false, price_usd: 0, reason: "free_tool" }
    },
    negativeExampleOutput: {
      ok: true,
      available: true,
      previewOnly: true,
      summary: { totalRows: 1, resolvedCount: 0, unresolvedCount: 1, billableResolvedCount: 0 },
      results: [
        {
          rowId: "r1",
          status: "UNRESOLVED",
          businessId: null,
          officialName: null,
          confidence: 0
        }
      ],
      billing_decision: { billable: false, price_usd: 0, reason: "free_tool" }
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "preview_fi_company_batch supports 1-5 rows (received 6).",
        retryable: false
      }
    }
  },
  {
    name: "quote_fi_company_batch",
    description:
      "FREE ($0.00). Create an immutable quote (jobId, priceVersion, quotedUsd, billableResolvedCount) for a bounded 1-20 row Finnish company resolution batch without charging.",
    priceUsd: 0,
    priceVersion: NORDIC_KYB_PRICE_VERSION,
    tags: ["kyb", "finland", "entity-resolution", "quote", "free"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: NORDIC_KYB_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        clientId: { type: "string", description: "Caller client identifier." },
        rows: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: { type: "object", additionalProperties: true },
          description: "1-20 Finnish company rows to quote."
        },
        maxBatchBudgetUsd: { type: "number", minimum: 0, description: "Optional hard USDC budget cap." }
      },
      required: ["clientId"]
    },
    outputSchema: {
      type: "object",
      required: ["ok", "jobId", "priceVersion", "quotedUsd", "billableResolvedCount"],
      properties: {
        ok: { type: "boolean" },
        jobId: { type: "string" },
        priceVersion: { type: "string" },
        quotedUsd: { type: "number" },
        billableResolvedCount: { type: "integer" },
        pay_url: { type: "string" }
      }
    },
    exampleInput: {
      clientId: "demo-client",
      rows: [{ rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" }]
    },
    exampleOutput: {
      ok: true,
      available: true,
      jobId: "fijob_1234abcd5678ef90",
      priceVersion: "2026-12-17-fi-v1",
      rowCount: 1,
      billableResolvedCount: 1,
      unresolvedCount: 0,
      quotedUsd: 0.05,
      pay_url: "https://kyb.heimostudio.com/jobs/fijob_1234abcd5678ef90/pay"
    },
    negativeExampleOutput: {
      ok: false,
      error: { code: "BUDGET_EXCEEDED", quotedUsd: 0.15, maxBatchBudgetUsd: 0.10 }
    },
    errorExampleOutput: {
      ok: false,
      error: { code: "INVALID_INPUT", message: "Provide 1-20 rows or csvText.", retryable: false }
    }
  },
  {
    name: "resolve_fi_company_batch",
    description:
      "PAID ($0.05 per resolved company; $0.00 if unresolved). Resolve 1 Finnish company (name/city/domain -> PRH Y-tunnus) per fixed-price MCP/x402 call (Stage B adds bounded 5-20 row paid batches; Apify supports up to 500 rows). For free 1-5 row previews, use preview_fi_company_batch.",
    priceUsd: 0.05,
    priceVersion: NORDIC_KYB_PRICE_VERSION,
    tags: ["kyb", "finland", "entity-resolution", "prh"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: NORDIC_KYB_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        clientId: { type: "string", description: "Caller client identifier for idempotency and audit isolation." },
        batchId: { type: "string", description: "Optional batch identifier for grouping and replay." },
        idempotencyKey: { type: "string", description: "Optional idempotency key to safely replay a call without double-billing." },
        rows: {
          type: "array",
          maxItems: 1,
          items: { type: "object", additionalProperties: true },
          description: "Single company input object (maxItems: 1 for fixed $0.05 x402 Stage A; use preview_fi_company_batch for free 1-5 row previews)."
        },
        csvText: { type: "string", description: "Optional CSV text with 1 company row when rows array is not provided." },
        maxBatchBudgetUsd: { type: "number", minimum: 0, description: "Optional maximum USDC budget cap." },
        previewOnly: { type: "boolean", default: false, description: "If true, returns resolution preview without billing (use preview_fi_company_batch for 1-5 rows)." },
        previewLimit: { type: "integer", minimum: 1, maximum: 5, default: 1, description: "Maximum number of preview rows to return (1-5, default 1)." },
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
    },
    outputSchema: {
      type: "object",
      required: ["ok", "available", "summary", "results", "billing_decision"],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        fromCache: { type: "boolean" },
        summary: {
          type: "object",
          required: ["totalRows", "resolvedCount", "unresolvedCount", "billableResolvedCount"],
          properties: {
            totalRows: { type: "integer" },
            resolvedCount: { type: "integer" },
            unresolvedCount: { type: "integer" },
            billableResolvedCount: { type: "integer" }
          }
        },
        results: { type: "array", items: { type: "object" } },
        billing_decision: BILLING_DECISION_SCHEMA
      }
    },
    exampleInput: {
      clientId: "demo-client",
      rows: [{ rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" }]
    },
    exampleOutput: {
      ok: true,
      available: true,
      fromCache: false,
      summary: { totalRows: 1, resolvedCount: 1, unresolvedCount: 0, billableResolvedCount: 1 },
      results: [
        {
          rowId: "r1",
          status: "RESOLVED",
          businessId: "2425818-7",
          officialName: "Reaktor Group Oy",
          registryStatus: "ACTIVE"
        }
      ],
      billing_decision: { billable: true, price_usd: 0.05, reason: "resolved_match" }
    },
    negativeExampleOutput: {
      ok: true,
      available: true,
      fromCache: false,
      summary: { totalRows: 1, resolvedCount: 0, unresolvedCount: 1, billableResolvedCount: 0 },
      results: [
        {
          rowId: "r1",
          status: "UNRESOLVED",
          businessId: null,
          officialName: null
        }
      ],
      billing_decision: { billable: false, price_usd: 0, reason: "zero_resolved_matches" }
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Fixed-price MCP/x402 call ($0.05) supports 1 company per request (received 2).",
        retryable: false
      }
    }
  },
  {
    name: "eu_supplier_onboarding_audit",
    description:
      "Composite EU & Nordic supplier onboarding audit ($0.45): official PRH/Brreg KYB, EU VIES, Peppol readiness, latest financials, optional IBAN MOD-97 check, and a signed GO/HOLD/REJECT audit receipt ($0.00 on mandatory outage).",
    priceUsd: 0.45,
    priceVersion: NORDIC_KYB_PRICE_VERSION,
    tags: ["kyb", "onboarding", "audit", "iban", "peppol"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: NORDIC_KYB_SERVICE_META,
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
    },
    outputSchema: {
      type: "object",
      required: ["ok", "available", "country", "companyId", "verdict", "checks", "auditReceipt", "billing_decision"],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        country: { type: "string", enum: ["FI", "NO"] },
        companyId: { type: "string" },
        verdict: { type: "string", enum: ["GO", "HOLD", "REJECT"] },
        checks: { type: "object" },
        auditReceipt: {
          type: "object",
          required: ["receiptId", "issuedAt", "signature"],
          properties: {
            receiptId: { type: "string" },
            issuedAt: { type: "string" },
            signature: { type: "string" }
          }
        },
        billing_decision: BILLING_DECISION_SCHEMA
      }
    },
    exampleInput: {
      country: "FI",
      companyId: "0112038-9",
      iban: "FI2112345600000785",
      includeFinancials: true
    },
    exampleOutput: {
      ok: true,
      available: true,
      country: "FI",
      companyId: "0112038-9",
      verdict: "GO",
      checks: {
        kybStatus: "ACTIVE",
        viesValid: true,
        peppolReady: true,
        ibanValid: true,
        ibanCountryMatch: true
      },
      auditReceipt: {
        receiptId: "aud_91a2b3c4d5e6f708",
        issuedAt: "2026-12-17T12:00:00.000Z",
        signature: "hmac-sha256:9f8e7d6c5b4a3210"
      },
      billing_decision: { billable: true, price_usd: 0.45, reason: "delivered" }
    },
    negativeExampleOutput: {
      ok: true,
      available: true,
      country: "FI",
      companyId: "0112038-9",
      verdict: "REJECT",
      checks: {
        kybStatus: "ACTIVE",
        viesValid: true,
        peppolReady: true,
        ibanValid: false,
        ibanCountryMatch: false
      },
      auditReceipt: {
        receiptId: "aud_0011223344556677",
        issuedAt: "2026-12-17T12:00:00.000Z",
        signature: "hmac-sha256:1a2b3c4d5e6f7089"
      },
      billing_decision: { billable: true, price_usd: 0.45, reason: "delivered" }
    },
    errorExampleOutput: ERROR_EXAMPLE
  }
];
