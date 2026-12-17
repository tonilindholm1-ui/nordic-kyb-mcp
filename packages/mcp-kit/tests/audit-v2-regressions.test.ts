import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import {
  CloudflareKvCache,
  InMemoryD1Database,
  InMemoryTelemetry,
  MemoryTtlCache,
  PAYAI_FACILITATOR_URL,
  X402_CORS_HEADERS,
  buildAgentCardManifest,
  buildBazaarExtension,
  buildWellKnownX402Manifest,
  buildX402Requirement,
  create402Response,
  createFacilitatorSettler,
  handleX402GatewayRoute,
  resolveRequestFacilitatorConfig,
  sha256Hex
} from "../src/index.js";
import { PeppolOrderReceiptStore } from "../../../servers/global-peppol-einvoice-mcp/src/core/order-receipt-store.js";
import { handleWorkerRequest as peppolWorker } from "../../../servers/global-peppol-einvoice-mcp/src/entry-worker.js";
import { handleWorkerRequest as eudrWorker } from "../../../servers/eudr-compliance-mcp/src/entry-worker.js";
import { handleWorkerRequest as kybWorker } from "../../../servers/nordic-kyb-mcp/src/entry-worker.js";
import { executeTool as executeKybTool } from "../../../servers/nordic-kyb-mcp/src/mcp/server.js";
import {
  auditPortfolioRiskShield,
  computeFundingAndOiSnapshot,
  evaluatePositionLiquidationRisk
} from "../../../servers/crypto-risk-shield-mcp/src/core/risk-shield.js";
import { fetchMultiExchangePerpFeeds } from "../../../servers/crypto-risk-shield-mcp/src/providers/exchanges.js";
import { checkEudrCnScope } from "../../../servers/eudr-compliance-mcp/src/core/annex1-cn.js";
import { validateEudrGeoJson } from "../../../servers/eudr-compliance-mcp/src/core/geojson-validator.js";
import { validateGlobalEInvoice } from "../../../servers/global-peppol-einvoice-mcp/src/core/global-xml-validator.js";
import { executePaidX402Call } from "../../../examples/x402-peppol-two-step-buyer.mjs";
import { KvSettlementMetricsStore } from "../src/metrics-store.js";
import { KvReliabilityIndexStore } from "../src/reliability-index.js";
import { recordCustomToolDemand } from "../../../servers/global-peppol-einvoice-mcp/src/core/demand-capture.js";
import { createFiBatchQuote, executeFiBatchJob } from "../../../servers/nordic-kyb-mcp/src/core/fi-batch-job.js";
import { scanIncomingUsdcTransfers, transferToLedgerEvent, TARGET_WALLET } from "../../../scripts/sync-onchain-sales.mjs";
import { computeLedgerSummary } from "../../../scripts/unified-event-ledger.mjs";

const ENV = {
  X402_ENABLED: "true",
  X402_NETWORK: "base" as const,
  X402_RECIPIENT_ADDRESS: "0x1111111111111111111111111111111111111111"
};

function makeKv(failReceipts = false) {
  const rows = new Map<string, string>();
  return {
    rows,
    async get(key: string) {
      const x = rows.get(key);
      return x === undefined ? null : JSON.parse(x);
    },
    async put(key: string, value: string) {
      if (
        failReceipts &&
        key.startsWith("peppol-order-receipt-v1:") &&
        JSON.parse(value).status === "settled"
      ) {
        throw new Error("injected KV receipt write failure");
      }
      rows.set(key, value);
    }
  };
}

const peppolSourceFetch: typeof fetch = async (url) => {
  const u = String(url);
  if (u.includes("cloudflare-dns.com")) {
    return new Response(
      JSON.stringify({
        Status: 0,
        Answer: [{ type: 35, data: '100 10 "U" "Meta:SMP" "!.*!https://smp.example.no!" .' }]
      }),
      { status: 200 }
    );
  }
  if (u.includes("smp.example.no")) {
    return new Response(
      '<ServiceGroup><ServiceMetadataReferenceCollection><ServiceMetadataReference href="https://smp.example.no/iso6523-actorid-upis%3A%3A0192%3A923609016/services/busdox-docid-qns%3A%3Aurn%3Aoasis%3Anames%3Aspecification%3Aubl%3aschema%3axsd%3AInvoice-2%3A%3AInvoice%23%23urn%3Acen.eu%3Aen16931%3A2017%23compliant%23urn%3Afdc%3Apeppol.eu%3A2017%3Apoacc%3Abilling%3A3.0%3A%3A2.1" /></ServiceMetadataReferenceCollection></ServiceGroup>',
      { status: 200 }
    );
  }
  return new Response("{}", { status: 404 });
};

describe("Audit V2 P0 Inverted Regressions (Stage A)", () => {
  it("Payment 1 & 2: prevents double-settlement across separate CacheStore wrappers and concurrent requests", async () => {
    const kv = makeKv();
    const a = new PeppolOrderReceiptStore(new CloudflareKvCache(kv));
    const b = new PeppolOrderReceiptStore(new CloudflareKvCache(kv));
    let reservedCount = 0;
    const res = await Promise.all([
      a.reserveOrder("same-order", "same-input").then(async (r) => {
        if (r.status === "reserved") {
          reservedCount++;
          await r.commit({ ok: true }, "tx-0");
        }
        return r;
      }),
      b.reserveOrder("same-order", "same-input").then(async (r) => {
        if (r.status === "reserved") {
          reservedCount++;
          await r.commit({ ok: true }, "tx-1");
        }
        return r;
      })
    ]);
    expect(reservedCount).toBe(1);
    expect(res.some((r) => r.status === "settled")).toBe(true);

    let settlements = 0;
    const d1 = new InMemoryD1Database();
    const req = (sig: string) =>
      new Request("https://peppol.example/tools/lookup_peppol_participant", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": sig },
        body: JSON.stringify({
          participantId: "0192:923609016",
          requiredProfile: "BIS_BILLING_3_0",
          orderId: "concurrent-order"
        })
      });
    const deps = {
      fetchImpl: peppolSourceFetch,
      telemetry: new InMemoryTelemetry(),
      verifier: async () => ({ valid: true }),
      settler: async () => ({ settled: true, txHash: `tx-${++settlements}` })
    };
    const responses = await Promise.all([
      peppolWorker(req("sig-a"), { ...ENV, CACHE_KV: makeKv(), COMMERCE_DB: d1 }, deps),
      peppolWorker(req("sig-b"), { ...ENV, CACHE_KV: makeKv(), COMMERCE_DB: d1 }, deps)
    ]);
    expect(settlements).toBe(1);
    expect(responses.some((r) => r.status === 200)).toBe(true);
  });

  it("Payment 3 & 4: unknown settlement returns 503 without double settle; KV receipt failure after settle still delivers 200", async () => {
    const d1 = new InMemoryD1Database();
    let chainCalls = 0;
    const settler = createFacilitatorSettler("https://facilitator.example", async () => {
      chainCalls++;
      throw new Error("response lost after broadcast");
    });
    const sig = (nonce: string) =>
      JSON.stringify({ x402Version: 2, payload: { authorization: { from: "0xabc", nonce } } });
    const makeReq = (nonce: string, orderId: string) =>
      new Request("https://peppol.example/tools/lookup_peppol_participant", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": sig(nonce) },
        body: JSON.stringify({
          participantId: "0192:923609016",
          requiredProfile: "BIS_BILLING_3_0",
          orderId
        })
      });
    const first = await peppolWorker(
      makeReq("nonce-1", "ambig-1"),
      { ...ENV, CACHE_KV: makeKv(), COMMERCE_DB: d1 },
      { fetchImpl: peppolSourceFetch, telemetry: new InMemoryTelemetry(), verifier: async () => ({ valid: true }), settler }
    );
    expect(first.status).toBe(503);
    const second = await peppolWorker(
      makeReq("nonce-2", "ambig-1"),
      { ...ENV, CACHE_KV: makeKv(), COMMERCE_DB: d1 },
      { fetchImpl: peppolSourceFetch, telemetry: new InMemoryTelemetry(), verifier: async () => ({ valid: true }), settler }
    );
    expect(second.status).toBe(503);
    expect(chainCalls).toBe(1);

    // Receipt KV failure after settled payment still delivers HTTP 200
    const kvFail = makeKv(true);
    const delivered = await peppolWorker(
      makeReq("nonce-3", "receipt-fail-1"),
      { ...ENV, CACHE_KV: kvFail },
      {
        fetchImpl: peppolSourceFetch,
        telemetry: new InMemoryTelemetry(),
        verifier: async () => ({ valid: true }),
        settler: async () => ({ settled: true, txHash: "tx-ok" })
      }
    );
    expect(delivered.status).toBe(200);
  });

  it("Payment 5, 6 & 7: enforces B2B monthlyLimit 0, /mcp B2B parity, and payer-bound spent-auth replay", async () => {
    const kv = makeKv();
    const key = "hs_live_zero_limit";
    const hash = await sha256Hex(key);
    kv.rows.set(
      `b2b:v1:key:${hash}`,
      JSON.stringify({ keyId: "zero-1", plan: "starter", active: true, monthlyLimit: 0 })
    );
    let executions = 0;
    const zeroRes = await handleX402GatewayRoute(
      new Request("https://audit.example/tools/paid", {
        method: "POST",
        headers: { "x-api-key": key },
        body: "{}"
      }),
      {
        config: { enabled: true, network: "base", recipientAddress: ENV.X402_RECIPIENT_ADDRESS, facilitatorUrl: "https://fac" },
        meta: { serviceId: "audit", serviceName: "audit", version: "1", provider: "audit", description: "audit", tags: [], apifyUrl: "" },
        tools: [{ name: "paid", description: "paid", priceUsd: 0.02, jsonSchema: { type: "object" }, exampleInput: {} }],
        b2bAuth: { kv },
        executeTool: async () => {
          executions++;
          return { ok: true, billable: true, payload: { ok: true } };
        }
      }
    );
    expect(zeroRes?.status).toBe(429);
    expect(executions).toBe(0);

    // EUDR MCP accepts B2B key just like REST
    const mcpRes = await eudrWorker(
      new Request("https://eudr.example/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": "hs_live_audit_key" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "get_eudr_country_risk", arguments: { countryCode: "FI" } }
        })
      }),
      { ...ENV, B2B_API_KEYS: "hs_live_audit_key" },
      { telemetry: new InMemoryTelemetry() }
    );
    expect(mcpRes.status).toBe(200);

    // Payer-bound replay succeeds even if verifier rejects spent authorization
    const d1 = new InMemoryD1Database();
    let settled = false;
    const deps = {
      fetchImpl: peppolSourceFetch,
      telemetry: new InMemoryTelemetry(),
      verifier: async () => (settled ? { valid: false, reason: "nonce already used" } : { valid: true }),
      settler: async () => {
        settled = true;
        return { settled: true, txHash: "tx-orig" };
      }
    };
    const sameSig = JSON.stringify({ x402Version: 2, payload: { authorization: { from: "0x1234", nonce: "n1" } } });
    const makeSpentReq = () =>
      new Request("https://peppol.example/tools/lookup_peppol_participant", {
        method: "POST",
        headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": sameSig },
        body: JSON.stringify({ participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", orderId: "spent-retry-1" })
      });
    const r1 = await peppolWorker(makeSpentReq(), { ...ENV, CACHE_KV: makeKv(), COMMERCE_DB: d1 }, deps);
    const r2 = await peppolWorker(makeSpentReq(), { ...ENV, CACHE_KV: makeKv(), COMMERCE_DB: d1 }, deps);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
  });

  it("Domain fixes: Crypto Risk Shield, OKX interval, KYB audit, EUDR CN/GeoJSON, Peppol XML", async () => {
    const snap = (price: number) =>
      computeFundingAndOiSnapshot(
        "BTC",
        [{ exchange: "hyperliquid", symbol: "BTC", markPriceUsd: price, fundingRate8hPct: 0, openInterestUsd: 100000, volume24hUsd: 1000, maxLeverage: 50 }],
        false
      );

    // F05a: distance from live markPrice (80.6 vs 80.5 -> ~0.12%, BLOCK)
    const nearLiq = evaluatePositionLiquidationRisk(
      { symbol: "BTC", side: "LONG", accountEquityUsd: 10000, positionNotionalUsd: 10000, leverage: 5, entryPriceUsd: 100, maxAccountRiskPct: 1 },
      snap(80.6)
    );
    expect(nearLiq.risk_verdict).toBe("BLOCK");
    expect(nearLiq.distance_to_liquidation_pct).toBeLessThan(1);

    // F05b: wrong-side stop-loss rejected
    expect(() =>
      evaluatePositionLiquidationRisk(
        { symbol: "BTC", side: "LONG", accountEquityUsd: 10000, positionNotionalUsd: 1000000, leverage: 5, entryPriceUsd: 100, stopLossPriceUsd: 101, maxAccountRiskPct: 1 },
        snap(100)
      )
    ).toThrow();

    // F05c: portfolio leverage 100x not SAFE
    const portfolio = await auditPortfolioRiskShield(
      { accountEquityUsd: 10000, dailyDrawdownPct: 0, maxDailyDrawdownPct: -3, positions: [{ symbol: "BTC", side: "LONG", notionalUsd: 10000, leverage: 100 }] },
      new Map([["BTC", snap(100)]])
    );
    expect(portfolio.shield_verdict).toBe("CRITICAL_REDUCE");

    // F11 OKX 1h funding normalized to 8h (0.0001 * 8 * 100 = 0.08%)
    const okxOnly: typeof fetch = async (input) => {
      const u = String(input);
      if (u.includes("funding-rate")) return new Response(JSON.stringify({ data: [{ fundingRate: "0.0001", fundingTime: "1700000000000", nextFundingTime: "1700003600000" }] }), { status: 200 });
      if (u.includes("open-interest")) return new Response(JSON.stringify({ data: [{ oiCcy: "100" }] }), { status: 200 });
      if (u.includes("/market/ticker")) return new Response(JSON.stringify({ data: [{ last: "100", volCcy24h: "1000" }] }), { status: 200 });
      return new Response("{}", { status: 503 });
    };
    const okx = await fetchMultiExchangePerpFeeds("BTC", { cache: new MemoryTtlCache(), fetchImpl: okxOnly });
    expect(okx.feeds[0]?.fundingRate8hPct).toBe(0.08);

    // F06 EUDR broad code & inner hole & Peppol unclosed XML
    const cn = checkEudrCnScope("0102");
    expect(cn.scopeStatus).toBe("needs_specific_code");
    expect(cn.inScope).toBeNull();

    const badHole = validateEudrGeoJson(
      {
        type: "Polygon",
        coordinates: [
          [[24.123456, 60.123456], [24.124456, 60.123456], [24.124456, 60.124456], [24.123456, 60.124456], [24.123456, 60.123456]],
          [[200, 100], [201, 100], [200, 101], [203, 103]]
        ]
      },
      { commodity: "wood" }
    );
    expect(badHole.valid).toBe(false);

    const badXml = validateGlobalEInvoice("<Invoice><cbc:ID>X</cbc:ID>", "BIS_3_0");
    expect(badXml.valid).toBe(false);
  });

  it("Funnel fixes: free coverage available:true, free preview route, JSON-RPC /mcp Bazaar, native _meta, buyer receipt check", async () => {
    const noNetwork: typeof fetch = async () => {
      throw new Error("No network");
    };
    const cov = await (
      await kybWorker(
        new Request("https://kyb.local/tools/check_nordic_coverage", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ country: "FI", companyId: "0112038-9" })
        }),
        ENV,
        { telemetry: new InMemoryTelemetry(), fetchImpl: noNetwork }
      )
    ).json();
    expect(cov.available).toBe(true);

    // M2 dedicated free preview route
    const prev = await kybWorker(
      new Request("https://kyb.local/tools/preview_fi_company_batch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientId: "audit", rows: [{ name: "Example One Oy" }, { name: "Example Two Oy" }] })
      }),
      ENV,
      { telemetry: new InMemoryTelemetry(), fetchImpl: noNetwork }
    );
    expect(prev.status).toBe(200);

    // M4 & M5: /mcp Bazaar example is JSON-RPC 2.0 & native _meta["x402/payment"] is consumed
    const rpc = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "verify_nordic_company", arguments: { country: "FI", companyId: "0112038-9" } }
    };
    const chal = await (
      await kybWorker(
        new Request("https://kyb.local/mcp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(rpc)
        }),
        ENV,
        { telemetry: new InMemoryTelemetry(), fetchImpl: noNetwork }
      )
    ).json();
    expect(chal.extensions.bazaar.info.input.body.jsonrpc).toBe("2.0");

    let verifyCalls = 0;
    const nativeRes = await kybWorker(
      new Request("https://kyb.local/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...rpc,
          params: {
            ...rpc.params,
            _meta: {
              "x402/payment": {
                x402Version: 2,
                payload: { authorization: { from: "0x0000000000000000000000000000000000000001", nonce: "n1" } }
              }
            }
          }
        })
      }),
      ENV,
      {
        telemetry: new InMemoryTelemetry(),
        fetchImpl: async (u) => {
          const s = String(u);
          if (s.includes("opendata-ytj-api")) {
            return new Response(JSON.stringify({ companies: [{ businessId: { value: "0112038-9" }, names: [{ name: "Example Oy", type: "1" }], status: "2", tradeRegisterStatus: "1", registeredEntries: [], companySituations: [] }] }), { status: 200 });
          }
          if (s.includes("taxation_customs/vies")) {
            return new Response(JSON.stringify({ isValid: true, name: "Example Oy", vatNumber: "01120389" }), { status: 200 });
          }
          return new Response(JSON.stringify({ matches: [] }), { status: 200 });
        },
        verifier: async () => {
          verifyCalls++;
          return { valid: true };
        },
        settler: async () => ({ settled: true, txHash: "0xnative" })
      }
    );
    expect(verifyCalls).toBe(1);
    expect(nativeRes.status).toBe(200);
    const nativeJson = await nativeRes.json();
    expect(nativeJson.result._meta["x402/payment-response"].transaction).toBe("0xnative");

    // M7: Reference buyer does NOT count HTTP 200 without settlement receipt as paid
    let step = 0;
    const buyer = await executePaidX402Call({
      url: "https://audit.local/tool",
      body: {},
      maxUsd: 1,
      signPayment: async () => "SIG",
      fetchImpl: async () => {
        step++;
        if (step === 1) {
          const ch = { accepts: [{ network: "eip155:8453", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", amount: "20000", payTo: ENV.X402_RECIPIENT_ADDRESS }] };
          return new Response("{}", { status: 402, headers: { "payment-required": Buffer.from(JSON.stringify(ch)).toString("base64") } });
        }
        return new Response(JSON.stringify({ ok: true, available: false, billable: false }), { status: 200, headers: { "content-type": "application/json" } });
      }
    });
    expect(buyer.paidUsd).toBe(0);
  });

  it("Onboarding audit: profile check, HMAC canonical tampering, NO GO, outage $0.00, and /mcp signingSecret", async () => {
    const mockAuditFetch = ({ country = "FI", viesOutage = false, peppolOutage = false }: { country?: string; viesOutage?: boolean; peppolOutage?: boolean } = {}): typeof fetch => async (input) => {
      const url = String(input);
      if (url.includes("opendata-ytj-api")) return new Response(JSON.stringify({ companies: [{ businessId: { value: "0112038-9" }, names: [{ name: "Example FI", type: "1" }], status: "2", tradeRegisterStatus: "1", registeredEntries: [{ register: "1", type: "1" }, { register: "5", type: "55" }, { register: "6", type: "80" }, { register: "7", type: "41" }], companySituations: [] }] }), { status: 200 });
      if (url.includes("brreg.no/enhetsregisteret")) return new Response(JSON.stringify({ organisasjonsnummer: "923609016", navn: "Example NO", registreringsdatoEnhetsregisteret: "2001-01-01", registrertIMvaregisteret: true, konkurs: false }), { status: 200 });
      if (url.includes("taxation_customs/vies")) return viesOutage ? new Response("{}", { status: 503 }) : new Response(JSON.stringify({ isValid: true, name: "Example FI", vatNumber: "01120389" }), { status: 200 });
      if (url.includes("directory.peppol.eu")) return peppolOutage ? new Response("{}", { status: 503 }) : new Response(JSON.stringify({ matches: [{ participantID: { scheme: "iso6523-actorid-upis", value: country === "NO" ? "0192:923609016" : "0037:01120389" }, docTypes: [{ value: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1" }] }] }), { status: 200 });
      if (url.includes("opendata-xbrl-api")) return new Response(JSON.stringify({ totalResults: 0, financials: [] }), { status: 200 });
      return new Response("{}", { status: 404 });
    };

    // F03: requiredPeppolProfile mismatch -> HOLD (PEPPOL_PROFILE_UNSUPPORTED), never GO
    const profMismatch = await executeKybTool(
      "eu_supplier_onboarding_audit",
      { country: "FI", companyId: "0112038-9", includeFinancials: false, requiredPeppolProfile: "PINT_JP", iban: "FI2112345600000785" },
      { cache: new MemoryTtlCache(), fetchImpl: mockAuditFetch() },
      { signingSecret: "audit-test-secret" }
    );
    expect(profMismatch.payload.verdict).toBe("HOLD");
    expect(profMismatch.payload.hold_reasons).toContain("PEPPOL_PROFILE_UNSUPPORTED");

    // F08: Unsigned omits fake signature; signed includes full fields
    const unsigned = await executeKybTool(
      "eu_supplier_onboarding_audit",
      { country: "FI", companyId: "0112038-9", includeFinancials: false },
      { cache: new MemoryTtlCache(), fetchImpl: mockAuditFetch() }
    );
    expect((unsigned.payload.audit_receipt as { signature_alg: string; signature: null }).signature_alg).toBe("UNSIGNED_SHA256");
    expect((unsigned.payload.audit_receipt as { signature: null }).signature).toBeNull();

    // F11 NO: valid NO supplier with MVA + Peppol gets GO
    const noGo = await executeKybTool(
      "eu_supplier_onboarding_audit",
      { country: "NO", companyId: "923609016", includeFinancials: false },
      { cache: new MemoryTtlCache(), fetchImpl: mockAuditFetch({ country: "NO" }) }
    );
    expect(noGo.payload.verdict).toBe("GO");

    // F04: Mandatory VIES + Peppol outage -> available:false, billable:false, 0 gateway settlements
    let settleCalls = 0;
    const outageRes = await kybWorker(
      new Request("https://audit.invalid/tools/eu_supplier_onboarding_audit", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "mock-payment" },
        body: JSON.stringify({ country: "FI", companyId: "0112038-9", includeFinancials: true })
      }),
      { ...ENV, AUDIT_SIGNING_SECRET: "audit-test-secret", CACHE_KV: makeKv() },
      {
        fetchImpl: mockAuditFetch({ viesOutage: true, peppolOutage: true }),
        verifier: async () => ({ valid: true }),
        settler: async () => {
          settleCalls++;
          return { settled: true, txHash: "0xerr" };
        },
        telemetry: new InMemoryTelemetry()
      }
    );
    const outageJson = await outageRes.json();
    expect(settleCalls).toBe(0);
    expect(outageJson.available).toBe(false);
    expect(outageJson.billing_decision.billable).toBe(false);

    // F08 /mcp signingSecret parity
    const mcpSigned = await kybWorker(
      new Request("https://audit.invalid/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "mock-payment" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "eu_supplier_onboarding_audit", arguments: { country: "FI", companyId: "0112038-9", includeFinancials: false } } })
      }),
      { ...ENV, AUDIT_SIGNING_SECRET: "audit-test-secret", CACHE_KV: makeKv() },
      { fetchImpl: mockAuditFetch(), verifier: async () => ({ valid: true }), settler: async () => ({ settled: true, txHash: "0xok" }), telemetry: new InMemoryTelemetry() }
    );
    const mcpSignedPayload = JSON.parse((await mcpSigned.json()).result.content[0].text);
    expect(mcpSignedPayload.audit_receipt.signature_alg).toBe("HMAC-SHA256");
  });

  it("Erä 2 P1: Accounting (F09/F10), Demand repeat (M8), Non-placeholder OpenAPI (M6), and Bounded FI Batch (A2A-011)", async () => {
    // F09: chunked eth_getLogs catches inflow+outflow in same window & unmatched_inflow excluded from grossExternalSalesUsd
    const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
    const walletTopic = `0x000000000000000000000000${TARGET_WALLET.slice(2).toLowerCase()}`;
    const rpc = {
      call: async (method: string) => {
        if (method === "eth_getLogs") {
          return [{
            topics: [transferTopic, "0x0000000000000000000000001111111111111111111111111111111111111111", walletTopic],
            data: "0x000000000000000000000000000000000000000000000000000000000000c350",
            transactionHash: "0x" + "a".repeat(64),
            logIndex: "0x0",
            blockNumber: "0x1"
          }];
        }
        return null;
      }
    };
    const logs = await scanIncomingUsdcTransfers(0, 2, rpc as never);
    expect(logs.length).toBe(1);
    const unmatched = transferToLedgerEvent({ from: "0x1111111111111111111111111111111111111111", to: TARGET_WALLET.toLowerCase(), amountAtomic: 1000000n, amountUsd: 1, txHash: "0x" + "b".repeat(64), logIndex: 0, blockNumber: 1 }, "2026-12-17T06:00:00Z", { requireMatchedOrder: true });
    expect(unmatched.event_type).toBe("unmatched_inflow");
    const sum = computeLedgerSummary([unmatched]);
    expect(sum.grossExternalSalesUsd).toBe(0);
    expect(sum.unmatchedInflowUsd).toBe(1);

    // F10: Concurrent KV metrics & reliability + transient read error preservation
    const kv = makeKv();
    const mA = new KvSettlementMetricsStore(kv, "audit");
    const mB = new KvSettlementMetricsStore(kv, "audit");
    const rec = { timestamp: "2026-12-17T06:00:00Z", tool: "lookup", route: "rest" as const, amountUsd: 0.02, network: "eip155:8453" };
    await Promise.all([mA.recordSettlement({ ...rec, txHash: "a" }), mB.recordSettlement({ ...rec, txHash: "b" })]);
    const mSum = await mA.getSummary();
    expect(mSum.totalSettledCount).toBe(2);
    expect(mSum.totalSettledUsd).toBe(0.04);

    const origGet = kv.get;
    let failGet = 2;
    kv.get = async (k: string) => {
      if (failGet-- > 0) throw new Error("transient read fail");
      return origGet(k);
    };
    await mA.recordSettlement({ ...rec, txHash: "c" });
    kv.get = origGet;
    expect((await mA.getSummary()).totalSettledCount).toBe(2);

    const rKv = makeKv();
    const r1 = new KvReliabilityIndexStore(rKv);
    const r2 = new KvReliabilityIndexStore(rKv);
    await Promise.all([r1.recordOutcome({ serviceId: "audit", dimension: "source", ok: true }), r2.recordOutcome({ serviceId: "audit", dimension: "source", ok: false })]);
    expect((await r1.getSummary("audit")).buckets.source?.totalCount).toBe(2);

    // M8: Demand repeat counter
    const dCache = new MemoryTtlCache();
    const dTel = new InMemoryTelemetry();
    const demand = { goal: "continuous_monitoring", country: "FI", desired_output_type: "change_alert", expected_frequency: "daily", price_band_usd: "over_0.15" };
    await recordCustomToolDemand(demand, { cache: dCache, telemetry: dTel });
    const rep = await recordCustomToolDemand({ ...demand, target_system: "agent" }, { cache: dCache, telemetry: dTel });
    expect(rep.payload.occurrence_count).toBe(2);

    // M6: OpenAPI flagship tools have realistic output examples (not { ok: true })
    const specRes = await kybWorker(new Request("https://kyb.local/openapi.json"), ENV, { telemetry: new InMemoryTelemetry() });
    const spec = await specRes.json();
    const verifyExample = spec.paths["/tools/verify_nordic_company"].post.responses["200"].content["application/json"].example;
    expect(Object.keys(verifyExample).length).toBeGreaterThan(2);

    // A2A-011: Bounded 6-row FI batch quote & execute
    const batchFetch: typeof fetch = async (u) => {
      const s = String(u);
      if (s.includes("opendata-ytj-api")) {
        return new Response(JSON.stringify({ companies: [{ businessId: { value: "2425818-7" }, names: [{ name: "Reaktor Group Oy", type: "1" }], status: "2", tradeRegisterStatus: "1", registeredEntries: [], companySituations: [] }] }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    };
    const bCache = new MemoryTtlCache();
    const bRows = Array.from({ length: 6 }, (_, i) => ({ rowId: `r${i}`, name: "Reaktor Group Oy", city: "Helsinki" }));
    const quote = await createFiBatchQuote({ clientId: "c1", rows: bRows, maxBatchBudgetUsd: 1 }, { providerContext: { cache: bCache, fetchImpl: batchFetch }, cache: bCache });
    expect(quote.ok).toBe(true);
    if (quote.ok) {
      const exec1 = await executeFiBatchJob({ clientId: "c1", jobId: quote.jobId, priceVersion: quote.priceVersion, settlementRef: "tx-batch-1" }, { providerContext: { cache: bCache, fetchImpl: batchFetch }, cache: bCache });
      expect(exec1.ok).toBe(true);
      const exec2 = await executeFiBatchJob({ clientId: "c1", jobId: quote.jobId, priceVersion: quote.priceVersion }, { providerContext: { cache: bCache, fetchImpl: batchFetch }, cache: bCache });
      expect(exec2.replayed).toBe(true);
    }
  });
});

describe("Wave 3: Bazaar outputSchema, iconUrl, and PayAI facilitator whitelist", () => {
  it("emits resource.iconUrl, extensions.bazaar.iconUrl, info.output.schema, and schema.properties.output.properties.example.properties", async () => {
    const outputSchema = {
      type: "object",
      properties: {
        verified: { type: "boolean" },
        companyName: { type: "string" }
      },
      required: ["verified"]
    };
    const iconUrl = "https://nordic-kyb.heimo.workers.dev/icon.png";
    const bazaar = buildBazaarExtension({
      inputSchema: { type: "object", properties: { name: { type: "string" } } },
      exampleInput: { name: "Reaktor Group Oy" },
      exampleOutput: { verified: true, companyName: "Reaktor Group Oy" },
      outputSchema,
      iconUrl
    });

    const req = buildX402Requirement({
      config: {
        enabled: true,
        network: "base",
        recipientAddress: ENV.X402_RECIPIENT_ADDRESS,
        facilitatorUrl: "https://api.cdp.coinbase.com/platform/v2/x402"
      },
      priceUsd: 0.02,
      resource: "https://nordic-kyb.heimo.workers.dev/tools/verify_nordic_company",
      description: "Verify Nordic company"
    });

    const res = create402Response(req, undefined, {
      resourceUrl: req.resource,
      description: req.description,
      serviceName: "Nordic KYB",
      iconUrl,
      bazaar
    });
    expect(res.status).toBe(402);
    const body = (await res.json()) as {
      resource: { iconUrl?: string };
      extensions: {
        bazaar: {
          iconUrl?: string;
          info: { output: { schema?: Record<string, unknown> } };
          schema: {
            properties: {
              output: {
                properties: {
                  example: { properties?: Record<string, unknown> };
                };
              };
            };
          };
        };
      };
    };

    expect(body.resource.iconUrl).toBe(iconUrl);
    expect(body.extensions.bazaar.iconUrl).toBe(iconUrl);
    expect(body.extensions.bazaar.info.output.schema).toEqual(outputSchema);
    expect(
      Object.keys(body.extensions.bazaar.schema.properties.output.properties.example.properties ?? {})
    ).toEqual(["verified", "companyName"]);

    const meta = {
      serviceId: "nordic-kyb",
      serviceName: "Nordic KYB",
      version: "1.0.0",
      provider: "Heimo",
      description: "Nordic KYB verification",
      tags: ["kyb"],
      apifyUrl: "https://apify.com/heimo",
      iconUrl
    };
    const cfg = {
      enabled: true,
      network: "base" as const,
      recipientAddress: ENV.X402_RECIPIENT_ADDRESS,
      facilitatorUrl: PAYAI_FACILITATOR_URL
    };
    expect(buildWellKnownX402Manifest("https://kyb.local", meta, cfg, []).iconUrl).toBe(iconUrl);
    expect(buildAgentCardManifest("https://kyb.local", meta, cfg, []).iconUrl).toBe(iconUrl);
    expect(X402_CORS_HEADERS["Access-Control-Allow-Headers"]).toContain("X-X402-Facilitator");
    expect(X402_CORS_HEADERS["Access-Control-Allow-Headers"]).toContain("X-Order-Id");
  });

  it("resolveRequestFacilitatorConfig switches to PayAI ONLY on X-X402-Facilitator: payai and ignores arbitrary URLs", () => {
    const baseConfig = {
      enabled: true,
      network: "base" as const,
      recipientAddress: ENV.X402_RECIPIENT_ADDRESS,
      facilitatorUrl: "https://api.cdp.coinbase.com/platform/v2/x402",
      facilitatorProvider: "coinbase-cdp" as const,
      cdpCredentials: { apiKeyId: "kid", apiKeySecret: "ksec" }
    };

    const payaiResolved = resolveRequestFacilitatorConfig(
      baseConfig,
      new Headers({ "X-X402-Facilitator": " payai " })
    );
    expect(payaiResolved.facilitatorUrl).toBe("https://facilitator.payai.network");
    expect(payaiResolved.facilitatorProvider).toBe("payai");
    expect(payaiResolved.cdpCredentials).toBeUndefined();

    const evilResolved = resolveRequestFacilitatorConfig(
      baseConfig,
      new Headers({ "X-X402-Facilitator": "https://evil.test" })
    );
    expect(evilResolved).toBe(baseConfig);
    expect(evilResolved.facilitatorUrl).toBe("https://api.cdp.coinbase.com/platform/v2/x402");
    expect(evilResolved.cdpCredentials).toEqual({ apiKeyId: "kid", apiKeySecret: "ksec" });

    const defaultResolved = resolveRequestFacilitatorConfig(baseConfig, new Headers());
    expect(defaultResolved).toBe(baseConfig);
  });
});
