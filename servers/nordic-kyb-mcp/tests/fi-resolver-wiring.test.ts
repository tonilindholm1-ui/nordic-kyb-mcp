import { describe, expect, it } from "vitest";
import { type ApifyChargeClient, MemoryTtlCache } from "@jarvis-marketplace/mcp-kit";
import { runApifyBatch } from "../src/entry-apify.js";
import { handleWorkerRequest } from "../src/entry-worker.js";
import { executeTool } from "../src/mcp/server.js";

function createMockPrhFetch(): typeof fetch {
  return async (input) => {
    const url = String(input);
    if (url.includes("api.apify.com/v2/datasets/ds-fi-1/items")) {
      return new Response(
        JSON.stringify([
          { rowId: "ds-1", name: "Reaktor Group Oy", city: "Helsinki" },
          { rowId: "ds-2", name: "Reaktor Group Oy", city: "Helsinki" },
          { rowId: "ds-3", name: "K-Market Kallio", city: "Helsinki", domain: "k-ruoka.fi" }
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.includes("avoindata.prh.fi/opendata-ytj-api/v3/companies")) {
      const parsed = new URL(url);
      const nameQuery = (parsed.searchParams.get("name") ?? "").toLowerCase();
      if (nameQuery.includes("reaktor")) {
        return new Response(
          JSON.stringify({
            totalResults: 1,
            companies: [
              {
                businessId: { value: "0112038-9" },
                names: [{ name: "Reaktor Group Oy", type: "1", version: 1 }],
                status: "2",
                tradeRegisterStatus: "1",
                registeredEntries: [{ register: "1", type: "1" }],
                addresses: [{ type: 1, postOffices: [{ city: "HELSINKI", languageCode: "1" }] }]
              }
            ]
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ totalResults: 0, companies: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    return new Response("Not Found", { status: 404 });
  };
}

describe("resolve_fi_company_batch production wiring", () => {
  it("executes via executeTool with billable gating, 5-row cap, and idempotency cache", async () => {
    const ctx = {
      cache: new MemoryTtlCache({ maxEntries: 50 }),
      fetchImpl: createMockPrhFetch()
    };

    const res1 = await executeTool(
      "resolve_fi_company_batch",
      {
        clientId: "tenant-1",
        idempotencyKey: "idem-wiring-1",
        rows: [{ rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" }]
      },
      ctx
    );
    expect(res1.ok).toBe(true);
    expect(res1.billable).toBe(true);
    expect(res1.apifyEvent).toBe("resolved-company");
    expect((res1.payload.summary as { billableResolvedCount: number }).billableResolvedCount).toBe(1);

    // Idempotent retry must return fromCache=true and billable=false
    const resRetry = await executeTool(
      "resolve_fi_company_batch",
      {
        clientId: "tenant-1",
        idempotencyKey: "idem-wiring-1",
        rows: [{ rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" }]
      },
      ctx
    );
    expect(resRetry.ok).toBe(true);
    expect(resRetry.payload.fromCache).toBe(true);
    expect(resRetry.billable).toBe(false);

    // previewOnly must be $0 / non-billable
    const previewRes = await executeTool(
      "resolve_fi_company_batch",
      {
        clientId: "tenant-1",
        previewOnly: true,
        rows: [{ rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" }]
      },
      ctx
    );
    expect(previewRes.ok).toBe(true);
    expect(previewRes.billable).toBe(false);

    // Chain brand only -> needs_review -> non-billable
    const chainRes = await executeTool(
      "resolve_fi_company_batch",
      {
        clientId: "tenant-1",
        rows: [{ rowId: "c1", name: "K-Market Kallio", city: "Helsinki", domain: "k-ruoka.fi" }]
      },
      ctx
    );
    expect(chainRes.ok).toBe(true);
    expect(chainRes.billable).toBe(false);

    // > 5 rows on MCP/x402 returns INVALID_INPUT
    const tooManyRes = await executeTool(
      "resolve_fi_company_batch",
      {
        clientId: "tenant-1",
        rows: [
          { name: "A" },
          { name: "B" },
          { name: "C" },
          { name: "D" },
          { name: "E" },
          { name: "F" }
        ]
      },
      ctx
    );
    expect(tooManyRes.ok).toBe(false);
    expect(tooManyRes.billable).toBe(false);
  });

  it("charges Apify resolved-company once per unique entity and supports datasetId", async () => {
    const charges: Array<{ eventName: string; count: number; idempotencyKey?: string }> = [];
    const mockChargeClient: ApifyChargeClient = {
      async charge(eventName, count = 1, opts) {
        charges.push({ eventName, count, idempotencyKey: opts?.idempotencyKey });
        return { charged: true, count };
      }
    };

    const items = await runApifyBatch(
      {
        action: "resolve_fi_company_batch",
        clientId: "apify-tenant-1",
        datasetId: "ds-fi-1"
      },
      {
        chargeClient: mockChargeClient,
        ctx: {
          cache: new MemoryTtlCache({ maxEntries: 50 }),
          fetchImpl: createMockPrhFetch()
        }
      }
    );

    expect(items).toHaveLength(3);
    expect(items[0]?.resolutionStatus).toBe("resolved");
    expect(items[0]?.billingStatus).toBe("charged");
    expect(items[1]?.resolutionStatus).toBe("resolved_duplicate_entity");
    expect(items[1]?.billingStatus).toBe("not_charged_free_exception");
    expect(items[2]?.resolutionStatus).toBe("needs_review");
    expect(items[2]?.billingStatus).toBe("not_charged_free_exception");
    expect(charges).toHaveLength(1);
    expect(charges[0]).toMatchObject({ eventName: "resolved-company", count: 1 });
  });

  it("exposes resolve_fi_company_batch in Worker tools/list and returns 402 PAYMENT-REQUIRED on /tools route", async () => {
    const env = {
      X402_ENABLED: "true",
      X402_NETWORK: "base" as const,
      X402_RECIPIENT_ADDRESS: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d"
    };

    const listRes = await handleWorkerRequest(
      new Request("https://nordic-kyb-mcp.tonilindholm1.workers.dev/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
      }),
      env
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listJson.result.tools.some((t) => t.name === "resolve_fi_company_batch")).toBe(true);

    const paidRouteRes = await handleWorkerRequest(
      new Request("https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/resolve_fi_company_batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: "demo-client",
          rows: [{ rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" }]
        })
      }),
      env
    );
    expect(paidRouteRes.status).toBe(402);
    const prHeader = paidRouteRes.headers.get("payment-required");
    expect(prHeader).toBeTruthy();
    const decoded = JSON.parse(Buffer.from(prHeader!, "base64").toString("utf8")) as {
      x402Version: number;
      accepts: Array<{ network: string; amount: string }>;
      extensions?: { bazaar?: unknown };
    };
    expect(decoded.x402Version).toBe(2);
    expect(decoded.accepts[0]?.network).toBe("eip155:8453");
    expect(decoded.accepts[0]?.amount).toBe("50000");
    expect(decoded.extensions?.bazaar).toBeTruthy();
  });

  it("serves free HTML preview on GET / with Accept: text/html and resolves 5 rows free on POST /api/free-preview", async () => {
    const htmlRes = await handleWorkerRequest(
      new Request("https://nordic-kyb-mcp.tonilindholm1.workers.dev/", {
        method: "GET",
        headers: { Accept: "text/html" }
      })
    );
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("content-type")).toContain("text/html");
    const html = await htmlRes.text();
    expect(html).toContain("Finnish Y-tunnus Batch Preview");

    const jsonRes = await handleWorkerRequest(
      new Request("https://nordic-kyb-mcp.tonilindholm1.workers.dev/", {
        method: "GET",
        headers: { Accept: "application/json" }
      })
    );
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get("content-type")).toContain("application/json");

    const previewRes = await handleWorkerRequest(
      new Request("https://nordic-kyb-mcp.tonilindholm1.workers.dev/api/free-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rows: [
            { rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" },
            { rowId: "r2", name: "K-Market Kallio", city: "Helsinki" }
          ]
        })
      }),
      {},
      { fetchImpl: createMockPrhFetch() }
    );
    expect(previewRes.status).toBe(200);
    const previewJson = (await previewRes.json()) as {
      ok: boolean;
      summary: { previewOnly: boolean; totalChargedUsd: number; resolvedCount: number; needsReviewCount: number };
    };
    expect(previewJson.ok).toBe(true);
    expect(previewJson.summary.previewOnly).toBe(true);
    expect(previewJson.summary.totalChargedUsd).toBe(0);
    expect(previewJson.summary.resolvedCount).toBe(1);
    expect(previewJson.summary.needsReviewCount).toBe(1);
  });

  it("enforces 1-row cap, 0/1 match billing, and settlement-before-cache on x402 routes", async () => {
    const env = {
      X402_ENABLED: "true",
      X402_NETWORK: "base" as const,
      X402_RECIPIENT_ADDRESS: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d"
    };
    const okVerifier = async () => ({ valid: true });
    let settleCalls = 0;
    let shouldSettle = false;
    const toggleSettler = async () => {
      settleCalls++;
      if (!shouldSettle) return { settled: false, reason: "Facilitator timeout" };
      return { settled: true, txHash: "0xsettled_fi_123" };
    };
    const prhFetch = createMockPrhFetch();

    // 1. 2 rows in paid x402 call -> 400 INVALID_INPUT, 0 settlements
    const twoRowsRes = await handleWorkerRequest(
      new Request("https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/resolve_fi_company_batch", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
        body: JSON.stringify({
          clientId: "x402-client",
          rows: [
            { rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" },
            { rowId: "r2", name: "Reaktor Group Oy", city: "Helsinki" }
          ]
        })
      }),
      env,
      { fetchImpl: prhFetch, verifier: okVerifier, settler: toggleSettler }
    );
    expect(twoRowsRes.status).toBe(400);
    expect(settleCalls).toBe(0);

    // 2. 0 matches -> 200 OK, totalChargedUsd=0, 0 settlements
    const zeroMatchRes = await handleWorkerRequest(
      new Request("https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/resolve_fi_company_batch", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
        body: JSON.stringify({
          clientId: "x402-client",
          rows: [{ rowId: "r0", name: "Unknown Nonexistent Co", city: "Helsinki" }]
        })
      }),
      env,
      { fetchImpl: prhFetch, verifier: okVerifier, settler: toggleSettler }
    );
    expect(zeroMatchRes.status).toBe(200);
    const zeroJson = (await zeroMatchRes.json()) as { summary: { totalChargedUsd: number } };
    expect(zeroJson.summary.totalChargedUsd).toBe(0);
    expect(settleCalls).toBe(0);

    // 3. 1 match with failed settlement -> HTTP 402, NOT cached!
    const failOrderBody = JSON.stringify({
      clientId: "x402-client",
      idempotencyKey: "x402-retry-key-1",
      rows: [{ rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" }]
    });
    const failedRes = await handleWorkerRequest(
      new Request("https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/resolve_fi_company_batch", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
        body: failOrderBody
      }),
      env,
      { fetchImpl: prhFetch, verifier: okVerifier, settler: toggleSettler }
    );
    expect(failedRes.status).toBe(402);
    expect(settleCalls).toBe(1);

    // 4. Retry same idempotencyKey now with working settler -> settles once and returns 200 (0.05)
    shouldSettle = true;
    const paidRes = await handleWorkerRequest(
      new Request("https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/resolve_fi_company_batch", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
        body: failOrderBody
      }),
      env,
      { fetchImpl: prhFetch, verifier: okVerifier, settler: toggleSettler }
    );
    expect(paidRes.status).toBe(200);
    expect(settleCalls).toBe(2);
    const paidJson = (await paidRes.json()) as { fromCache?: boolean; summary: { totalChargedUsd: number } };
    expect(paidJson.fromCache).toBe(false);
    expect(paidJson.summary.totalChargedUsd).toBe(0.05);

    // 5. Replay same idempotencyKey after confirmed settlement -> fromCache=true, NO extra settlement!
    const replayRes = await handleWorkerRequest(
      new Request("https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/resolve_fi_company_batch", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
        body: failOrderBody
      }),
      env,
      { fetchImpl: prhFetch, verifier: okVerifier, settler: toggleSettler }
    );
    expect(replayRes.status).toBe(200);
    expect(settleCalls).toBe(2);
    const replayJson = (await replayRes.json()) as { fromCache?: boolean };
    expect(replayJson.fromCache).toBe(true);
  });

  it("quotes via quote_fi_company_batch -> 402 for exact quotedUsd on POST /jobs/:jobId/pay -> settles once -> replays with 0 settlements", async () => {
    const env = {
      X402_ENABLED: "true",
      X402_NETWORK: "base" as const,
      X402_RECIPIENT_ADDRESS: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d"
    };
    const twoCompanyFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("avoindata.prh.fi/opendata-ytj-api/v3/companies")) {
        const nameQuery = (new URL(url).searchParams.get("name") ?? "").toLowerCase();
        if (nameQuery.includes("reaktor")) {
          return new Response(
            JSON.stringify({
              totalResults: 1,
              companies: [
                {
                  businessId: { value: "0112038-9" },
                  names: [{ name: "Reaktor Group Oy", type: "1", version: 1 }],
                  status: "2",
                  tradeRegisterStatus: "1",
                  registeredEntries: [{ register: "1", type: "1" }],
                  addresses: [{ type: 1, postOffices: [{ city: "HELSINKI", languageCode: "1" }] }]
                }
              ]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (nameQuery.includes("supercell")) {
          return new Response(
            JSON.stringify({
              totalResults: 1,
              companies: [
                {
                  businessId: { value: "2336509-6" },
                  names: [{ name: "Supercell Oy", type: "1", version: 1 }],
                  status: "2",
                  tradeRegisterStatus: "1",
                  registeredEntries: [{ register: "1", type: "1" }],
                  addresses: [{ type: 1, postOffices: [{ city: "HELSINKI", languageCode: "1" }] }]
                }
              ]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
      }
      return new Response(JSON.stringify({ totalResults: 0, companies: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    };

    const okVerifier = async () => ({ valid: true });
    let settleCalls = 0;
    const okSettler = async () => {
      settleCalls++;
      return { settled: true, state: "settled" as const, txHash: "0xjob_pay_tx_01" };
    };

    // 1. Unknown jobId -> 404 JOB_NOT_FOUND
    const missingRes = await handleWorkerRequest(
      new Request("https://kyb.heimostudio.com/jobs/fibatch_missing9999/pay", {
        method: "POST"
      }),
      env
    );
    expect(missingRes.status).toBe(404);
    const missingJson = (await missingRes.json()) as { ok: boolean; error: { code: string } };
    expect(missingJson.ok).toBe(false);
    expect(missingJson.error.code).toBe("JOB_NOT_FOUND");

    // 2. Create immutable quote via quote_fi_company_batch ($0.10 for 2 resolved companies)
    const quoteRes = await handleWorkerRequest(
      new Request("https://kyb.heimostudio.com/tools/quote_fi_company_batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: "quote-pay-client",
          rows: [
            { rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" },
            { rowId: "r2", name: "Supercell Oy", city: "Helsinki" }
          ]
        })
      }),
      env,
      { fetchImpl: twoCompanyFetch }
    );
    expect(quoteRes.status).toBe(200);
    const quoteJson = (await quoteRes.json()) as {
      ok: boolean;
      jobId: string;
      quotedUsd: number;
      pay_url: string;
    };
    expect(quoteJson.ok).toBe(true);
    expect(quoteJson.jobId).toMatch(/^fibatch_/);
    expect(quoteJson.quotedUsd).toBe(0.1);
    expect(quoteJson.pay_url).toBe(`https://kyb.heimostudio.com/jobs/${quoteJson.jobId}/pay`);

    // 3. Unpaid POST /jobs/:jobId/pay -> 402 PAYMENT-REQUIRED for exact quotedUsd ($0.10 = 100000)
    const challengeRes = await handleWorkerRequest(
      new Request(quoteJson.pay_url, { method: "POST" }),
      env,
      { fetchImpl: twoCompanyFetch, verifier: okVerifier, settler: okSettler }
    );
    expect(challengeRes.status).toBe(402);
    const prHeader = challengeRes.headers.get("payment-required");
    expect(prHeader).toBeTruthy();
    const decodedChallenge = JSON.parse(Buffer.from(prHeader!, "base64").toString("utf8")) as {
      accepts: Array<{ amount: string }>;
      resource: { iconUrl?: string };
    };
    expect(decodedChallenge.accepts[0]?.amount).toBe("100000");
    expect(decodedChallenge.resource.iconUrl).toBe("https://heimostudio.com/icons/kyb.svg");
    expect(settleCalls).toBe(0);

    // 4. Paid POST /jobs/:jobId/pay -> settles once and returns 200 with PAYMENT-RESPONSE
    const paidRes = await handleWorkerRequest(
      new Request(quoteJson.pay_url, {
        method: "POST",
        headers: { "PAYMENT-SIGNATURE": "sig_job_pay_1" }
      }),
      env,
      { fetchImpl: twoCompanyFetch, verifier: okVerifier, settler: okSettler }
    );
    expect(paidRes.status).toBe(200);
    expect(settleCalls).toBe(1);
    expect(paidRes.headers.get("payment-response")).toBeTruthy();
    const paidJson = (await paidRes.json()) as {
      ok: boolean;
      jobId: string;
      chargedUsd: number;
      replayed: boolean;
      settlementRef: string | null;
    };
    expect(paidJson.ok).toBe(true);
    expect(paidJson.jobId).toBe(quoteJson.jobId);
    expect(paidJson.chargedUsd).toBe(0.1);
    expect(paidJson.replayed).toBe(false);
    expect(paidJson.settlementRef).toBe("0xjob_pay_tx_01");

    // 5. Repeat POST /jobs/:jobId/pay -> replays with 0 additional settlements!
    const replayPayRes = await handleWorkerRequest(
      new Request(quoteJson.pay_url, {
        method: "POST",
        headers: { "PAYMENT-SIGNATURE": "sig_job_pay_1" }
      }),
      env,
      { fetchImpl: twoCompanyFetch, verifier: okVerifier, settler: okSettler }
    );
    expect(replayPayRes.status).toBe(200);
    expect(settleCalls).toBe(1);
    expect(replayPayRes.headers.get("payment-response")).toBeTruthy();
    const replayPayJson = (await replayPayRes.json()) as {
      ok: boolean;
      replayed: boolean;
      billable: boolean;
    };
    expect(replayPayJson.ok).toBe(true);
    expect(replayPayJson.replayed).toBe(true);
    expect(replayPayJson.billable).toBe(false);
  });
});
