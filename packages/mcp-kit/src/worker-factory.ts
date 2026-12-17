import { CloudflareKvCache, MemoryTtlCache, type CacheStore, type KvNamespaceLike } from "./cache.js";
import {
  D1OrderReceiptStore,
  D1ReliabilityIndexStore,
  D1SettlementMetricsStore,
  InMemoryD1Database,
  type D1DatabaseLike
} from "./d1-store.js";
import {
  KvSettlementMetricsStore,
  MemorySettlementMetricsStore,
  type SettlementMetricsStore
} from "./metrics-store.js";
import {
  isValidRecipientAddress,
  resolveX402ConfigFromEnv,
  toCaip2Network,
  X402_CORS_HEADERS,
  type X402Config,
  type X402Settler,
  type X402Verifier
} from "./payments/x402.js";
import {
  handleMcpJsonRpcRoute,
  handleX402GatewayRoute,
  type X402GatewayRouteOptions,
  type X402GatewayServiceMeta,
  type X402GatewayToolResult,
  type X402GatewayToolSpec
} from "./payments/x402-gateway.js";
import {
  KvReliabilityIndexStore,
  MemoryReliabilityIndexStore,
  type ReliabilityIndexStore
} from "./reliability-index.js";
import { ConsoleJsonTelemetry, type PaymentChannel, type TelemetrySink } from "./telemetry.js";

export interface FactoryToolDefinition extends X402GatewayToolSpec {
  annotations?: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}

export interface FactoryWorkerEnv {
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

export interface FactoryWorkerDeps {
  fetchImpl?: typeof fetch;
  verifier?: X402Verifier;
  settler?: X402Settler;
  telemetry?: TelemetrySink;
  metricsStore?: SettlementMetricsStore;
  reliabilityIndex?: ReliabilityIndexStore;
  d1?: D1DatabaseLike;
  orderStore?: D1OrderReceiptStore;
}

export interface CreateMcpX402WorkerOptions<TEnv extends FactoryWorkerEnv = FactoryWorkerEnv> {
  meta: X402GatewayServiceMeta;
  tools: readonly FactoryToolDefinition[];
  landingHtml?: string;
  executeTool: (params: {
    toolName: string;
    args: Record<string, unknown>;
    paymentChannel: PaymentChannel;
    cache: CacheStore;
    env: TEnv;
    fetchImpl?: typeof fetch;
    telemetry: TelemetrySink;
    reliabilityIndex: ReliabilityIndexStore;
  }) => Promise<X402GatewayToolResult>;
}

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

/**
 * Reusable Heimo Studio Tool Factory worker handler.
 * Wires CORS, x402 v2 discovery manifests, REST /tools/*, hybrid B2B API keys,
 * Streamable HTTP /mcp, KV settlement metrics, and GDPR-clean Reliability Index.
 */
export function createMcpX402WorkerHandler<TEnv extends FactoryWorkerEnv = FactoryWorkerEnv>(
  opts: CreateMcpX402WorkerOptions<TEnv>
) {
  const fallbackCache = new MemoryTtlCache({ maxEntries: 500 });
  const fallbackD1 = new InMemoryD1Database();
  const fallbackOrderStore = new D1OrderReceiptStore(fallbackD1);
  const fallbackMetricsStore = new MemorySettlementMetricsStore(opts.meta.serviceId);
  const fallbackReliabilityIndex = new MemoryReliabilityIndexStore();

  return async function handleWorkerRequest(
    request: Request,
    env: TEnv = {} as TEnv,
    deps: FactoryWorkerDeps = {}
  ): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: X402_CORS_HEADERS });
    }

    const url = new URL(request.url);
    const x402Config: X402Config = resolveX402ConfigFromEnv(env);
    const telemetry = deps.telemetry ?? new ConsoleJsonTelemetry();
    const cache: CacheStore = env.CACHE_KV ? new CloudflareKvCache(env.CACHE_KV) : fallbackCache;
    const d1 = deps.d1 ?? env.COMMERCE_DB;
    const orderStore = deps.orderStore ?? (d1 ? new D1OrderReceiptStore(d1) : fallbackOrderStore);
    const metricsStore =
      deps.metricsStore ??
      (d1
        ? new D1SettlementMetricsStore(d1, opts.meta.serviceId)
        : env.METRICS_KV
          ? new KvSettlementMetricsStore(env.METRICS_KV, opts.meta.serviceId)
          : fallbackMetricsStore);
    const reliabilityIndex =
      deps.reliabilityIndex ??
      (d1
        ? new D1ReliabilityIndexStore(d1)
        : env.METRICS_KV
          ? new KvReliabilityIndexStore(env.METRICS_KV)
          : fallbackReliabilityIndex);
    const b2bAuth = { kv: env.METRICS_KV, d1, envKeysCsv: env.B2B_API_KEYS };

    const gatewayOpts: X402GatewayRouteOptions = {
      meta: opts.meta,
      config: x402Config,
      tools: opts.tools,
      fetchImpl: deps.fetchImpl,
      verifier: deps.verifier,
      settler: deps.settler,
      telemetry,
      metricsStore,
      metricsAdminToken: env.METRICS_ADMIN_TOKEN,
      b2bAuth,
      reliabilityIndex,
      d1,
      orderStore,
      executeTool: (toolName, args, paymentChannel) =>
        opts.executeTool({
          toolName,
          args,
          paymentChannel,
          cache,
          env,
          fetchImpl: deps.fetchImpl,
          telemetry,
          reliabilityIndex
        })
    };

    const gatewayRes = await handleX402GatewayRoute(request, gatewayOpts);
    if (gatewayRes) return gatewayRes;

    const mcpRes = await handleMcpJsonRpcRoute(request, gatewayOpts);
    if (mcpRes) return mcpRes;

    if (request.method === "GET" && url.pathname === "/" && opts.landingHtml) {
      return new Response(opts.landingHtml, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" }
      });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResponse({
        status: "ok",
        service: opts.meta.serviceId,
        version: opts.meta.version,
        build_sha: env.BUILD_SHA ?? "dev",
        policy_version: env.POLICY_VERSION ?? "2026-12-17-a2a-v2",
        payment: {
          protocol: "x402",
          x402Version: 2,
          network: x402Config.network,
          caip2Network: toCaip2Network(x402Config.network),
          bazaarEnabled: true,
          b2bHybridAuth: true,
          facilitator: x402Config.facilitatorUrl,
          facilitatorProvider: x402Config.facilitatorProvider ?? "payai",
          enabled: x402Config.enabled && isValidRecipientAddress(x402Config.recipientAddress)
        },
        discoveryEndpoints: [
          "/.well-known/x402",
          "/.well-known/agent-card.json",
          "/openapi.json",
          "/llms.txt",
          "/reliability/index"
        ]
      });
    }

    if (request.method === "GET" && url.pathname === "/.well-known/mcp/server-card.json") {
      return jsonResponse({
        name: opts.meta.serviceId,
        version: opts.meta.version,
        transport: "streamable-http",
        endpoint: `${url.origin}/mcp`,
        payment: {
          protocol: "x402",
          currency: "USDC",
          network: x402Config.network
        },
        tools: opts.tools.map((t) => ({
          name: t.name,
          priceUsd: t.priceUsd,
          description: t.description
        }))
      });
    }

    return jsonResponse({ error: "Not found" }, 404);
  };
}
