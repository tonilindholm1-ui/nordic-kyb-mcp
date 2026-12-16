import {
  buildBazaarExtension,
  buildPaymentResponseHeaders,
  buildX402Requirement,
  ConsoleJsonTelemetry,
  create402Response,
  createFacilitatorSettler,
  createFacilitatorVerifier,
  extractX402Header,
  handleX402GatewayRoute,
  isValidRecipientAddress,
  type KvNamespaceLike,
  KvReliabilityIndexStore,
  KvSettlementMetricsStore,
  resolveX402ConfigFromEnv,
  type SettlementMetricsStore,
  type TelemetrySink,
  toCaip2Network,
  X402_CORS_HEADERS,
  type X402Config,
  type X402GatewayServiceMeta,
  type X402GatewayToolSpec,
  type X402Settler,
  type X402Verifier
} from "@jarvis-marketplace/mcp-kit";
import { EUDR_TOOLS, executeEudrTool } from "./mcp/server.js";
import { EUDR_FREE_TOOL_HTML } from "./web-ui.js";

export const SERVICE_VERSION = "0.4.1";

const SERVICE_META: X402GatewayServiceMeta = {
  serviceId: "eudr-compliance-mcp",
  serviceName: "EUDR Pre-Flight Compliance & TRACES GeoJSON Validator MCP",
  version: SERVICE_VERSION,
  provider: "Heimo Studio (Nordic Verify)",
  description:
    "EU Deforestation Regulation (EU) 2023/1115 & (EU) 2025/2650 Annex I HS/CN scope, (EU) 2025/1093 country risk tiers, and EU TRACES WGS84 GeoJSON validator.",
  tags: ["eudr", "deforestation", "traces", "geojson", "esg", "compliance", "mcp", "x402"],
  apifyUrl: "https://apify.com/nordic-verify/eudr-compliance-mcp",
  freeWebToolUrl: "https://eudr.heimostudio.com/"
};

const TOOL_EXAMPLES: Record<string, Record<string, unknown>> = {
  check_eudr_coverage: {},
  check_eudr_cn_scope: { cnCode: "151110" },
  get_eudr_country_risk: { countryCode: "MY" },
  validate_eudr_geojson: {
    commodity: "oil_palm",
    geojson: {
      type: "Polygon",
      coordinates: [
        [
          [101.686855, 3.139003],
          [101.690855, 3.139003],
          [101.690855, 3.142003],
          [101.686855, 3.142003],
          [101.686855, 3.139003]
        ]
      ]
    }
  },
  eudr_preflight_assessment: { cnCode: "151110", countryCode: "MY", enterpriseSize: "MEDIUM_OR_LARGE" }
};

function getGatewayTools(): X402GatewayToolSpec[] {
  return EUDR_TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    priceUsd: t.priceUsd,
    jsonSchema: t.jsonSchema as Record<string, unknown>,
    exampleInput: TOOL_EXAMPLES[t.name] ?? {}
  }));
}

export interface WorkerEnv {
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

const freeRateCache = new Map<string, { count: number; resetAt: number }>();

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
  const metricsStore =
    deps.metricsStore ??
    (env.METRICS_KV ? new KvSettlementMetricsStore(env.METRICS_KV, SERVICE_META.serviceId) : undefined);
  const reliabilityIndex = env.METRICS_KV ? new KvReliabilityIndexStore(env.METRICS_KV) : undefined;

  const gatewayRes = await handleX402GatewayRoute(request, {
    meta: SERVICE_META,
    config: x402Config,
    tools: getGatewayTools(),
    fetchImpl: deps.fetchImpl,
    verifier: deps.verifier,
    settler: deps.settler,
    telemetry,
    metricsStore,
    metricsAdminToken: env.METRICS_ADMIN_TOKEN,
    b2bAuth: { kv: env.METRICS_KV, envKeysCsv: env.B2B_API_KEYS },
    reliabilityIndex,
    executeTool: async (toolName, args, paymentChannel) =>
      executeEudrTool(toolName, args, {
        telemetry: paymentChannel === "x402" ? undefined : telemetry,
        paymentChannel
      })
  });
  if (gatewayRes) return gatewayRes;

  if (request.method === "GET" && url.pathname === "/") {
    return new Response(EUDR_FREE_TOOL_HTML, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" }
    });
  }

  if (request.method === "POST" && url.pathname === "/api/free-check") {
    const ip = request.headers.get("cf-connecting-ip") ?? "anon";
    const now = Date.now();
    const cur = freeRateCache.get(ip);
    const active = cur && cur.resetAt > now ? cur : { count: 0, resetAt: now + 3_600_000 };
    if (active.count >= 15) {
      return jsonResponse({ ok: false, error: "Free rate limit (15/hour) reached. Use Apify or x402 /mcp for unlimited batch checks." }, 429);
    }
    freeRateCache.set(ip, { count: active.count + 1, resetAt: active.resetAt });

    const body = (await request.json().catch(() => null)) as {
      cnCode?: string;
      countryCode?: string;
      geojson?: { type?: string; features?: unknown[] };
    } | null;
    if (!body?.cnCode || !body?.countryCode) {
      return jsonResponse({ ok: false, error: "cnCode and countryCode are required" }, 400);
    }
    if (body.geojson?.type === "FeatureCollection" && Array.isArray(body.geojson.features) && body.geojson.features.length > 3) {
      return jsonResponse({
        ok: false,
        error: "Free web preview is limited to max 3 GeoJSON features. Use Apify Store or x402 /mcp for up to 500 features per batch."
      }, 400);
    }
    const res = await executeEudrTool(
      "eudr_preflight_assessment",
      { cnCode: body.cnCode, countryCode: body.countryCode, geojson: body.geojson },
      { paymentChannel: "free" }
    );
    return jsonResponse(res.payload, res.ok ? 200 : 400);
  }

  if (request.method === "GET" && url.pathname === "/health") {
    return jsonResponse({
      status: "ok",
      service: "eudr-compliance-mcp",
      version: SERVICE_VERSION,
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
      name: "eudr-compliance-mcp",
      version: SERVICE_VERSION,
      transport: "streamable-http",
      endpoint: `${url.origin}/mcp`,
      payment: {
        protocol: "x402",
        currency: "USDC",
        network: x402Config.network
      },
      tools: EUDR_TOOLS.map((t) => ({
        name: t.name,
        priceUsd: t.priceUsd,
        description: t.description
      }))
    });
  }

  if (request.method === "POST" && url.pathname === "/mcp") {
    let rpc: JsonRpcRequest;
    try {
      rpc = (await request.json()) as JsonRpcRequest;
    } catch {
      return jsonResponse(
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: invalid JSON" } },
        400
      );
    }

    const id = rpc.id ?? null;

    if (rpc.method === "initialize") {
      return jsonResponse({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "eudr-compliance-mcp", version: SERVICE_VERSION }
        }
      });
    }

    if (rpc.method === "ping") {
      return jsonResponse({ jsonrpc: "2.0", id, result: {} });
    }

    if (rpc.method === "notifications/initialized") {
      return new Response(null, { status: 202 });
    }

    if (rpc.method === "tools/list") {
      return jsonResponse({
        jsonrpc: "2.0",
        id,
        result: {
          tools: EUDR_TOOLS.map((t) => {
            const annotations = (t as { annotations?: Record<string, unknown> }).annotations;
            return {
              name: t.name,
              description: t.description,
              inputSchema: t.jsonSchema,
              ...(annotations ? { annotations } : {})
            };
          })
        }
      });
    }

    if (rpc.method === "tools/call") {
      const toolName = String(rpc.params?.name ?? "");
      const toolArgs = rpc.params?.arguments ?? {};
      const toolEntry = EUDR_TOOLS.find((t) => t.name === toolName);
      const telemetry = deps.telemetry ?? new ConsoleJsonTelemetry();

      let paymentChannel: "free" | "x402" | "disabled_dev" =
        !toolEntry || toolEntry.priceUsd === 0 ? "free" : "disabled_dev";
      let paymentHeader: string | null = null;
      let requirement: ReturnType<typeof buildX402Requirement> | null = null;

      if (toolEntry && toolEntry.priceUsd > 0 && x402Config.enabled) {
        if (!isValidRecipientAddress(x402Config.recipientAddress)) {
          return jsonResponse(
            {
              jsonrpc: "2.0",
              id,
              error: { code: -32002, message: "x402 recipientAddress is not configured (zero address)" }
            },
            503
          );
        }
        const bazaar = buildBazaarExtension({
          inputSchema: toolEntry.jsonSchema as Record<string, unknown>,
          exampleInput: TOOL_EXAMPLES[toolEntry.name] ?? {}
        });
        const challengeOpts = {
          resourceUrl: url.toString(),
          description: toolEntry.description,
          serviceName: SERVICE_META.serviceName,
          tags: SERVICE_META.tags,
          bazaar
        };
        requirement = buildX402Requirement({
          config: x402Config,
          priceUsd: toolEntry.priceUsd,
          resource: url.toString(),
          description: `Execute ${toolEntry.name}`
        });
        paymentHeader = extractX402Header(request.headers);
        if (!paymentHeader) {
          return create402Response(requirement, undefined, challengeOpts);
        }
        const verifier =
          deps.verifier ?? createFacilitatorVerifier(x402Config, deps.fetchImpl);
        const verification = await verifier(paymentHeader, requirement);
        if (!verification.valid) {
          return create402Response(requirement, verification.reason, challengeOpts);
        }
        paymentChannel = "x402";
      }

      const result = await executeEudrTool(toolName, toolArgs, {
        telemetry: paymentChannel === "x402" ? undefined : telemetry,
        paymentChannel
      });

      const extraHeaders: Record<string, string> = {};
      if (paymentChannel === "x402" && result.ok && result.billable && paymentHeader && requirement) {
        const settler =
          deps.settler ?? createFacilitatorSettler(x402Config, deps.fetchImpl);
        const settlement = await settler(paymentHeader, requirement);
        if (!settlement.settled) {
          return create402Response(
            requirement,
            settlement.reason ?? "Payment settlement failed; tool result withheld"
          );
        }
        Object.assign(
          extraHeaders,
          buildPaymentResponseHeaders({
            settled: true,
            txHash: settlement.txHash,
            network: x402Config.network,
            extensionResponses: settlement.extensionResponses
          })
        );
        telemetry.record({
          timestamp: new Date().toISOString(),
          tool: toolName,
          durationMs: 0,
          cacheHit: false,
          success: true,
          paymentChannel: "x402",
          amountUsd: toolEntry?.priceUsd ?? 0,
          txHash: settlement.txHash
        });
        try {
          await metricsStore?.recordSettlement({
            timestamp: new Date().toISOString(),
            tool: toolName,
            route: "mcp",
            amountUsd: toolEntry?.priceUsd ?? 0,
            txHash: settlement.txHash,
            orderId: typeof result.payload.order_id === "string" ? result.payload.order_id : undefined,
            network: toCaip2Network(x402Config.network),
            cacheHit: Boolean(result.payload.cached)
          });
        } catch {
          // Fail-open
        }
      }

      return jsonResponse(
        {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(result.payload) }],
            isError: !result.ok
          }
        },
        200,
        extraHeaders
      );
    }

    return jsonResponse(
      { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${rpc.method}` } },
      404
    );
  }

  return jsonResponse({ error: "Not found" }, 404);
}

export default {
  fetch(request: Request, env: WorkerEnv) {
    return handleWorkerRequest(request, env);
  }
};
