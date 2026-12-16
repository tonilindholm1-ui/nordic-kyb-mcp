import { describe, expect, it } from "vitest";
import {
  APIFY_PAYOUT_RULES,
  buildReport,
  checkCoinbaseBazaarIndex,
  checkPayAiBazaarIndex,
  checkUpstreams,
  computeMonitorMetrics,
  EXPECTED_X402_ROUTES,
  renderMarkdownReport
} from "../../../scripts/apify-health-monitor.mjs";
import {
  computeLedgerSummary,
  deduplicateEvents,
  EVENT_TYPES,
  REQUIRED_EVENT_FIELDS,
  validateLedgerEvent
} from "../../../scripts/unified-event-ledger.mjs";

function makeEvent(overrides = {}) {
  return {
    order_id: "ord-001",
    channel: "x402",
    event_type: "charge",
    timestamp: "2026-12-08T10:00:00.000Z",
    product_version: "1.0.0",
    agent_id: "nordic-kyb-mcp",
    job_id: "job-001",
    client_pseudonym: "payer-alpha",
    payment_status: "settled",
    amount: 0.35,
    currency: "USDC",
    eur_value: 0.32,
    fx_source: "ecb-daily",
    receipt_ref: "rcpt-001",
    chain_network: "eip155:8453",
    tx_hash: "0xabc001",
    log_index: 0,
    is_test: false,
    ...overrides
  };
}

describe("apify-health-monitor honest reporting", () => {
  it("marks partial PayAI pagination as UNKNOWN and renders UNKNOWN (partial scan: X/Y)", async () => {
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      res: {
        json: async () => ({
          items: [{ resource: "https://example.com/a" }, { resource: "https://example.com/b" }],
          pagination: { total: 20230, limit: 25, offset: 0 }
        })
      }
    });

    const payai = await checkPayAiBazaarIndex(mockFetch);
    expect(payai.ok).toBe(true);
    expect(payai.status).toBe("UNKNOWN");
    expect(payai.partial).toBe(true);
    expect(payai.scannedCount).toBe(2);
    expect(payai.totalCount).toBe(20230);
    expect(payai.payaiBazaarIndexedCount).toBeNull();

    const report = buildReport({
      generatedAt: "2026-12-08T10:00:00.000Z",
      actors: [],
      workers: [],
      upstreams: [],
      storeStatus: { ok: true, storeListedCount: 0, listedSlugs: [] },
      publicProfile: { ok: true, profileListedCount: 4, foundSlugs: [] },
      baseUsdc: { ok: true, x402OnChainUsdcBalance: "0.000000" },
      payaiBazaar: payai,
      ledgerEvents: []
    });

    expect(report.revenueAndStore.payaiBazaarStatus).toBe("UNKNOWN");
    expect(report.revenueAndStore.payaiBazaarPartial).toBe(true);
    expect(report.revenueAndStore.apifyPayoutRules).toBe(APIFY_PAYOUT_RULES);
    expect(report.commercialMetrics.discoveredRoutes.payaiBazaarRoutes).toBe("UNKNOWN");

    const md = renderMarkdownReport(report);
    expect(md).toContain("UNKNOWN (partial scan: 2/20230)");
    expect(md).not.toContain("0 endpoints");
    expect(md).toContain("Wise/PayPal min $20, other $100, monthly 21-25th");
  });

  it("reports exact expected endpoint count when PayAI pagination is complete", async () => {
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      res: {
        json: async () => ({
          items: [{ resource: EXPECTED_X402_ROUTES[0] }],
          pagination: { total: 1, limit: 25, offset: 0 }
        })
      }
    });

    const payai = await checkPayAiBazaarIndex(mockFetch);
    expect(payai.ok).toBe(true);
    expect(payai.status).toBe("OK");
    expect(payai.partial).toBe(false);
    expect(payai.payaiBazaarIndexedCount).toBe(1);
    expect(payai.scannedCount).toBe(1);
    expect(payai.totalCount).toBe(1);
  });

  it("does not let an extra route mask a missing expected route (15 expected + 1 extra => 15/16 + HIGH finding)", async () => {
    const present = EXPECTED_X402_ROUTES.slice(0, 15);
    const missingUrl = EXPECTED_X402_ROUTES[15]!;
    const extraUrl = "https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/legacy_extra_route";
    const items = [...present, extraUrl].map((resource) => ({ resource }));
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      res: {
        json: async () => ({
          items,
          pagination: { total: items.length, limit: 1000, offset: 0 }
        })
      }
    });

    const payai = await checkPayAiBazaarIndex(mockFetch);
    expect(payai.ok).toBe(true);
    expect(payai.partial).toBe(false);
    expect(payai.payaiBazaarIndexedCount).toBe(15);
    expect(payai.expectedCount).toBe(EXPECTED_X402_ROUTES.length);
    expect(payai.missingRoutes).toContain(missingUrl);
    expect(payai.extraRoutes).toEqual([extraUrl]);

    const report = buildReport({
      generatedAt: "2026-12-09T09:45:00.000Z",
      actors: [],
      workers: [],
      upstreams: [],
      storeStatus: { ok: true, storeListedCount: 0, listedSlugs: [] },
      publicProfile: { ok: true, profileListedCount: 4, foundSlugs: [] },
      baseUsdc: { ok: true, x402OnChainUsdcBalance: "0.910000" },
      payaiBazaar: payai,
      ledgerEvents: []
    });
    expect(report.findings.some((f) => f.severity === "HIGH" && f.code === "PAYAI_MISSING_EXPECTED_ROUTES")).toBe(true);

    const md = renderMarkdownReport(report);
    expect(md).toContain(`15/${EXPECTED_X402_ROUTES.length} expected endpoints (full scan:`);
    expect(md).toContain(missingUrl);
  });

  it("completes cleanly when PayAI pagination has duplicate resource URLs across pages", async () => {
    const pages = [
      {
        items: [
          { resource: "https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/search_nordic_companies" },
          { resource: "https://example.com/dup" }
        ],
        pagination: { total: 4, limit: 1000, offset: 0 }
      },
      {
        items: [
          { resource: "https://example.com/dup" },
          { resource: "https://example.com/unique-2" }
        ],
        pagination: { total: 4, limit: 1000, offset: 1000 }
      },
      {
        items: [],
        pagination: { total: 4, limit: 1000, offset: 2000 }
      }
    ];
    let callIdx = 0;
    const mockFetch = async () => {
      const page = pages[callIdx++] ?? { items: [], pagination: { total: 4 } };
      return {
        ok: true,
        status: 200,
        res: { json: async () => page }
      };
    };

    const payai = await checkPayAiBazaarIndex(mockFetch);
    expect(payai.ok).toBe(true);
    expect(payai.status).toBe("OK");
    expect(payai.partial).toBe(false);
    expect(payai.payaiBazaarIndexedCount).toBe(1);
    expect(payai.scannedCount).toBe(4);
    expect(payai.uniqueResourcesCount).toBe(3);
    expect(payai.uniqueResourcesCount).toBeLessThan(payai.totalCount);
  });

  it("separates ownTestRuns from externalPayers, settledPayments, and repeatPurchases", () => {
    const metrics = computeMonitorMetrics({
      actors: [
        { ok: true, slug: "nordic-verify~nordic-kyb-mcp", totalRuns: 1, totalUsers: 1 },
        { ok: true, slug: "nordic-verify~eudr-compliance-mcp", totalRuns: 2, totalUsers: 1 }
      ],
      workers: [{ ok: true, name: "nordic-kyb-mcp", x402DiscoveryOk: true }],
      payaiBazaar: { ok: true, status: "UNKNOWN", partial: true, payaiBazaarIndexedCount: null },
      storeStatus: { ok: true, storeListedCount: 0 },
      publicProfile: { ok: true, profileListedCount: 4 },
      ledgerEvents: [
        makeEvent({ order_id: "test-1", is_test: true, client_pseudonym: "owner-wallet", amount: 5, eur_value: 4.6, tx_hash: "0xtest1" }),
        makeEvent({ order_id: "ext-1", is_test: false, client_pseudonym: "buyer-1", timestamp: "2026-12-08T10:00:00.000Z", amount: 0.35, eur_value: 0.32, tx_hash: "0xext1" }),
        makeEvent({ order_id: "ext-2", is_test: false, client_pseudonym: "buyer-1", timestamp: "2026-12-09T10:00:00.000Z", amount: 0.35, eur_value: 0.32, tx_hash: "0xext2" })
      ]
    });

    expect(metrics.discoveredRoutes.workerX402Routes).toBe(1);
    expect(metrics.discoveredRoutes.payaiBazaarRoutes).toBe("UNKNOWN");
    expect(metrics.externalPayers).toBe(1);
    expect(metrics.settledPayments).toBe(2);
    expect(metrics.repeatPurchases).toBe(1);
    expect(metrics.ownTestRuns).toBe(4); // 1 ledger test + 3 apify single-user activation runs
    expect(metrics.grossExternalSalesUsd).toBe(0.7);
    expect(metrics.grossExternalSalesEur).toBe(0.64);
  });

  it("reports UNKNOWN sales metrics when unified event ledger is missing or unreadable (null)", () => {
    const metrics = computeMonitorMetrics({
      actors: [{ ok: true, slug: "nordic-verify~nordic-kyb-mcp", totalRuns: 1, totalUsers: 1 }],
      workers: [{ ok: true, name: "nordic-kyb-mcp", x402DiscoveryOk: true }],
      payaiBazaar: { ok: true, status: "UNKNOWN", partial: true, payaiBazaarIndexedCount: null },
      storeStatus: { ok: true, storeListedCount: 0 },
      publicProfile: { ok: true, profileListedCount: 4 },
      ledgerEvents: null
    });

    expect(metrics.salesDataStatus).toBe("UNKNOWN");
    expect(metrics.externalPayers).toBe("UNKNOWN");
    expect(metrics.settledPayments).toBe("UNKNOWN");
    expect(metrics.repeatPurchases).toBe("UNKNOWN");
    expect(metrics.grossExternalSalesUsd).toBe("UNKNOWN");
    expect(metrics.grossExternalSalesEur).toBe("UNKNOWN");
    expect(metrics.ownTestRuns).toBe(1);
  });

  it("flags APIFY_STORE_FILTERED_KYC when default store count is 0 but includeUnrunnableActors returns 4 and suppresses false LISTING_PENDING", () => {
    const report = buildReport({
      generatedAt: "2026-12-09T11:18:00.000Z",
      actors: [
        {
          ok: true,
          slug: "nordic-verify~global-peppol-einvoice-mcp",
          isPublic: true,
          standbyEnabled: true,
          memoryMbytes: 256,
          standbyMemoryMbytes: 256,
          pictureUrl: "https://example.com/icon.png",
          categories: [],
          hasSeoTitle: true,
          hasSeoDescription: true,
          exampleInputOk: true,
          totalRuns: 3,
          totalUsers: 1,
          actorReviewCount: 0,
          pricingEvents: ["peppol-smp-lookup"]
        }
      ],
      workers: [],
      upstreams: [],
      storeStatus: {
        ok: true,
        storeListedCount: 0,
        unrunnableStoreCount: 4,
        listedSlugs: [],
        storeCategoriesByName: { "global-peppol-einvoice-mcp": ["AI_TOOLS", "MCP_SERVER"] }
      },
      publicProfile: { ok: true, profileListedCount: 4, foundSlugs: [] },
      baseUsdc: { ok: true, x402OnChainUsdcBalance: "0.910000" },
      payaiBazaar: { ok: true, status: "OK", partial: false, payaiBazaarIndexedCount: 16, expectedCount: 16, missingRoutes: [], extraRoutes: [], scannedCount: 20415, totalCount: 20415 },
      ledgerEvents: []
    });

    expect(report.findings.some((f) => f.severity === "HIGH" && f.code === "APIFY_STORE_FILTERED_KYC")).toBe(true);
    expect(report.findings.some((f) => f.code === "LISTING_PENDING")).toBe(false);
    const md = renderMarkdownReport(report);
    expect(md).toContain("includeUnrunnableActors=4/4");
    expect(md).toContain("categories=2 (AI_TOOLS,MCP_SERVER)");
  });

  it("checks Coinbase Bazaar index and emits COINBASE_BAZAAR_NOT_INDEXED when 0 routes match", async () => {
    const emptyRes = await checkCoinbaseBazaarIndex(async () => ({
      ok: true,
      status: 200,
      ms: 20,
      res: new Response(JSON.stringify({ resources: [], partialResults: false }), { status: 200 })
    }));
    expect(emptyRes.ok).toBe(true);
    expect(emptyRes.coinbaseBazaarIndexedCount).toBe(0);

    const matchedRes = await checkCoinbaseBazaarIndex(async () => ({
      ok: true,
      status: 200,
      ms: 20,
      res: new Response(
        JSON.stringify({
          resources: [{ resource: EXPECTED_X402_ROUTES[9] }],
          partialResults: false
        }),
        { status: 200 }
      )
    }));
    expect(matchedRes.coinbaseBazaarIndexedCount).toBe(1);

    const report = buildReport({
      workers: [{ ok: true, name: "global-peppol-einvoice-mcp", x402Enabled: true, x402Network: "base", facilitatorProvider: "payai", x402DiscoveryOk: true }],
      coinbaseBazaar: emptyRes,
      x402List: { ok: true, x402ListIndexedCount: 0, matchedSlugs: [] },
      ledgerEvents: []
    });
    expect(report.findings.some((f) => f.severity === "HIGH" && f.code === "COINBASE_BAZAAR_NOT_INDEXED")).toBe(true);
    expect(report.findings.some((f) => f.code === "X402_LIST_NOT_SUBMITTED")).toBe(true);
    const md = renderMarkdownReport(report);
    expect(md).toContain(`coinbaseBazaarIndexedCount**: 0/${EXPECTED_X402_ROUTES.length}`);
    expect(md).toContain("facilitator=payai");
  });

  it("deduplicates 1 Coinbase Bazaar tool across primary and alternate domains", async () => {
    const res = await checkCoinbaseBazaarIndex(async () => ({
      ok: true,
      status: 200,
      ms: 15,
      res: new Response(
        JSON.stringify({
          resources: [
            { resource: "https://peppol.heimostudio.com/tools/lookup_peppol_participant" },
            { resource: "https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/lookup_peppol_participant" }
          ],
          partialResults: true
        }),
        { status: 200 }
      )
    }));

    expect(res.ok).toBe(true);
    expect(res.uniqueToolsFoundCount).toBe(1);
    expect(res.uniqueToolsFound).toEqual(["lookup_peppol_participant"]);
    expect(res.coinbaseBazaarIndexedCount).toBe(1);
    expect(res.urlHitsCount).toBe(2);
    expect(res.primaryDomainHits).toHaveLength(1);
    expect(res.alternateDomainHits).toHaveLength(1);
    expect(res.searchCoverage).toEqual({
      queries: ["heimostudio", "peppol", "eudr", "nordic", "iban", "risk"],
      limitPerQuery: 20,
      partialResults: true,
      isFullCatalogScan: false
    });
  });

  it("validates upstream JSON content and fails HTTP 200 with empty {} payload", async () => {
    const empty200 = await checkUpstreams(async () => ({
      ok: true,
      status: 200,
      ms: 10,
      res: new Response(JSON.stringify({}), { status: 200 })
    }));
    expect(empty200).toHaveLength(5);
    for (const u of empty200) {
      expect(u.ok).toBe(false);
      expect(u.contentValid).toBe(false);
      expect(u.status).toBe(200);
      expect(u.error).toBeTruthy();
    }

    const valid200 = await checkUpstreams(async (url) => {
      let body = {};
      if (url.includes("prh.fi")) {
        body = { companies: [{ businessId: { value: "0112038-9" } }] };
      } else if (url.includes("brreg.no")) {
        body = { organisasjonsnummer: "923609016" };
      } else if (url.includes("vies")) {
        body = { valid: true, countryCode: "FI" };
      } else if (url.includes("ted.europa.eu")) {
        body = { notices: [{ ND: "123456-2026", "publication-date": "2026-12-09" }] };
      } else if (url.includes("cloudflare-dns.com")) {
        body = { Status: 0, Answer: [{ data: '100 10 "u" "Meta:SMP" "" .' }] };
      }
      return {
        ok: true,
        status: 200,
        ms: 12,
        res: new Response(JSON.stringify(body), { status: 200 })
      };
    });
    expect(valid200).toHaveLength(5);
    for (const u of valid200) {
      expect(u.ok).toBe(true);
      expect(u.contentValid).toBe(true);
      expect(u.error).toBeUndefined();
    }
  });
});

describe("unified-event-ledger", () => {
  it("supports all 7 Section 9 event types and validates required fields", () => {
    expect(EVENT_TYPES).toEqual([
      "order",
      "supplier_purchase",
      "charge",
      "delivery",
      "refund",
      "platform_payout",
      "internal_transfer"
    ]);
    expect(REQUIRED_EVENT_FIELDS).toHaveLength(18);

    expect(() => validateLedgerEvent({ order_id: "only-one-field" })).toThrow(/missing required field/i);
    expect(() => validateLedgerEvent(makeEvent({ event_type: "unknown_type" }))).toThrow(/Invalid event_type/i);
  });

  it("deduplicates by (order_id, event_type) and on-chain (chain_network, tx_hash, log_index)", () => {
    const events = [
      makeEvent({ order_id: "ord-1", event_type: "charge", chain_network: "eip155:8453", tx_hash: "0x111", log_index: 2 }),
      // Duplicate by (order_id, event_type)
      makeEvent({ order_id: "ord-1", event_type: "charge", chain_network: "eip155:8453", tx_hash: "0x999", log_index: 9 }),
      // Duplicate by on-chain (chain_network, tx_hash, log_index)
      makeEvent({ order_id: "ord-2", event_type: "charge", chain_network: "eip155:8453", tx_hash: "0x111", log_index: 2 }),
      // Distinct event type for same order_id is kept
      makeEvent({ order_id: "ord-1", event_type: "delivery", chain_network: null, tx_hash: null, log_index: null })
    ];

    const deduped = deduplicateEvents(events);
    expect(deduped).toHaveLength(2);
    expect(deduped.map((e) => `${e.order_id}:${e.event_type}`)).toEqual(["ord-1:charge", "ord-1:delivery"]);
  });

  it("excludes is_test, platform_payout, and internal_transfer from grossExternalSales and prevents pre-settlement double counting", () => {
    const events = [
      // Pre-settlement telemetry for ord-100 (should NOT double-count with settled charge)
      makeEvent({
        order_id: "ord-100",
        event_type: "order",
        payment_status: "pending",
        amount: 0.35,
        eur_value: 0.32,
        chain_network: null,
        tx_hash: null,
        log_index: null
      }),
      // Settled charge for ord-100
      makeEvent({
        order_id: "ord-100",
        event_type: "charge",
        payment_status: "settled",
        client_pseudonym: "ext-buyer-1",
        amount: 0.35,
        eur_value: 0.32,
        tx_hash: "0xaaa",
        log_index: 0
      }),
      // Delivery for ord-100 (should NOT double-count)
      makeEvent({
        order_id: "ord-100",
        event_type: "delivery",
        payment_status: "completed",
        amount: 0.35,
        eur_value: 0.32,
        chain_network: null,
        tx_hash: null,
        log_index: null
      }),
      // Unsettled pre-settlement telemetry for ord-101 (no charge yet -> 0 sales)
      makeEvent({
        order_id: "ord-101",
        event_type: "order",
        payment_status: "pending",
        amount: 10.0,
        eur_value: 9.2,
        chain_network: null,
        tx_hash: null,
        log_index: null
      }),
      // Test run (excluded)
      makeEvent({
        order_id: "ord-test",
        event_type: "charge",
        payment_status: "settled",
        is_test: true,
        amount: 50.0,
        eur_value: 46.0,
        tx_hash: "0xbbb",
        log_index: 0
      }),
      // Platform payout from Apify (excluded from external sales)
      makeEvent({
        order_id: "payout-1",
        channel: "apify",
        event_type: "platform_payout",
        payment_status: "settled",
        amount: 25.0,
        eur_value: 23.0,
        chain_network: null,
        tx_hash: null,
        log_index: null
      }),
      // Internal wallet transfer (excluded from external sales)
      makeEvent({
        order_id: "xfer-1",
        channel: "base-wallet",
        event_type: "internal_transfer",
        payment_status: "settled",
        amount: 100.0,
        eur_value: 92.0,
        tx_hash: "0xccc",
        log_index: 0
      })
    ];

    const summary = computeLedgerSummary(events);
    expect(summary.grossExternalSalesUsd).toBe(0.35);
    expect(summary.grossExternalSalesEur).toBe(0.32);
    expect(summary.externalPayers).toBe(1);
    expect(summary.settledPayments).toBe(1);
    expect(summary.ownTestRuns).toBe(1);
    expect(summary.preSettlementTelemetryCount).toBe(2); // ord-100 pending order + ord-101 pending order
    expect(summary.platformPayoutsUsd).toBe(25);
    expect(summary.platformPayoutsEur).toBe(23);
    expect(summary.internalTransfersUsd).toBe(100);
    expect(summary.internalTransfersEur).toBe(92);
  });

  it("lets settled charge supersede earlier non-settled charge for same (order_id, event_type) and requires distinct days for repeatPurchases", () => {
    const events = [
      // Earlier pending charge for ord-200 followed by settled charge for ord-200
      makeEvent({
        order_id: "ord-200",
        event_type: "charge",
        payment_status: "pending",
        client_pseudonym: "buyer-same-day",
        timestamp: "2026-12-08T09:00:00.000Z",
        amount: 0.35,
        eur_value: 0.32,
        chain_network: null,
        tx_hash: null,
        log_index: null
      }),
      makeEvent({
        order_id: "ord-200",
        event_type: "charge",
        payment_status: "settled",
        client_pseudonym: "buyer-same-day",
        timestamp: "2026-12-08T09:05:00.000Z",
        amount: 0.35,
        eur_value: 0.32,
        tx_hash: "0xsettled200",
        log_index: 0
      }),
      // Second order on the SAME day -> should NOT count as repeatPurchases
      makeEvent({
        order_id: "ord-201",
        event_type: "charge",
        payment_status: "settled",
        client_pseudonym: "buyer-same-day",
        timestamp: "2026-12-08T15:00:00.000Z",
        amount: 0.35,
        eur_value: 0.32,
        tx_hash: "0xsettled201",
        log_index: 0
      })
    ];

    const summary = computeLedgerSummary(events);
    expect(summary.settledPayments).toBe(2);
    expect(summary.grossExternalSalesUsd).toBe(0.7);
    expect(summary.externalPayers).toBe(1);
    expect(summary.repeatPurchases).toBe(0);
  });
});
