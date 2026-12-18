import { describe, expect, it } from "vitest";
import type { KvNamespaceLike } from "../src/cache.js";
import {
  D1SettlementMetricsStore,
  InMemoryD1Database
} from "../src/d1-store.js";
import {
  KvSettlementMetricsStore,
  MemorySettlementMetricsStore,
  metricsKvKey
} from "../src/metrics-store.js";
import { handleX402GatewayRoute } from "../src/payments/x402-gateway.js";
import type { X402Config } from "../src/payments/x402.js";
import { handleWorkerRequest } from "../../../servers/global-peppol-einvoice-mcp/src/entry-worker.js";

function createMemoryKv(): KvNamespaceLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    async get(key: string, type: "json") {
      const raw = map.get(key);
      if (raw === undefined) return null;
      return type === "json" ? JSON.parse(raw) : raw;
    },
    async put(key: string, value: string) {
      map.set(key, value);
    }
  };
}

const TEST_X402_CONFIG: X402Config = {
  enabled: true,
  network: "base",
  recipientAddress: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d",
  facilitatorUrl: "https://facilitator.payai.network"
};

describe("SettlementMetricsStore", () => {
  it("records settlements and caps recent entries at 25", async () => {
    const store = new MemorySettlementMetricsStore("test-service");

    for (let i = 0; i < 30; i++) {
      await store.recordSettlement({
        timestamp: `2026-12-16T10:00:${String(i).padStart(2, "0")}.000Z`,
        tool: i % 2 === 0 ? "tool_a" : "tool_b",
        route: i % 3 === 0 ? "mcp" : "rest",
        amountUsd: 0.02,
        txHash: `0xtx${i}`,
        orderId: `ord_${i}`,
        network: "eip155:8453"
      });
    }

    const summary = await store.getSummary();
    expect(summary.serviceId).toBe("test-service");
    expect(summary.totalSettledCount).toBe(30);
    expect(summary.totalSettledUsd).toBe(0.6);
    expect(summary.byTool.tool_a.settledCount).toBe(15);
    expect(summary.byTool.tool_b.settledCount).toBe(15);
    expect(summary.byRoute.mcp.settledCount).toBe(10);
    expect(summary.byRoute.rest.settledCount).toBe(20);
    expect(summary.recent).toHaveLength(25);
    expect(summary.recent[0].orderId).toBe("ord_29");
    expect(summary.recent[24].orderId).toBe("ord_5");
  });

  it("persists to KvSettlementMetricsStore under metrics:v1:<serviceId>:summary", async () => {
    const kv = createMemoryKv();
    const store = new KvSettlementMetricsStore(kv, "nordic-kyb-mcp");

    await store.recordSettlement({
      timestamp: "2026-12-16T12:00:00.000Z",
      tool: "verify_nordic_company",
      route: "rest",
      amountUsd: 0.05,
      txHash: "0xabc",
      network: "eip155:8453"
    });

    const key = metricsKvKey("nordic-kyb-mcp");
    expect(key).toBe("metrics:v1:nordic-kyb-mcp:summary");
    expect(kv.map.has(key)).toBe(true);

    const reloaded = new KvSettlementMetricsStore(kv, "nordic-kyb-mcp");
    const summary = await reloaded.getSummary();
    expect(summary.totalSettledCount).toBe(1);
    expect(summary.totalSettledUsd).toBe(0.05);
    expect(summary.recent).toHaveLength(1);
  });

  it("fails open when KV get or put throws", async () => {
    const brokenKv: KvNamespaceLike = {
      async get() {
        throw new Error("KV read timeout");
      },
      async put() {
        throw new Error("KV write quota exceeded");
      }
    };

    const store = new KvSettlementMetricsStore(brokenKv, "eudr-compliance-mcp");
    await expect(
      store.recordSettlement({
        timestamp: "2026-12-16T12:00:00.000Z",
        tool: "check_eudr_cn_scope",
        route: "mcp",
        amountUsd: 0.02,
        network: "eip155:8453"
      })
    ).resolves.toBeUndefined();

    const summary = await store.getSummary();
    expect(summary.serviceId).toBe("eudr-compliance-mcp");
    expect(summary.totalSettledCount).toBe(0);
    expect(summary.recent).toEqual([]);
  });
});

describe("x402-gateway metrics integration", () => {
  const gatewayOptsBase = {
    meta: {
      serviceId: "demo-mcp",
      serviceName: "Demo MCP",
      version: "1.0.0",
      provider: "Heimo Studio",
      description: "Demo",
      tags: ["demo"],
      apifyUrl: "https://apify.com/demo"
    },
    config: TEST_X402_CONFIG,
    tools: [
      {
        name: "paid_tool",
        description: "Paid",
        priceUsd: 0.03,
        jsonSchema: { type: "object" },
        exampleInput: {}
      }
    ],
    verifier: async () => ({ valid: true }),
    settler: async () => ({ settled: true, txHash: "0xrest_tx" }),
    executeTool: async () => ({
      ok: true,
      billable: true,
      payload: { ok: true, order_id: "ord_rest_1" }
    })
  };

  it("enforces 503 when token missing, 401 on bad auth, and 200 on valid Bearer token", async () => {
    const store = new MemorySettlementMetricsStore("demo-mcp");

    const res503 = await handleX402GatewayRoute(
      new Request("https://demo.test/metrics/summary"),
      { ...gatewayOptsBase, metricsStore: store }
    );
    expect(res503?.status).toBe(503);

    const res401Missing = await handleX402GatewayRoute(
      new Request("https://demo.test/metrics/summary"),
      { ...gatewayOptsBase, metricsStore: store, metricsAdminToken: "secret-123" }
    );
    expect(res401Missing?.status).toBe(401);

    const res401Wrong = await handleX402GatewayRoute(
      new Request("https://demo.test/metrics/summary", {
        headers: { Authorization: "Bearer wrong" }
      }),
      { ...gatewayOptsBase, metricsStore: store, metricsAdminToken: "secret-123" }
    );
    expect(res401Wrong?.status).toBe(401);

    const resRest = await handleX402GatewayRoute(
      new Request("https://demo.test/tools/paid_tool", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": "valid-sig"
        },
        body: "{}"
      }),
      { ...gatewayOptsBase, metricsStore: store, metricsAdminToken: "secret-123" }
    );
    expect(resRest?.status).toBe(200);

    const res200 = await handleX402GatewayRoute(
      new Request("https://demo.test/metrics/summary", {
        headers: { Authorization: "Bearer secret-123" }
      }),
      { ...gatewayOptsBase, metricsStore: store, metricsAdminToken: "secret-123" }
    );
    expect(res200?.status).toBe(200);
    const body = (await res200?.json()) as { ok: boolean; summary: { totalSettledCount: number; totalSettledUsd: number; byRoute: { rest: { settledCount: number } } } };
    expect(body.ok).toBe(true);
    expect(body.summary.totalSettledCount).toBe(1);
    expect(body.summary.totalSettledUsd).toBe(0.03);
    expect(body.summary.byRoute.rest.settledCount).toBe(1);
  });

  it("records MCP /mcp tools/call settlements with route: mcp", async () => {
    const kv = createMemoryKv();
    const res = await handleWorkerRequest(
      new Request("https://peppol.test/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PAYMENT-SIGNATURE": "sig"
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "get_einvoice_mandate_route",
            arguments: { country: "MY" }
          }
        })
      }),
      {
        METRICS_KV: kv,
        METRICS_ADMIN_TOKEN: "adm-tok",
        X402_ENABLED: "true",
        X402_NETWORK: "base",
        X402_RECIPIENT_ADDRESS: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d"
      },
      {
        verifier: async () => ({ valid: true }),
        settler: async () => ({ settled: true, txHash: "0xmcp_tx_1" })
      }
    );
    expect(res.status).toBe(200);

    const summaryRes = await handleWorkerRequest(
      new Request("https://peppol.test/metrics/summary", {
        headers: { Authorization: "Bearer adm-tok" }
      }),
      {
        METRICS_KV: kv,
        METRICS_ADMIN_TOKEN: "adm-tok"
      }
    );
    expect(summaryRes.status).toBe(200);
    const summaryJson = (await summaryRes.json()) as {
      ok: boolean;
      summary: {
        totalSettledCount: number;
        byRoute: { mcp: { settledCount: number } };
        recent: Array<{ route: string; tool: string; txHash?: string }>;
      };
    };
    expect(summaryJson.ok).toBe(true);
    expect(summaryJson.summary.totalSettledCount).toBe(1);
    expect(summaryJson.summary.byRoute.mcp.settledCount).toBe(1);
    expect(summaryJson.summary.recent[0]).toMatchObject({
      route: "mcp",
      tool: "get_einvoice_mandate_route",
      txHash: "0xmcp_tx_1"
    });
  });

  it("tracks 402 doorbell funnel conversion across Memory, KV, and D1 stores", async () => {
    const mem = new MemorySettlementMetricsStore("risk-mcp");
    const kv = createMemoryKv();
    const kvStore = new KvSettlementMetricsStore(kv, "risk-mcp");
    const d1Db = new InMemoryD1Database();
    const d1Store = new D1SettlementMetricsStore(d1Db, "risk-mcp");

    for (const store of [mem, kvStore, d1Store]) {
      await store.recordFunnelEvent({
        timestamp: "2026-12-18T08:00:00.000Z",
        tool: "check_risk_coverage",
        route: "mcp",
        eventType: "free_call",
        facilitator: "free"
      });
      await store.recordFunnelEvent({
        timestamp: "2026-12-18T08:00:01.000Z",
        tool: "get_perp_market_pulse",
        route: "rest",
        eventType: "challenge_402",
        facilitator: "cdp"
      });
      await store.recordFunnelEvent({
        timestamp: "2026-12-18T08:00:02.000Z",
        tool: "get_perp_market_pulse",
        route: "rest",
        eventType: "challenge_402",
        facilitator: "payai"
      });
      await store.recordFunnelEvent({
        timestamp: "2026-12-18T08:00:03.000Z",
        tool: "get_perp_market_pulse",
        route: "rest",
        eventType: "paid_settled",
        facilitator: "payai"
      });

      const summary = await store.getSummary();
      expect(summary.funnel?.challenges402).toBe(2);
      expect(summary.funnel?.freeCalls).toBe(1);
      expect(summary.funnel?.paidByFacilitator.payai).toBe(1);
      expect(summary.funnel?.byTool.get_perp_market_pulse).toEqual({
        challenges402: 2,
        freeCalls: 0,
        paidSettled: 1,
        conversionPct: 50
      });
    }
  });
});
