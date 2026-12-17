import { sanitizeOptional } from "@jarvis-marketplace/mcp-kit";

export type GlobalEInvoiceFormat =
  | "PEPPOL_PINT"
  | "PEPPOL_BIS_3_0"
  | "XRECHNUNG_UBL"
  | "CII_EN16931"
  | "UNKNOWN";

export interface GlobalEInvoiceValidationResult {
  ok: true;
  valid: boolean;
  detectedFormat: GlobalEInvoiceFormat;
  validationScope: "structural_bt_subset_and_arithmetic_not_full_schematron";
  customizationId: string | null;
  profileId: string | null;
  errors: string[];
  warnings: string[];
  summary: {
    invoiceNumber: string | null;
    issueDate: string | null;
    currency: string | null;
    sellerName: string | null;
    buyerName: string | null;
    buyerReference: string | null;
    lineNetSum: number | null;
    declaredNetTotal: number | null;
    declaredVatTotal: number | null;
    declaredTaxInclusiveTotal: number | null;
    prepaidAmount: number;
    payableRoundingAmount: number;
    allowanceTotalAmount: number;
    chargeTotalAmount: number;
    declaredGrossTotal: number | null;
  };
}

function extractTagValue(xml: string, localTag: string): string | null {
  const re = new RegExp(`<(?:[\\w-]+:)?${localTag}\\b[^>]*>([^<]+)<\\/(?:[\\w-]+:)?${localTag}>`, "i");
  const m = xml.match(re);
  return m?.[1] ? sanitizeOptional(m[1], 240) : null;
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

const KNOWN_EINV_PREFIXES = new Set(["cbc", "cac", "rsm", "ram", "qdt", "udt"]);

function checkXmlWellFormednessAndNamespaces(
  xml: string,
  errors: string[],
  warnings: string[]
): void {
  const cleaned = xml
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\?[\s\S]*?\?>/g, "");

  // Check for unclosed angle bracket at the end of a tag
  const withoutValidTags = cleaned.replace(/<\/?[a-zA-Z_][\w.:-]*(?:\s[^<>]*)?\s*\/?>/g, "");
  if (withoutValidTags.includes("<")) {
    errors.push("Malformed XML: unclosed or invalid '<' tag syntax.");
  }

  const stack: string[] = [];
  const usedPrefixes = new Set<string>();
  const declaredPrefixes = new Set<string>();

  for (const nsMatch of cleaned.matchAll(/\bxmlns:([a-zA-Z_][\w.-]*)\s*=/g)) {
    if (nsMatch[1]) declaredPrefixes.add(nsMatch[1]);
  }

  const tagRe = /<(\/?)([a-zA-Z_][\w.:-]*)(\s[^<>]*)?\s*(\/?)>/g;
  for (const m of cleaned.matchAll(tagRe)) {
    const isClosing = m[1] === "/";
    const fullName = m[2]!;
    const isSelfClosing = m[4] === "/";

    const colonIdx = fullName.indexOf(":");
    if (colonIdx > 0) {
      const prefix = fullName.slice(0, colonIdx);
      if (KNOWN_EINV_PREFIXES.has(prefix)) {
        usedPrefixes.add(prefix);
      }
    }

    if (isClosing) {
      if (stack.length === 0) {
        errors.push(`Malformed XML: unexpected closing tag </${fullName}>`);
      } else {
        const expected = stack.pop()!;
        if (expected !== fullName) {
          errors.push(`Malformed XML: mismatched closing tag </${fullName}> (expected </${expected}>)`);
        }
      }
    } else if (!isSelfClosing) {
      stack.push(fullName);
    }
  }

  while (stack.length > 0) {
    const unclosed = stack.pop()!;
    errors.push(`Malformed XML: unclosed element <${unclosed}>`);
  }

  if (usedPrefixes.size > 0) {
    const missing = [...usedPrefixes].filter((p) => !declaredPrefixes.has(p));
    if (missing.length > 0) {
      if (declaredPrefixes.size > 0) {
        for (const p of missing) {
          errors.push(`Undeclared XML namespace prefix: ${p}`);
        }
      } else {
        warnings.push(`XML omits xmlns declarations for prefixed elements: ${missing.join(", ")}.`);
      }
    }
  }
}

/**
 * Deterministic structural, profile, and arithmetic validator for:
 * - Peppol PINT (MY, SG, A-NZ, JP, Global)
 * - Peppol BIS Billing 3.0 (UBL 2.1 Invoice/CreditNote)
 * - XRechnung UBL 2.1
 * - UN/CEFACT CrossIndustryInvoice (CII / EN 16931 / ZUGFeRD)
 */
export function validateGlobalEInvoice(
  xml: string,
  expectedProfile?: "AUTO" | "PINT" | "BIS_3_0" | "XRECHNUNG" | "CII"
): GlobalEInvoiceValidationResult {
  const trimmed = xml.trim();
  const errors: string[] = [];
  const warnings: string[] = [];

  const isCii = /<(?:[\w-]+:)?CrossIndustryInvoice\b/i.test(trimmed);
  const isUbl = /<(?:[\w-]+:)?(?:Invoice|CreditNote)\b/i.test(trimmed);

  if (!isCii && !isUbl) {
    return {
      ok: true,
      valid: false,
      detectedFormat: "UNKNOWN",
      validationScope: "structural_bt_subset_and_arithmetic_not_full_schematron",
      customizationId: null,
      profileId: null,
      errors: [
        "Unrecognized XML root element. Expected UBL 2.1 <Invoice>/<CreditNote> or UN/CEFACT <CrossIndustryInvoice>."
      ],
      warnings: [],
      summary: {
        invoiceNumber: null,
        issueDate: null,
        currency: null,
        sellerName: null,
        buyerName: null,
        buyerReference: null,
        lineNetSum: null,
        declaredNetTotal: null,
        declaredVatTotal: null,
        declaredTaxInclusiveTotal: null,
        prepaidAmount: 0,
        payableRoundingAmount: 0,
        allowanceTotalAmount: 0,
        chargeTotalAmount: 0,
        declaredGrossTotal: null
      }
    };
  }

  checkXmlWellFormednessAndNamespaces(trimmed, errors, warnings);

  if (isCii) {
    if (expectedProfile && expectedProfile !== "AUTO" && expectedProfile !== "CII") {
      errors.push(`Expected ${expectedProfile} format, found UN/CEFACT CII (CII_EN16931).`);
    }
    const customizationId = extractTagValue(trimmed, "ID");
    const invoiceNumber =
      extractTagValue(
        trimmed.match(/<[\w-:]*ExchangedDocument\b[\s\S]*?<\/[\w-:]*ExchangedDocument>/i)?.[0] ?? "",
        "ID"
      ) ?? null;
    const issueDate = extractTagValue(trimmed, "DateTimeString");
    const currency = extractTagValue(trimmed, "InvoiceCurrencyCode");
    const sellerBlock = trimmed.match(/<[\w-:]*SellerTradeParty\b[\s\S]*?<\/[\w-:]*SellerTradeParty>/i)?.[0] ?? "";
    const buyerBlock = trimmed.match(/<[\w-:]*BuyerTradeParty\b[\s\S]*?<\/[\w-:]*BuyerTradeParty>/i)?.[0] ?? "";
    const sellerName = extractTagValue(sellerBlock, "Name");
    const buyerName = extractTagValue(buyerBlock, "Name");
    const buyerReference = extractTagValue(trimmed, "BuyerReference");

    if (!invoiceNumber) errors.push("Missing CII ExchangedDocument/ID (BT-1)");
    if (!issueDate) errors.push("Missing CII IssueDateTime/DateTimeString (BT-2)");
    if (!currency) errors.push("Missing CII InvoiceCurrencyCode (BT-5)");
    if (!sellerName) errors.push("Missing CII SellerTradeParty/Name (BT-27)");
    if (!buyerName) errors.push("Missing CII BuyerTradeParty/Name (BT-44)");

    const monetaryBlock =
      trimmed.match(/<[\w-:]*SpecifiedTradeSettlementHeaderMonetarySummation\b[\s\S]*?<\/[\w-:]*SpecifiedTradeSettlementHeaderMonetarySummation>/i)?.[0] ??
      "";
    const declaredNetTotal = extractAllTagNumbers(monetaryBlock, "TaxBasisTotalAmount")[0] ?? null;
    const declaredVatTotal = extractAllTagNumbers(monetaryBlock, "TaxTotalAmount")[0] ?? null;
    const declaredTaxInclusiveTotal = extractAllTagNumbers(monetaryBlock, "GrandTotalAmount")[0] ?? null;
    const allowanceTotalAmount = extractAllTagNumbers(monetaryBlock, "AllowanceTotalAmount")[0] ?? 0;
    const chargeTotalAmount = extractAllTagNumbers(monetaryBlock, "ChargeTotalAmount")[0] ?? 0;
    const prepaidAmount = extractAllTagNumbers(monetaryBlock, "TotalPrepaidAmount")[0] ?? 0;
    const payableRoundingAmount = extractAllTagNumbers(monetaryBlock, "RoundingAmount")[0] ?? 0;
    const declaredGrossTotal =
      extractAllTagNumbers(monetaryBlock, "DuePayableAmount")[0] ??
      declaredTaxInclusiveTotal ??
      null;

    const lineBlocks = [
      ...trimmed.matchAll(/<[\w-:]*IncludedSupplyChainTradeLineItem\b[^>]*>[\s\S]*?<\/[\w-:]*IncludedSupplyChainTradeLineItem>/gi)
    ].map((m) => m[0]);
    const lineAmounts = lineBlocks.flatMap((b) => extractAllTagNumbers(b, "LineTotalAmount"));
    const lineNetSum = lineAmounts.length > 0 ? round2(lineAmounts.reduce((a, b) => a + b, 0)) : null;

    if (
      lineNetSum !== null &&
      declaredNetTotal !== null &&
      Math.abs(lineNetSum - allowanceTotalAmount + chargeTotalAmount - declaredNetTotal) > 0.02
    ) {
      errors.push(
        `CII BR-CO-13 mismatch: line sum (${lineNetSum}) - allowance (${allowanceTotalAmount}) + charge (${chargeTotalAmount}) != TaxBasisTotalAmount (${declaredNetTotal})`
      );
    }
    if (
      declaredNetTotal !== null &&
      declaredVatTotal !== null &&
      declaredTaxInclusiveTotal !== null &&
      Math.abs(declaredNetTotal + declaredVatTotal - declaredTaxInclusiveTotal) > 0.02
    ) {
      errors.push(
        `CII BR-CO-15 mismatch: TaxBasis (${declaredNetTotal}) + Tax (${declaredVatTotal}) != GrandTotal (${declaredTaxInclusiveTotal})`
      );
    }
    const effectiveTaxInclusive =
      declaredTaxInclusiveTotal ??
      (declaredNetTotal !== null ? round2(declaredNetTotal + (declaredVatTotal ?? 0)) : null);
    if (
      effectiveTaxInclusive !== null &&
      declaredGrossTotal !== null &&
      Math.abs(effectiveTaxInclusive - prepaidAmount + payableRoundingAmount - declaredGrossTotal) > 0.02
    ) {
      errors.push(
        `CII BR-CO-16 mismatch: TaxInclusive (${effectiveTaxInclusive}) - TotalPrepaidAmount (${prepaidAmount}) + RoundingAmount (${payableRoundingAmount}) != DuePayableAmount (${declaredGrossTotal})`
      );
    }

    return {
      ok: true,
      valid: errors.length === 0,
      detectedFormat: "CII_EN16931",
      validationScope: "structural_bt_subset_and_arithmetic_not_full_schematron",
      customizationId,
      profileId: null,
      errors,
      warnings,
      summary: {
        invoiceNumber,
        issueDate,
        currency,
        sellerName,
        buyerName,
        buyerReference,
        lineNetSum,
        declaredNetTotal,
        declaredVatTotal,
        declaredTaxInclusiveTotal,
        prepaidAmount,
        payableRoundingAmount,
        allowanceTotalAmount,
        chargeTotalAmount,
        declaredGrossTotal
      }
    };
  }

  // UBL 2.1 (Peppol PINT / Peppol BIS 3.0 / XRechnung UBL)
  const customizationId = extractTagValue(trimmed, "CustomizationID");
  const profileId = extractTagValue(trimmed, "ProfileID");
  const buyerReference = extractTagValue(trimmed, "BuyerReference");

  let detectedFormat: GlobalEInvoiceFormat = "PEPPOL_BIS_3_0";
  if (customizationId && /pint/i.test(customizationId)) {
    detectedFormat = "PEPPOL_PINT";
  } else if (customizationId && /xrechnung/i.test(customizationId)) {
    detectedFormat = "XRECHNUNG_UBL";
  }

  if (expectedProfile === "PINT" && detectedFormat !== "PEPPOL_PINT") {
    errors.push(`Expected Peppol PINT CustomizationID, found "${customizationId ?? "missing"}".`);
  }
  if (expectedProfile === "BIS_3_0" && detectedFormat !== "PEPPOL_BIS_3_0") {
    errors.push(`Expected Peppol BIS Billing 3.0 CustomizationID, found ${detectedFormat} ("${customizationId ?? "missing"}").`);
  }
  if (expectedProfile === "XRECHNUNG" && detectedFormat !== "XRECHNUNG_UBL") {
    errors.push(`Expected XRechnung CustomizationID, found "${customizationId ?? "missing"}".`);
  }
  if (expectedProfile === "CII") {
    errors.push(`Expected UN/CEFACT CII format, found UBL (${detectedFormat}).`);
  }
  if (detectedFormat === "XRECHNUNG_UBL" && !buyerReference) {
    errors.push("XRechnung requires <cbc:BuyerReference> (BT-10 / Leitweg-ID).");
  }

  const invoiceNumber = extractTagValue(trimmed, "ID");
  const issueDate = extractTagValue(trimmed, "IssueDate");
  const currency = extractTagValue(trimmed, "DocumentCurrencyCode");
  const sellerBlock =
    trimmed.match(/<[\w-:]*AccountingSupplierParty[\s\S]*?<\/[\w-:]*AccountingSupplierParty>/i)?.[0] ?? "";
  const buyerBlock =
    trimmed.match(/<[\w-:]*AccountingCustomerParty[\s\S]*?<\/[\w-:]*AccountingCustomerParty>/i)?.[0] ?? "";
  const sellerName = extractTagValue(sellerBlock, "RegistrationName") ?? extractTagValue(sellerBlock, "Name");
  const buyerName = extractTagValue(buyerBlock, "RegistrationName") ?? extractTagValue(buyerBlock, "Name");

  if (!customizationId) errors.push("Missing required <cbc:CustomizationID> (BT-24) for Peppol BIS 3.0 / PINT / XRechnung.");
  if (!invoiceNumber) errors.push("Missing UBL <cbc:ID> (BT-1)");
  if (!issueDate) errors.push("Missing UBL <cbc:IssueDate> (BT-2)");
  if (!currency) errors.push("Missing UBL <cbc:DocumentCurrencyCode> (BT-5)");
  if (!sellerName) errors.push("Missing AccountingSupplierParty name (BT-27)");
  if (!buyerName) errors.push("Missing AccountingCustomerParty name (BT-44)");

  const monetaryBlock =
    trimmed.match(/<[\w-:]*LegalMonetaryTotal\b[\s\S]*?<\/[\w-:]*LegalMonetaryTotal>/i)?.[0] ?? trimmed;
  const declaredNetTotal = extractAllTagNumbers(monetaryBlock, "TaxExclusiveAmount")[0] ?? null;
  const declaredTaxInclusiveTotal = extractAllTagNumbers(monetaryBlock, "TaxInclusiveAmount")[0] ?? null;
  const allowanceTotalAmount = extractAllTagNumbers(monetaryBlock, "AllowanceTotalAmount")[0] ?? 0;
  const chargeTotalAmount = extractAllTagNumbers(monetaryBlock, "ChargeTotalAmount")[0] ?? 0;
  const prepaidAmount = extractAllTagNumbers(monetaryBlock, "PrepaidAmount")[0] ?? 0;
  const payableRoundingAmount = extractAllTagNumbers(monetaryBlock, "PayableRoundingAmount")[0] ?? 0;
  const declaredGrossTotal = extractAllTagNumbers(monetaryBlock, "PayableAmount")[0] ?? null;

  const docWithoutLines = trimmed
    .replace(/<[\w-:]*InvoiceLine\b[^>]*>[\s\S]*?<\/[\w-:]*InvoiceLine>/gi, "")
    .replace(/<[\w-:]*CreditNoteLine\b[^>]*>[\s\S]*?<\/[\w-:]*CreditNoteLine>/gi, "");
  const docTaxTotalBlock =
    docWithoutLines.match(/<[\w-:]*TaxTotal\b[^>]*>[\s\S]*?<\/[\w-:]*TaxTotal>/i)?.[0] ?? "";
  const declaredVatTotal = extractAllTagNumbers(docTaxTotalBlock, "TaxAmount")[0] ?? null;

  const lineBlocks = [
    ...trimmed.matchAll(/<[\w-:]*InvoiceLine\b[^>]*>[\s\S]*?<\/[\w-:]*InvoiceLine>/gi),
    ...trimmed.matchAll(/<[\w-:]*CreditNoteLine\b[^>]*>[\s\S]*?<\/[\w-:]*CreditNoteLine>/gi)
  ].map((m) => m[0]);
  const lineAmounts = lineBlocks.flatMap((b) => extractAllTagNumbers(b, "LineExtensionAmount"));
  const lineNetSum = lineAmounts.length > 0 ? round2(lineAmounts.reduce((a, b) => a + b, 0)) : null;

  if (
    lineNetSum !== null &&
    declaredNetTotal !== null &&
    Math.abs(lineNetSum - allowanceTotalAmount + chargeTotalAmount - declaredNetTotal) > 0.02
  ) {
    errors.push(
      `UBL BR-CO-13 mismatch: sum of line LineExtensionAmount (${lineNetSum}) - AllowanceTotalAmount (${allowanceTotalAmount}) + ChargeTotalAmount (${chargeTotalAmount}) != TaxExclusiveAmount (${declaredNetTotal})`
    );
  }
  if (
    declaredNetTotal !== null &&
    declaredVatTotal !== null &&
    declaredTaxInclusiveTotal !== null &&
    Math.abs(declaredNetTotal + declaredVatTotal - declaredTaxInclusiveTotal) > 0.02
  ) {
    errors.push(
      `UBL BR-CO-15 mismatch: TaxExclusiveAmount (${declaredNetTotal}) + TaxAmount (${declaredVatTotal}) != TaxInclusiveAmount (${declaredTaxInclusiveTotal})`
    );
  }
  const effectiveTaxInclusive =
    declaredTaxInclusiveTotal ??
    (declaredNetTotal !== null ? round2(declaredNetTotal + (declaredVatTotal ?? 0)) : null);
  if (
    effectiveTaxInclusive !== null &&
    declaredGrossTotal !== null &&
    Math.abs(effectiveTaxInclusive - prepaidAmount + payableRoundingAmount - declaredGrossTotal) > 0.02
  ) {
    errors.push(
      `UBL BR-CO-16 mismatch: TaxInclusive (${effectiveTaxInclusive}) - PrepaidAmount (${prepaidAmount}) + PayableRoundingAmount (${payableRoundingAmount}) != PayableAmount (${declaredGrossTotal})`
    );
  }

  return {
    ok: true,
    valid: errors.length === 0,
    detectedFormat,
    validationScope: "structural_bt_subset_and_arithmetic_not_full_schematron",
    customizationId,
    profileId,
    errors,
    warnings,
    summary: {
      invoiceNumber,
      issueDate,
      currency,
      sellerName,
      buyerName,
      buyerReference,
      lineNetSum,
      declaredNetTotal,
      declaredVatTotal,
      declaredTaxInclusiveTotal,
      prepaidAmount,
      payableRoundingAmount,
      allowanceTotalAmount,
      chargeTotalAmount,
      declaredGrossTotal
    }
  };
}
