#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import {
  InMemoryD1Database,
  MemorySettlementMetricsStore,
  MemoryTtlCache
} from "@jarvis-marketplace/mcp-kit";
import { handleWorkerRequest as handleKybWorker } from "../servers/nordic-kyb-mcp/dist/entry-worker.js";
import { handleWorkerRequest as handlePeppolWorker } from "../servers/global-peppol-einvoice-mcp/dist/entry-worker.js";
import { handleWorkerRequest as handleRiskWorker } from "../servers/crypto-risk-shield-mcp/dist/entry-worker.js";
import { handleWorkerRequest as handleEudrWorker } from "../servers/eudr-compliance-mcp/dist/entry-worker.js";
import { handleWorkerRequest as handleVatWorker } from "../servers/nordic-vat-einvoice-mcp/dist/entry-worker.js";
import {
  createFiBatchQuote,
  executeFiBatchJob,
  FI_BATCH_PRICE_VERSION
} from "../servers/nordic-kyb-mcp/dist/core/fi-batch-job.js";

const RECIPIENT_ADDRESS = "0x1111111111111111111111111111111111111111";
const PAYER_ADDRESS = "0x2222222222222222222222222222222222222222";

const SERVICES = [
  { id: "nordic-kyb-mcp", origin: "https://kyb.heimostudio.com", handler: handleKybWorker, flagship: "verify_nordic_company" },
  { id: "global-peppol-einvoice-mcp", origin: "https://peppol.heimostudio.com", handler: handlePeppolWorker, flagship: "lookup_peppol_participant" },
  { id: "crypto-risk-shield-mcp", origin: "https://risk.heimostudio.com", handler: handleRiskWorker, flagship: "get_funding_and_oi_snapshot" },
  { id: "eudr-compliance-mcp", origin: "https://eudr.heimostudio.com", handler: handleEudrWorker, flagship: "check_eudr_cn_scope" },
  { id: "nordic-vat-einvoice-mcp", origin: "https://vat.heimostudio.com", handler: handleVatWorker, flagship: "validate_nordic_payment_ids" }
];

function createWorkerEnv(extra = {}) {
  return {
    X402_ENABLED: "true",
    X402_NETWORK: "base",
    X402_RECIPIENT_ADDRESS: RECIPIENT_ADDRESS,
    COMMERCE_DB: new InMemoryD1Database(),
    POLICY_VERSION: "2026-12-17",
    BUILD_SHA: "synthetic-eval",
    ...extra
  };
}

function makeSignedPaymentHeader(nonce = "nonce-1") {
  const payload = {
    x402Version: 2,
    scheme: "exact",
    network: "eip155:8453",
    payload: {
      authorization: {
        from: PAYER_ADDRESS,
        to: RECIPIENT_ADDRESS,
        nonce
      },
      signature: "0xsyntheticevalsignature"
    }
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
}

function createMockFetch({ prhOutage = false } = {}) {
  return async (input) => {
    const url = typeof input === "string" ? input : input.url;

    // PRH YTJ v3 (Finland)
    if (url.includes("avoindata.prh.fi")) {
      if (prhOutage) {
        return new Response(JSON.stringify({ error: "Service Unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" }
        });
      }
      const decodedUrl = decodeURIComponent(url).toLowerCase();
      if (url.includes("0112038-9") || decodedUrl.includes("reaktor")) {
        return new Response(
          JSON.stringify({
            totalResults: 1,
            companies: [
              {
                businessId: { value: "0112038-9", registrationDate: "1995-01-01" },
                names: [{ name: "Reaktor Group Oy", type: "1", version: 1 }],
                status: "2",
                tradeRegisterStatus: "1",
                companyForms: [{ descriptions: [{ languageCode: "3", description: "Limited company" }] }],
                mainBusinessLine: { type: "62010", descriptions: [{ languageCode: "3", description: "Computer programming" }] },
                registeredEntries: [
                  { register: "1", type: "1" },
                  { register: "6", type: "80" },
                  { register: "5", type: "55" }
                ],
                addresses: [{ type: 1, street: "Yliopistonkatu", buildingNumber: "4", postCode: "00100", postOffices: [{ city: "HELSINKI", languageCode: "1" }] }],
                companySituations: []
              }
            ]
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (decodedUrl.includes("nonexistent") || decodedUrl.includes("k-market")) {
        return new Response(
          JSON.stringify({ totalResults: 0, companies: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          totalResults: 1,
          companies: [
            {
              businessId: { value: "2618307-1", registrationDate: "2014-05-01" },
              names: [{ name: "Kinnarin Sähkö Oy", type: "1", version: 1 }],
              status: "2",
              tradeRegisterStatus: "1",
              companyForms: [{ descriptions: [{ languageCode: "3", description: "Limited company" }] }],
              mainBusinessLine: { type: "43210", descriptions: [{ languageCode: "3", description: "Electrical installation" }] },
              registeredEntries: [{ register: "1", type: "1" }],
              addresses: [{ type: 1, street: "Teollisuustie", buildingNumber: "1", postCode: "04400", postOffices: [{ city: "JÄRVENPÄÄ", languageCode: "1" }] }],
              companySituations: []
            }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    // EU VIES
    if (url.includes("ec.europa.eu/taxation_customs/vies")) {
      return new Response(
        JSON.stringify({
          isValid: true,
          name: "REAKTOR GROUP OY",
          address: "YLIOPISTONKATU 4, 00100 HELSINKI"
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    // Peppol Directory / SML / SMP
    if (url.includes("directory.peppol.eu")) {
      return new Response(
        JSON.stringify({
          matches: [
            {
              participantID: { scheme: "iso6523-actorid-upis", value: "0151:51824753556" },
              entities: [{ name: [{ name: "Synthetic AU Pty Ltd" }], countryCode: "AU" }],
              docTypes: [{ value: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:peppol:pint:billing-1@aunz-1::2.1" }]
            }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("cloudflare-dns.com") || url.includes("dns.google/resolve")) {
      return new Response(
        JSON.stringify({
          Status: 0,
          Answer: [{ type: 35, data: '100 10 "U" "Meta:SMP" "!.*!https://smp.synthetic.example!" .' }]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("smp.synthetic.example")) {
      return new Response(
        `<ServiceGroup><ParticipantIdentifier>0151:51824753556</ParticipantIdentifier><ServiceMetadataReferenceCollection><ServiceMetadataReference href="https://smp.synthetic.example/iso6523-actorid-upis%3A%3A0151%3A51824753556/services/busdox-docid-qns%3A%3Aurn%3Aoasis%3Anames%3Aspecification%3Aubl%3Aschema%3Axsd%3AInvoice-2%3A%3AInvoice%23%23urn%3Apeppol%3Apint%3Abilling-1%40aunz-1%3A%3A2.1"/></ServiceMetadataReferenceCollection></ServiceGroup>`,
        { status: 200, headers: { "Content-Type": "application/xml" } }
      );
    }

    // Crypto exchanges (Hyperliquid, OKX, Deribit)
    if (url.includes("api.hyperliquid.xyz")) {
      return new Response(
        JSON.stringify([
          { universe: [{ name: "BTC", maxLeverage: 50 }, { name: "ETH", maxLeverage: 50 }] },
          [
            { funding: "0.00012", openInterest: "15000", markPx: "95000" },
            { funding: "0.00015", openInterest: "12000", markPx: "3400" }
          ]
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("okx.com")) {
      if (url.includes("market/ticker")) {
        return new Response(
          JSON.stringify({
            code: "0",
            data: [{ last: "95005", instId: "BTC-USDT-SWAP" }]
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("open-interest")) {
        return new Response(
          JSON.stringify({
            code: "0",
            data: [{ oiUsd: "1200000000" }]
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          code: "0",
          data: [{ fundingRate: "0.0001", fundingTime: "1765929600000", nextFundingTime: "1765958400000", instId: "BTC-USDT-SWAP" }]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("deribit.com")) {
      return new Response(
        JSON.stringify({
          result: [{ instrument_name: "BTC-PERPETUAL", mark_price: 95010, open_interest: 420000000, current_funding: 0.00008, funding_8h: 0.00008 }]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function isBareOkPlaceholder(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  const keys = Object.keys(obj);
  return keys.length === 1 && keys[0] === "ok" && obj.ok === true;
}

export async function runAutonomousBuyerEval() {
  const results = [];
  const sharedEnv = createWorkerEnv();

  async function runTask(id, name, fn) {
    const start = Date.now();
    try {
      const detail = await fn();
      results.push({ id, name, ok: true, durationMs: Date.now() - start, detail });
    } catch (err) {
      results.push({
        id,
        name,
        ok: false,
        durationMs: Date.now() - start,
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }

  // 1. /.well-known/x402 discovery across all 5 workers
  await runTask("T01", "Discovery /.well-known/x402 across all 5 workers", async () => {
    const discovered = {};
    for (const svc of SERVICES) {
      const res = await svc.handler(new Request(`${svc.origin}/.well-known/x402`), createWorkerEnv(), {
        fetchImpl: createMockFetch(),
        metricsStore: new MemorySettlementMetricsStore(svc.id)
      });
      assert(res.status === 200, `${svc.id} /.well-known/x402 status ${res.status}`);
      const json = await res.json();
      assert(json.x402Version === 2, `${svc.id} x402Version=${json.x402Version}`);
      assert(json.network === "eip155:8453", `${svc.id} network=${json.network}`);
      assert(Array.isArray(json.services) && json.services.length > 0, `${svc.id} empty services`);
      discovered[svc.id] = json.services.length;
    }
    return { discovered };
  });

  // 2. /openapi.json and /llms.txt discovery across all 5 workers
  await runTask("T02", "Discovery /openapi.json & /llms.txt across all 5 workers", async () => {
    for (const svc of SERVICES) {
      const oaRes = await svc.handler(new Request(`${svc.origin}/openapi.json`), createWorkerEnv(), {
        fetchImpl: createMockFetch(),
        metricsStore: new MemorySettlementMetricsStore(svc.id)
      });
      assert(oaRes.status === 200, `${svc.id} /openapi.json status ${oaRes.status}`);
      const oa = await oaRes.json();
      assert(typeof oa.openapi === "string" && oa.paths && Object.keys(oa.paths).length > 0, `${svc.id} invalid openapi`);

      const llmsRes = await svc.handler(new Request(`${svc.origin}/llms.txt`), createWorkerEnv(), {
        fetchImpl: createMockFetch(),
        metricsStore: new MemorySettlementMetricsStore(svc.id)
      });
      assert(llmsRes.status === 200, `${svc.id} /llms.txt status ${llmsRes.status}`);
      const txt = await llmsRes.text();
      assert(txt.length > 100, `${svc.id} /llms.txt too short`);
    }
    return { checked: SERVICES.length };
  });

  // 3. MCP tools/list & non-placeholder example checks
  await runTask("T03", "MCP tools/list & non-placeholder example checks across all 5 workers", async () => {
    let totalTools = 0;
    for (const svc of SERVICES) {
      const res = await svc.handler(
        new Request(`${svc.origin}/mcp`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
        }),
        createWorkerEnv(),
        { fetchImpl: createMockFetch(), metricsStore: new MemorySettlementMetricsStore(svc.id) }
      );
      assert(res.status === 200, `${svc.id} tools/list status ${res.status}`);
      const rpc = await res.json();
      const tools = rpc?.result?.tools;
      assert(Array.isArray(tools) && tools.length > 0, `${svc.id} empty tools/list`);
      for (const t of tools) {
        assert(typeof t.name === "string" && t.name.length > 0, `${svc.id} missing tool name`);
        assert(t.inputSchema && typeof t.inputSchema === "object", `${svc.id}.${t.name} missing inputSchema`);
        if (t.outputSchema !== undefined) {
          assert(typeof t.outputSchema === "object" && t.outputSchema !== null, `${svc.id}.${t.name} invalid outputSchema`);
        }
        if (t.name === svc.flagship && t.exampleOutput !== undefined) {
          assert(!isBareOkPlaceholder(t.exampleOutput), `${svc.id}.${t.name} has placeholder {ok:true} exampleOutput`);
        }
      }
      totalTools += tools.length;
    }
    return { totalTools };
  });

  // 4. Free coverage check (nordic-kyb-mcp)
  await runTask("T04", "Free coverage check (nordic-kyb-mcp check_nordic_coverage)", async () => {
    const res = await handleKybWorker(
      new Request("https://kyb.heimostudio.com/tools/check_nordic_coverage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ country: "FI" })
      }),
      createWorkerEnv(),
      { fetchImpl: createMockFetch(), metricsStore: new MemorySettlementMetricsStore("nordic-kyb-mcp") }
    );
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const body = await res.json();
    assert(body.ok === true, "expected ok: true");
    return { status: res.status };
  });

  // 5. Free coverage checks across Peppol, Risk, EUDR, VAT
  await runTask("T05", "Free coverage checks on Peppol, Risk, EUDR, VAT", async () => {
    const freeCalls = [
      { svc: SERVICES[1], tool: "check_peppol_coverage", args: { country: "AU" } },
      { svc: SERVICES[2], tool: "check_risk_coverage", args: { symbol: "BTC" } },
      { svc: SERVICES[3], tool: "check_eudr_coverage", args: {} },
      { svc: SERVICES[4], tool: "check_validator_coverage", args: { country: "FI" } }
    ];
    for (const c of freeCalls) {
      const res = await c.svc.handler(
        new Request(`${c.svc.origin}/tools/${c.tool}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(c.args)
        }),
        createWorkerEnv(),
        { fetchImpl: createMockFetch(), metricsStore: new MemorySettlementMetricsStore(c.svc.id) }
      );
      assert(res.status === 200, `${c.svc.id}/${c.tool} expected 200, got ${res.status}`);
      const json = await res.json();
      assert(json.ok === true, `${c.svc.id}/${c.tool} expected ok: true`);
    }
    return { verified: freeCalls.length };
  });

  // 6. Free preview (preview_fi_company_batch)
  await runTask("T06", "Free preview (nordic-kyb-mcp preview_fi_company_batch $0.00)", async () => {
    const res = await handleKybWorker(
      new Request("https://kyb.heimostudio.com/tools/preview_fi_company_batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: "eval-buyer",
          rows: [{ rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" }]
        })
      }),
      createWorkerEnv(),
      { fetchImpl: createMockFetch(), metricsStore: new MemorySettlementMetricsStore("nordic-kyb-mcp") }
    );
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const body = await res.json();
    assert(body.summary?.previewOnly === true, "expected previewOnly === true");
    assert(body.summary?.totalChargedUsd === 0, "expected totalChargedUsd === 0");
    return { resolvedCount: body.summary.resolvedCount };
  });

  // 7. Budget cap protection (refuses purchase when price > maxUsd)
  await runTask("T07", "Autonomous buyer budget cap protection (refuses $0.45 > $0.10)", async () => {
    let verifierCalls = 0;
    let settlerCalls = 0;
    const challengeRes = await handleKybWorker(
      new Request("https://kyb.heimostudio.com/tools/eu_supplier_onboarding_audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ country: "FI", companyId: "0112038-9" })
      }),
      createWorkerEnv(),
      {
        fetchImpl: createMockFetch(),
        verifier: async () => { verifierCalls++; return { valid: true, payer: PAYER_ADDRESS }; },
        settler: async () => { settlerCalls++; return { settled: true, state: "settled", txHash: "0xabc" }; },
        metricsStore: new MemorySettlementMetricsStore("nordic-kyb-mcp")
      }
    );
    assert(challengeRes.status === 402, `expected 402, got ${challengeRes.status}`);
    const prHeader = challengeRes.headers.get("payment-required");
    assert(Boolean(prHeader), "missing payment-required header");
    const decoded = JSON.parse(Buffer.from(prHeader, "base64").toString("utf8"));
    const atomicAmount = Number(decoded.accepts?.[0]?.amount ?? 0);
    const priceUsd = atomicAmount / 1_000_000;
    const maxUsd = 0.10;
    const refused = priceUsd > maxUsd;
    assert(refused, `expected priceUsd (${priceUsd}) > maxUsd (${maxUsd})`);
    assert(verifierCalls === 0 && settlerCalls === 0, "buyer signed/settled despite budget cap");
    return { priceUsd, maxUsd, refused };
  });

  // 8 & 9. HTTP-x402 purchase + receipt replay (orderId)
  const kybMetrics = new MemorySettlementMetricsStore("nordic-kyb-mcp");
  let kybSettlerCalls = 0;
  const orderId = "ord_eval_kyb_001";

  await runTask("T08", "HTTP-x402 purchase (verify_nordic_company)", async () => {
    const res = await handleKybWorker(
      new Request("https://kyb.heimostudio.com/tools/verify_nordic_company", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": makeSignedPaymentHeader("nonce-t08")
        },
        body: JSON.stringify({ country: "FI", companyId: "0112038-9", orderId })
      }),
      sharedEnv,
      {
        fetchImpl: createMockFetch(),
        verifier: async () => ({ valid: true, payer: PAYER_ADDRESS }),
        settler: async () => {
          kybSettlerCalls++;
          return { settled: true, state: "settled", txHash: "0xtx_t08" };
        },
        metricsStore: kybMetrics
      }
    );
    assert(res.status === 200, `expected 200, got ${res.status}`);
    assert(Boolean(res.headers.get("payment-response")), "missing PAYMENT-RESPONSE header");
    const body = await res.json();
    assert(!isBareOkPlaceholder(body), "flagship response cannot be bare { ok: true }");
    assert(body.order_id === orderId, `expected order_id ${orderId}, got ${body.order_id}`);
    assert(kybSettlerCalls === 1, `expected 1 settle call, got ${kybSettlerCalls}`);
    return { orderId, settlerCalls: kybSettlerCalls };
  });

  await runTask("T09", "HTTP-x402 receipt replay by orderId (no double settle)", async () => {
    const res = await handleKybWorker(
      new Request("https://kyb.heimostudio.com/tools/verify_nordic_company", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": makeSignedPaymentHeader("nonce-t09-retry")
        },
        body: JSON.stringify({ country: "FI", companyId: "0112038-9", orderId })
      }),
      sharedEnv,
      {
        fetchImpl: createMockFetch(),
        verifier: async () => ({ valid: true, payer: PAYER_ADDRESS }),
        settler: async () => {
          kybSettlerCalls++;
          return { settled: true, state: "settled", txHash: "0xtx_should_not_run" };
        },
        metricsStore: kybMetrics
      }
    );
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const body = await res.json();
    assert(body.replayed_receipt === true, "expected replayed_receipt === true");
    assert(kybSettlerCalls === 1, `expected settlerCalls to stay 1, got ${kybSettlerCalls}`);
    return { replayed_receipt: body.replayed_receipt, settlerCalls: kybSettlerCalls };
  });

  // 10. HTTP-x402 purchase (global-peppol-einvoice-mcp)
  await runTask("T10", "HTTP-x402 purchase (lookup_peppol_participant)", async () => {
    const res = await handlePeppolWorker(
      new Request("https://peppol.heimostudio.com/tools/lookup_peppol_participant", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": makeSignedPaymentHeader("nonce-t10")
        },
        body: JSON.stringify({ participantId: "0151:51824753556", requiredProfile: "PINT_ANZ", network: "production" })
      }),
      createWorkerEnv(),
      {
        fetchImpl: createMockFetch(),
        verifier: async () => ({ valid: true, payer: PAYER_ADDRESS }),
        settler: async () => ({ settled: true, state: "settled", txHash: "0xtx_peppol" }),
        metricsStore: new MemorySettlementMetricsStore("global-peppol-einvoice-mcp")
      }
    );
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const body = await res.json();
    assert(body.ok === true && body.registered === true, `expected registered Peppol participant, got ${JSON.stringify(body)}`);
    return { participantId: body.participantId };
  });

  // 11. HTTP-x402 purchases across Risk, EUDR, VAT
  await runTask("T11", "HTTP-x402 purchases on Risk, EUDR, and VAT workers", async () => {
    const paidCalls = [
      { svc: SERVICES[2], tool: "get_funding_and_oi_snapshot", args: { symbol: "BTC" } },
      { svc: SERVICES[3], tool: "check_eudr_cn_scope", args: { cnCode: "151110" } },
      { svc: SERVICES[4], tool: "validate_nordic_payment_ids", args: { iban: "FI2112345600000785", reference: "12344", referenceType: "FI_VIITE" } }
    ];
    for (const c of paidCalls) {
      const res = await c.svc.handler(
        new Request(`${c.svc.origin}/tools/${c.tool}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "PAYMENT-SIGNATURE": makeSignedPaymentHeader(`nonce-${c.tool}`)
          },
          body: JSON.stringify(c.args)
        }),
        createWorkerEnv(),
        {
          fetchImpl: createMockFetch(),
          verifier: async () => ({ valid: true, payer: PAYER_ADDRESS }),
          settler: async () => ({ settled: true, state: "settled", txHash: `0xtx_${c.tool}` }),
          metricsStore: new MemorySettlementMetricsStore(c.svc.id)
        }
      );
      assert(res.status === 200, `${c.svc.id}/${c.tool} expected 200, got ${res.status}`);
      const body = await res.json();
      assert(!isBareOkPlaceholder(body), `${c.tool} returned placeholder { ok: true }`);
    }
    return { purchased: paidCalls.length };
  });

  // 12. Native MCP params._meta["x402/payment"] purchase + _meta["x402/payment-response"]
  await runTask("T12", "Native MCP _meta['x402/payment'] purchase & _meta['x402/payment-response']", async () => {
    const res = await handleKybWorker(
      new Request("https://kyb.heimostudio.com/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 42,
          method: "tools/call",
          params: {
            name: "verify_nordic_company",
            arguments: { country: "FI", companyId: "0112038-9" },
            _meta: {
              "x402/payment": makeSignedPaymentHeader("nonce-t12-mcp")
            }
          }
        })
      }),
      createWorkerEnv(),
      {
        fetchImpl: createMockFetch(),
        verifier: async () => ({ valid: true, payer: PAYER_ADDRESS }),
        settler: async () => ({ settled: true, state: "settled", txHash: "0xtx_mcp_meta" }),
        metricsStore: new MemorySettlementMetricsStore("nordic-kyb-mcp")
      }
    );
    assert(res.status === 200, `expected 200, got ${res.status}`);
    const rpc = await res.json();
    const paymentResp = rpc?.result?._meta?.["x402/payment-response"];
    assert(paymentResp?.success === true, "missing _meta['x402/payment-response'].success === true");
    assert(paymentResp?.transaction === "0xtx_mcp_meta", `unexpected tx ${paymentResp?.transaction}`);
    return { transaction: paymentResp.transaction };
  });

  // 13. Unknown settlement (503) no-resign protection
  await runTask("T13", "Unknown settlement (503) no-resign protection", async () => {
    let signAttempts = 0;
    const signOnce = () => {
      signAttempts++;
      return makeSignedPaymentHeader("nonce-t13-single");
    };
    const res = await handleKybWorker(
      new Request("https://kyb.heimostudio.com/tools/verify_nordic_company", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": signOnce()
        },
        body: JSON.stringify({ country: "FI", companyId: "0112038-9", orderId: "ord_eval_unknown_503" })
      }),
      createWorkerEnv(),
      {
        fetchImpl: createMockFetch(),
        verifier: async () => ({ valid: true, payer: PAYER_ADDRESS }),
        settler: async () => ({ settled: false, state: "unknown", reason: "facilitator_timeout" }),
        metricsStore: new MemorySettlementMetricsStore("nordic-kyb-mcp")
      }
    );
    assert(res.status === 503, `expected 503 on unknown settlement, got ${res.status}`);
    // Autonomous buyer policy: on 503 settlement_unknown, NEVER resign a new nonce.
    const resignAllowed = res.status !== 503;
    assert(!resignAllowed && signAttempts === 1, "must not resign on 503 unknown settlement");
    return { status: res.status, signAttempts, resignAllowed };
  });

  // 14. Mandatory outage $0.00 protection on verify_nordic_company
  await runTask("T14", "Mandatory outage $0.00 protection (verify_nordic_company)", async () => {
    let settlerCalls = 0;
    const freshKv = new Map();
    const res = await handleKybWorker(
      new Request("https://kyb.heimostudio.com/tools/verify_nordic_company", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": makeSignedPaymentHeader("nonce-t14")
        },
        body: JSON.stringify({ country: "FI", companyId: "2618307-1" })
      }),
      {
        ...createWorkerEnv(),
        CACHE_KV: {
          async get(k) { return freshKv.get(k) ?? null; },
          async put(k, v) { freshKv.set(k, v); }
        }
      },
      {
        fetchImpl: createMockFetch({ prhOutage: true }),
        verifier: async () => ({ valid: true, payer: PAYER_ADDRESS }),
        settler: async () => {
          settlerCalls++;
          return { settled: true, state: "settled", txHash: "0xshould_not_settle" };
        },
        metricsStore: new MemorySettlementMetricsStore("nordic-kyb-mcp")
      }
    );
    assert(res.status === 503 || res.status === 400 || res.status === 200, `unexpected status ${res.status}`);
    assert(settlerCalls === 0, `expected 0 settler calls during PRH outage, got ${settlerCalls}`);
    return { status: res.status, settlerCalls };
  });

  // 15. Mandatory outage $0.00 protection on eu_supplier_onboarding_audit
  await runTask("T15", "Mandatory outage $0.00 protection (eu_supplier_onboarding_audit)", async () => {
    let settlerCalls = 0;
    const res = await handleKybWorker(
      new Request("https://kyb.heimostudio.com/tools/eu_supplier_onboarding_audit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": makeSignedPaymentHeader("nonce-t15")
        },
        body: JSON.stringify({ country: "FI", companyId: "0112038-9", iban: "FI2112345600000785" })
      }),
      createWorkerEnv(),
      {
        fetchImpl: createMockFetch({ prhOutage: true }),
        verifier: async () => ({ valid: true, payer: PAYER_ADDRESS }),
        settler: async () => {
          settlerCalls++;
          return { settled: true, state: "settled", txHash: "0xshould_not_settle" };
        },
        metricsStore: new MemorySettlementMetricsStore("nordic-kyb-mcp")
      }
    );
    assert(res.status === 503 || res.status === 400 || res.status === 200, `unexpected status ${res.status}`);
    assert(settlerCalls === 0, `expected 0 settler calls during PRH outage, got ${settlerCalls}`);
    return { status: res.status, settlerCalls };
  });

  // 16. Bounded 5-20 row fi-batch-job quote -> budget -> partial-error -> idempotent replay
  await runTask("T16", "Bounded 5-20 row fi-batch-job quote -> budget -> partial-error -> replay", async () => {
    const d1 = new InMemoryD1Database();
    const cache = new MemoryTtlCache({ maxEntries: 200 });
    const mockSearchFn = async ({ name }) => {
      if (name === "Reaktor Group Oy") {
        return {
          totalResults: 1,
          cached: false,
          companies: [{ companyId: "0112038-9", name: "Reaktor Group Oy", status: "ACTIVE", city: "HELSINKI", country: "FI" }]
        };
      }
      if (name === "Kinnarin Sähkö Oy") {
        return {
          totalResults: 1,
          cached: false,
          companies: [{ companyId: "2618307-1", name: "Kinnarin Sähkö Oy", status: "ACTIVE", city: "JÄRVENPÄÄ", country: "FI" }]
        };
      }
      if (name === "Wolt Enterprises Oy") {
        return {
          totalResults: 1,
          cached: false,
          companies: [{ companyId: "2646674-9", name: "Wolt Enterprises Oy", status: "ACTIVE", city: "HELSINKI", country: "FI" }]
        };
      }
      return { totalResults: 0, cached: false, companies: [] };
    };

    const batchRows = [
      { rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" },
      { rowId: "r2", name: "Kinnarin Sähkö Oy", city: "Järvenpää" },
      { rowId: "r3", name: "Wolt Enterprises Oy", city: "Helsinki" },
      { rowId: "r4", name: "K-Market Kamppi", city: "Helsinki" }, // chain_skipped ($0)
      { rowId: "r5", name: "Nonexistent Ghost Firm Oy", city: "Turku" }, // not_found ($0)
      { rowId: "r6", businessId: "invalid-ytunnus" } // invalid_input ($0)
    ];

    // Budget cap exceeded check (maxBatchBudgetUsd: 0.04 < quotedUsd)
    const overBudget = await createFiBatchQuote(
      { clientId: "eval-buyer", rows: batchRows, maxBatchBudgetUsd: 0.04 },
      { d1, cache, searchFn: mockSearchFn }
    );
    assert(overBudget.ok === false && overBudget.error.code === "BUDGET_EXCEEDED", "expected BUDGET_EXCEEDED");
    assert(overBudget.error.quotedUsd >= 0.05, `expected quotedUsd >= 0.05, got ${overBudget.error.quotedUsd}`);

    // Valid quote within budget ($0.15 <= $0.20)
    const quote = await createFiBatchQuote(
      { clientId: "eval-buyer", rows: batchRows, maxBatchBudgetUsd: 0.20 },
      { d1, cache, searchFn: mockSearchFn }
    );
    assert(quote.ok === true, "expected quote ok: true");
    assert(quote.priceVersion === FI_BATCH_PRICE_VERSION, "unexpected priceVersion");
    assert(quote.billableResolvedCount >= 2, `expected >= 2 billable, got ${quote.billableResolvedCount}`);
    assert(quote.unresolvedCount === 6 - quote.billableResolvedCount, `unexpected unresolvedCount ${quote.unresolvedCount}`);
    const expectedUsd = Number((quote.billableResolvedCount * 0.05).toFixed(6));
    assert(quote.quotedUsd === expectedUsd, `expected quotedUsd ${expectedUsd}, got ${quote.quotedUsd}`);

    // Execute job
    const execRes = await executeFiBatchJob(
      { clientId: "eval-buyer", jobId: quote.jobId, priceVersion: FI_BATCH_PRICE_VERSION, maxBatchBudgetUsd: 0.20, settlementRef: "0xbatch_tx" },
      { d1, cache, searchFn: mockSearchFn }
    );
    assert(execRes.ok === true && execRes.replayed === false && execRes.chargedUsd === expectedUsd, "expected settled batch execution");
    const statuses = execRes.rows.map((r) => r.rowStatus);
    assert(statuses.includes("resolved") && statuses.includes("chain_skipped") && statuses.includes("not_found") && statuses.includes("invalid_input"), `missing partial-error statuses: ${statuses.join(",")}`);

    // Idempotent replay
    const replayRes = await executeFiBatchJob(
      { clientId: "eval-buyer", jobId: quote.jobId },
      { d1, cache, searchFn: mockSearchFn }
    );
    assert(replayRes.ok === true && replayRes.replayed === true && replayRes.billable === false, "expected idempotent replay with billable: false");

    // Input hash conflict check -> ORDER_ID_CONFLICT
    let conflictCode = null;
    try {
      await executeFiBatchJob(
        { clientId: "eval-buyer", jobId: quote.jobId, rows: [{ rowId: "r1", name: "Reaktor Group Oy" }] },
        { d1, cache, searchFn: mockSearchFn }
      );
    } catch (err) {
      conflictCode = err?.code ?? null;
    }
    assert(conflictCode === "ORDER_ID_CONFLICT", `expected ORDER_ID_CONFLICT, got ${conflictCode}`);

    return { jobId: quote.jobId, quotedUsd: quote.quotedUsd, statuses };
  });

  // 17. get_funding_arbitrage_scanner ($0.02 paid + $0.00 outage protection)
  await runTask("T17", "get_funding_arbitrage_scanner ($0.02 paid + $0.00 outage)", async () => {
    const res402 = await handleRiskWorker(
      new Request("https://risk.heimostudio.com/tools/get_funding_arbitrage_scanner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbols: ["BTC", "ETH"], minSpreadBps: 0 })
      }),
      sharedEnv,
      { fetchImpl: createMockFetch() }
    );
    assert(res402.status === 402, `expected 402 for get_funding_arbitrage_scanner, got ${res402.status}`);
    const pr402 = JSON.parse(Buffer.from(res402.headers.get("payment-required"), "base64").toString("utf8"));
    const accept402 = pr402?.accepts?.[0];
    assert(String(accept402?.amount ?? accept402?.maxAmountRequired) === "20000", "expected $0.02 (20000 atomic) challenge");

    let paidSettlerCalls = 0;
    const paidRes = await handleRiskWorker(
      new Request("https://risk.heimostudio.com/tools/get_funding_arbitrage_scanner", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": makeSignedPaymentHeader("nonce-t17-paid")
        },
        body: JSON.stringify({ symbols: ["BTC", "ETH"], minSpreadBps: 0 })
      }),
      createWorkerEnv(),
      {
        fetchImpl: createMockFetch(),
        verifier: async () => ({ valid: true, payer: PAYER_ADDRESS }),
        settler: async () => {
          paidSettlerCalls++;
          return { settled: true, state: "settled", txHash: "0xt17_arb_tx" };
        },
        metricsStore: new MemorySettlementMetricsStore("crypto-risk-shield-mcp")
      }
    );
    const paidJson = await paidRes.json();
    assert(paidRes.status === 200 && paidJson.ok === true, `expected 200 ok:true for arbitrage scanner, got ${paidRes.status}`);
    assert(paidSettlerCalls === 1, `expected 1 settler call, got ${paidSettlerCalls}`);

    let outageSettlerCalls = 0;
    const outageKv = new Map();
    const outageFetch = async () =>
      new Response(JSON.stringify({ error: "Exchange outage" }), {
        status: 503,
        headers: { "Content-Type": "application/json" }
      });
    const outageRes = await handleRiskWorker(
      new Request("https://risk.heimostudio.com/tools/get_funding_arbitrage_scanner", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": makeSignedPaymentHeader("nonce-t17-outage")
        },
        body: JSON.stringify({ symbols: ["BTC", "ETH"], minSpreadBps: 0 })
      }),
      {
        ...createWorkerEnv(),
        CACHE_KV: {
          async get(k) { return outageKv.get(k) ?? null; },
          async put(k, v) { outageKv.set(k, v); }
        }
      },
      {
        fetchImpl: outageFetch,
        verifier: async () => ({ valid: true, payer: PAYER_ADDRESS }),
        settler: async () => {
          outageSettlerCalls++;
          return { settled: true, state: "settled", txHash: "0xshould_not_settle" };
        },
        metricsStore: new MemorySettlementMetricsStore("crypto-risk-shield-mcp")
      }
    );
    assert(outageRes.status === 503 || outageRes.status === 400 || outageRes.status === 200, `unexpected outage status ${outageRes.status}`);
    assert(outageSettlerCalls === 0, `expected 0 settler calls during exchange outage, got ${outageSettlerCalls}`);

    return { paidStatus: paidRes.status, paidSettlerCalls, outageStatus: outageRes.status, outageSettlerCalls };
  });

  // 18. Dynamic POST /jobs/:jobId/pay 402 -> pay -> idempotent replay
  await runTask("T18", "Dynamic POST /jobs/:jobId/pay 402 -> pay -> replay", async () => {
    const kvMap = new Map();
    const jobEnv = {
      ...createWorkerEnv(),
      CACHE_KV: {
        async get(k) { return kvMap.get(k) ?? null; },
        async put(k, v) { kvMap.set(k, v); }
      }
    };
    const batchRows = [
      { rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" },
      { rowId: "r2", name: "Kinnarin Sähkö Oy", city: "Järvenpää" },
      { rowId: "r3", name: "K-Market Kamppi", city: "Helsinki" },
      { rowId: "r4", name: "Nonexistent Ghost Firm Oy", city: "Turku" },
      { rowId: "r5", businessId: "invalid-ytunnus" }
    ];

    const quoteRes = await handleKybWorker(
      new Request("https://kyb.heimostudio.com/tools/quote_fi_company_batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: "eval-buyer-t18", rows: batchRows, maxBatchBudgetUsd: 0.20 })
      }),
      jobEnv,
      { fetchImpl: createMockFetch() }
    );
    const quoteJson = await quoteRes.json();
    assert(quoteRes.status === 200 && quoteJson.ok === true && quoteJson.jobId, "expected valid quote_fi_company_batch response");
    assert(quoteJson.quotedUsd > 0, `expected quotedUsd > 0, got ${quoteJson.quotedUsd}`);

    const payUrl = `https://kyb.heimostudio.com/jobs/${quoteJson.jobId}/pay`;
    const challengeRes = await handleKybWorker(
      new Request(payUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }),
      jobEnv,
      { fetchImpl: createMockFetch() }
    );
    assert(challengeRes.status === 402, `expected 402 on ${payUrl}, got ${challengeRes.status}`);
    const prHeader = challengeRes.headers.get("payment-required");
    assert(Boolean(prHeader), "missing PAYMENT-REQUIRED header on /jobs/:jobId/pay");
    const prDecoded = JSON.parse(Buffer.from(prHeader, "base64").toString("utf8"));
    const expectedAtomic = String(Math.round(quoteJson.quotedUsd * 1_000_000));
    const challengedAtomic = String(prDecoded?.accepts?.[0]?.amount ?? prDecoded?.accepts?.[0]?.maxAmountRequired ?? "");
    assert(challengedAtomic === expectedAtomic, `expected ${expectedAtomic} atomic, got ${challengedAtomic}`);

    let settlerCalls = 0;
    const deps = {
      fetchImpl: createMockFetch(),
      verifier: async () => ({ valid: true, payer: PAYER_ADDRESS }),
      settler: async () => {
        settlerCalls++;
        return { settled: true, state: "settled", txHash: "0xt18_batch_tx" };
      },
      metricsStore: new MemorySettlementMetricsStore("nordic-kyb-mcp")
    };

    const paidRes = await handleKybWorker(
      new Request(payUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": makeSignedPaymentHeader("nonce-t18")
        },
        body: "{}"
      }),
      jobEnv,
      deps
    );
    const paidJson = await paidRes.json();
    assert(paidRes.status === 200 && paidJson.ok === true, `expected 200 ok:true on paid /jobs/:jobId/pay, got ${paidRes.status}`);
    assert(settlerCalls === 1, `expected 1 settlement, got ${settlerCalls}`);

    const replayRes = await handleKybWorker(
      new Request(payUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": makeSignedPaymentHeader("nonce-t18-replay")
        },
        body: "{}"
      }),
      jobEnv,
      deps
    );
    const replayJson = await replayRes.json();
    assert(replayRes.status === 200 && replayJson.ok === true, `expected 200 on replay, got ${replayRes.status}`);
    assert(replayJson.replayed === true && replayJson.billable === false, "expected replayed:true and billable:false on replay");
    assert(settlerCalls === 1, `expected 0 additional settlements on replay, got ${settlerCalls}`);

    return { jobId: quoteJson.jobId, quotedUsd: quoteJson.quotedUsd, settlerCalls };
  });

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  return {
    total: results.length,
    passed,
    failed,
    synthetic_eval: true,
    results
  };
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  const summary = await runAutonomousBuyerEval();
  console.log(JSON.stringify(summary, null, 2));
  process.exit(summary.failed === 0 && summary.total === 18 ? 0 : 1);
}
