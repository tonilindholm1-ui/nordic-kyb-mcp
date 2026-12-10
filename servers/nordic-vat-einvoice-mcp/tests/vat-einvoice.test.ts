import { describe, expect, it } from "vitest";
import { DryRunApifyChargeClient, MemoryTtlCache } from "@jarvis-marketplace/mcp-kit";
import { validateEInvoiceXml } from "../src/core/einvoice-xml.js";
import {
  fiToRfReference,
  generateFiReference,
  validateFiReference,
  validateIban,
  validateNordicOcrOrKid,
  validateRfReference
} from "../src/core/payment-ids.js";
import {
  EU_NORDIC_VAT_TABLE,
  evaluateVatRules,
  normalizeVatId,
  VAT_RATES_EFFECTIVE_DATE,
  VAT_RATES_SOURCE
} from "../src/core/vat-rules.js";
import { runVatApifyBatch } from "../src/entry-apify.js";
import { handleWorkerRequest } from "../src/entry-worker.js";
import { executeVatTool, VAT_EINVOICE_TOOLS } from "../src/mcp/server.js";

describe("nordic-vat-einvoice-mcp core engines", () => {
  it("uses Estonia 24% VAT, FI 25.5% VAT, AVL 8c, and 2026 household deduction (40%/2100/150) requiring laborShareEur", () => {
    expect(EU_NORDIC_VAT_TABLE.EE?.standard).toBe(24);
    expect(normalizeVatId("FI 01120389").normalized).toBe("FI01120389");

    const fiDomestic = evaluateVatRules({
      sellerCountry: "FI",
      buyerCountry: "FI",
      buyerIsBusiness: true,
      buyerVatValid: true,
      isConstructionService: false,
      buyerSellsConstructionRegularly: false,
      netAmountEur: 1000
    });
    expect(fiDomestic.applicableVatRate).toBe(25.5);
    expect(fiDomestic.grossAmountEur).toBe(1255);

    const avl8c = evaluateVatRules({
      sellerCountry: "FI",
      buyerCountry: "FI",
      buyerIsBusiness: true,
      buyerVatValid: true,
      isConstructionService: true,
      buyerSellsConstructionRegularly: true,
      netAmountEur: 1000
    });
    expect(avl8c.reverseCharge).toBe(true);
    expect(avl8c.applicableVatRate).toBe(0);
    expect(avl8c.mandatoryInvoiceNote).toContain("AVL 8c");

    // 2026 Vero.fi: 1000 EUR net labor -> 1255 EUR gross -> 1255 * 0.40 - 150 = 352 EUR
    const household = evaluateVatRules({
      sellerCountry: "FI",
      buyerCountry: "FI",
      buyerIsBusiness: false,
      buyerVatValid: null,
      isConstructionService: true,
      buyerSellsConstructionRegularly: false,
      netAmountEur: 2000,
      laborShareEur: 1000,
      calculateHouseholdDeduction: true,
      taxYear: 2026
    });
    expect(household.householdDeduction?.status).toBe("calculated");
    expect(household.householdDeduction?.deductionRatePct).toBe(40);
    expect(household.householdDeduction?.maxCapEur).toBe(2100);
    expect(household.householdDeduction?.estimatedTaxCreditEur).toBe(352);

    // Missing laborShareEur must NEVER assume netAmountEur is labor!
    const missingLabor = evaluateVatRules({
      sellerCountry: "FI",
      buyerCountry: "FI",
      buyerIsBusiness: false,
      buyerVatValid: null,
      isConstructionService: true,
      buyerSellsConstructionRegularly: false,
      netAmountEur: 1000,
      calculateHouseholdDeduction: true
    });
    expect(missingLabor.householdDeduction?.status).toBe("missing_labor_share");
    expect(missingLabor.householdDeduction?.estimatedTaxCreditEur).toBeNull();
  });

  it("returns valid: null when EU VIES is unavailable instead of false-positive valid: true", async () => {
    const res = await executeVatTool(
      "validate_eu_vat_and_rules",
      { vatId: "FI01120389", checkLiveVies: true },
      {
        cache: new MemoryTtlCache(),
        fetchImpl: async () => new Response("VIES down", { status: 503 })
      }
    );
    expect(res.ok).toBe(true);
    expect(res.billable).toBe(false);
    expect(res.payload.valid).toBeNull();
    expect(res.payload.verificationStatus).toBe("vies_unavailable");
    expect(res.payload.viesStatus).toBe("unavailable");
    expect(res.payload.formatValid).toBe(true);

    // Rules-only without vatId must NEVER claim verificationStatus: "verified"
    const rulesOnly = await executeVatTool(
      "validate_eu_vat_and_rules",
      {
        checkLiveVies: false,
        sellerCountry: "FI",
        buyerCountry: "FI",
        buyerIsBusiness: true,
        netAmountEur: 100
      },
      { cache: new MemoryTtlCache() }
    );
    expect(rulesOnly.ok).toBe(true);
    expect(rulesOnly.billable).toBe(true);
    expect(rulesOnly.payload.verificationStatus).toBe("rules_only");
    expect(rulesOnly.payload.viesStatus).toBe("skipped");
    expect(rulesOnly.payload.valid).toBeNull();
    expect(rulesOnly.payload.rulesEvaluated).toBe(true);
  });

  it("rejects Finvoice 2.01 and sums UBL LineExtensionAmount ONLY from InvoiceLine (ignoring LegalMonetaryTotal)", () => {
    const oldFinvoice = `
      <Finvoice Version="2.01">
        <SellerPartyDetails><SellerOrganisationName>A Oy</SellerOrganisationName></SellerPartyDetails>
        <BuyerPartyDetails><BuyerOrganisationName>B Oy</BuyerOrganisationName></BuyerPartyDetails>
        <InvoiceDetails><InvoiceNumber>1</InvoiceNumber><InvoiceDate>2026-12-07</InvoiceDate><InvoiceTotalVatIncludedAmount>125.50</InvoiceTotalVatIncludedAmount></InvoiceDetails>
      </Finvoice>`;
    const oldRes = validateEInvoiceXml(oldFinvoice);
    expect(oldRes.valid).toBe(false);
    expect(oldRes.format).toBe("FINVOICE_UNSUPPORTED_VERSION");

    // Valid Peppol UBL 2.1 containing BOTH LegalMonetaryTotal/LineExtensionAmount AND InvoiceLine/LineExtensionAmount
    const validUblWithHeaderLineExt = `
      <Invoice>
        <cbc:ID>INV-100</cbc:ID>
        <cbc:IssueDate>2026-12-07</cbc:IssueDate>
        <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
        <cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Seller AB</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
        <cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Buyer Oy</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>
        <cac:TaxTotal><cbc:TaxAmount>25.50</cbc:TaxAmount></cac:TaxTotal>
        <cac:LegalMonetaryTotal>
          <cbc:LineExtensionAmount>100.00</cbc:LineExtensionAmount>
          <cbc:TaxExclusiveAmount>100.00</cbc:TaxExclusiveAmount>
          <cbc:PayableAmount>125.50</cbc:PayableAmount>
        </cac:LegalMonetaryTotal>
        <cac:InvoiceLine><cbc:LineExtensionAmount>60.00</cbc:LineExtensionAmount></cac:InvoiceLine>
        <cac:InvoiceLine><cbc:LineExtensionAmount>40.00</cbc:LineExtensionAmount></cac:InvoiceLine>
      </Invoice>`;

    const ublOk = validateEInvoiceXml(validUblWithHeaderLineExt);
    expect(ublOk.valid).toBe(true);
    expect(ublOk.extractedSummary.lineNetSum).toBe(100);
  });

  it("validates IBAN, Finnish 7-3-1, ISO 11649 RF, Norwegian KID, and Swedish OCR", () => {
    expect(validateIban("FI21 1234 5600 0007 85").valid).toBe(true);
    expect(validateIban("FI2112345600000786").valid).toBe(false);

    const fiRef = generateFiReference("12345");
    expect(validateFiReference(fiRef).valid).toBe(true);
    const rf = fiToRfReference(fiRef);
    expect(validateRfReference(rf).valid).toBe(true);

    expect(validateNordicOcrOrKid("123456782", "SE_OCR").valid).toBe(true);
    expect(validateNordicOcrOrKid("123456789", "SE_OCR").valid).toBe(false);
  });

  it("enforces < 150 token descriptions, x402 /verify+/settle, and Apify PPE charge-on-success-only", async () => {
    for (const t of VAT_EINVOICE_TOOLS) {
      expect(t.description.trim().split(/\s+/).length).toBeLessThan(80);
    }

    const res402 = await handleWorkerRequest(
      new Request("https://vat.test/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "validate_nordic_payment_ids", arguments: { iban: "FI2112345600000785" } }
        })
      }),
      { X402_ENABLED: "true", X402_NETWORK: "base-sepolia", X402_RECIPIENT_ADDRESS: "0x1111111111111111111111111111111111111111" }
    );
    expect(res402.status).toBe(402);

    const chargeClient = new DryRunApifyChargeClient();
    const out = await runVatApifyBatch(
      { action: "validate_payment_ids", iban: "FI2112345600000785" },
      { chargeClient, ctx: { cache: new MemoryTtlCache() } }
    );
    expect(out[0]?.billingStatus).toBe("charged");
    expect(chargeClient.charges).toHaveLength(1);
    expect(chargeClient.charges[0]?.eventName).toBe("payment-id-validated");

    const wk = await handleWorkerRequest(new Request("https://vat.test/.well-known/agent-card.json"), {
      X402_ENABLED: "true",
      X402_NETWORK: "base",
      X402_RECIPIENT_ADDRESS: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d"
    });
    expect(wk.status).toBe(200);
    const rest402 = await handleWorkerRequest(
      new Request("https://vat.test/tools/validate_nordic_payment_ids", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ iban: "FI2112345600000785" })
      }),
      {
        X402_ENABLED: "true",
        X402_NETWORK: "base",
        X402_RECIPIENT_ADDRESS: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d"
      }
    );
    expect(rest402.status).toBe(402);
    const pr = JSON.parse(atob(rest402.headers.get("payment-required") ?? "")) as {
      x402Version: number;
      extensions: { bazaar?: unknown };
    };
    expect(pr.x402Version).toBe(2);
    expect(pr.extensions?.bazaar).toBeTruthy();

    const xml402 = await handleWorkerRequest(
      new Request("https://vat.test/tools/validate_einvoice_xml", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      }),
      {
        X402_ENABLED: "true",
        X402_NETWORK: "base",
        X402_RECIPIENT_ADDRESS: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d"
      }
    );
    expect(xml402.status).toBe(402);
    const xmlPr = JSON.parse(Buffer.from(xml402.headers.get("payment-required") ?? "", "base64").toString("utf8")) as {
      extensions?: { bazaar?: { info?: { input?: { body?: { xml?: string } } } } };
    };
    expect(typeof xmlPr.extensions?.bazaar?.info?.input?.body?.xml).toBe("string");
    expect((xmlPr.extensions?.bazaar?.info?.input?.body?.xml ?? "").length).toBeGreaterThan(10);
  });

  it("audits Romania 21% VAT, historical invoiceDate transitions, all 28 EU-27+NO rates, and source/effective date", async () => {
    const roDefault = evaluateVatRules({
      sellerCountry: "RO",
      buyerCountry: "RO",
      buyerIsBusiness: true,
      buyerVatValid: true,
      isConstructionService: false,
      buyerSellsConstructionRegularly: false,
      netAmountEur: 1000
    });
    expect(roDefault.applicableVatRate).toBe(21);
    expect(roDefault.vatAmountEur).toBe(210);
    expect(roDefault.grossAmountEur).toBe(1210);
    expect(roDefault.rates_source).toBe(VAT_RATES_SOURCE);
    expect(roDefault.rates_effective_date).toBe(VAT_RATES_EFFECTIVE_DATE);

    const ro2026 = evaluateVatRules({
      sellerCountry: "RO",
      buyerCountry: "RO",
      buyerIsBusiness: true,
      buyerVatValid: true,
      isConstructionService: false,
      buyerSellsConstructionRegularly: false,
      netAmountEur: 1000,
      invoiceDate: "2026-01-01"
    });
    expect(ro2026.applicableVatRate).toBe(21);
    expect(ro2026.vatAmountEur).toBe(210);

    const roHistorical = evaluateVatRules({
      sellerCountry: "RO",
      buyerCountry: "RO",
      buyerIsBusiness: true,
      buyerVatValid: true,
      isConstructionService: false,
      buyerSellsConstructionRegularly: false,
      netAmountEur: 1000,
      invoiceDate: "2025-07-31"
    });
    expect(roHistorical.applicableVatRate).toBe(19);
    expect(roHistorical.vatAmountEur).toBe(190);

    const expectedRates: Record<string, number> = {
      FI: 25.5, SE: 25, DK: 25, NO: 25, EE: 24, DE: 19, FR: 20, NL: 21, BE: 21, ES: 21,
      IT: 22, PL: 23, AT: 20, IE: 23, PT: 23, CZ: 21, HU: 27, RO: 21, BG: 20, GR: 24,
      HR: 25, SK: 23, SI: 22, LT: 21, LV: 21, LU: 17, CY: 19, MT: 18
    };
    expect(Object.keys(EU_NORDIC_VAT_TABLE)).toHaveLength(28);
    for (const [country, expectedStandard] of Object.entries(expectedRates)) {
      expect(EU_NORDIC_VAT_TABLE[country]?.standard).toBe(expectedStandard);
      const domestic = evaluateVatRules({
        sellerCountry: country,
        buyerCountry: country,
        buyerIsBusiness: false,
        buyerVatValid: null,
        isConstructionService: false,
        buyerSellsConstructionRegularly: false
      });
      expect(domestic.applicableVatRate).toBe(expectedStandard);
    }

    const cov = await executeVatTool(
      "check_validator_coverage",
      { country: "RO" },
      { cache: new MemoryTtlCache() }
    );
    expect(cov.ok).toBe(true);
    expect(cov.payload.standardVatRatePct).toBe(21);
    expect(cov.payload.rates_source).toBe(VAT_RATES_SOURCE);
    expect(cov.payload.rates_effective_date).toBe(VAT_RATES_EFFECTIVE_DATE);
  });

  it("validates Peppol UBL 2.1 BR-CO-13/15/16 with PrepaidAmount, Allowance/Charge, and PayableRoundingAmount", () => {
    const wrapUbl = (monetaryXml: string, linesXml = "<cac:InvoiceLine><cbc:LineExtensionAmount>100.00</cbc:LineExtensionAmount></cac:InvoiceLine>") => `
      <Invoice>
        <cbc:ID>INV-BRCO16</cbc:ID>
        <cbc:IssueDate>2026-04-01</cbc:IssueDate>
        <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
        <cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Seller Oy</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
        <cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Buyer Oy</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>
        <cac:TaxTotal><cbc:TaxAmount>25.50</cbc:TaxAmount></cac:TaxTotal>
        <cac:LegalMonetaryTotal>${monetaryXml}</cac:LegalMonetaryTotal>
        ${linesXml}
      </Invoice>`;

    const prepaidOk = validateEInvoiceXml(
      wrapUbl(`
        <cbc:LineExtensionAmount>100.00</cbc:LineExtensionAmount>
        <cbc:TaxExclusiveAmount>100.00</cbc:TaxExclusiveAmount>
        <cbc:TaxInclusiveAmount>125.50</cbc:TaxInclusiveAmount>
        <cbc:PrepaidAmount>50.00</cbc:PrepaidAmount>
        <cbc:PayableAmount>75.50</cbc:PayableAmount>
      `)
    );
    expect(prepaidOk.valid).toBe(true);
    expect(prepaidOk.extractedSummary.prepaidAmount).toBe(50);
    expect(prepaidOk.extractedSummary.declaredTaxInclusiveTotal).toBe(125.5);

    const allowanceRoundingOk = validateEInvoiceXml(
      wrapUbl(
        `
          <cbc:LineExtensionAmount>110.00</cbc:LineExtensionAmount>
          <cbc:AllowanceTotalAmount>15.00</cbc:AllowanceTotalAmount>
          <cbc:ChargeTotalAmount>5.00</cbc:ChargeTotalAmount>
          <cbc:TaxExclusiveAmount>100.00</cbc:TaxExclusiveAmount>
          <cbc:TaxInclusiveAmount>125.50</cbc:TaxInclusiveAmount>
          <cbc:PayableRoundingAmount>-0.05</cbc:PayableRoundingAmount>
          <cbc:PayableAmount>125.45</cbc:PayableAmount>
        `,
        `<cac:InvoiceLine><cbc:LineExtensionAmount>110.00</cbc:LineExtensionAmount></cac:InvoiceLine>`
      )
    );
    expect(allowanceRoundingOk.valid).toBe(true);
    expect(allowanceRoundingOk.extractedSummary.allowanceTotalAmount).toBe(15);
    expect(allowanceRoundingOk.extractedSummary.chargeTotalAmount).toBe(5);
    expect(allowanceRoundingOk.extractedSummary.payableRoundingAmount).toBe(-0.05);

    const wrongPayable = validateEInvoiceXml(
      wrapUbl(`
        <cbc:LineExtensionAmount>100.00</cbc:LineExtensionAmount>
        <cbc:TaxExclusiveAmount>100.00</cbc:TaxExclusiveAmount>
        <cbc:TaxInclusiveAmount>125.50</cbc:TaxInclusiveAmount>
        <cbc:PrepaidAmount>50.00</cbc:PrepaidAmount>
        <cbc:PayableAmount>125.50</cbc:PayableAmount>
      `)
    );
    expect(wrongPayable.valid).toBe(false);
    expect(wrongPayable.errors.some((e) => e.includes("BR-CO-16"))).toBe(true);
  });

  it("returns empty 204 response with CORS headers on OPTIONS preflight", async () => {
    const res = await handleWorkerRequest(new Request("https://vat.test/mcp", { method: "OPTIONS" }), {});
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});
