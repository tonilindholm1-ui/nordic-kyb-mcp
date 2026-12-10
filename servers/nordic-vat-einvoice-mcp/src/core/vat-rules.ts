import { ToolError } from "@jarvis-marketplace/mcp-kit";

export const VAT_RATES_SOURCE =
  "European Commission Your Europe VAT rates (https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm)" as const;
export const VAT_RATES_EFFECTIVE_DATE = "2026-04-01" as const;

export interface VatRateInfo {
  country: string;
  standard: number;
  reduced: number[];
  vatRegex: RegExp;
  isEu: boolean;
}

export const EU_NORDIC_VAT_TABLE: Record<string, VatRateInfo> = {
  FI: { country: "FI", standard: 25.5, reduced: [13.5, 10, 0], vatRegex: /^FI\d{8}$/, isEu: true },
  SE: { country: "SE", standard: 25, reduced: [12, 6, 0], vatRegex: /^SE\d{12}$/, isEu: true },
  DK: { country: "DK", standard: 25, reduced: [0], vatRegex: /^DK\d{8}$/, isEu: true },
  NO: { country: "NO", standard: 25, reduced: [15, 12, 0], vatRegex: /^NO\d{9}MVA$/, isEu: false },
  EE: { country: "EE", standard: 24, reduced: [9, 0], vatRegex: /^EE\d{9}$/, isEu: true },
  DE: { country: "DE", standard: 19, reduced: [7, 0], vatRegex: /^DE\d{9}$/, isEu: true },
  FR: { country: "FR", standard: 20, reduced: [10, 5.5, 2.1, 0], vatRegex: /^FR[A-HJ-NP-Z0-9]{2}\d{9}$/, isEu: true },
  NL: { country: "NL", standard: 21, reduced: [9, 0], vatRegex: /^NL\d{9}B\d{2}$/, isEu: true },
  BE: { country: "BE", standard: 21, reduced: [12, 6, 0], vatRegex: /^BE0?\d{9,10}$/, isEu: true },
  ES: { country: "ES", standard: 21, reduced: [10, 4, 0], vatRegex: /^ES[A-Z0-9]\d{7}[A-Z0-9]$/, isEu: true },
  IT: { country: "IT", standard: 22, reduced: [10, 5, 4, 0], vatRegex: /^IT\d{11}$/, isEu: true },
  PL: { country: "PL", standard: 23, reduced: [8, 5, 0], vatRegex: /^PL\d{10}$/, isEu: true },
  AT: { country: "AT", standard: 20, reduced: [13, 10, 0], vatRegex: /^ATU\d{8}$/, isEu: true },
  IE: { country: "IE", standard: 23, reduced: [13.5, 9, 4.8, 0], vatRegex: /^IE\d[A-Z0-9+*]\d{5}[A-Z]{1,2}$/, isEu: true },
  PT: { country: "PT", standard: 23, reduced: [13, 6, 0], vatRegex: /^PT\d{9}$/, isEu: true },
  CZ: { country: "CZ", standard: 21, reduced: [12, 0], vatRegex: /^CZ\d{8,10}$/, isEu: true },
  HU: { country: "HU", standard: 27, reduced: [18, 5, 0], vatRegex: /^HU\d{8}$/, isEu: true },
  RO: { country: "RO", standard: 21, reduced: [11, 0], vatRegex: /^RO\d{2,10}$/, isEu: true },
  BG: { country: "BG", standard: 20, reduced: [9, 0], vatRegex: /^BG\d{9,10}$/, isEu: true },
  GR: { country: "EL", standard: 24, reduced: [13, 6, 0], vatRegex: /^(EL|GR)\d{9}$/, isEu: true },
  HR: { country: "HR", standard: 25, reduced: [13, 5, 0], vatRegex: /^HR\d{11}$/, isEu: true },
  SK: { country: "SK", standard: 23, reduced: [19, 5, 0], vatRegex: /^SK\d{10}$/, isEu: true },
  SI: { country: "SI", standard: 22, reduced: [9.5, 5, 0], vatRegex: /^SI\d{8}$/, isEu: true },
  LT: { country: "LT", standard: 21, reduced: [9, 5, 0], vatRegex: /^LT(\d{9}|\d{12})$/, isEu: true },
  LV: { country: "LV", standard: 21, reduced: [12, 5, 0], vatRegex: /^LV\d{11}$/, isEu: true },
  LU: { country: "LU", standard: 17, reduced: [14, 8, 3, 0], vatRegex: /^LU\d{8}$/, isEu: true },
  CY: { country: "CY", standard: 19, reduced: [9, 5, 0], vatRegex: /^CY\d{8}[A-Z]$/, isEu: true },
  MT: { country: "MT", standard: 18, reduced: [7, 5, 0], vatRegex: /^MT\d{8}$/, isEu: true }
};

export function normalizeVatId(raw: string): { country: string; numberPart: string; normalized: string } {
  const cleaned = raw.trim().toUpperCase().replace(/[\s.-]+/g, "");
  if (cleaned.length < 4) {
    throw new ToolError({
      code: "INVALID_INPUT",
      message: `Invalid VAT ID: "${raw}"`,
      recoveryHint: "Provide VAT ID with ISO-2 prefix, e.g. 'FI01120389', 'SE556036079301', or 'NO923609016MVA'."
    });
  }
  const prefix = cleaned.slice(0, 2);
  const country = prefix === "GR" ? "GR" : prefix === "EL" ? "GR" : prefix;
  const info = EU_NORDIC_VAT_TABLE[country];
  if (!info) {
    throw new ToolError({
      code: "UNSUPPORTED_COUNTRY",
      message: `Unsupported VAT country prefix: "${prefix}"`,
      recoveryHint: "Supported countries: EU-27 and NO (Norway)."
    });
  }
  const numberPart = cleaned.slice(2);
  return { country, numberPart, normalized: cleaned };
}

export interface VatRuleEvaluationInput {
  sellerCountry: string;
  buyerCountry: string;
  buyerIsBusiness: boolean;
  buyerVatValid: boolean | null;
  isConstructionService: boolean;
  buyerSellsConstructionRegularly: boolean;
  netAmountEur?: number;
  laborShareEur?: number;
  calculateHouseholdDeduction?: boolean;
  taxYear?: number;
  invoiceDate?: string;
}

const HISTORICAL_STANDARD_VAT_TRANSITIONS: Record<
  string,
  { effectiveFrom: string; previousRate: number; currentRate: number }
> = {
  RO: { effectiveFrom: "2025-08-01", previousRate: 19, currentRate: 21 },
  EE: { effectiveFrom: "2025-07-01", previousRate: 22, currentRate: 24 },
  SK: { effectiveFrom: "2025-01-01", previousRate: 20, currentRate: 23 },
  FI: { effectiveFrom: "2024-09-01", previousRate: 24, currentRate: 25.5 }
};

function resolveStandardVatRate(countryCode: string, currentStandard: number, invoiceDate?: string): number {
  if (!invoiceDate) return currentStandard;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(invoiceDate)) {
    throw new ToolError({
      code: "INVALID_INPUT",
      message: `Invalid invoiceDate "${invoiceDate}". Expected YYYY-MM-DD.`,
      recoveryHint: "Pass invoiceDate in ISO YYYY-MM-DD format, e.g. '2025-07-31'."
    });
  }
  const transition = HISTORICAL_STANDARD_VAT_TRANSITIONS[countryCode];
  if (!transition) return currentStandard;
  return invoiceDate < transition.effectiveFrom ? transition.previousRate : transition.currentRate;
}

export function evaluateVatRules(input: VatRuleEvaluationInput) {
  const seller = EU_NORDIC_VAT_TABLE[input.sellerCountry.toUpperCase()];
  const buyer = EU_NORDIC_VAT_TABLE[input.buyerCountry.toUpperCase()];
  if (!seller || !buyer) {
    throw new ToolError({
      code: "UNSUPPORTED_COUNTRY",
      message: `Unsupported seller/buyer country: ${input.sellerCountry} -> ${input.buyerCountry}`,
      recoveryHint: "Use ISO-2 codes for EU-27 or NO."
    });
  }

  let applicableVatRate = resolveStandardVatRate(
    input.sellerCountry.toUpperCase(),
    seller.standard,
    input.invoiceDate
  );
  let reverseCharge = false;
  let ruleApplied = "DOMESTIC_STANDARD_VAT";
  let mandatoryInvoiceNote: string | null = null;

  // 1. Finnish construction reverse charge (AVL 8c §)
  if (
    seller.country === "FI" &&
    buyer.country === "FI" &&
    input.isConstructionService &&
    input.buyerIsBusiness &&
    input.buyerSellsConstructionRegularly
  ) {
    applicableVatRate = 0;
    reverseCharge = true;
    ruleApplied = "FI_CONSTRUCTION_REVERSE_CHARGE_AVL_8C";
    mandatoryInvoiceNote = "Käännetty verovelvollisuus (AVL 8c §)";
  } else if (
    seller.country !== buyer.country &&
    seller.isEu &&
    buyer.isEu &&
    input.buyerIsBusiness &&
    input.buyerVatValid === true
  ) {
    // 2. EU cross-border B2B intra-community reverse charge
    applicableVatRate = 0;
    reverseCharge = true;
    ruleApplied = "EU_B2B_INTRA_COMMUNITY_REVERSE_CHARGE";
    mandatoryInvoiceNote = "Reverse charge / Käännetty verovelvollisuus (EU VAT Directive Art. 196)";
  } else if (seller.country !== buyer.country && !buyer.isEu && input.buyerIsBusiness) {
    applicableVatRate = 0;
    reverseCharge = false;
    ruleApplied = "EXPORT_OUTSIDE_EU_ZERO_RATED";
    mandatoryInvoiceNote = "VAT 0% Export of services/goods outside EU";
  }

  // Finnish household tax deduction (kotitalousvähennys, Vero.fi 2026: 40%, 150€ deductible, 2100€ cap)
  let householdDeduction: {
    status: "calculated" | "missing_labor_share" | "unsupported_tax_year" | "not_eligible_b2b";
    taxYear: number;
    eligible: boolean | null;
    laborGrossEur: number | null;
    deductionRatePct: number;
    deductibleEur: number;
    maxCapEur: number;
    estimatedTaxCreditEur: number | null;
    note?: string;
  } | null = null;

  if (input.calculateHouseholdDeduction) {
    const taxYear = input.taxYear ?? 2026;
    if (buyer.country !== "FI" || input.buyerIsBusiness) {
      householdDeduction = {
        status: "not_eligible_b2b",
        taxYear,
        eligible: false,
        laborGrossEur: null,
        deductionRatePct: 40,
        deductibleEur: 150,
        maxCapEur: 2100,
        estimatedTaxCreditEur: 0,
        note: "Household tax deduction applies only to Finnish private individuals, not businesses."
      };
    } else if (taxYear !== 2026) {
      householdDeduction = {
        status: "unsupported_tax_year",
        taxYear,
        eligible: null,
        laborGrossEur: null,
        deductionRatePct: 40,
        deductibleEur: 150,
        maxCapEur: 2100,
        estimatedTaxCreditEur: null,
        note: `Deterministic household deduction parameters are verified for taxYear 2026 only (got ${taxYear}).`
      };
    } else if (input.laborShareEur === undefined) {
      // Never assume materials/goods equal eligible labor!
      householdDeduction = {
        status: "missing_labor_share",
        taxYear,
        eligible: null,
        laborGrossEur: null,
        deductionRatePct: 40,
        deductibleEur: 150,
        maxCapEur: 2100,
        estimatedTaxCreditEur: null,
        note: "Explicit laborShareEur is required; materials, travel, and goods are not eligible."
      };
    } else {
      const laborGross =
        Math.round(input.laborShareEur * (1 + applicableVatRate / 100) * 100) / 100;
      const rawCredit = Math.max(0, laborGross * 0.4 - 150);
      const estimatedTaxCreditEur = Math.min(2100, Math.round(rawCredit * 100) / 100);
      householdDeduction = {
        status: "calculated",
        taxYear,
        eligible: laborGross > 0,
        laborGrossEur: laborGross,
        deductionRatePct: 40,
        deductibleEur: 150,
        maxCapEur: 2100,
        estimatedTaxCreditEur
      };
    }
  }

  const net = input.netAmountEur ?? null;
  const vatAmountEur = net !== null ? Math.round(net * (applicableVatRate / 100) * 100) / 100 : null;
  const grossAmountEur = net !== null && vatAmountEur !== null ? Math.round((net + vatAmountEur) * 100) / 100 : null;

  return {
    applicableVatRate,
    reverseCharge,
    ruleApplied,
    mandatoryInvoiceNote,
    vatAmountEur,
    grossAmountEur,
    householdDeduction,
    rulesEffectiveDate: VAT_RATES_EFFECTIVE_DATE,
    rates_source: VAT_RATES_SOURCE,
    rates_effective_date: VAT_RATES_EFFECTIVE_DATE,
    disclaimer: "Informational rule check only; not binding tax advice."
  };
}
