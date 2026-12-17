import {
  buildAgentCardManifest,
  CloudflareKvCache,
  ConsoleJsonTelemetry,
  type D1DatabaseLike,
  D1OrderReceiptStore,
  D1ReliabilityIndexStore,
  D1SettlementMetricsStore,
  handleMcpJsonRpcRoute,
  handleX402GatewayRoute,
  isValidRecipientAddress,
  type KvNamespaceLike,
  KvReliabilityIndexStore,
  KvSettlementMetricsStore,
  MemoryTtlCache,
  resolveX402ConfigFromEnv,
  type SettlementMetricsStore,
  type TelemetrySink,
  toCaip2Network,
  toGatewayToolSpecs,
  X402_CORS_HEADERS,
  type X402Config,
  type X402GatewayToolSpec,
  type X402Settler,
  type X402Verifier
} from "@jarvis-marketplace/mcp-kit";
import { type FiInputRow, resolveFiCompanyBatch } from "./core/fi-entity-resolver.js";
import {
  NORDIC_KYB_CANONICAL_TOOLS,
  NORDIC_KYB_SERVICE_META,
  NORDIC_KYB_SERVICE_VERSION
} from "./core/tool-specs.js";
import { executeTool, NORDIC_KYB_TOOLS } from "./mcp/server.js";
import type { ProviderContext } from "./providers/types.js";
import { KYB_FREE_TOOL_HTML } from "./web-ui.js";

export const SERVICE_VERSION = NORDIC_KYB_SERVICE_VERSION;

const SERVICE_META = NORDIC_KYB_SERVICE_META;

function getGatewayTools(): X402GatewayToolSpec[] {
  return toGatewayToolSpecs(NORDIC_KYB_CANONICAL_TOOLS);
}

export interface WorkerEnv {
  CACHE_KV?: KvNamespaceLike;
  METRICS_KV?: KvNamespaceLike;
  METRICS_ADMIN_TOKEN?: string;
  B2B_API_KEYS?: string;
  X402_ENABLED?: string;
  X402_NETWORK?: "base" | "base-sepolia";
  X402_RECIPIENT_ADDRESS?: string;
  X402_FACILITATOR_URL?: string;
  X402_CDP_FACILITATOR_URL?: string;
  CDP_API_KEY_ID?: string;
  CDP_API_KEY_SECRET?: string;
  HILMA_API_KEY?: string;
  AUDIT_SIGNING_SECRET?: string;
  COMMERCE_DB?: D1DatabaseLike;
  BUILD_SHA?: string;
  POLICY_VERSION?: string;
}

export interface WorkerDeps {
  fetchImpl?: typeof fetch;
  verifier?: X402Verifier;
  settler?: X402Settler;
  telemetry?: TelemetrySink;
  metricsStore?: SettlementMetricsStore;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const fallbackCache = new MemoryTtlCache({ maxEntries: 500 });
const freeRateCache = new Map<string, { count: number; resetAt: number }>();

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...X402_CORS_HEADERS,
      ...extraHeaders
    }
  });
}

function getX402Config(env: WorkerEnv): X402Config {
  return resolveX402ConfigFromEnv(env);
}

export async function handleWorkerRequest(
  request: Request,
  env: WorkerEnv = {},
  deps: WorkerDeps = {}
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: X402_CORS_HEADERS });
  }

  const url = new URL(request.url);
  const x402Config = getX402Config(env);
  const gatewayTools = getGatewayTools();
  const telemetry = deps.telemetry ?? new ConsoleJsonTelemetry();
  const metricsStore =
    deps.metricsStore ??
    (env.COMMERCE_DB
      ? new D1SettlementMetricsStore(env.COMMERCE_DB, SERVICE_META.serviceId)
      : env.METRICS_KV
        ? new KvSettlementMetricsStore(env.METRICS_KV, SERVICE_META.serviceId)
        : undefined);
  const reliabilityIndex = env.COMMERCE_DB
    ? new D1ReliabilityIndexStore(env.COMMERCE_DB)
    : env.METRICS_KV
      ? new KvReliabilityIndexStore(env.METRICS_KV)
      : undefined;
  const orderStore = env.COMMERCE_DB ? new D1OrderReceiptStore(env.COMMERCE_DB) : undefined;

  const gatewayOpts = {
    meta: SERVICE_META,
    config: x402Config,
    tools: gatewayTools,
    fetchImpl: deps.fetchImpl,
    verifier: deps.verifier,
    settler: deps.settler,
    telemetry,
    metricsStore,
    metricsAdminToken: env.METRICS_ADMIN_TOKEN,
    b2bAuth: { kv: env.METRICS_KV, envKeysCsv: env.B2B_API_KEYS, d1: env.COMMERCE_DB },
    reliabilityIndex,
    orderStore,
    executeTool: async (toolName: string, args: Record<string, unknown>, paymentChannel: "free" | "x402" | "b2b_api_key" | "disabled_dev") => {
      const ctx: ProviderContext = {
        cache: env.CACHE_KV ? new CloudflareKvCache(env.CACHE_KV) : fallbackCache,
        fetchImpl: deps.fetchImpl,
        hilmaApiKey: env.HILMA_API_KEY
      };
      return executeTool(toolName, args, ctx, {
        telemetry: paymentChannel === "x402" ? undefined : telemetry,
        paymentChannel,
        signingSecret: env.AUDIT_SIGNING_SECRET
      });
    }
  };

  if (request.method === "GET" && url.pathname === "/.well-known/agent-card.json") {
    return jsonResponse(
      {
        ...buildAgentCardManifest(url.origin, SERVICE_META, x402Config, gatewayTools),
        iconUrl: SERVICE_META.iconUrl
      },
      200,
      { "Cache-Control": "public, max-age=300" }
    );
  }

  const gatewayRes = await handleX402GatewayRoute(request, gatewayOpts);
  if (gatewayRes) return gatewayRes;

  if (request.method === "GET" && url.pathname === "/preview") {
    return new Response(KYB_FREE_TOOL_HTML, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" }
    });
  }

  if (request.method === "GET" && url.pathname === "/") {
    const accept = request.headers.get("accept") ?? "";
    if (accept.includes("text/html")) {
      return new Response(KYB_FREE_TOOL_HTML, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8", Vary: "Accept" }
      });
    }
    return jsonResponse(
      {
        service: SERVICE_META.serviceId,
        version: SERVICE_VERSION,
        x402Version: 2,
        network: toCaip2Network(x402Config.network),
        endpoints: {
          previewHtml: `${url.origin}/preview`,
          mcp: `${url.origin}/mcp`,
          x402Manifest: `${url.origin}/.well-known/x402`,
          agentCard: `${url.origin}/.well-known/agent-card.json`,
          openapi: `${url.origin}/openapi.json`,
          llmsTxt: `${url.origin}/llms.txt`,
          health: `${url.origin}/health`
        }
      },
      200,
      { Vary: "Accept" }
    );
  }

  if (request.method === "POST" && url.pathname === "/api/free-preview") {
    const ip = request.headers.get("cf-connecting-ip") ?? "anon";
    const now = Date.now();
    const cur = freeRateCache.get(ip);
    const active = cur && cur.resetAt > now ? cur : { count: 0, resetAt: now + 3_600_000 };
    if (active.count >= 15) {
      return jsonResponse(
        { ok: false, error: "Free preview rate limit (15/hour) reached. Use Apify or x402 /mcp for unlimited runs." },
        429
      );
    }
    freeRateCache.set(ip, { count: active.count + 1, resetAt: active.resetAt });

    const body = (await request.json().catch(() => null)) as { rows?: FiInputRow[] } | null;
    if (!body?.rows || !Array.isArray(body.rows) || body.rows.length === 0) {
      return jsonResponse({ ok: false, error: "rows array (1-5 items) is required." }, 400);
    }

    const ctx: ProviderContext = {
      cache: env.CACHE_KV ? new CloudflareKvCache(env.CACHE_KV) : fallbackCache,
      fetchImpl: deps.fetchImpl,
      hilmaApiKey: env.HILMA_API_KEY
    };
    const previewRes = await resolveFiCompanyBatch(
      {
        clientId: `web-preview-${ip}`,
        rows: body.rows.slice(0, 5),
        previewOnly: true,
        previewLimit: 5
      },
      { providerContext: ctx }
    );
    return jsonResponse({ ok: true, ...previewRes }, 200);
  }

  if (request.method === "GET" && url.pathname === "/health") {
    return jsonResponse({
      status: "ok",
      service: "nordic-kyb-mcp",
      version: SERVICE_VERSION,
      build_sha: env.BUILD_SHA ?? "dev",
      policy_version: env.POLICY_VERSION ?? "2026-stage-a",
      payment: {
        protocol: "x402",
        x402Version: 2,
        network: x402Config.network,
        caip2Network: toCaip2Network(x402Config.network),
        bazaarEnabled: true,
        facilitator: x402Config.facilitatorUrl,
        facilitatorProvider: x402Config.facilitatorProvider ?? "payai",
        enabled: x402Config.enabled && isValidRecipientAddress(x402Config.recipientAddress)
      },
      discoveryEndpoints: [
        "/.well-known/x402",
        "/.well-known/agent-card.json",
        "/openapi.json",
        "/llms.txt"
      ]
    });
  }

  if (request.method === "GET" && url.pathname === "/.well-known/mcp/server-card.json") {
    return jsonResponse({
      name: "nordic-kyb-mcp",
      version: SERVICE_VERSION,
      iconUrl: SERVICE_META.iconUrl,
      transport: "streamable-http",
      endpoint: `${url.origin}/mcp`,
      payment: {
        protocol: "x402",
        currency: "USDC",
        network: x402Config.network
      },
      tools: NORDIC_KYB_TOOLS.map((t) => ({
        name: t.name,
        priceUsd: t.priceUsd,
        description: t.description
      }))
    });
  }

  const mcpRes = await handleMcpJsonRpcRoute(request, gatewayOpts);
  if (mcpRes) return mcpRes;

  return jsonResponse({ error: "Not found" }, 404);
}

export default {
  fetch(request: Request, env: WorkerEnv) {
    return handleWorkerRequest(request, env);
  }
};
