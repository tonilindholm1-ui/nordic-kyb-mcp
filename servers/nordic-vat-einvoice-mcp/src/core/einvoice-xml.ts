import { sanitizeOptional } from "@jarvis-marketplace/mcp-kit";
import { validateIban } from "./payment-ids.js";

export type EInvoiceFormat =
  | "FINVOICE_3_0"
  | "FINVOICE_UNSUPPORTED_VERSION"
  | "PEPPOL_UBL_2_1"
  | "UNKNOWN";

export interface EInvoiceValidationResult {
  ok: true;
  valid: boolean;
  format: EInvoiceFormat;
  validationScope: "structural_and_arithmetic_subset";
  errors: string[];
  warnings: string[];
  extractedSummary: {
    invoiceNumber: string | null;
    issueDate: string | null;
    currency: string | null;
    sellerName: string | null;
    buyerName: string | null;
    lineNetSum: number | null;
    declaredNetTotal: number | null;
    declaredVatTotal: number | null;
    declaredGrossTotal: number | null;
    declaredTaxInclusiveTotal: number | null;
    prepaidAmount: number | null;
    payableRoundingAmount: number | null;
    allowanceTotalAmount: number | null;
    chargeTotalAmount: number | null;
    iban: string | null;
    ibanValid: boolean | null;
  };
}

function extractTagValue(xml: string, localTag: string): string | null {
  const re = new RegExp(`<(?:[\\w-]+:)?${localTag}\\b[^>]*>([^<]+)<\\/(?:[\\w-]+:)?${localTag}>`, "i");
  const m = xml.match(re);
  return m?.[1] ? sanitizeOptional(m[1], 160) : null;
}

function extractAllTagNumbers(xml: string, localTag: string): number[] {
  const re = new RegExp(`<(?:[\\w-]+:)?${localTag}\\b[^>]*>([^<]+)<\\/(?:[\\w-]+:)?${localTag}>`, "gi");
  const nums: number[] = [];
  for (const m of xml.matchAll(re)) {
    const raw = m[1]?.trim().replace(",", ".");
    if (!raw) continue;
    const n = Number(raw);
    if (Number.isFinite(n)) nums.push(n);
  }
  return nums;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Deterministic structural + arithmetic validator for Finvoice 3.0 and Peppol BIS 3.0 (UBL 2.1).
 */
export function validateEInvoiceXml(xml: string): EInvoiceValidationResult {
  const trimmed = xml.trim();
  const errors: string[] = [];
  const warnings: string[] = [];

  let format: EInvoiceFormat = "UNKNOWN";
  if (/<Finvoice\b/i.test(trimmed)) {
    const versionMatch = trimmed.match(/<Finvoice\b[^>]*\bVersion="([^"]+)"/i);
    const finvoiceVersion = versionMatch?.[1]?.trim();
    if (!finvoiceVersion || !finvoiceVersion.startsWith("3.")) {
      format = "FINVOICE_UNSUPPORTED_VERSION";
      errors.push(
        `Unsupported Finvoice version "${finvoiceVersion ?? "missing"}". Only Finvoice 3.x is supported.`
      );
    } else {
      format = "FINVOICE_3_0";
    }
  } else if (/<(?:[\w-]+:)?(?:Invoice|CreditNote)\b/i.test(trimmed)) {
    format = "PEPPOL_UBL_2_1";
  }

  if (format === "UNKNOWN") {
    return {
      ok: true,
      valid: false,
      format,
      validationScope: "structural_and_arithmetic_subset",
      errors: ["Unrecognized XML root element. Expected <Finvoice Version=\"3.0\"> or <Invoice>/<CreditNote> (Peppol UBL 2.1)."],
      warnings: [],
      extractedSummary: {
        invoiceNumber: null,
        issueDate: null,
        currency: null,
        sellerName: null,
        buyerName: null,
        lineNetSum: null,
        declaredNetTotal: null,
        declaredVatTotal: null,
        declaredGrossTotal: null,
        declaredTaxInclusiveTotal: null,
        prepaidAmount: null,
        payableRoundingAmount: null,
        allowanceTotalAmount: null,
        chargeTotalAmount: null,
        iban: null,
        ibanValid: null
      }
    };
  }

  if (format === "FINVOICE_3_0" || format === "FINVOICE_UNSUPPORTED_VERSION") {
    const invoiceNumber = extractTagValue(trimmed, "InvoiceNumber");
    const issueDate = extractTagValue(trimmed, "InvoiceDate");
    const sellerName = extractTagValue(trimmed, "SellerOrganisationName");
    const buyerName = extractTagValue(trimmed, "BuyerOrganisationName");
    const currencyMatch = trimmed.match(/AmountCurrencyIdentifier="([A-Z]{3})"/i);
    const currency = currencyMatch?.[1]?.toUpperCase() ?? "EUR";

    if (!invoiceNumber) errors.push("Missing required Finvoice element: InvoiceNumber");
    if (!issueDate) errors.push("Missing required Finvoice element: InvoiceDate");
    if (!sellerName) errors.push("Missing required Finvoice element: SellerOrganisationName");
    if (!buyerName) errors.push("Missing required Finvoice element: BuyerOrganisationName");

    const declaredNetTotal = extractAllTagNumbers(trimmed, "InvoiceTotalVatExcludedAmount")[0] ?? null;
    const declaredVatTotal = extractAllTagNumbers(trimmed, "InvoiceTotalVatAmount")[0] ?? null;
    const declaredGrossTotal = extractAllTagNumbers(trimmed, "InvoiceTotalVatIncludedAmount")[0] ?? null;
    const lineAmounts = extractAllTagNumbers(trimmed, "RowVatExcludedAmount");
    const lineNetSum = lineAmounts.length > 0 ? round2(lineAmounts.reduce((a, b) => a + b, 0)) : null;

    if (declaredGrossTotal === null) errors.push("Missing InvoiceTotalVatIncludedAmount");

    if (lineNetSum !== null && declaredNetTotal !== null && Math.abs(lineNetSum - declaredNetTotal) > 0.02) {
      errors.push(`Arithmetic mismatch: sum of RowVatExcludedAmount (${lineNetSum}) != InvoiceTotalVatExcludedAmount (${declaredNetTotal})`);
    }
    if (
      declaredNetTotal !== null &&
      declaredVatTotal !== null &&
      declaredGrossTotal !== null &&
      Math.abs(declaredNetTotal + declaredVatTotal - declaredGrossTotal) > 0.02
    ) {
      errors.push(`Arithmetic mismatch: Net (${declaredNetTotal}) + VAT (${declaredVatTotal}) != Gross (${declaredGrossTotal})`);
    }

    const iban = extractTagValue(trimmed, "SellerAccountID") ?? extractTagValue(trimmed, "AccountID");
    let ibanValid: boolean | null = null;
    if (iban) {
      ibanValid = validateIban(iban).valid;
      if (!ibanValid) errors.push(`Invalid Seller AccountID IBAN checksum: ${iban}`);
    } else {
      warnings.push("No Seller AccountID (IBAN) found in Finvoice XML.");
    }

    return {
      ok: true,
      valid: errors.length === 0,
      format,
      validationScope: "structural_and_arithmetic_subset",
      errors,
      warnings,
      extractedSummary: {
        invoiceNumber,
        issueDate,
        currency,
        sellerName,
        buyerName,
        lineNetSum,
        declaredNetTotal,
        declaredVatTotal,
        declaredGrossTotal,
        declaredTaxInclusiveTotal: null,
        prepaidAmount: null,
        payableRoundingAmount: null,
        allowanceTotalAmount: null,
        chargeTotalAmount: null,
        iban,
        ibanValid
      }
    };
  }

  // PEPPOL UBL 2.1 (EN 16931)
  const invoiceNumber = extractTagValue(trimmed, "ID");
  const issueDate = extractTagValue(trimmed, "IssueDate");
  const currency = extractTagValue(trimmed, "DocumentCurrencyCode");
  const sellerBlock = trimmed.match(/<[\w-:]*AccountingSupplierParty[\s\S]*?<\/[\w-:]*AccountingSupplierParty>/i)?.[0] ?? "";
  const buyerBlock = trimmed.match(/<[\w-:]*AccountingCustomerParty[\s\S]*?<\/[\w-:]*AccountingCustomerParty>/i)?.[0] ?? "";
  const sellerName = extractTagValue(sellerBlock, "RegistrationName") ?? extractTagValue(sellerBlock, "Name");
  const buyerName = extractTagValue(buyerBlock, "RegistrationName") ?? extractTagValue(buyerBlock, "Name");

  if (!invoiceNumber) errors.push("Missing UBL <cbc:ID> invoice number");
  if (!issueDate) errors.push("Missing UBL <cbc:IssueDate>");
  if (!currency) errors.push("Missing UBL <cbc:DocumentCurrencyCode>");
  if (!sellerName) errors.push("Missing AccountingSupplierParty name");
  if (!buyerName) errors.push("Missing AccountingCustomerParty name");

  const monetaryBlock =
    trimmed.match(/<[\w-:]*LegalMonetaryTotal\b[^>]*>[\s\S]*?<\/[\w-:]*LegalMonetaryTotal>/i)?.[0] ?? null;
  const extractMonetary = (tag: string): number | null =>
    (monetaryBlock ? extractAllTagNumbers(monetaryBlock, tag)[0] : undefined) ??
    extractAllTagNumbers(trimmed, tag)[0] ??
    null;

  const declaredNetTotal = extractMonetary("TaxExclusiveAmount");
  const declaredTaxInclusiveTotal = extractMonetary("TaxInclusiveAmount");
  const allowanceTotalAmount = extractMonetary("AllowanceTotalAmount") ?? 0;
  const chargeTotalAmount = extractMonetary("ChargeTotalAmount") ?? 0;
  const prepaidAmount = extractMonetary("PrepaidAmount") ?? 0;
  const payableRoundingAmount = extractMonetary("PayableRoundingAmount") ?? 0;
  const declaredGrossTotal = extractMonetary("PayableAmount");

  const withoutLineBlocks = trimmed
    .replace(/<[\w-:]*InvoiceLine\b[^>]*>[\s\S]*?<\/[\w-:]*InvoiceLine>/gi, "")
    .replace(/<[\w-:]*CreditNoteLine\b[^>]*>[\s\S]*?<\/[\w-:]*CreditNoteLine>/gi, "");
  const declaredVatTotal =
    extractAllTagNumbers(withoutLineBlocks, "TaxAmount")[0] ??
    extractAllTagNumbers(trimmed, "TaxAmount")[0] ??
    null;

  // Extract LineExtensionAmount ONLY inside InvoiceLine / CreditNoteLine (never LegalMonetaryTotal!)
  const lineBlocks = [
    ...trimmed.matchAll(/<[\w-:]*InvoiceLine\b[^>]*>[\s\S]*?<\/[\w-:]*InvoiceLine>/gi),
    ...trimmed.matchAll(/<[\w-:]*CreditNoteLine\b[^>]*>[\s\S]*?<\/[\w-:]*CreditNoteLine>/gi)
  ].map((m) => m[0]);
  const lineAmounts = lineBlocks.flatMap((block) => extractAllTagNumbers(block, "LineExtensionAmount"));
  const lineNetSum = lineAmounts.length > 0 ? round2(lineAmounts.reduce((a, b) => a + b, 0)) : null;

  // BR-CO-13: sum(LineExtensionAmount) - AllowanceTotalAmount + ChargeTotalAmount == TaxExclusiveAmount
  if (lineNetSum !== null && declaredNetTotal !== null) {
    const expectedNet = round2(lineNetSum - allowanceTotalAmount + chargeTotalAmount);
    if (Math.abs(expectedNet - declaredNetTotal) > 0.02) {
      errors.push(
        `BR-CO-13 arithmetic mismatch: LineExtensionAmount (${lineNetSum}) - Allowance (${allowanceTotalAmount}) + Charge (${chargeTotalAmount}) = ${expectedNet} != TaxExclusiveAmount (${declaredNetTotal})`
      );
    }
  }

  // BR-CO-15: TaxExclusiveAmount + TaxAmount == TaxInclusiveAmount (when TaxInclusiveAmount is declared)
  if (declaredNetTotal !== null && declaredVatTotal !== null && declaredTaxInclusiveTotal !== null) {
    const expectedTaxInclusive = round2(declaredNetTotal + declaredVatTotal);
    if (Math.abs(expectedTaxInclusive - declaredTaxInclusiveTotal) > 0.02) {
      errors.push(
        `BR-CO-15 arithmetic mismatch: TaxExclusiveAmount (${declaredNetTotal}) + TaxAmount (${declaredVatTotal}) = ${expectedTaxInclusive} != TaxInclusiveAmount (${declaredTaxInclusiveTotal})`
      );
    }
  }

  // BR-CO-16: effectiveTaxInclusive - PrepaidAmount + PayableRoundingAmount == PayableAmount
  const effectiveTaxInclusive =
    declaredTaxInclusiveTotal ??
    (declaredNetTotal !== null && declaredVatTotal !== null ? round2(declaredNetTotal + declaredVatTotal) : null);
  if (effectiveTaxInclusive !== null && declaredGrossTotal !== null) {
    const expectedPayable = round2(effectiveTaxInclusive - prepaidAmount + payableRoundingAmount);
    if (Math.abs(expectedPayable - declaredGrossTotal) > 0.02) {
      errors.push(
        `BR-CO-16 arithmetic mismatch: TaxInclusive (${effectiveTaxInclusive}) - Prepaid (${prepaidAmount}) + Rounding (${payableRoundingAmount}) = ${expectedPayable} != PayableAmount (${declaredGrossTotal})`
      );
    }
  }

  const ibanMatch = trimmed.match(/<[\w-:]*PayeeFinancialAccount[\s\S]*?<[\w-:]*ID[^>]*>([^<]+)<\/[\w-:]*ID>/i);
  const iban = ibanMatch?.[1] ? sanitizeOptional(ibanMatch[1], 40) : null;
  let ibanValid: boolean | null = null;
  if (iban) {
    ibanValid = validateIban(iban).valid;
    if (!ibanValid) errors.push(`Invalid PayeeFinancialAccount IBAN checksum: ${iban}`);
  }

  return {
    ok: true,
    valid: errors.length === 0,
    format,
    validationScope: "structural_and_arithmetic_subset",
    errors,
    warnings,
    extractedSummary: {
      invoiceNumber,
      issueDate,
      currency,
      sellerName,
      buyerName,
      lineNetSum,
      declaredNetTotal,
      declaredVatTotal,
      declaredGrossTotal,
      declaredTaxInclusiveTotal,
      prepaidAmount,
      payableRoundingAmount,
      allowanceTotalAmount,
      chargeTotalAmount,
      iban,
      ibanValid
    }
  };
}
