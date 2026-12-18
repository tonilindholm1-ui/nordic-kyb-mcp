import {
  type CanonicalServiceMeta,
  type CanonicalToolSpec
} from "@jarvis-marketplace/mcp-kit";

export const NORDIC_VAT_SERVICE_VERSION = "0.5.0";
export const NORDIC_VAT_PRICE_VERSION = "2026-12-17";

export const NORDIC_VAT_SERVICE_META: CanonicalServiceMeta = {
  serviceId: "nordic-vat-einvoice-mcp",
  serviceName: "EU & Nordic VAT, Finvoice/Peppol XML & IBAN Validator MCP",
  version: NORDIC_VAT_SERVICE_VERSION,
  provider: "Heimo Studio (Nordic Verify)",
  description:
    "Deterministic EU-27 & Norway VAT rules, live EU VIES check, Finnish AVL 8c construction reverse-charge, Finvoice 3.0 & Peppol BIS 3.0 XML validation, and IBAN/RF/KID/OCR payment ID checksums.",
  tags: ["vat", "vies", "einvoice", "finvoice", "peppol", "iban", "nordic", "mcp", "x402"],
  apifyUrl: "https://apify.com/nordic-verify/nordic-vat-einvoice-mcp",
  freeWebToolUrl: "https://vat.heimostudio.com/",
  iconUrl: "https://heimostudio.com/icons/vat.svg"
};

export const NORDIC_VAT_CANONICAL_TOOLS: readonly CanonicalToolSpec[] = [
  {
    name: "check_validator_coverage",
    description:
      "FREE ($0.00). Check EU-27 or Norway VAT rates, VAT format regex, and supported validator tools before calling paid tools. DO NOT USE for live VIES lookup or XML validation.",
    priceUsd: 0,
    priceVersion: NORDIC_VAT_PRICE_VERSION,
    tags: ["vat", "coverage", "free", "eu", "nordic"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    serviceMeta: NORDIC_VAT_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        country: { type: "string", description: "ISO-2 country code (EU-27 or NO)." }
      },
      required: ["country"]
    },
    outputSchema: {
      type: "object",
      required: [
        "ok",
        "country",
        "isEu",
        "standardVatRatePct",
        "reducedVatRatesPct",
        "vatFormatRegex",
        "rates_source",
        "rates_effective_date",
        "pricing_usd"
      ],
      properties: {
        ok: { type: "boolean" },
        country: { type: "string" },
        isEu: { type: "boolean" },
        standardVatRatePct: { type: "number" },
        reducedVatRatesPct: { type: "array", items: { type: "number" } },
        vatFormatRegex: { type: "string" },
        rates_source: { type: "string" },
        rates_effective_date: { type: "string" },
        pricing_usd: {
          type: "object",
          properties: {
            check_validator_coverage: { type: "number" },
            validate_eu_vat_and_rules: { type: "number" },
            validate_einvoice_xml: { type: "number" },
            validate_nordic_payment_ids: { type: "number" }
          }
        },
        next_recommended_paid_call: { type: "object" }
      }
    },
    exampleInput: { country: "FI" },
    exampleOutput: {
      ok: true,
      country: "FI",
      isEu: true,
      standardVatRatePct: 25.5,
      reducedVatRatesPct: [13.5, 10, 0],
      vatFormatRegex: "^FI\\d{8}$",
      rates_source:
        "European Commission Your Europe VAT rates (https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm)",
      rates_effective_date: "2026-04-01",
      pricing_usd: {
        check_validator_coverage: 0,
        validate_eu_vat_and_rules: 0.03,
        validate_einvoice_xml: 0.06,
        validate_nordic_payment_ids: 0.02
      }
    },
    negativeExampleOutput: {
      ok: false,
      error: {
        code: "UNSUPPORTED_COUNTRY",
        message: "Country \"US\" is not in EU-27 or NO.",
        recoveryHint: "Use an EU-27 ISO-2 code or NO.",
        retryable: false
      }
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Invalid arguments: country: String must contain at least 2 character(s)",
        recoveryHint: "Check parameter types against tool schema.",
        retryable: false
      }
    }
  },
  {
    name: "validate_eu_vat_and_rules",
    description:
      "PAID ($0.03). Live EU VIES check + deterministic EU/Nordic VAT calculation: FI 25.5%/13.5%, Finnish construction reverse charge (AVL 8c), EU B2B reverse charge, and Finnish household tax deduction. DO NOT USE for e-invoice XML.",
    priceUsd: 0.03,
    priceVersion: NORDIC_VAT_PRICE_VERSION,
    tags: ["vat", "vies", "reverse-charge", "avl-8c", "eu"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: NORDIC_VAT_SERVICE_META,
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
    },
    outputSchema: {
      type: "object",
      required: [
        "ok",
        "available",
        "valid",
        "rulesEvaluated",
        "viesStatus",
        "verificationStatus",
        "applicableVatRate",
        "reverseCharge",
        "ruleApplied",
        "vies"
      ],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        valid: { type: ["boolean", "null"] },
        rulesEvaluated: { type: "boolean" },
        viesStatus: { type: "string", enum: ["verified", "invalid", "skipped", "unavailable"] },
        verificationStatus: { type: "string", enum: ["verified", "invalid", "rules_only", "vies_unavailable"] },
        formatValid: { type: ["boolean", "null"] },
        viesVerified: { type: ["boolean", "null"] },
        vies: {
          type: "object",
          properties: {
            vatId: { type: ["string", "null"] },
            formatValid: { type: ["boolean", "null"] },
            status: { type: "string" },
            isValid: { type: ["boolean", "null"] },
            traderName: { type: ["string", "null"] },
            cached: { type: "boolean" }
          }
        },
        applicableVatRate: { type: "number" },
        reverseCharge: { type: "boolean" },
        ruleApplied: { type: "string" },
        mandatoryInvoiceNote: { type: ["string", "null"] },
        vatAmountEur: { type: ["number", "null"] },
        grossAmountEur: { type: ["number", "null"] },
        householdDeduction: { type: ["object", "null"] },
        rulesEffectiveDate: { type: "string" },
        cached: { type: "boolean" },
        disclaimer: { type: "string" }
      }
    },
    exampleInput: {
      vatId: "FI01120389",
      sellerCountry: "FI",
      buyerCountry: "FI",
      isConstructionService: false,
      netAmountEur: 1000,
      checkLiveVies: true
    },
    exampleOutput: {
      ok: true,
      available: true,
      valid: true,
      rulesEvaluated: true,
      viesStatus: "verified",
      verificationStatus: "verified",
      formatValid: true,
      viesVerified: true,
      vies: {
        vatId: "FI01120389",
        formatValid: true,
        status: "valid",
        isValid: true,
        traderName: "Aalto-yliopistosäätiö sr",
        cached: false
      },
      applicableVatRate: 25.5,
      reverseCharge: false,
      ruleApplied: "DOMESTIC_STANDARD_VAT",
      mandatoryInvoiceNote: null,
      vatAmountEur: 255,
      grossAmountEur: 1255,
      householdDeduction: null,
      rulesEffectiveDate: "2026-04-01",
      cached: false,
      disclaimer: "Informational rule check only; not binding tax advice."
    },
    negativeExampleOutput: {
      ok: true,
      available: true,
      valid: false,
      rulesEvaluated: true,
      viesStatus: "invalid",
      verificationStatus: "invalid",
      formatValid: false,
      viesVerified: false,
      vies: {
        vatId: "FI123",
        formatValid: false,
        status: "invalid",
        isValid: false,
        traderName: null,
        cached: false
      },
      applicableVatRate: 25.5,
      reverseCharge: false,
      ruleApplied: "DOMESTIC_STANDARD_VAT",
      mandatoryInvoiceNote: null,
      vatAmountEur: null,
      grossAmountEur: null,
      householdDeduction: null,
      rulesEffectiveDate: "2026-04-01",
      cached: false,
      disclaimer: "Informational rule check only; not binding tax advice."
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "UNSUPPORTED_COUNTRY",
        message: "Unsupported seller/buyer country: US -> FI",
        recoveryHint: "Use ISO-2 codes for EU-27 or NO.",
        retryable: false
      }
    }
  },
  {
    name: "validate_einvoice_xml",
    description:
      "PAID ($0.06). Deterministic Finvoice 3.0 and Peppol BIS 3.0 (UBL 2.1) e-invoice XML validator: checks required fields, line-to-total math, net+VAT=gross, and embedded IBAN checksum. DO NOT USE for non-XML PDFs.",
    priceUsd: 0.06,
    priceVersion: NORDIC_VAT_PRICE_VERSION,
    tags: ["einvoice", "finvoice", "peppol", "xml", "validation"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    serviceMeta: NORDIC_VAT_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        xml: { type: "string", description: "Finvoice 3.0 or Peppol BIS 3.0 (UBL 2.1) e-invoice XML string." }
      },
      required: ["xml"]
    },
    outputSchema: {
      type: "object",
      required: ["ok", "valid", "format", "validationScope", "errors", "warnings", "extractedSummary"],
      properties: {
        ok: { type: "boolean" },
        valid: { type: "boolean" },
        format: { type: "string", enum: ["FINVOICE_3_0", "FINVOICE_UNSUPPORTED_VERSION", "PEPPOL_UBL_2_1", "UNKNOWN"] },
        validationScope: { type: "string" },
        errors: { type: "array", items: { type: "string" } },
        warnings: { type: "array", items: { type: "string" } },
        extractedSummary: {
          type: "object",
          properties: {
            invoiceNumber: { type: ["string", "null"] },
            issueDate: { type: ["string", "null"] },
            currency: { type: ["string", "null"] },
            sellerName: { type: ["string", "null"] },
            buyerName: { type: ["string", "null"] },
            lineNetSum: { type: ["number", "null"] },
            declaredNetTotal: { type: ["number", "null"] },
            declaredVatTotal: { type: ["number", "null"] },
            declaredGrossTotal: { type: ["number", "null"] },
            iban: { type: ["string", "null"] },
            ibanValid: { type: ["boolean", "null"] }
          }
        }
      }
    },
    exampleInput: {
      xml: "<Invoice><cbc:ID>INV-1</cbc:ID><cbc:IssueDate>2026-12-08</cbc:IssueDate><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode><cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>A</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty><cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>B</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty><cac:TaxTotal><cbc:TaxAmount>0</cbc:TaxAmount></cac:TaxTotal><cac:LegalMonetaryTotal><cbc:LineExtensionAmount>10</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount>10</cbc:TaxExclusiveAmount><cbc:PayableAmount>10</cbc:PayableAmount></cac:LegalMonetaryTotal><cac:InvoiceLine><cbc:LineExtensionAmount>10</cbc:LineExtensionAmount></cac:InvoiceLine></Invoice>"
    },
    exampleOutput: {
      ok: true,
      valid: true,
      format: "PEPPOL_UBL_2_1",
      validationScope: "structural_and_arithmetic_subset",
      errors: [],
      warnings: [],
      extractedSummary: {
        invoiceNumber: "INV-1",
        issueDate: "2026-12-08",
        currency: "EUR",
        sellerName: "A",
        buyerName: "B",
        lineNetSum: 10,
        declaredNetTotal: 10,
        declaredVatTotal: 0,
        declaredGrossTotal: 10,
        iban: null,
        ibanValid: null
      }
    },
    negativeExampleOutput: {
      ok: true,
      valid: false,
      format: "PEPPOL_UBL_2_1",
      validationScope: "structural_and_arithmetic_subset",
      errors: ["Arithmetic mismatch: declaredNetTotal (100) != lineNetSum (90)"],
      warnings: [],
      extractedSummary: {
        invoiceNumber: "INV-2",
        issueDate: "2026-12-08",
        currency: "EUR",
        sellerName: "A",
        buyerName: "B",
        lineNetSum: 90,
        declaredNetTotal: 100,
        declaredVatTotal: 25.5,
        declaredGrossTotal: 125.5,
        iban: null,
        ibanValid: null
      }
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Invalid arguments: xml: String must contain at least 20 character(s)",
        recoveryHint: "Check parameter types against tool schema.",
        retryable: false
      }
    }
  },
  {
    name: "validate_nordic_payment_ids",
    description:
      "PAID ($0.02). Validate IBAN (ISO 13616 MOD-97), Finnish 7-3-1 reference, ISO 11649 RF reference (+ FI-to-RF conversion), Norwegian KID, and Swedish OCR. DO NOT USE for VAT IDs.",
    priceUsd: 0.02,
    priceVersion: NORDIC_VAT_PRICE_VERSION,
    tags: ["iban", "viite", "rf", "kid", "ocr", "nordic"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    serviceMeta: NORDIC_VAT_SERVICE_META,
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
        convertFiToRf: {
          type: "boolean",
          default: false,
          description: "If true, converts a valid FI_VIITE reference to its ISO 11649 RF equivalent (default false)."
        }
      }
    },
    outputSchema: {
      type: "object",
      required: ["ok", "valid", "iban", "reference"],
      properties: {
        ok: { type: "boolean" },
        valid: { type: "boolean" },
        iban: {
          type: ["object", "null"],
          properties: {
            valid: { type: "boolean" },
            normalized: { type: "string" },
            countryCode: { type: "string" },
            reason: { type: "string" }
          }
        },
        reference: {
          type: ["object", "null"],
          properties: {
            valid: { type: "boolean" },
            normalized: { type: "string" },
            type: { type: "string", enum: ["FI_VIITE", "RF", "NO_KID", "SE_OCR"] },
            rfEquivalent: { type: "string" },
            reason: { type: "string" }
          }
        }
      }
    },
    exampleInput: { iban: "FI2112345600000785", reference: "12344", referenceType: "FI_VIITE", convertFiToRf: true },
    exampleOutput: {
      ok: true,
      valid: true,
      iban: { valid: true, normalized: "FI2112345600000785", countryCode: "FI" },
      reference: { valid: true, normalized: "12344", type: "FI_VIITE", rfEquivalent: "RF4912344" }
    },
    negativeExampleOutput: {
      ok: true,
      valid: false,
      iban: { valid: false, normalized: "FI0012345600000785", countryCode: "FI", reason: "MOD-97 checksum failed" },
      reference: { valid: false, normalized: "12345", type: "FI_VIITE", reason: "Invalid 7-3-1 check digit" }
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Provide at least one of 'iban' or 'reference'.",
        recoveryHint: "Pass iban (e.g. FI2112345600000785) and/or reference.",
        retryable: false
      }
    }
  }
];
