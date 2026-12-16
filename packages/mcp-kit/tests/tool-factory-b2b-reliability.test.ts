import { describe, expect, it } from "vitest";
import {
  createMcpX402WorkerHandler,
  MemoryReliabilityIndexStore,
  sha256Hex,
  verifyB2BApiKey,
  type KvNamespaceLike
} from "../src/index.js";
import { buildServiceScaffold } from "../../../scripts/create-x402-service.mjs";

function makeMockKv(initial: Record<string, string> = {}): KvNamespaceLike {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    async get(key, type) {
      const raw = store.get(key) ?? null;
      if (raw === null) return null;
      return type === "json" ? JSON.parse(raw) : raw;
    },
    async put(key, value) {
      store.set(key, value);
    }
  };
}

describe("Tool Factory, B2B Hybrid Auth & Reliability Index", () => {
  it("supports B2B API keys via KV and env CSV, rejecting invalid keys and falling through when absent", async () => {
    const validKey = "hs_live_test_partner_key_123";
    const keyHash = await sha256Hex(validKey);
    const kv = makeMockKv({
      [`b2b:v1:key:${keyHash}`]: JSON.stringify({ keyId: "k_1", plan: "growth", active: true })
    });

    const okKv = await verifyB2BApiKey(
      new Request("https://kyb.heimostudio.com/tools/verify_nordic_company", {
        headers: { Authorization: `Bearer ${validKey}` }
      }),
      { kv }
    );
    expect(okKv.authenticated).toBe(true);
    expect(okKv.keyId).toBe("k_1");

    const okEnv = await verifyB2BApiKey(
      new Request("https://kyb.heimostudio.com/tools/verify_nordic_company", {
        headers: { "X-API-Key": "hs_live_env_key_999" }
      }),
      { envKeysCsv: "hs_live_env_key_999" }
    );
    expect(okEnv.authenticated).toBe(true);

    const bad = await verifyB2BApiKey(
      new Request("https://kyb.heimostudio.com/tools/verify_nordic_company", {
        headers: { "X-API-Key": "hs_live_invalid" }
      }),
      { kv, envKeysCsv: "hs_live_env_key_999" }
    );
    expect(bad.headerPresent).toBe(true);
    expect(bad.authenticated).toBe(false);

    const absent = await verifyB2BApiKey(
      new Request("https://kyb.heimostudio.com/tools/verify_nordic_company"),
      { kv }
    );
    expect(absent.headerPresent).toBe(false);
    expect(absent.authenticated).toBe(false);
  });

  it("wires createMcpX402WorkerHandler end-to-end with 402, B2B hybrid bypass, /mcp annotations & /reliability/index", async () => {
    const reliabilityIndex = new MemoryReliabilityIndexStore();
    const handler = createMcpX402WorkerHandler({
      meta: {
        serviceId: "factory-demo-mcp",
        serviceName: "Factory Demo MCP",
        version: "0.1.0",
        provider: "Heimo Studio",
        description: "Demo",
        tags: ["demo"],
        apifyUrl: "https://apify.com/nordic-verify"
      },
      tools: [
        {
          name: "paid_check",
          description: "Paid check",
          priceUsd: 0.02,
          jsonSchema: { type: "object", properties: { q: { type: "string", description: "Query" } } },
          exampleInput: { q: "ok" },
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
        }
      ],
      executeTool: async ({ args, paymentChannel }) => ({
        ok: true,
        billable: true,
        payload: { ok: true, echo: args.q ?? "none", channel: paymentChannel }
      })
    });

    const env = {
      X402_ENABLED: "true",
      X402_NETWORK: "base" as const,
      X402_RECIPIENT_ADDRESS: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d",
      B2B_API_KEYS: "hs_live_b2b_secret"
    };

    // 1. Without auth -> HTTP 402
    const res402 = await handler(
      new Request("https://demo.heimostudio.com/tools/paid_check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ q: "hello" })
      }),
      env,
      { reliabilityIndex }
    );
    expect(res402.status).toBe(402);

    // 2. Invalid B2B key -> HTTP 401
    const res401 = await handler(
      new Request("https://demo.heimostudio.com/tools/paid_check", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-API-Key": "hs_live_wrong" },
        body: JSON.stringify({ q: "hello" })
      }),
      env,
      { reliabilityIndex }
    );
    expect(res401.status).toBe(401);

    // 3. Valid B2B key -> HTTP 200 without 402 & records Reliability Index
    const resB2b = await handler(
      new Request("https://demo.heimostudio.com/tools/paid_check", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-API-Key": "hs_live_b2b_secret" },
        body: JSON.stringify({ q: "hello" })
      }),
      env,
      { reliabilityIndex }
    );
    expect(resB2b.status).toBe(200);
    expect(resB2b.headers.get("X-Heimo-Auth")).toBe("b2b_api_key");
    const b2bJson = await resB2b.json();
    expect(b2bJson.channel).toBe("b2b_api_key");

    // 4. Public /reliability/index shows aggregated stats without PII
    const relRes = await handler(
      new Request("https://demo.heimostudio.com/reliability/index"),
      env,
      { reliabilityIndex }
    );
    expect(relRes.status).toBe(200);
    const relJson = await relRes.json();
    expect(relJson.index.buckets["tool:paid_check"].okCount).toBe(1);
    expect(relJson.index.buckets["tool:paid_check"].uptimePct).toBe(100);

    // 5. /mcp tools/list includes annotations
    const mcpList = await handler(
      new Request("https://demo.heimostudio.com/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
      }),
      env,
      { reliabilityIndex }
    );
    const mcpJson = await mcpList.json();
    expect(mcpJson.result.tools[0].annotations.readOnlyHint).toBe(true);
  });

  it("scaffolds a valid Cloudflare Worker + MCP Registry server.json with create-x402-service", () => {
    const files = buildServiceScaffold({
      id: "demo-check-mcp",
      subdomain: "demo",
      title: "Demo Check MCP"
    });
    expect(Object.keys(files)).toContain("wrangler.toml");
    expect(files["wrangler.toml"]).toContain("workers_dev = true");
    expect(files["wrangler.toml"]).toContain("demo.heimostudio.com");
    const serverJson = JSON.parse(files["server.json"]);
    expect(serverJson.websiteUrl).toBe("https://demo.heimostudio.com/");
    expect(serverJson.icons[0].mimeType).toBe("image/png");
  });
});
