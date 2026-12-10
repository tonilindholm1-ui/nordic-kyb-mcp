import { describe, expect, it } from "vitest";
import { DryRunApifyChargeClient, MemoryTtlCache } from "@jarvis-marketplace/mcp-kit";
import { fullDueDiligence, searchNordicCompanies, verifyNordicCompany } from "../src/core/aggregator.js";
import { evaluateCompanyRiskFlags, evaluateFinancialRiskFlags } from "../src/core/risk-engine.js";
import {
  normalizeCpvPrefix,
  normalizeFiBusinessId,
  normalizeNoOrgNumber,
  toTedCountryCode
} from "../src/core/validators.js";
import { handleStandbyHttpRequest, runApifyBatch } from "../src/entry-apify.js";
import { handleWorkerRequest } from "../src/entry-worker.js";
import { NORDIC_KYB_TOOLS } from "../src/mcp/server.js";
import { parseBrregCompany, parseBrregFinancials } from "../src/providers/brreg.js";
import { parsePrhSbrXbrl } from "../src/providers/prh-xbrl.js";
import { parsePrhYtjCompany } from "../src/providers/prh-ytj.js";
import { buildTedQuery, parseTedNotices } from "../src/providers/ted-eu.js";

describe("nordic-kyb-mcp validators", () => {
  it("normalizes and validates Finnish Y-tunnus with Mod11", () => {
    const id = normalizeFiBusinessId("FI01120389");
    expect(id.businessId).toBe("0112038-9");
    expect(id.digits).toBe("01120389");
    expect(id.vatId).toBe("FI01120389");
    expect(id.ovtCandidate).toBe("003701120389");

    expect(() => normalizeFiBusinessId("0112038-0")).toThrow(/checksum/i);
    expect(() => normalizeFiBusinessId("abc")).toThrow(/Invalid Finnish Business ID/i);
  });

  it("normalizes and validates Norwegian org.nr with Mod11", () => {
    const id = normalizeNoOrgNumber("NO 923 609 016 MVA");
    expect(id.orgNumber).toBe("923609016");
    expect(id.vatId).toBe("NO923609016MVA");
    expect(id.peppolParticipantId).toBe("0192:923609016");

    expect(() => normalizeNoOrgNumber("923609017")).toThrow(/checksum/i);
  });

  it("maps Nordic ISO-2 to TED ISO-3 and validates CPV prefix", () => {
    expect(toTedCountryCode("FI")).toBe("FIN");
    expect(toTedCountryCode("SE")).toBe("SWE");
    expect(normalizeCpvPrefix("45-00")).toBe("4500");
    expect(() => normalizeCpvPrefix("1")).toThrow(/Invalid CPV/i);
  });
});

describe("nordic-kyb-mcp providers & risk engine", () => {
  it("parses PRH YTJ company and detects missing prepayment register", () => {
    const id = normalizeFiBusinessId("0112038-9");
    const parsed = parsePrhYtjCompany(
      {
        names: [{ name: "Testi Oy", type: "1" }],
        companyForms: [{ descriptions: [{ languageCode: "3", description: "Limited company" }] }],
        mainBusinessLine: { type: "43210", descriptions: [{ languageCode: "1", description: "Sähköasennus" }] },
        registeredEntries: [
          { register: "1", type: "1" },
          { register: "6", type: "80" },
          { register: "5", type: "55", endDate: "2026-01-01" }
        ],
        addresses: [{ type: 1, street: "Kauppakatu", buildingNumber: "1", postCode: "00100", postOffices: [{ city: "HELSINKI", languageCode: "1" }] }],
        companySituations: []
      },
      id
    );

    expect(parsed.registers.tradeRegister).toBe(true);
    expect(parsed.registers.vatRegister).toBe(true);
    expect(parsed.registers.prepaymentRegister).toBe(false);

    const flags = evaluateCompanyRiskFlags({
      status: parsed.status,
      vatRegister: parsed.registers.vatRegister,
      prepaymentRegister: parsed.registers.prepaymentRegister,
      viesStatus: "valid",
      peppolStatus: "not_found"
    });
    expect(flags.map((f) => f.code)).toContain("NOT_IN_PREPAYMENT_REGISTER");
    expect(flags.map((f) => f.code)).toContain("NO_PEPPOL_EINVOICE_ROUTE");
  });

  it("parses PRH SBR XBRL financial statement and computes equity ratio", () => {
    const xml = `
      <xbrl>
        <context id="c1"><entity><identifier>0100843-4</identifier></entity><period><instant>2024-12-31</instant></period><scenario><xbrldi:explicitMember dimension="fi_dim:MCY">fi_MC:x673</xbrldi:explicitMember></scenario></context>
        <context id="c2"><entity><identifier>0100843-4</identifier></entity><period><instant>2024-12-31</instant></period><scenario><xbrldi:explicitMember dimension="fi_dim:MCY">fi_MC:x689</xbrldi:explicitMember></scenario></context>
        <context id="c5"><entity><identifier>0100843-4</identifier></entity><period><instant>2024-12-31</instant></period><scenario><xbrldi:explicitMember dimension="fi_dim:MCY">fi_MC:x740</xbrldi:explicitMember></scenario></context>
        <context id="c3"><entity><identifier>0100843-4</identifier></entity><period><instant>2024-12-31</instant></period><scenario><xbrldi:explicitMember dimension="fi_dim:MCY">fi_MC:x360</xbrldi:explicitMember></scenario></context>
        <context id="c4"><entity><identifier>0100843-4</identifier></entity><period><instant>2024-12-31</instant></period><scenario><xbrldi:explicitMember dimension="fi_dim:MCY">fi_MC:x376</xbrldi:explicitMember></scenario></context>
        <fi_met:si168 contextRef="c1">Mittaritalo Oy</fi_met:si168>
        <fi_met:di120 contextRef="c1">2024-01-01</fi_met:di120>
        <fi_met:di121 contextRef="c1">2024-12-31</fi_met:di121>
        <fi_met:md103 contextRef="c1">52512.66</fi_met:md103>
        <fi_met:md103 contextRef="c2">1593.13</fi_met:md103>
        <fi_met:md103 contextRef="c5">1200.00</fi_met:md103>
        <fi_met:mi53 contextRef="c3">100000</fi_met:mi53>
        <fi_met:mi53 contextRef="c4">40000</fi_met:mi53>
      </xbrl>`;

    const fin = parsePrhSbrXbrl(xml, "2024-12-31");
    expect(fin.available).toBe(true);
    expect(fin.companyName).toBe("Mittaritalo Oy");
    expect(fin.metrics.revenue).toBe(52512.66);
    expect(fin.metrics.operatingProfit).toBe(1593.13);
    expect(fin.metrics.equityRatioPct).toBe(40);
  });

  it("parses Brreg company & financials and flags negative equity", () => {
    const id = normalizeNoOrgNumber("923609016");
    const company = parseBrregCompany(
      { organisasjonsnummer: "923609016", navn: "EQUINOR ASA", registrertIMvaregisteret: true, konkurs: false },
      id
    );
    expect(company.status).toBe("ACTIVE");
    const fin = parseBrregFinancials(
      [
        {
          valuta: "NOK",
          regnskapsperiode: { fraDato: "2024-01-01", tilDato: "2024-12-31" },
          resultatregnskapResultat: {
            aarsresultat: -500,
            driftsresultat: { driftsresultat: -200, driftsinntekter: { sumDriftsinntekter: 1000 } }
          },
          eiendeler: { sumEiendeler: 1000 },
          egenkapitalGjeld: { egenkapital: { sumEgenkapital: -100 }, gjeldOversikt: { sumGjeld: 1100 } }
        }
      ],
      "EQUINOR ASA"
    );
    const flags = evaluateFinancialRiskFlags(fin.metrics);
    expect(flags.map((f) => f.code)).toContain("NEGATIVE_EQUITY");
    expect(flags.map((f) => f.code)).toContain("NET_LOSS_LATEST_PERIOD");
  });

  it("builds EU TED v3 queries and normalizes localized notices", () => {
    const q = buildTedQuery({
      countries: ["FI", "NO"],
      cpvPrefix: "45",
      keyword: "electric",
      publishedAfter: "2026-11-01"
    });
    expect(q).toContain("buyer-country IN (FIN, NOR)");
    expect(q).toContain("classification-cpv = 45*");
    const parsed = parseTedNotices([
      {
        ND: "756391-2026",
        "publication-date": "2026-11-02+01:00",
        "buyer-name": { swe: ["Folkpensionsanstalten"] },
        "buyer-country": ["FIN"],
        "classification-cpv": ["45310000"],
        "estimated-value-proc": "1300000"
      }
    ]);
    expect(parsed[0]?.buyerName).toBe("Folkpensionsanstalten");
    expect(parsed[0]?.url).toBe("https://ted.europa.eu/en/notice/756391-2026");
  });
});

describe("graceful degradation, MCP contract, x402 & Apify PPE", () => {
  it("gracefully degrades when VIES and Peppol fail while primary PRH YTJ succeeds", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("avoindata.prh.fi/opendata-ytj-api")) {
        return new Response(
          JSON.stringify({
            totalResults: 1,
            companies: [
              {
                businessId: { value: "0112038-9" },
                names: [{ name: "Nokia Oyj", type: "1" }],
                registeredEntries: [
                  { register: "1", type: "1" },
                  { register: "5", type: "55" },
                  { register: "6", type: "80" }
                ]
              }
            ]
          }),
          { status: 200 }
        );
      }
      return new Response("Upstream error", { status: 500 });
    };

    const res = await verifyNordicCompany(
      { country: "FI", companyId: "0112038-9", includeVies: true, includePeppol: true },
      { cache: new MemoryTtlCache(), fetchImpl: mockFetch }
    );
    expect(res.ok).toBe(true);
    expect(res.name).toBe("Nokia Oyj");
    expect(res.sources_status.vies).toBe("unavailable");
    expect(res.sources_status.peppol).toBe("unavailable");
  });

  it("enforces < 150 token descriptions and zero injection patterns on all MCP tools", () => {
    for (const tool of NORDIC_KYB_TOOLS) {
      const wordCount = tool.description.trim().split(/\s+/).length;
      expect(wordCount).toBeLessThan(80);
      expect(tool.description).not.toMatch(/ignore previous|system:/i);
    }
  });

  it("handles MCP initialize, free preview, HTTP 402 challenge, and paid x402 verification", async () => {
    const env = {
      X402_ENABLED: "true",
      X402_NETWORK: "base-sepolia" as const,
      X402_RECIPIENT_ADDRESS: "0x1111111111111111111111111111111111111111"
    };

    const freeRes = await handleWorkerRequest(
      new Request("https://worker.test/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "check_nordic_coverage", arguments: { country: "FI", companyId: "0112038-9" } }
        })
      }),
      env
    );
    expect(freeRes.status).toBe(200);

    const unpaidRes = await handleWorkerRequest(
      new Request("https://worker.test/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "verify_nordic_company", arguments: { country: "FI", companyId: "0112038-9" } }
        })
      }),
      env
    );
    expect(unpaidRes.status).toBe(402);

    const paidMockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("prh.fi")) {
        return new Response(
          JSON.stringify({ totalResults: 1, companies: [{ businessId: { value: "0112038-9" }, names: [{ name: "Nokia Oyj", type: "1" }], status: "2", registeredEntries: [] }] }),
          { status: 200 }
        );
      }
      return new Response("{}", { status: 404 });
    };

    const paidRes = await handleWorkerRequest(
      new Request("https://worker.test/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-PAYMENT": "signed-mock-payload" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "verify_nordic_company",
            arguments: { country: "FI", companyId: "0112038-9", includeVies: false, includePeppol: false }
          }
        })
      }),
      env,
      {
        fetchImpl: paidMockFetch,
        verifier: async () => ({ valid: true, txHash: "0xverified" }),
        settler: async () => ({ settled: true, txHash: "0xabc123" })
      }
    );
    expect(paidRes.status).toBe(200);
    expect(paidRes.headers.get("X-PAYMENT-RESPONSE")).toContain("0xabc123");
  });

  it("charges Apify PPE only when data is delivered and stops if charge fails", async () => {
    const chargeClient = new DryRunApifyChargeClient();
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("opendata-xbrl-api/v3/financials")) {
        return new Response(JSON.stringify({ totalResults: 0, financials: [] }), { status: 200 });
      }
      if (url.includes("ec.europa.eu")) {
        return new Response(JSON.stringify({ isValid: true, name: "Nokia Oyj" }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ totalResults: 1, companies: [{ businessId: { value: "0112038-9" }, names: [{ name: "Nokia Oyj", type: "1" }], status: "2", registeredEntries: [] }] }),
        { status: 200 }
      );
    };

    const results = await runApifyBatch(
      { action: "verify_company", country: "FI", companyIds: ["0112038-9", "INVALID_ID"] },
      {
        chargeClient,
        ctx: { cache: new MemoryTtlCache(), fetchImpl: mockFetch }
      }
    );

    expect(results).toHaveLength(2);
    expect(chargeClient.charges).toHaveLength(1);
    expect(chargeClient.charges[0]?.eventName).toBe("company-kyb-verified");

    // Financial statement unavailable (available: false) must NOT be charged!
    const finRes = await runApifyBatch(
      { action: "get_financials", country: "FI", companyIds: ["0112038-9"] },
      {
        chargeClient,
        ctx: { cache: new MemoryTtlCache(), fetchImpl: mockFetch }
      }
    );
    expect(finRes[0]?.billingStatus).toBe("not_charged_no_data");
    expect(chargeClient.charges).toHaveLength(1);

    // Budget exceeded / charge failed -> aborts batch without returning unpaid items
    chargeClient.failNext = true;
    const aborted = await runApifyBatch(
      { action: "verify_company", country: "FI", companyIds: ["0112038-9"] },
      {
        chargeClient,
        ctx: { cache: new MemoryTtlCache(), fetchImpl: mockFetch }
      }
    );
    expect(aborted).toHaveLength(0);
  });

  it("returns INCOMPLETE_DATA (never PASS 100/100) when financials or Peppol are missing", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("opendata-ytj-api/v3/companies?page=1&name=Reaktor")) {
        return new Response(
          JSON.stringify({
            totalResults: 1,
            companies: [{ businessId: { value: "1629284-5" }, names: [{ name: "Reaktor Innovations Oy", type: "1" }], mainBusinessLine: { type: "62100" } }]
          }),
          { status: 200 }
        );
      }
      if (url.includes("data.brreg.no/enhetsregisteret/api/enheter/923609016")) {
        return new Response(
          JSON.stringify({ organisasjonsnummer: "923609016", navn: "EQUINOR ASA", registrertIMvaregisteret: true, konkurs: false }),
          { status: 200 }
        );
      }
      if (url.includes("data.brreg.no/regnskapsregisteret/regnskap/923609016")) {
        return new Response(
          JSON.stringify([
            {
              valuta: "USD",
              regnskapsperiode: { fraDato: "2025-01-01", tilDato: "2025-12-31" },
              resultatregnskapResultat: { aarsresultat: 500, driftsresultat: { driftsresultat: 700, driftsinntekter: { sumDriftsinntekter: 1000 } } },
              eiendeler: { sumEiendeler: 2000 },
              egenkapitalGjeld: { egenkapital: { sumEgenkapital: 1000 }, gjeldOversikt: { sumGjeld: 1000 } }
            }
          ]),
          { status: 200 }
        );
      }
      if (url.includes("directory.peppol.eu")) {
        return new Response(
          JSON.stringify({ "total-result-count": 1, matches: [{ participantID: { value: "0192:923609016" }, docTypes: [] }] }),
          { status: 200 }
        );
      }
      return new Response("{}", { status: 404 });
    };

    const ctx = { cache: new MemoryTtlCache(), fetchImpl: mockFetch };
    const searchRes = await searchNordicCompanies({ country: "FI", name: "Reaktor", limit: 5 }, ctx);
    expect(searchRes.ok).toBe(true);
    expect(searchRes.companies[0]?.companyId).toBe("1629284-5");

    // Full sources available -> PASS 100
    const ddPass = await fullDueDiligence({ country: "NO", companyId: "923609016" }, ctx);
    expect(ddPass.dd_verdict).toBe("PASS");
    expect(ddPass.dd_score).toBe(100);

    // Peppol unavailable -> INCOMPLETE_DATA & null score
    const incompleteFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("directory.peppol.eu")) return new Response("err", { status: 500 });
      return mockFetch(input);
    };
    const ddIncomplete = await fullDueDiligence(
      { country: "NO", companyId: "923609016" },
      { cache: new MemoryTtlCache(), fetchImpl: incompleteFetch }
    );
    expect(ddIncomplete.dd_verdict).toBe("INCOMPLETE_DATA");
    expect(ddIncomplete.dd_score).toBeNull();
    expect(ddIncomplete.missing_sources).toContain("peppol_directory");

    const chargeClient = new DryRunApifyChargeClient();
    const standbyRes = await handleStandbyHttpRequest(
      new Request("http://localhost:8080/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 99,
          method: "tools/call",
          params: { name: "check_nordic_coverage", arguments: { country: "FI" } }
        })
      }),
      chargeClient
    );
    expect(standbyRes.status).toBe(200);
    expect(chargeClient.charges).toEqual([]);
  });

  it("never calls x402 /settle when get_nordic_financials returns available: false and accepts n8n lead template payload", async () => {
    let settleCalls = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("facilitator.test/verify")) {
        return new Response(JSON.stringify({ isValid: true, payer: "0xabc" }), { status: 200 });
      }
      if (url.includes("facilitator.test/settle")) {
        settleCalls += 1;
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      // PRH XBRL financial statement unavailable -> ok: true & available: false
      return new Response(JSON.stringify({ totalResults: 0, financials: [] }), { status: 200 });
    };

    const paymentSig = Buffer.from(JSON.stringify({ x402Version: 2, payload: { sig: "test" } })).toString("base64");
    const res = await handleWorkerRequest(
      new Request("https://kyb.test/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": paymentSig
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 77,
          method: "tools/call",
          params: { name: "get_nordic_financials", arguments: { country: "FI", companyId: "0112038-9" } }
        })
      }),
      {
        X402_ENABLED: "true",
        X402_NETWORK: "base",
        X402_FACILITATOR_URL: "https://facilitator.test",
        X402_RECIPIENT_ADDRESS: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d"
      },
      { fetchImpl: mockFetch, cache: new MemoryTtlCache() }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { content: Array<{ text: string }> } };
    const payload = JSON.parse(body.result.content[0]!.text) as { available: boolean; billable?: boolean };
    expect(payload.available).toBe(false);
    expect(settleCalls).toBe(0);

    const fs = await import("node:fs");
    const path = await import("node:path");
    const tplPath = path.resolve(import.meta.dirname, "../../../templates/n8n/nordic-b2b-lead-verify.json");
    const tpl = JSON.parse(fs.readFileSync(tplPath, "utf8")) as {
      nodes: Array<{ name: string; parameters?: { jsonBody?: string } }>;
    };
    const apifyNode = tpl.nodes.find((n) => n.name.includes("Nordic KYB"));
    expect(apifyNode?.parameters?.jsonBody).toContain('"action": "verify_company"');
    expect(apifyNode?.parameters?.jsonBody).toContain('"companyIds"');

    // Discovery & direct REST x402 v2 Bazaar check
    const wk = await handleWorkerRequest(new Request("https://kyb.test/.well-known/x402"), {
      X402_ENABLED: "true",
      X402_NETWORK: "base",
      X402_RECIPIENT_ADDRESS: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d"
    });
    expect(wk.status).toBe(200);
    const wkJson = (await wk.json()) as { x402Version: number; network: string };
    expect(wkJson.x402Version).toBe(2);
    expect(wkJson.network).toBe("eip155:8453");

    const rest402 = await handleWorkerRequest(
      new Request("https://kyb.test/tools/verify_nordic_company", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ country: "FI", companyId: "0112038-9" })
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
  });
});
