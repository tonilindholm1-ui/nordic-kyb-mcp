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
  InMemoryD1Database,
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
  type X402GatewayRouteOptions,
  type X402GatewayToolSpec,
  type X402Settler,
  type X402Verifier
} from "@jarvis-marketplace/mcp-kit";
import {
  getCustomToolDemandStatus,
  recordCustomToolDemand
} from "./core/demand-capture.js";
import {
  GLOBAL_PEPPOL_CANONICAL_TOOLS,
  GLOBAL_PEPPOL_SERVICE_META,
  GLOBAL_PEPPOL_SERVICE_VERSION
} from "./core/tool-specs.js";
import { executeGlobalPeppolTool, type GlobalPeppolContext } from "./mcp/server.js";
import { PEPPOL_FREE_TOOL_HTML } from "./web-ui.js";

export const SERVICE_VERSION = GLOBAL_PEPPOL_SERVICE_VERSION;

const SERVICE_META = GLOBAL_PEPPOL_SERVICE_META;

function getGatewayTools(): X402GatewayToolSpec[] {
  return toGatewayToolSpecs(GLOBAL_PEPPOL_CANONICAL_TOOLS);
}

export interface WorkerEnv {
  CACHE_KV?: KvNamespaceLike;
  METRICS_KV?: KvNamespaceLike;
  COMMERCE_DB?: D1DatabaseLike;
  BUILD_SHA?: string;
  POLICY_VERSION?: string;
  METRICS_ADMIN_TOKEN?: string;
  B2B_API_KEYS?: string;
  X402_ENABLED?: string;
  X402_NETWORK?: "base" | "base-sepolia";
  X402_RECIPIENT_ADDRESS?: string;
  X402_FACILITATOR_URL?: string;
  X402_CDP_FACILITATOR_URL?: string;
  CDP_API_KEY_ID?: string;
  CDP_API_KEY_SECRET?: string;
}

export interface WorkerDeps {
  fetchImpl?: typeof fetch;
  verifier?: X402Verifier;
  settler?: X402Settler;
  telemetry?: TelemetrySink;
  metricsStore?: SettlementMetricsStore;
  d1?: D1DatabaseLike;
}

const fallbackCache = new MemoryTtlCache({ maxEntries: 500 });
const fallbackD1 = new InMemoryD1Database();
const fallbackOrderStore = new D1OrderReceiptStore(fallbackD1);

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
  const telemetry = deps.telemetry ?? new ConsoleJsonTelemetry();
  const d1 = deps.d1 ?? env.COMMERCE_DB;
  const orderStore = d1 ? new D1OrderReceiptStore(d1) : fallbackOrderStore;
  const metricsStore =
    deps.metricsStore ??
    (d1
      ? new D1SettlementMetricsStore(d1, SERVICE_META.serviceId)
      : env.METRICS_KV
        ? new KvSettlementMetricsStore(env.METRICS_KV, SERVICE_META.serviceId)
        : undefined);
  const reliabilityIndex = d1
    ? new D1ReliabilityIndexStore(d1)
    : env.METRICS_KV
      ? new KvReliabilityIndexStore(env.METRICS_KV)
      : undefined;

  const gatewayOpts: X402GatewayRouteOptions = {
    meta: SERVICE_META,
    config: x402Config,
    tools: getGatewayTools(),
    fetchImpl: deps.fetchImpl,
    verifier: deps.verifier,
    settler: deps.settler,
    telemetry,
    metricsStore,
    metricsAdminToken: env.METRICS_ADMIN_TOKEN,
    b2bAuth: { kv: env.METRICS_KV, d1, envKeysCsv: env.B2B_API_KEYS },
    reliabilityIndex,
    d1,
    orderStore,
    executeTool: async (toolName, args, paymentChannel) => {
      const cache = env.CACHE_KV ? new CloudflareKvCache(env.CACHE_KV) : fallbackCache;
      if (toolName === "request_custom_tool") {
        const res = await recordCustomToolDemand(args, {
          cache,
          telemetry,
          toolVersion: SERVICE_VERSION,
          d1,
          serviceId: SERVICE_META.serviceId
        });
        return { ok: res.ok, billable: false, payload: res.payload };
      }
      const ctx: GlobalPeppolContext = {
        cache,
        fetchImpl: deps.fetchImpl
      };
      return executeGlobalPeppolTool(toolName, args, ctx, {
        telemetry,
        paymentChannel
      });
    }
  };

  if (request.method === "GET" && url.pathname === "/.well-known/agent-card.json") {
    return jsonResponse(
      {
        ...buildAgentCardManifest(url.origin, SERVICE_META, x402Config, gatewayOpts.tools),
        iconUrl: SERVICE_META.iconUrl
      },
      200,
      { "Cache-Control": "public, max-age=300" }
    );
  }

  const gatewayRes = await handleX402GatewayRoute(request, gatewayOpts);
  if (gatewayRes) return gatewayRes;

  const mcpRes = await handleMcpJsonRpcRoute(request, gatewayOpts);
  if (mcpRes) return mcpRes;

  if (request.method === "GET" && url.pathname.startsWith("/tools/request_custom_tool/status/")) {
    const reqId = url.pathname.slice("/tools/request_custom_tool/status/".length).replace(/\/+$/, "");
    const cache = env.CACHE_KV ? new CloudflareKvCache(env.CACHE_KV) : fallbackCache;
    const statusRec = await getCustomToolDemandStatus(reqId, cache);
    if (!statusRec) {
      return jsonResponse({ ok: false, error: { code: "NOT_FOUND", message: "Request ID not found" } }, 404);
    }
    return jsonResponse({ ok: true, ...statusRec }, 200);
  }

  if (request.method === "GET" && url.pathname === "/") {
    return new Response(PEPPOL_FREE_TOOL_HTML, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" }
    });
  }

  if (request.method === "POST" && url.pathname === "/api/free-check") {
    const ip = request.headers.get("cf-connecting-ip") ?? "anon";
    const rlKey = `free-rl:${ip}`;
    const count = (await fallbackCache.get<number>(rlKey)) ?? 0;
    if (count >= 15) {
      return jsonResponse({ ok: false, error: "Free rate limit (15/hour) reached. Use Apify or x402 /mcp for unlimited checks." }, 429);
    }
    await fallbackCache.set(rlKey, count + 1, 3600);
    const body = (await request.json().catch(() => null)) as { participantId?: string; requiredProfile?: string } | null;
    if (!body?.participantId) {
      return jsonResponse({ ok: false, error: "participantId is required" }, 400);
    }
    const ctx: GlobalPeppolContext = {
      cache: env.CACHE_KV ? new CloudflareKvCache(env.CACHE_KV) : fallbackCache,
      fetchImpl: deps.fetchImpl
    };
    const res = await executeGlobalPeppolTool(
      "lookup_peppol_participant",
      { participantId: body.participantId, requiredProfile: body.requiredProfile },
      ctx,
      { paymentChannel: "free" }
    );
    return jsonResponse(res.payload, res.ok ? 200 : 400);
  }

  if (request.method === "GET" && url.pathname === "/health") {
    return jsonResponse({
      status: "ok",
      service: "global-peppol-einvoice-mcp",
      version: SERVICE_VERSION,
      build_sha: env.BUILD_SHA ?? "dev",
      policy_version: env.POLICY_VERSION ?? "2026-12-17-a2a-v2",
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
      name: "global-peppol-einvoice-mcp",
      version: SERVICE_VERSION,
      iconUrl: SERVICE_META.iconUrl,
      transport: "streamable-http",
      endpoint: `${url.origin}/mcp`,
      payment: {
        protocol: "x402",
        currency: "USDC",
        network: x402Config.network
      },
      tools: GLOBAL_PEPPOL_CANONICAL_TOOLS.map((t) => ({
        name: t.name,
        priceUsd: t.priceUsd,
        description: t.description
      }))
    });
  }

  return jsonResponse({ error: "Not found" }, 404);
}

export default {
  fetch(request: Request, env: WorkerEnv) {
    return handleWorkerRequest(request, env);
  }
};
