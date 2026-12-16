import { verifyB2BApiKey } from "../b2b-auth.js";
import type { KvNamespaceLike } from "../cache.js";
import {
  createEmptyMetricsSummary,
  type SettlementMetricsStore
} from "../metrics-store.js";
import type { ReliabilityIndexStore } from "../reliability-index.js";
import type { TelemetrySink } from "../telemetry.js";
import {
  buildBazaarExtension,
  buildPaymentResponseHeaders,
  buildX402Requirement,
  create402Response,
  createFacilitatorSettler,
  createFacilitatorVerifier,
  extractX402Header,
  isValidRecipientAddress,
  toCaip2Network,
  usdToUsdcAtomic,
  X402_CORS_HEADERS,
  type X402Config,
  type X402Settler,
  type X402Verifier
} from "./x402.js";

export interface X402GatewayToolSpec {
  name: string;
  description: string;
  priceUsd: number;
  jsonSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  exampleInput: Record<string, unknown>;
  exampleOutput?: Record<string, unknown>;
  tags?: string[];
}

export interface X402GatewayServiceMeta {
  serviceId: string;
  serviceName: string;
  version: string;
  provider: string;
  description: string;
  tags: string[];
  apifyUrl: string;
  freeWebToolUrl?: string;
}

export interface X402GatewayToolResult {
  ok: boolean;
  billable: boolean;
  payload: Record<string, unknown>;
  onSettlementConfirmed?: (txHash?: string) => Promise<void> | void;
  onSettlementFailed?: (reason?: string) => Promise<void> | void;
}

export interface X402GatewayRouteOptions {
  meta: X402GatewayServiceMeta;
  config: X402Config;
  tools: readonly X402GatewayToolSpec[];
  fetchImpl?: typeof fetch;
  verifier?: X402Verifier;
  settler?: X402Settler;
  telemetry?: TelemetrySink;
  metricsStore?: SettlementMetricsStore;
  metricsAdminToken?: string;
  b2bAuth?: { kv?: KvNamespaceLike; envKeysCsv?: string };
  reliabilityIndex?: ReliabilityIndexStore;
  executeTool: (
    toolName: string,
    args: Record<string, unknown>,
    paymentChannel: "free" | "x402" | "b2b_api_key" | "disabled_dev"
  ) => Promise<X402GatewayToolResult>;
}

const USDC_CONTRACT_BY_NETWORK = {
  base: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  "base-sepolia": "0x036CbD53842c5426634e7929541eC2318f3dCF7e"
} as const;

function jsonGatewayResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...X402_CORS_HEADERS,
      ...extraHeaders
    }
  });
}

export function buildWellKnownX402Manifest(
  origin: string,
  meta: X402GatewayServiceMeta,
  config: X402Config,
  tools: readonly X402GatewayToolSpec[]
): Record<string, unknown> {
  const caip2 = toCaip2Network(config.network);
  return {
    version: 1,
    x402Version: 2,
    name: meta.serviceId,
    serviceName: meta.serviceName,
    provider: meta.provider,
    description: meta.description,
    url: origin,
    origin,
    payTo: config.recipientAddress,
    network: caip2,
    legacyNetwork: config.network,
    asset: USDC_CONTRACT_BY_NETWORK[config.network],
    facilitator: config.facilitatorUrl,
    facilitatorProvider:
      config.facilitatorProvider ??
      (config.facilitatorUrl.includes("payai.network") ? "payai" : "custom"),
    tags: meta.tags,
    openapi: `${origin}/openapi.json`,
    llms_txt: `${origin}/llms.txt`,
    agents_manifest: `${origin}/.well-known/agent-card.json`,
    mcp_endpoint: `${origin}/mcp`,
    resources: [`${origin}/mcp`, ...tools.map((t) => `${origin}/tools/${t.name}`)],
    services: tools.map((t) => ({
      name: t.name,
      url: `${origin}/tools/${t.name}`,
      method: "POST",
      priceUsd: t.priceUsd,
      amountAtomic: usdToUsdcAtomic(t.priceUsd),
      billingMode: t.priceUsd === 0 ? "free" : "x402",
      tags: t.tags ?? meta.tags,
      description: t.description
    }))
  };
}

export function buildAgentCardManifest(
  origin: string,
  meta: X402GatewayServiceMeta,
  config: X402Config,
  tools: readonly X402GatewayToolSpec[]
): Record<string, unknown> {
  return {
    name: meta.serviceName,
    description: meta.description,
    url: origin,
    version: meta.version,
    provider: {
      organization: meta.provider,
      url: meta.apifyUrl
    },
    capabilities: {
      streaming: false,
      pushNotifications: false,
      extensions: [
        {
          uri: "https://github.com/google-a2a/a2a-x402",
          description: "x402 v2 Base Mainnet USDC micropayments (CAIP-2 eip155:8453)",
          required: false
        }
      ]
    },
    authentication: {
      schemes: ["x402-v2", "x402-v1"],
      network: toCaip2Network(config.network),
      asset: USDC_CONTRACT_BY_NETWORK[config.network],
      payTo: config.recipientAddress
    },
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    skills: tools.map((t) => ({
      id: t.name,
      name: t.name,
      description: t.description,
      tags: t.tags ?? meta.tags,
      priceUsd: t.priceUsd,
      endpoint: `${origin}/tools/${t.name}`,
      examples: [t.exampleInput]
    })),
    interfaces: {
      mcp: `${origin}/mcp`,
      openapi: `${origin}/openapi.json`,
      x402: `${origin}/.well-known/x402`,
      llmsTxt: `${origin}/llms.txt`
    }
  };
}

export function buildOpenApiSpec(
  origin: string,
  meta: X402GatewayServiceMeta,
  config: X402Config,
  tools: readonly X402GatewayToolSpec[]
): Record<string, unknown> {
  const paths: Record<string, unknown> = {};
  const caip2 = toCaip2Network(config.network);
  const asset = USDC_CONTRACT_BY_NETWORK[config.network];

  for (const t of tools) {
    paths[`/tools/${t.name}`] = {
      post: {
        operationId: t.name,
        summary: t.name,
        description: t.description,
        tags: t.tags ?? meta.tags,
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: t.jsonSchema,
              example: t.exampleInput
            }
          }
        },
        responses: {
          "200": {
            description: "Deterministic JSON tool output",
            content: {
              "application/json": {
                schema: t.outputSchema ?? { type: "object" },
                example: t.exampleOutput ?? { ok: true }
              }
            }
          },
          ...(t.priceUsd > 0
            ? {
                "402": {
                  description: `Payment Required (${t.priceUsd} USD in Base USDC via x402 v2)`
                }
              }
            : {})
        },
        ...(t.priceUsd > 0
          ? {
              "x-x402": {
                version: 2,
                network: caip2,
                asset,
                amount: usdToUsdcAtomic(t.priceUsd),
                priceUsd: t.priceUsd,
                payTo: config.recipientAddress,
                facilitator: config.facilitatorUrl
              }
            }
          : {})
      }
    };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: meta.serviceName,
      version: meta.version,
      description: meta.description
    },
    servers: [{ url: origin }],
    paths
  };
}

export function buildLlmsTxt(
  origin: string,
  meta: X402GatewayServiceMeta,
  config: X402Config,
  tools: readonly X402GatewayToolSpec[]
): string {
  const lines = [
    `# ${meta.serviceName} (${meta.serviceId} v${meta.version})`,
    "",
    `> ${meta.description}`,
    "",
    "## Endpoints & Discovery",
    `- Direct REST Tools: \`POST ${origin}/tools/<tool_name>\``,
    `- MCP JSON-RPC 2.0: \`POST ${origin}/mcp\``,
    `- x402 Manifest: ${origin}/.well-known/x402`,
    `- A2A Agent Card: ${origin}/.well-known/agent-card.json`,
    `- OpenAPI 3.1: ${origin}/openapi.json`,
    `- Apify Store (fiat): ${meta.apifyUrl}`,
    ...(meta.freeWebToolUrl ? [`- Free Web Checker: ${meta.freeWebToolUrl}`] : []),
    "",
    "## Payment Protocol (x402 v2 + v1)",
    `- Network: \`${toCaip2Network(config.network)}\` (Base USDC \`${USDC_CONTRACT_BY_NETWORK[config.network]}\`)`,
    `- PayTo: \`${config.recipientAddress}\``,
    `- Facilitator: \`${config.facilitatorUrl}\``,
    "- Policy: No settlement/charge when upstream data is unavailable (`available: false`) or input validation fails.",
    "",
    "## Tools",
    ...tools.map(
      (t) =>
        `- \`POST /tools/${t.name}\` (${t.priceUsd === 0 ? "FREE" : `$${t.priceUsd.toFixed(2)} USDC`}): ${t.description}`
    )
  ];
  return lines.join("\n");
}

export async function handleX402GatewayRoute(
  request: Request,
  opts: X402GatewayRouteOptions
): Promise<Response | null> {
  const url = new URL(request.url);
  const origin = url.origin;

  if (request.method === "GET" && url.pathname === "/.well-known/x402") {
    return jsonGatewayResponse(
      buildWellKnownX402Manifest(origin, opts.meta, opts.config, opts.tools),
      200,
      { "Cache-Control": "public, max-age=300" }
    );
  }

  if (request.method === "GET" && url.pathname === "/.well-known/agent-card.json") {
    return jsonGatewayResponse(
      buildAgentCardManifest(origin, opts.meta, opts.config, opts.tools),
      200,
      { "Cache-Control": "public, max-age=300" }
    );
  }

  if (request.method === "GET" && url.pathname === "/openapi.json") {
    return jsonGatewayResponse(
      buildOpenApiSpec(origin, opts.meta, opts.config, opts.tools),
      200,
      { "Cache-Control": "public, max-age=300" }
    );
  }

  if (request.method === "GET" && url.pathname === "/robots.txt") {
    const robotsTxt = `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`;
    return new Response(robotsTxt, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
        ...X402_CORS_HEADERS
      }
    });
  }

  if (request.method === "GET" && url.pathname === "/sitemap.xml") {
    const urls = [
      `${origin}/`,
      ...(opts.meta.serviceId === "nordic-kyb-mcp" ? [`${origin}/preview`] : []),
      `${origin}/llms.txt`,
      `${origin}/openapi.json`
    ];
    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      urls.map((u) => `  <url><loc>${u}</loc></url>`).join("\n") +
      `\n</urlset>\n`;
    return new Response(xml, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
        ...X402_CORS_HEADERS
      }
    });
  }

  if (request.method === "GET" && url.pathname === "/llms.txt") {
    return new Response(buildLlmsTxt(origin, opts.meta, opts.config, opts.tools), {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=300",
        ...X402_CORS_HEADERS
      }
    });
  }

  if (request.method === "GET" && url.pathname === "/metrics/summary") {
    const adminToken = opts.metricsAdminToken?.trim();
    if (!adminToken) {
      return jsonGatewayResponse(
        {
          ok: false,
          error: {
            code: "METRICS_DISABLED",
            message: "Metrics admin token is not configured"
          }
        },
        503
      );
    }
    const authHeader = request.headers.get("authorization") ?? "";
    const expectedHeader = `Bearer ${adminToken}`;
    if (authHeader !== expectedHeader) {
      return jsonGatewayResponse(
        {
          ok: false,
          error: {
            code: "UNAUTHORIZED",
            message: "Invalid or missing Authorization Bearer token"
          }
        },
        401
      );
    }
    const summary = opts.metricsStore
      ? await opts.metricsStore.getSummary()
      : createEmptyMetricsSummary(opts.meta.serviceId);
    return jsonGatewayResponse({ ok: true, summary }, 200, { "Cache-Control": "no-store" });
  }

  if (request.method === "GET" && url.pathname === "/reliability/index") {
    const index = opts.reliabilityIndex
      ? await opts.reliabilityIndex.getSummary(opts.meta.serviceId)
      : {
          serviceId: opts.meta.serviceId,
          storage: "memory" as const,
          updatedAt: null,
          buckets: {}
        };
    return jsonGatewayResponse({ ok: true, index }, 200, { "Cache-Control": "public, max-age=300" });
  }

  if (request.method === "POST" && url.pathname.startsWith("/tools/")) {
    const toolName = url.pathname.slice("/tools/".length).replace(/\/+$/, "");
    const tool = opts.tools.find((t) => t.name === toolName);
    if (!tool) {
      return jsonGatewayResponse(
        {
          ok: false,
          error: {
            code: "UNKNOWN_TOOL",
            message: `Unknown tool: ${toolName}`,
            availableTools: opts.tools.map((t) => t.name)
          }
        },
        404
      );
    }

    const bazaar = buildBazaarExtension({
      inputSchema: tool.jsonSchema,
      exampleInput: tool.exampleInput,
      exampleOutput: tool.exampleOutput
    });

    let paymentChannel: "free" | "x402" | "b2b_api_key" | "disabled_dev" =
      tool.priceUsd === 0 ? "free" : "disabled_dev";
    let paymentHeader: string | null = null;
    let requirement: ReturnType<typeof buildX402Requirement> | null = null;
    let b2bKeyId: string | undefined;

    if (tool.priceUsd > 0 && opts.config.enabled) {
      const b2bResult = await verifyB2BApiKey(request, opts.b2bAuth);
      if (b2bResult.headerPresent && !b2bResult.authenticated) {
        return jsonGatewayResponse(
          {
            ok: false,
            error: {
              code: "INVALID_B2B_API_KEY",
              message: b2bResult.reason ?? "Invalid B2B API key"
            }
          },
          401
        );
      }

      if (b2bResult.authenticated) {
        paymentChannel = "b2b_api_key";
        b2bKeyId = b2bResult.keyId;
      } else {
        if (!isValidRecipientAddress(opts.config.recipientAddress)) {
          return jsonGatewayResponse(
            {
              ok: false,
              error: {
                code: "X402_MISCONFIGURED",
                message: "x402 recipientAddress is not configured (zero address)"
              }
            },
            503
          );
        }

        requirement = buildX402Requirement({
          config: opts.config,
          priceUsd: tool.priceUsd,
          resource: url.toString(),
          description: tool.description
        });
        const challengeOpts = {
          resourceUrl: url.toString(),
          description: tool.description,
          serviceName: opts.meta.serviceName,
          tags: tool.tags ?? opts.meta.tags,
          bazaar
        };

        const offerIdHeader = request.headers.get("x-offer-id") ?? undefined;
        const parentOrderIdHeader = request.headers.get("x-parent-order-id") ?? undefined;

        paymentHeader = extractX402Header(request.headers);
        if (!paymentHeader) {
          opts.telemetry?.record({
            timestamp: new Date().toISOString(),
            eventType: "challenge_402",
            tool: tool.name,
            toolVersion: opts.meta.version,
            durationMs: 0,
            cacheHit: false,
            success: true,
            paymentChannel: "x402",
            amountUsd: tool.priceUsd,
            network: toCaip2Network(opts.config.network),
            asset: USDC_CONTRACT_BY_NETWORK[opts.config.network],
            offerId: offerIdHeader,
            parentOrderId: parentOrderIdHeader
          });
          return create402Response(requirement, undefined, challengeOpts);
        }

        const verifier =
          opts.verifier ?? createFacilitatorVerifier(opts.config, opts.fetchImpl);
        const verification = await verifier(paymentHeader, requirement);
        if (!verification.valid) {
          opts.telemetry?.record({
            timestamp: new Date().toISOString(),
            eventType: "payment_failed",
            tool: tool.name,
            toolVersion: opts.meta.version,
            durationMs: 0,
            cacheHit: false,
            success: false,
            errorCode: "X402_VERIFY_FAILED",
            paymentChannel: "x402",
            amountUsd: 0,
            network: toCaip2Network(opts.config.network),
            asset: USDC_CONTRACT_BY_NETWORK[opts.config.network],
            offerId: offerIdHeader,
            parentOrderId: parentOrderIdHeader
          });
          return create402Response(requirement, verification.reason, challengeOpts);
        }
        paymentChannel = "x402";
      }
    }

    let rawArgs: Record<string, unknown> = {};
    const rawBodyText = await request.text();
    if (rawBodyText.trim()) {
      try {
        const parsed = JSON.parse(rawBodyText) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return jsonGatewayResponse(
            { ok: false, error: { code: "INVALID_JSON_OBJECT", message: "Request body must be a JSON object" } },
            400
          );
        }
        rawArgs = parsed as Record<string, unknown>;
      } catch {
        return jsonGatewayResponse(
          { ok: false, error: { code: "INVALID_JSON", message: "Malformed JSON request body" } },
          400
        );
      }
    }

    const startedAtMs = Date.now();
    const result = await opts.executeTool(tool.name, rawArgs, paymentChannel);
    const execLatencyMs = Date.now() - startedAtMs;
    try {
      await opts.reliabilityIndex?.recordOutcome({
        serviceId: opts.meta.serviceId,
        dimension: `tool:${tool.name}`,
        ok: result.ok && (result.payload.available !== false),
        latencyMs: execLatencyMs
      });
    } catch {
      // fail-open
    }
    const extraHeaders: Record<string, string> = {};
    if (paymentChannel === "b2b_api_key") {
      extraHeaders["X-Heimo-Auth"] = "b2b_api_key";
      if (b2bKeyId) extraHeaders["X-Heimo-Key-Id"] = b2bKeyId;
    }
    const orderId =
      typeof result.payload.order_id === "string" ? result.payload.order_id : undefined;
    const parentOrderId =
      (typeof rawArgs.parentOrderId === "string" ? rawArgs.parentOrderId : undefined) ??
      (typeof rawArgs.previousOrderId === "string" ? rawArgs.previousOrderId : undefined) ??
      (request.headers.get("x-parent-order-id") ?? undefined);
    const offerId =
      (typeof rawArgs.offerId === "string" ? rawArgs.offerId : undefined) ??
      (request.headers.get("x-offer-id") ?? undefined);

    if (paymentChannel === "x402" && result.ok && result.billable && paymentHeader && requirement) {
      const settler =
        opts.settler ?? createFacilitatorSettler(opts.config, opts.fetchImpl);
      const settlement = await settler(paymentHeader, requirement);
      if (!settlement.settled) {
        await result.onSettlementFailed?.(settlement.reason);
        opts.telemetry?.record({
          timestamp: new Date().toISOString(),
          eventType: "payment_failed",
          tool: tool.name,
          toolVersion: opts.meta.version,
          orderId,
          parentOrderId,
          offerId,
          durationMs: 0,
          cacheHit: false,
          success: false,
          errorCode: "X402_SETTLE_FAILED",
          deliveryStatus: "withheld",
          paymentChannel: "x402",
          amountUsd: 0,
          network: toCaip2Network(opts.config.network),
          asset: USDC_CONTRACT_BY_NETWORK[opts.config.network]
        });
        return create402Response(
          requirement,
          settlement.reason ?? "Payment settlement failed; tool result withheld",
          {
            resourceUrl: url.toString(),
            description: tool.description,
            serviceName: opts.meta.serviceName,
            tags: tool.tags ?? opts.meta.tags,
            bazaar
          }
        );
      }

      await result.onSettlementConfirmed?.(settlement.txHash);

      Object.assign(
        extraHeaders,
        buildPaymentResponseHeaders({
          settled: true,
          txHash: settlement.txHash,
          network: opts.config.network,
          extensionResponses: settlement.extensionResponses
        })
      );

      opts.telemetry?.record({
        timestamp: new Date().toISOString(),
        eventType: "payment_settled",
        tool: tool.name,
        toolVersion: opts.meta.version,
        orderId,
        parentOrderId,
        offerId,
        deliveryStatus: "delivered",
        durationMs: 0,
        cacheHit: Boolean(result.payload.cached),
        success: true,
        paymentChannel: "x402",
        amountUsd: tool.priceUsd,
        network: toCaip2Network(opts.config.network),
        asset: USDC_CONTRACT_BY_NETWORK[opts.config.network],
        txHash: settlement.txHash
      });

      try {
        await opts.metricsStore?.recordSettlement({
          timestamp: new Date().toISOString(),
          tool: tool.name,
          route: "rest",
          amountUsd: tool.priceUsd,
          txHash: settlement.txHash,
          orderId,
          network: toCaip2Network(opts.config.network),
          cacheHit: Boolean(result.payload.cached)
        });
      } catch {
        // Fail-open: metrics recording must never break paid tool delivery
      }
    }

    return jsonGatewayResponse(result.payload, result.ok ? 200 : 400, extraHeaders);
  }

  return null;
}
