import { describe, expect, it } from "vitest";
import { MemoryTtlCache } from "@jarvis-marketplace/mcp-kit";
import { executeTool } from "../src/mcp/server.js";

function makeAuditFetch(opts: {
  companyStatus?: "ACTIVE" | "BANKRUPT" | "OUTAGE";
  viesValid?: boolean;
  peppolRegistered?: boolean;
  financialsAvailable?: boolean;
} = {}): typeof fetch {
  return async (input) => {
    const url = String(input);
    if (url.includes("avoindata.prh.fi/opendata-ytj-api")) {
      if (opts.companyStatus === "OUTAGE") {
        return new Response(JSON.stringify({ error: "maintenance" }), { status: 503 });
      }
      const isBankrupt = opts.companyStatus === "BANKRUPT";
      return new Response(
        JSON.stringify({
          companies: [
            {
              businessId: { value: "0112038-9" },
              names: [{ name: "Nokia Oyj", type: "1" }],
              status: isBankrupt ? "4" : "2",
              tradeRegisterStatus: "1",
              registeredEntries: [
                { register: "1", type: "1" },
                { register: "5", type: "55" },
                { register: "6", type: "80" },
                { register: "7", type: "41" }
              ],
              companySituations: isBankrupt ? [{ situationType: "KONK", endDate: null }] : []
            }
          ]
        }),
        { status: 200 }
      );
    }
    if (url.includes("ec.europa.eu/taxation_customs/vies")) {
      return new Response(
        JSON.stringify({
          isValid: opts.viesValid ?? true,
          vatNumber: "01120389",
          name: "Nokia Oyj"
        }),
        { status: 200 }
      );
    }
    if (url.includes("directory.peppol.eu")) {
      return new Response(
        JSON.stringify({
          matches:
            opts.peppolRegistered === false
              ? []
              : [
                  {
                    participantID: { scheme: "iso6523-actorid-upis", value: "0037:01120389" },
                    docTypes: [{ value: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1" }]
                  }
                ]
        }),
        { status: 200 }
      );
    }
    if (url.includes("avoindata.prh.fi/opendata-xbrl-api")) {
      if (opts.financialsAvailable === false) {
        return new Response(JSON.stringify({ totalResults: 0, financials: [] }), { status: 200 });
      }
      if (url.includes("/financials?")) {
        return new Response(
          JSON.stringify({
            totalResults: 1,
            financials: [{ businessId: "0112038-9", financialDate: "2025-12-31" }]
          }),
          { status: 200 }
        );
      }
      const xml = `<xbrl>
        <fi_met:si168>Nokia Oyj</fi_met:si168>
        <fi_met:di120>2025-01-01</fi_met:di120>
        <fi_met:di121>2025-12-31</fi_met:di121>
        <context id="c1"><period><instant>2025-12-31</instant></period><scenario><xbrldi:explicitMember>fi_MC:x673</xbrldi:explicitMember></scenario></context>
        <context id="c2"><period><instant>2025-12-31</instant></period><scenario><xbrldi:explicitMember>fi_MC:x689</xbrldi:explicitMember></scenario></context>
        <context id="c3"><period><instant>2025-12-31</instant></period><scenario><xbrldi:explicitMember>fi_MC:x738</xbrldi:explicitMember></scenario></context>
        <context id="c4"><period><instant>2025-12-31</instant></period><scenario><xbrldi:explicitMember>fi_MC:x740</xbrldi:explicitMember></scenario></context>
        <context id="c5"><period><instant>2025-12-31</instant></period><scenario><xbrldi:explicitMember>fi_MC:x360</xbrldi:explicitMember></scenario></context>
        <context id="c6"><period><instant>2025-12-31</instant></period><scenario><xbrldi:explicitMember>fi_MC:x376</xbrldi:explicitMember></scenario></context>
        <context id="c7"><period><instant>2025-12-31</instant></period><scenario><xbrldi:explicitMember>fi_MC:x424</xbrldi:explicitMember></scenario></context>
        <fi_met:md103 contextRef="c1">22000000000</fi_met:md103>
        <fi_met:md103 contextRef="c2">2000000000</fi_met:md103>
        <fi_met:md103 contextRef="c3">1900000000</fi_met:md103>
        <fi_met:md103 contextRef="c4">1500000000</fi_met:md103>
        <fi_met:md103 contextRef="c5">40000000000</fi_met:md103>
        <fi_met:md103 contextRef="c6">20000000000</fi_met:md103>
        <fi_met:md103 contextRef="c7">20000000000</fi_met:md103>
      </xbrl>`;
      return new Response(xml, { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };
}

describe("eu_supplier_onboarding_audit ($0.45 composite)", () => {
  it("returns GO verdict with valid IBAN and signed audit_receipt", async () => {
    const res = await executeTool(
      "eu_supplier_onboarding_audit",
      {
        country: "FI",
        companyId: "0112038-9",
        iban: "FI2112345600000785",
        includeFinancials: true
      },
      { cache: new MemoryTtlCache(), fetchImpl: makeAuditFetch() },
      { signingSecret: "test-hmac-secret" }
    );

    expect(res.ok).toBe(true);
    expect(res.billable).toBe(true);
    expect(res.priceUsd).toBe(0.45);
    expect(res.payload.hold_reasons).toEqual([]);
    expect(res.payload.verdict).toBe("GO");
    expect((res.payload.iban_check as { validChecksum?: boolean }).validChecksum).toBe(true);
    const receipt = res.payload.audit_receipt as { signature_alg?: string; signature?: string; receipt_id?: string };
    expect(receipt.receipt_id).toMatch(/^aud_/);
    expect(receipt.signature_alg).toBe("HMAC-SHA256");
    expect(receipt.signature).toMatch(/^[0-9a-f]{64}$/);
  });

  it("returns REJECT verdict on invalid IBAN checksum or bankrupt supplier", async () => {
    const badIban = await executeTool(
      "eu_supplier_onboarding_audit",
      {
        country: "FI",
        companyId: "0112038-9",
        iban: "FI0012345600000785",
        includeFinancials: false
      },
      { cache: new MemoryTtlCache(), fetchImpl: makeAuditFetch() }
    );
    expect(badIban.ok).toBe(true);
    expect(badIban.payload.verdict).toBe("REJECT");
    expect(badIban.payload.blockers).toContain("INVALID_IBAN_CHECKSUM");

    const bankrupt = await executeTool(
      "eu_supplier_onboarding_audit",
      {
        country: "FI",
        companyId: "0112038-9",
        includeFinancials: false
      },
      { cache: new MemoryTtlCache(), fetchImpl: makeAuditFetch({ companyStatus: "BANKRUPT" }) }
    );
    expect(bankrupt.ok).toBe(true);
    expect(bankrupt.payload.verdict).toBe("REJECT");
  });

  it("returns HOLD verdict when IBAN country mismatches supplier or financials unavailable", async () => {
    const res = await executeTool(
      "eu_supplier_onboarding_audit",
      {
        country: "FI",
        companyId: "0112038-9",
        iban: "DE89370400440532013000",
        includeFinancials: true
      },
      { cache: new MemoryTtlCache(), fetchImpl: makeAuditFetch({ financialsAvailable: false }) }
    );
    expect(res.ok).toBe(true);
    expect(res.payload.verdict).toBe("HOLD");
    expect(res.payload.hold_reasons).toContain("IBAN_COUNTRY_MISMATCH");
    expect(res.payload.hold_reasons).toContain("FINANCIALS_UNAVAILABLE");
  });

  it("charges $0.00 (billable: false) on mandatory PRH registry outage", async () => {
    const res = await executeTool(
      "eu_supplier_onboarding_audit",
      {
        country: "FI",
        companyId: "0112038-9",
        includeFinancials: false
      },
      { cache: new MemoryTtlCache(), fetchImpl: makeAuditFetch({ companyStatus: "OUTAGE" }) }
    );
    expect(res.ok).toBe(false);
    expect(res.billable).toBe(false);
  });
});
