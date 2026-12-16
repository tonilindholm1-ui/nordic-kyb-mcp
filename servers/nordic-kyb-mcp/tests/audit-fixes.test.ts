import { DryRunApifyChargeClient, MemoryTtlCache } from "@jarvis-marketplace/mcp-kit";
import { describe, expect, it } from "vitest";
import { fullDueDiligence } from "../src/core/aggregator.js";
import { MAX_FI_BATCH_ROWS, resolveFiCompanyBatch } from "../src/core/fi-entity-resolver.js";
import { handleStandbyHttpRequest, runApifyBatch } from "../src/entry-apify.js";
import { handleWorkerRequest } from "../src/entry-worker.js";
import { evaluateKybBillingDecision } from "../src/mcp/server.js";
import { parseBrregFinancials } from "../src/providers/brreg.js";
import { parsePrhSbrXbrl } from "../src/providers/prh-xbrl.js";
import type { ProviderContext } from "../src/providers/types.js";

function buildXbrlXml(opts: {
  revenue?: number;
  operatingProfit?: number;
  netProfit?: number;
  totalAssets?: number;
  totalEquity?: number;
}): string {
  const entries: Array<[string, string, number | undefined]> = [
    ["c1", "fi_MC:x673", opts.revenue],
    ["c2", "fi_MC:x689", opts.operatingProfit],
    ["c3", "fi_MC:x740", opts.netProfit],
    ["c4", "fi_MC:x360", opts.totalAssets],
    ["c5", "fi_MC:x376", opts.totalEquity]
  ];
  const contexts = entries
    .map(
      ([id, member]) =>
        `<context id="${id}"><entity><identifier>0112038-9</identifier></entity><period><instant>2024-12-31</instant></period><scenario><xbrldi:explicitMember dimension="fi_dim:MCY">${member}</xbrldi:explicitMember></scenario></context>`
    )
    .join("\n");
  const facts = entries
    .filter(([, , val]) => val !== undefined)
    .map(([id, , val]) => `<fi_met:md103 contextRef="${id}">${val}</fi_met:md103>`)
    .join("\n");
  return `<xbrl>${contexts}<fi_met:si168 contextRef="c1">Testi Oy</fi_met:si168><fi_met:di120 contextRef="c1">2024-01-01</fi_met:di120><fi_met:di121 contextRef="c1">2024-12-31</fi_met:di121>${facts}</xbrl>`;
}

function makeKvCache() {
  const store = new Map<string, string>();
  return {
    get: async (key: string) => store.get(key) ?? null,
    put: async (key: string, value: string) => {
      store.set(key, value);
    }
  };
}

function makeDdCtx(opts: { xbrlXml?: string; viesOk?: boolean; companyId?: string } = {}): ProviderContext {
  const companyId = opts.companyId ?? "0112038-9";
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("avoindata.prh.fi/opendata-ytj-api")) {
      return new Response(
        JSON.stringify({
          totalResults: 1,
          companies: [
            {
              businessId: { value: companyId, registrationDate: "1990-01-01" },
              names: [{ name: "Testi Oy", type: "1" }],
              companyForms: [{ type: "16", descriptions: [{ languageCode: "1", description: "Osakeyhtiö" }] }],
              status: "2",
              registeredEntries: [
                { register: "1", type: "1", authority: "2" },
                { register: "6", type: "80", authority: "1" },
                { register: "5", type: "55", authority: "1" },
                { register: "7", type: "41", authority: "1" }
              ]
            }
          ]
        }),
        { status: 200 }
      );
    }
    if (url.includes("opendata-xbrl-api/v3/financials")) {
      return new Response(
        JSON.stringify({
          totalResults: 1,
          financials: [{ businessId: companyId, financialDate: "2024-12-31" }]
        }),
        { status: 200 }
      );
    }
    if (url.includes("opendata-xbrl-api/v3/financial?")) {
      return new Response(opts.xbrlXml ?? buildXbrlXml({}), { status: 200 });
    }
    if (url.includes("ec.europa.eu")) {
      if (opts.viesOk === false) {
        return new Response("VIES down", { status: 503 });
      }
      return new Response(JSON.stringify({ isValid: true, name: "Testi Oy" }), { status: 200 });
    }
    if (url.includes("directory.peppol.eu")) {
      return new Response(JSON.stringify({ matches: [{ participantID: { value: "0216:003701120389" }, entities: [] }] }), {
        status: 200
      });
    }
    return new Response("Not found", { status: 404 });
  };
  return { cache: new MemoryTtlCache(), fetchImpl };
}

describe("Finding 1: KYB financial completeness & risk score", () => {
  it("marks 0-metric XBRL filing as empty/unavailable and sets fullDueDiligence to INCOMPLETE_DATA with dd_score: null", async () => {
    const emptyFin = parsePrhSbrXbrl(buildXbrlXml({}), "2024-12-31");
    expect(emptyFin.available).toBe(false);
    expect(emptyFin.completeness).toBe("empty");
    expect(emptyFin.missingMetrics).toEqual([
      "revenue",
      "operatingProfit",
      "netProfit",
      "totalAssets",
      "totalEquity"
    ]);
    expect(emptyFin.note).toContain("revenue");

    const dd = await fullDueDiligence(
      { country: "FI", companyId: "0112038-9" },
      makeDdCtx({ xbrlXml: buildXbrlXml({}) })
    );
    expect(dd.dd_verdict).toBe("INCOMPLETE_DATA");
    expect(dd.dd_score).toBeNull();
    expect(dd.missing_sources).toContain("financial_statements");
    expect(dd.missing_financial_metrics).toEqual([
      "revenue",
      "operatingProfit",
      "netProfit",
      "totalAssets",
      "totalEquity"
    ]);
  });

  it("marks partial XBRL filing as partial/unavailable and sets fullDueDiligence to INCOMPLETE_DATA with dd_score: null", async () => {
    const partialXml = buildXbrlXml({ revenue: 100000, totalAssets: 50000 });
    const partialFin = parsePrhSbrXbrl(partialXml, "2024-12-31");
    expect(partialFin.available).toBe(false);
    expect(partialFin.completeness).toBe("partial");
    expect(partialFin.missingMetrics).toEqual(["operatingProfit", "netProfit", "totalEquity"]);

    const dd = await fullDueDiligence(
      { country: "FI", companyId: "0112038-9" },
      makeDdCtx({ xbrlXml: partialXml })
    );
    expect(dd.dd_verdict).toBe("INCOMPLETE_DATA");
    expect(dd.dd_score).toBeNull();
    expect(dd.missing_financial_metrics).toEqual(["operatingProfit", "netProfit", "totalEquity"]);
  });

  it("scores complete XBRL filing as PASS", async () => {
    const completeXml = buildXbrlXml({
      revenue: 500000,
      operatingProfit: 60000,
      netProfit: 45000,
      totalAssets: 300000,
      totalEquity: 150000
    });
    const fin = parsePrhSbrXbrl(completeXml, "2024-12-31");
    expect(fin.available).toBe(true);
    expect(fin.completeness).toBe("complete");
    expect(fin.missingMetrics).toEqual([]);

    const dd = await fullDueDiligence(
      { country: "FI", companyId: "0112038-9" },
      makeDdCtx({ xbrlXml: completeXml, viesOk: true })
    );
    expect(dd.dd_verdict).toBe("PASS");
    expect(dd.dd_score).toBe(100);
    expect(dd.missing_financial_metrics).toEqual([]);
  });

  it("treats genuine 0 values in revenue/profit/assets/equity as present and available: true (PRH + Brreg)", () => {
    const zeroXml = buildXbrlXml({
      revenue: 0,
      operatingProfit: 0,
      netProfit: 0,
      totalAssets: 0,
      totalEquity: 0
    });
    const prhZero = parsePrhSbrXbrl(zeroXml, "2024-12-31");
    expect(prhZero.available).toBe(true);
    expect(prhZero.completeness).toBe("complete");
    expect(prhZero.missingMetrics).toEqual([]);

    const brregZero = parseBrregFinancials(
      [
        {
          valuta: "NOK",
          regnskapsperiode: { fraDato: "2024-01-01", tilDato: "2024-12-31" },
          resultatregnskapResultat: {
            aarsresultat: 0,
            driftsresultat: { driftsresultat: 0, driftsinntekter: { sumDriftsinntekter: 0 } }
          },
          eiendeler: { sumEiendeler: 0 },
          egenkapitalGjeld: { egenkapital: { sumEgenkapital: 0 } }
        }
      ],
      "Zero AS"
    );
    expect(brregZero.available).toBe(true);
    expect(brregZero.completeness).toBe("complete");
    expect(brregZero.missingMetrics).toEqual([]);
  });
});

describe("Finding 3: Unified KYB billing decision ($0.00 on INCOMPLETE_DATA / mandatory outage)", () => {
  it("evaluates billing rules consistently across tools", () => {
    expect(
      evaluateKybBillingDecision("verify_nordic_company", true, {
        status: "ACTIVE",
        sources_status: { vies: "not_applicable_non_eu" }
      }, 0.08).billable
    ).toBe(true);

    expect(
      evaluateKybBillingDecision("verify_nordic_company", true, {
        status: "ACTIVE",
        sources_status: { vies: "unavailable" }
      }, 0.08)
    ).toEqual({ billable: false, priceUsd: 0, reason: "vies_unavailable" });
  });

  it("produces 0 x402 settlements on REST /tools/* and MCP /mcp when VIES or financials are unavailable, and 1 settlement on full delivery", async () => {
    let settleCalls = 0;
    const makeEnv = () => ({
      CACHE_KV: makeKvCache(),
      X402_ENABLED: "true",
      X402_NETWORK: "base" as const,
      X402_RECIPIENT_ADDRESS: "0x1111111111111111111111111111111111111111"
    });
    const depsBase = {
      verifier: async () => ({ valid: true, txHash: "0xok" }),
      settler: async () => {
        settleCalls++;
        return { settled: true, txHash: "0xsettled" };
      }
    };

    // 1. REST /tools/full_due_diligence with empty XBRL -> 0 settlements, $0.00 billing_decision
    const restIncomplete = await handleWorkerRequest(
      new Request("https://kyb.example.com/tools/full_due_diligence", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
        body: JSON.stringify({ country: "FI", companyId: "0112038-9" })
      }),
      makeEnv(),
      { ...depsBase, fetchImpl: makeDdCtx({ xbrlXml: buildXbrlXml({}) }).fetchImpl }
    );
    expect(restIncomplete.status).toBe(200);
    const restBody = (await restIncomplete.json()) as Record<string, unknown>;
    expect((restBody.billing_decision as { billable: boolean; price_usd: number }).billable).toBe(false);
    expect((restBody.billing_decision as { price_usd: number }).price_usd).toBe(0);
    expect(settleCalls).toBe(0);

    // 2. MCP /mcp verify_nordic_company with VIES down -> 0 settlements
    const mcpViesDown = await handleWorkerRequest(
      new Request("https://kyb.example.com/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "verify_nordic_company", arguments: { country: "FI", companyId: "0112038-9" } }
        })
      }),
      makeEnv(),
      { ...depsBase, fetchImpl: makeDdCtx({ viesOk: false }).fetchImpl }
    );
    expect(mcpViesDown.status).toBe(200);
    expect(settleCalls).toBe(0);

    // 3. Full delivery on REST /tools/full_due_diligence -> 1 settlement
    const completeXml = buildXbrlXml({
      revenue: 500000,
      operatingProfit: 60000,
      netProfit: 45000,
      totalAssets: 300000,
      totalEquity: 150000
    });
    const restFull = await handleWorkerRequest(
      new Request("https://kyb.example.com/tools/full_due_diligence", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
        body: JSON.stringify({ country: "FI", companyId: "0112038-9" })
      }),
      makeEnv(),
      { ...depsBase, fetchImpl: makeDdCtx({ xbrlXml: completeXml, viesOk: true }).fetchImpl }
    );
    expect(restFull.status).toBe(200);
    const fullBody = (await restFull.json()) as Record<string, unknown>;
    expect((fullBody.billing_decision as { billable: boolean; price_usd: number }).billable).toBe(true);
    expect((fullBody.billing_decision as { price_usd: number }).price_usd).toBe(0.15);
    expect(settleCalls).toBe(1);
  });

  it("produces 0 Apify charges on Apify Batch & Standby when mandatory sources fail", async () => {
    const batchClient = new DryRunApifyChargeClient();
    const batchRes = await runApifyBatch(
      { action: "full_due_diligence", country: "FI", companyIds: ["0112038-9"] },
      { chargeClient: batchClient, ctx: makeDdCtx({ xbrlXml: buildXbrlXml({}) }) }
    );
    expect(batchRes[0]?.billingStatus).toBe("not_charged_no_data");
    expect(batchClient.charges).toHaveLength(0);

    const standbyClient = new DryRunApifyChargeClient();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = makeDdCtx({ viesOk: false, companyId: "2562027-3" }).fetchImpl!;
    try {
      const standbyRes = await handleStandbyHttpRequest(
        new Request("https://kyb.example.com/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-actor-request-id": "req-1" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "verify_nordic_company", arguments: { country: "FI", companyId: "2562027-3" } }
          })
        }),
        standbyClient
      );
      expect(standbyRes.status).toBe(200);
      expect(standbyClient.charges).toHaveLength(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("Finding 10: CORS OPTIONS 204", () => {
  it("returns status 204 with empty body and Access-Control-Allow-Origin: *", async () => {
    const res = await handleWorkerRequest(
      new Request("https://kyb.example.com/mcp", { method: "OPTIONS" })
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const text = await res.text();
    expect(text).toBe("");
  });
});

describe("Finding 11: Uniform 500-row FI batch cap across rows, csvText, and datasetId", () => {
  const makeRow = (i: number) => ({
    rowId: `r-${i}`,
    businessId: "0112038-9",
    name: `Company ${i}`
  });

  it("accepts 500 rows without truncation across rows, csvText, and datasetId", async () => {
    const rows500 = Array.from({ length: 500 }, (_, i) => makeRow(i + 1));
    const resRows = await resolveFiCompanyBatch({ clientId: "c1", rows: rows500 });
    expect(resRows.summary.maxBatchRows).toBe(MAX_FI_BATCH_ROWS);
    expect(resRows.summary.inputTotalRows).toBe(500);
    expect(resRows.summary.truncated).toBe(false);
    expect(resRows.summary.skippedCount).toBe(0);
    expect(resRows.summary.skippedRowIds).toEqual([]);
    expect(resRows.summary.truncationNote).toBeNull();
    expect(resRows.rows).toHaveLength(500);
  });

  it("caps 501 rows uniformly at 500 across rows, csvText, and datasetId and reports truncation metadata", async () => {
    const rows501 = Array.from({ length: 501 }, (_, i) => makeRow(i + 1));

    const resRows = await resolveFiCompanyBatch({ clientId: "c1", rows: rows501 });
    expect(resRows.summary.inputTotalRows).toBe(501);
    expect(resRows.summary.totalRows).toBe(500);
    expect(resRows.summary.truncated).toBe(true);
    expect(resRows.summary.skippedCount).toBe(1);
    expect(resRows.summary.skippedRowIds).toEqual(["r-501"]);
    expect(resRows.summary.truncationNote).toContain("500");

    const csvLines = ["rowId,businessId,name", ...rows501.map((r) => `${r.rowId},${r.businessId},${r.name}`)];
    const resCsv = await resolveFiCompanyBatch({ clientId: "c1", csvText: csvLines.join("\n") });
    expect(resCsv.summary.inputTotalRows).toBe(501);
    expect(resCsv.summary.truncated).toBe(true);
    expect(resCsv.summary.skippedCount).toBe(1);
    expect(resCsv.summary.skippedRowIds).toEqual(["r-501"]);

    const resDataset = await resolveFiCompanyBatch(
      { clientId: "c1", datasetId: "ds-501" },
      { datasetFetcher: async () => rows501 }
    );
    expect(resDataset.summary.inputTotalRows).toBe(501);
    expect(resDataset.summary.truncated).toBe(true);
    expect(resDataset.summary.skippedCount).toBe(1);
    expect(resDataset.summary.skippedRowIds).toEqual(["r-501"]);
  });
});
