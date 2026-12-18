import { describe, expect, it } from "vitest";
import { handleWorkerRequest } from "../src/entry-worker.js";

function makeExchangeFetch(mode: "ok" | "outage" = "ok"): typeof fetch {
  return async (input) => {
    if (mode === "outage") {
      return new Response("down", { status: 503 });
    }
    const url = String(input);
    if (url.includes("api.hyperliquid.xyz")) {
      return new Response(
        JSON.stringify([
          { universe: [{ name: "BTC", maxLeverage: 40 }, { name: "ETH", maxLeverage: 25 }] },
          [
            { markPx: "90000", funding: "0.0000125", openInterest: "10000", dayNtlVlm: "500000000" },
            { markPx: "3000", funding: "0.00001", openInterest: "50000", dayNtlVlm: "200000000" }
          ]
        ]),
        { status: 200 }
      );
    }
    if (url.includes("okx.com/api/v5/public/funding-rate")) {
      return new Response(JSON.stringify({ data: [{ fundingRate: "0.0001" }] }), { status: 200 });
    }
    if (url.includes("okx.com/api/v5/public/open-interest")) {
      return new Response(JSON.stringify({ data: [{ oiCcy: "5000" }] }), { status: 200 });
    }
    if (url.includes("okx.com/api/v5/market/ticker")) {
      const last = url.includes("ETH") ? "3000" : "90000";
      return new Response(JSON.stringify({ data: [{ last, volCcy24h: "1000" }] }), { status: 200 });
    }
    if (url.includes("deribit.com")) {
      const mark = url.includes("ETH") ? 3000 : 90000;
      return new Response(
        JSON.stringify({
          result: [{ mark_price: mark, funding_8h: 0.0001, open_interest: 100000000, volume_usd: 50000000 }]
        }),
        { status: 200 }
      );
    }
    return new Response("{}", { status: 404 });
  };
}

const TEST_ENV = {
  X402_ENABLED: "true",
  X402_NETWORK: "base" as const,
  X402_RECIPIENT_ADDRESS: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d",
  B2B_API_KEYS: "hs_live_risk_test_key"
};

function makeMemKv() {
  const store = new Map<string, string>();
  return {
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    }
  };
}

describe("crypto-risk-shield-mcp", () => {
  it("enforces exact x402 HTTP 402 prices ($0.01, $0.02, $0.05) and free coverage check", async () => {
    const freeRes = await handleWorkerRequest(
      new Request("https://risk.heimostudio.com/tools/check_risk_coverage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: "BTC" })
      }),
      TEST_ENV
    );
    expect(freeRes.status).toBe(200);
    const freeJson = await freeRes.json();
    expect(freeJson.exchanges).toEqual(["hyperliquid", "okx", "deribit"]);

    const expected = [
      ["get_perp_market_pulse", "3000"],
      ["get_extreme_funding_alerts", "4000"],
      ["get_funding_and_oi_snapshot", "10000"],
      ["evaluate_position_liquidation_risk", "20000"],
      ["get_funding_arbitrage_scanner", "20000"],
      ["portfolio_risk_shield_audit", "50000"]
    ] as const;

    for (const [tool, atomic] of expected) {
      const r402 = await handleWorkerRequest(
        new Request(`https://risk.heimostudio.com/tools/${tool}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}"
        }),
        TEST_ENV
      );
      expect(r402.status).toBe(402);
      const pr = JSON.parse(Buffer.from(r402.headers.get("payment-required")!, "base64").toString("utf8"));
      expect(pr.accepts[0].amount).toBe(atomic);
    }
  });

  it("computes multi-exchange snapshot, LONG/SHORT liquidation BLOCK on >1% risk, and -3% drawdown kill-switch", async () => {
    const fetchImpl = makeExchangeFetch("ok");
    const headers = { "Content-Type": "application/json", "X-API-Key": "hs_live_risk_test_key" };

    const snapRes = await handleWorkerRequest(
      new Request("https://risk.heimostudio.com/tools/get_funding_and_oi_snapshot", {
        method: "POST",
        headers,
        body: JSON.stringify({ symbol: "BTC" })
      }),
      TEST_ENV,
      { fetchImpl }
    );
    expect(snapRes.status).toBe(200);
    const snap = await snapRes.json();
    expect(snap.sources_count).toBe(3);
    expect(snap.median_mark_price_usd).toBe(90000);

    // High-risk position exceeding 1% cap -> BLOCK
    const blockRes = await handleWorkerRequest(
      new Request("https://risk.heimostudio.com/tools/evaluate_position_liquidation_risk", {
        method: "POST",
        headers,
        body: JSON.stringify({
          symbol: "BTC",
          side: "LONG",
          accountEquityUsd: 10000,
          positionNotionalUsd: 20000,
          leverage: 10,
          entryPriceUsd: 90000,
          stopLossPriceUsd: 88200, // 2% stop on $20k = $400 = 4% account risk > 1.5%
          maxAccountRiskPct: 1.0
        })
      }),
      TEST_ENV,
      { fetchImpl }
    );
    expect(blockRes.status).toBe(200);
    const blockJson = await blockRes.json();
    expect(blockJson.risk_verdict).toBe("BLOCK");
    expect(blockJson.warnings).toContain("EXCEEDS_MAX_ACCOUNT_RISK_CAP");

    // Portfolio -3.2% daily drawdown -> CRITICAL_REDUCE kill-switch
    const portRes = await handleWorkerRequest(
      new Request("https://risk.heimostudio.com/tools/portfolio_risk_shield_audit", {
        method: "POST",
        headers,
        body: JSON.stringify({
          accountEquityUsd: 10000,
          dailyDrawdownPct: -3.2,
          positions: [
            { symbol: "BTC", side: "LONG", notionalUsd: 5000, leverage: 5 },
            { symbol: "ETH", side: "LONG", notionalUsd: 3000, leverage: 3 }
          ]
        })
      }),
      TEST_ENV,
      { fetchImpl }
    );
    expect(portRes.status).toBe(200);
    const portJson = await portRes.json();
    expect(portJson.shield_verdict).toBe("CRITICAL_REDUCE");
    expect(portJson.daily_drawdown_kill_switch_triggered).toBe(true);
    expect(portJson.receipt_sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("charges $0.00 (no settlement) when all exchanges fail", async () => {
    let settleCalls = 0;
    const res = await handleWorkerRequest(
      new Request("https://risk.heimostudio.com/tools/get_funding_and_oi_snapshot", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": "dummy"
        },
        body: JSON.stringify({ symbol: "SOL" })
      }),
      { ...TEST_ENV, CACHE_KV: makeMemKv() },
      {
        fetchImpl: makeExchangeFetch("outage"),
        verifier: async () => ({ valid: true }),
        settler: async () => {
          settleCalls += 1;
          return { settled: true, txHash: "0xshould_not_happen" };
        }
      }
    );
    expect(res.status).toBe(400);
    expect(settleCalls).toBe(0);
  });

  it("scans cross-exchange funding arbitrage spreads, ranks descending, and charges $0.00 on outage", async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("api.hyperliquid.xyz")) {
        return new Response(
          JSON.stringify([
            {
              universe: [
                { name: "SOL", maxLeverage: 20 },
                { name: "ARB", maxLeverage: 20 }
              ]
            },
            [
              // hourly funding: 0.0000125 * 8 * 100 = 0.01% (8h)
              { markPx: "200", funding: "0.0000125", openInterest: "10000", dayNtlVlm: "100000000" },
              // hourly funding: 0.00000625 * 8 * 100 = 0.005% (8h)
              { markPx: "1.2", funding: "0.00000625", openInterest: "500000", dayNtlVlm: "50000000" }
            ]
          ]),
          { status: 200 }
        );
      }
      if (url.includes("okx.com/api/v5/public/funding-rate")) {
        // ARB: 0.03% (8h) => spread 2.5 bps; SOL: 0.015% (8h) => spread 0.5 bps
        const rate = url.includes("ARB") ? "0.0003" : "0.00015";
        return new Response(JSON.stringify({ data: [{ fundingRate: rate }] }), { status: 200 });
      }
      if (url.includes("okx.com/api/v5/public/open-interest")) {
        return new Response(JSON.stringify({ data: [{ oiCcy: "5000" }] }), { status: 200 });
      }
      if (url.includes("okx.com/api/v5/market/ticker")) {
        const last = url.includes("ARB") ? "1.2" : "200";
        return new Response(JSON.stringify({ data: [{ last, volCcy24h: "1000" }] }), { status: 200 });
      }
      if (url.includes("deribit.com")) {
        const mark = url.includes("ARB") ? 1.2 : 200;
        return new Response(
          JSON.stringify({
            result: [{ mark_price: mark, funding_8h: 0.0001, open_interest: 100000000, volume_usd: 50000000 }]
          }),
          { status: 200 }
        );
      }
      return new Response("{}", { status: 404 });
    };

    const res = await handleWorkerRequest(
      new Request("https://risk.heimostudio.com/tools/get_funding_arbitrage_scanner", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-API-Key": "hs_live_risk_test_key" },
        body: JSON.stringify({ symbols: ["SOL", "ARB"], minSpreadBps: 0.1 })
      }),
      { ...TEST_ENV, CACHE_KV: makeMemKv() },
      { fetchImpl }
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.scanned_symbols_count).toBe(2);
    expect(json.opportunities_count).toBe(2);
    // ARB: Hyperliquid 0.005% vs OKX 0.03% => 0.025% = 2.5 bps
    // SOL: Hyperliquid/Deribit 0.01% vs OKX 0.015% => 0.005% = 0.5 bps
    expect(json.opportunities[0].symbol).toBe("ARB");
    expect(json.opportunities[0].long_exchange).toBe("hyperliquid");
    expect(json.opportunities[0].short_exchange).toBe("okx");
    expect(json.opportunities[0].spread_8h_bps).toBe(2.5);
    expect(json.opportunities[0].annualized_carry_pct).toBe(27.38);
    expect(json.opportunities[1].symbol).toBe("SOL");
    expect(json.opportunities[1].spread_8h_bps).toBe(0.5);
    expect(json.top_opportunity.symbol).toBe("ARB");
    expect(json.data_quality_notes.length).toBeGreaterThan(0);

    // Outage -> $0.00 charged (0 settlements)
    let settleCalls = 0;
    const outageRes = await handleWorkerRequest(
      new Request("https://risk.heimostudio.com/tools/get_funding_arbitrage_scanner", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "dummy" },
        body: JSON.stringify({ symbols: ["SUI", "HYPE"] })
      }),
      { ...TEST_ENV, CACHE_KV: makeMemKv() },
      {
        fetchImpl: makeExchangeFetch("outage"),
        verifier: async () => ({ valid: true }),
        settler: async () => {
          settleCalls += 1;
          return { settled: true, txHash: "0xshould_not_happen" };
        }
      }
    );
    expect(outageRes.status).toBe(400);
    expect(settleCalls).toBe(0);
  });

  it("executes sub-cent get_perp_market_pulse ($0.003) and get_extreme_funding_alerts ($0.004) with $0.00 outage protection", async () => {
    const fetchImpl = makeExchangeFetch("ok");
    const headers = { "Content-Type": "application/json", "X-API-Key": "hs_live_risk_test_key" };

    const pulseRes = await handleWorkerRequest(
      new Request("https://risk.heimostudio.com/tools/get_perp_market_pulse", {
        method: "POST",
        headers,
        body: JSON.stringify({ symbols: ["BTC", "ETH"] })
      }),
      TEST_ENV,
      { fetchImpl }
    );
    expect(pulseRes.status).toBe(200);
    const pulse = await pulseRes.json();
    expect(pulse.ok).toBe(true);
    expect(pulse.scanned_symbols_count).toBe(2);
    expect(pulse.assets).toHaveLength(2);

    const alertsRes = await handleWorkerRequest(
      new Request("https://risk.heimostudio.com/tools/get_extreme_funding_alerts", {
        method: "POST",
        headers,
        body: JSON.stringify({ symbols: ["BTC", "ETH"], minAbsFunding8hPct: 0.005 })
      }),
      TEST_ENV,
      { fetchImpl }
    );
    expect(alertsRes.status).toBe(200);
    const alerts = await alertsRes.json();
    expect(alerts.ok).toBe(true);
    expect(alerts.scanned_symbols_count).toBe(2);

    let settleCalls = 0;
    const outagePulse = await handleWorkerRequest(
      new Request("https://risk.heimostudio.com/tools/get_perp_market_pulse", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "dummy" },
        body: JSON.stringify({ symbols: ["BTC", "ETH"] })
      }),
      { ...TEST_ENV, CACHE_KV: makeMemKv() },
      {
        fetchImpl: makeExchangeFetch("outage"),
        verifier: async () => ({ valid: true }),
        settler: async () => {
          settleCalls += 1;
          return { settled: true, txHash: "0xshould_not_happen" };
        }
      }
    );
    expect(outagePulse.status).toBe(400);
    expect(settleCalls).toBe(0);
  });
});
