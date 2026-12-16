import {
  buildBazaarExtension,
  buildPaymentResponseHeaders,
  buildX402Requirement,
  CloudflareKvCache,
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
  MemoryTtlCache,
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
import {
  getCustomToolDemandStatus,
  recordCustomToolDemand,
  REQUEST_CUSTOM_TOOL_SCHEMA
} from "./core/demand-capture.js";
import { executeGlobalPeppolTool, GLOBAL_PEPPOL_TOOLS, type GlobalPeppolContext } from "./mcp/server.js";
import { PEPPOL_FREE_TOOL_HTML } from "./web-ui.js";

export const SERVICE_VERSION = "0.4.3";

const SERVICE_META: X402GatewayServiceMeta = {
  serviceId: "global-peppol-einvoice-mcp",
  serviceName: "Global Peppol PINT & E-Invoice SML/SMP Validator MCP",
  version: SERVICE_VERSION,
  provider: "Heimo Studio (Nordic Verify)",
  description:
    "Live Peppol SML/SMP participant & profile lookup (EU + APAC), Peppol PINT/BIS/XRechnung/CII XML validator, and 2026-2027 e-invoicing mandate router.",
  tags: ["peppol", "einvoice", "pint", "sml", "smp", "xrechnung", "cii", "mcp", "x402"],
  apifyUrl: "https://apify.com/nordic-verify/global-peppol-einvoice-mcp",
  freeWebToolUrl: "https://peppol.heimostudio.com/"
};

const TOOL_EXAMPLES: Record<string, Record<string, unknown>> = {
  check_peppol_coverage: { country: "AU", participantId: "0151:51824753556" },
  lookup_peppol_participant: { participantId: "0151:51824753556", requiredProfile: "PINT_ANZ", network: "production" },
  validate_global_einvoice: {
    xmlPayload: "<Invoice><cbc:CustomizationID>urn:peppol:pint:billing-1@aunz-1</cbc:CustomizationID><cbc:ID>INV-1</cbc:ID></Invoice>",
    expectedProfile: "AUTO"
  },
  get_einvoice_mandate_route: { country: "MY" },
  request_custom_tool: {
    goal: "onboard_supplier",
    country: "DE",
    desired_output_type: "company_registry_status",
    price_band_usd: "0.05_to_0.15",
    expected_frequency: "weekly"
  }
};

const TOOL_EXAMPLE_OUTPUTS: Record<string, Record<string, unknown>> = {
  check_peppol_coverage: {
    ok: true,
    mandateCountriesCount: 18,
    participantIdValidFormat: true,
    countryMandatePreview: { country: "AU", mandateStatus: "VOLUNTARY_B2B_AND_B2G" }
  },
  lookup_peppol_participant: {
    ok: true,
    available: true,
    order_id: "ord_7b8c9d0e1f2a3b4c",
    lookupStatus: "verified_registered",
    participantId: "0151:51824753556",
    registered: true,
    profiles: ["INVOICE_RESPONSE", "PINT_ANZ"],
    requiredProfile: "PINT_ANZ",
    profileSupported: true,
    recommendedNextStep: "PROCEED",
    sources_status: { sml_dns: "ok", smp_http: "ok", peppol_directory: "ok" }
  },
  validate_global_einvoice: {
    ok: true,
    valid: true,
    detectedFormat: "PEPPOL_PINT",
    errors: [],
    summary: { invoiceNumber: "INV-1", currency: "AUD", declaredGrossTotal: 110 }
  },
  get_einvoice_mandate_route: {
    ok: true,
    country: "MY",
    mandateStatus: "MANDATORY_PHASED",
    requiredProfile: "PINT_MY",
    defaultIcd: "0230"
  },
  request_custom_tool: {
    ok: true,
    request_id: "req_1a2b3c4d5e6f7a8b",
    status: "recorded",
    deduplicated: false,
    existing_match: null,
    policy: "Free structured demand capture only. No reservation fee or automatic billing."
  }
};

const LOOKUP_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  required: ["ok", "available", "order_id", "lookupStatus", "participantId", "registered", "profiles", "recommendedNextStep"],
  properties: {
    ok: { type: "boolean" },
    available: { type: "boolean" },
    order_id: { type: "string" },
    lookupStatus: { enum: ["verified_registered", "verified_not_registered", "sml_unavailable", "smp_unavailable"] },
    participantId: { type: "string" },
    registered: { type: "boolean" },
    profiles: { type: "array", items: { type: "string" } },
    requiredProfile: { type: ["string", "null"] },
    profileSupported: { type: ["boolean", "null"] },
    recommendedNextStep: { enum: ["PROCEED", "RETRY_LATER", "MANUAL_REVIEW_QUEUE"] },
    next_action: { type: "object" }
  }
};

function getGatewayTools(): X402GatewayToolSpec[] {
  const core = GLOBAL_PEPPOL_TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    priceUsd: t.priceUsd,
    jsonSchema: t.jsonSchema as Record<string, unknown>,
    ...(t.name === "lookup_peppol_participant" ? { outputSchema: LOOKUP_OUTPUT_SCHEMA } : {}),
    exampleInput: TOOL_EXAMPLES[t.name] ?? {},
    exampleOutput: TOOL_EXAMPLE_OUTPUTS[t.name]
  }));
  return [
    ...core,
    {
      name: "request_custom_tool",
      description:
        "FREE ($0.00). Submit a structured missing compliance/data request (goal, country, desired_output_type, optional price_band_usd). No PII, XML, or credentials.",
      priceUsd: 0,
      jsonSchema: REQUEST_CUSTOM_TOOL_SCHEMA as unknown as Record<string, unknown>,
      exampleInput: TOOL_EXAMPLES.request_custom_tool ?? {},
      exampleOutput: TOOL_EXAMPLE_OUTPUTS.request_custom_tool
    }
  ];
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
    executeTool: async (toolName, args, paymentChannel) => {
      const cache = env.CACHE_KV ? new CloudflareKvCache(env.CACHE_KV) : fallbackCache;
      if (toolName === "request_custom_tool") {
        const res = await recordCustomToolDemand(args, {
          cache,
          telemetry,
          toolVersion: SERVICE_VERSION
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
  });
  if (gatewayRes) return gatewayRes;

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
      transport: "streamable-http",
      endpoint: `${url.origin}/mcp`,
      payment: {
        protocol: "x402",
        currency: "USDC",
        network: x402Config.network
      },
      tools: GLOBAL_PEPPOL_TOOLS.map((t) => ({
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
          serverInfo: { name: "global-peppol-einvoice-mcp", version: SERVICE_VERSION }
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
          tools: GLOBAL_PEPPOL_TOOLS.map((t) => {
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
      const toolEntry = GLOBAL_PEPPOL_TOOLS.find((t) => t.name === toolName);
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

      const ctx: GlobalPeppolContext = {
        cache: env.CACHE_KV ? new CloudflareKvCache(env.CACHE_KV) : fallbackCache,
        fetchImpl: deps.fetchImpl
      };
      const result = await executeGlobalPeppolTool(toolName, toolArgs, ctx, {
        telemetry: paymentChannel === "x402" ? undefined : telemetry,
        paymentChannel
      });

      const extraHeaders: Record<string, string> = {};
      if (paymentChannel === "x402" && result.ok && result.billable && paymentHeader && requirement) {
        const settler =
          deps.settler ?? createFacilitatorSettler(x402Config, deps.fetchImpl);
        const settlement = await settler(paymentHeader, requirement);
        if (!settlement.settled) {
          await result.onSettlementFailed?.(settlement.reason);
          return create402Response(
            requirement,
            settlement.reason ?? "Payment settlement failed; tool result withheld"
          );
        }
        await result.onSettlementConfirmed?.(settlement.txHash);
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
          cacheHit: Boolean(result.payload.cached),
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
