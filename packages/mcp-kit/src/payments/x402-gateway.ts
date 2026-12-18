import { sha256Hex, verifyB2BApiKey } from "../b2b-auth.js";
import type { KvNamespaceLike } from "../cache.js";
import {
  D1OrderReceiptStore,
  InMemoryD1Database,
  type D1DatabaseLike,
  type D1OrderReservationResult
} from "../d1-store.js";
import {
  createEmptyMetricsSummary,
  type SettlementMetricsStore
} from "../metrics-store.js";
import type { ReliabilityIndexStore } from "../reliability-index.js";
import type { TelemetrySink } from "../telemetry.js";
import {
  buildBazaarExtension,
  buildMcpBazaarExtension,
  buildPaymentResponseHeaders,
  buildX402Requirement,
  create402Response,
  createFacilitatorSettler,
  createFacilitatorVerifier,
  encodeBase64Json,
  extractPayerFromPaymentHeader,
  extractPaymentNonceHash,
  extractX402Header,
  isValidRecipientAddress,
  resolveRequestFacilitatorConfig,
  toCaip2Network,
  usdToUsdcAtomic,
  X402_CORS_HEADERS,
  type X402ChallengeOptions,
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
  annotations?: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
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
  iconUrl?: string;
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
  b2bAuth?: { kv?: KvNamespaceLike; d1?: D1DatabaseLike; envKeysCsv?: string };
  reliabilityIndex?: ReliabilityIndexStore;
  d1?: D1DatabaseLike;
  orderStore?: D1OrderReceiptStore;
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

function detectFacilitatorLabel(config: X402Config): "payai" | "cdp" | "custom" {
  if (config.facilitatorProvider === "payai" || config.facilitatorUrl.includes("payai.network")) {
    return "payai";
  }
  if (config.facilitatorProvider === "coinbase-cdp" || config.facilitatorUrl.includes("cdp.coinbase.com")) {
    return "cdp";
  }
  return "custom";
}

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
    ...(meta.iconUrl ? { iconUrl: meta.iconUrl } : {}),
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
    resources: tools.map((t) => `${origin}/tools/${t.name}`),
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
    ...(meta.iconUrl ? { iconUrl: meta.iconUrl } : {}),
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

const DEFAULT_FALLBACK_D1 = new InMemoryD1Database();

function getOrderStore(opts: X402GatewayRouteOptions): D1OrderReceiptStore {
  if (opts.orderStore) return opts.orderStore;
  if (opts.d1) return new D1OrderReceiptStore(opts.d1);
  return new D1OrderReceiptStore(DEFAULT_FALLBACK_D1);
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

function extractOrderId(args: Record<string, unknown>, request: Request): string | undefined {
  const fromArgs = typeof args.orderId === "string" ? args.orderId.trim() : "";
  if (fromArgs) return fromArgs;
  const fromHeader = request.headers.get("x-order-id")?.trim() ?? "";
  return fromHeader || undefined;
}

function settlementUnknownResponse(orderId?: string, reason?: string): Response {
  return jsonGatewayResponse(
    {
      ok: false,
      status: "settlement_unknown",
      ...(orderId ? { order_id: orderId } : {}),
      do_not_resign_new_payment: true,
      retryable_reconcile: true,
      error: {
        code: "SETTLEMENT_UNKNOWN_RECONCILE_REQUIRED",
        message: reason ?? "Payment settlement outcome is unknown; reconcile before retrying and do not re-sign"
      }
    },
    503
  );
}

function normalizeMcpMetaPayment(raw: unknown): string | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed || null;
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return encodeBase64Json(raw);
  }
  return null;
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
      exampleOutput: tool.exampleOutput,
      outputSchema: tool.outputSchema,
      iconUrl: opts.meta.iconUrl
    });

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

    let paymentChannel: "free" | "x402" | "b2b_api_key" | "disabled_dev" =
      tool.priceUsd === 0 ? "free" : "disabled_dev";
    let paymentHeader: string | null = null;
    let requirement: ReturnType<typeof buildX402Requirement> | null = null;
    let b2bKeyId: string | undefined;
    const requestedOrderId = extractOrderId(rawArgs, request);
    let orderReservation: Extract<D1OrderReservationResult, { status: "reserved" }> | null = null;

    if (tool.priceUsd > 0 && opts.config.enabled) {
      const b2bResult = await verifyB2BApiKey(request, opts.b2bAuth);
      if (b2bResult.headerPresent && !b2bResult.authenticated) {
        if (b2bResult.quotaExceeded || b2bResult.statusCode === 429) {
          return jsonGatewayResponse(
            {
              ok: false,
              error: {
                code: "B2B_QUOTA_EXCEEDED",
                message: b2bResult.reason ?? "B2B API key monthly quota exceeded"
              }
            },
            429
          );
        }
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
          iconUrl: opts.meta.iconUrl,
          tags: tool.tags ?? opts.meta.tags,
          bazaar
        };

        const offerIdHeader = request.headers.get("x-offer-id") ?? undefined;
        const parentOrderIdHeader = request.headers.get("x-parent-order-id") ?? undefined;

        const effectiveConfig = resolveRequestFacilitatorConfig(opts.config, request.headers);
        const facilitatorLabel = detectFacilitatorLabel(effectiveConfig);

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
          try {
            await opts.metricsStore?.recordFunnelEvent?.({
              timestamp: new Date().toISOString(),
              tool: tool.name,
              route: "rest",
              eventType: "challenge_402",
              facilitator: facilitatorLabel
            });
          } catch {
            // fail-open
          }
          return create402Response(requirement, undefined, challengeOpts);
        }

        // Check existing order BEFORE failing on verifier `nonce already used`.
        if (requestedOrderId) {
          const orderStore = getOrderStore(opts);
          const inputHash = await sha256Hex(stableStringify({ tool: tool.name, args: rawArgs }));
          const payerScope = await extractPayerFromPaymentHeader(paymentHeader);
          const paymentNonceHash = await extractPaymentNonceHash(paymentHeader);
          const resv = await orderStore.reserveOrder({
            orderId: requestedOrderId,
            serviceId: opts.meta.serviceId,
            toolName: tool.name,
            toolVersion: opts.meta.version,
            payerScope,
            inputHash,
            priceVersion: "v1",
            priceUsd: tool.priceUsd,
            paymentNonceHash
          });

          if (resv.status === "settled") {
            const replayPayload = {
              ...(resv.receipt.preparedPayload ?? {}),
              replayed_receipt: true,
              replayed_from_receipt: true,
              settled_tx_hash: resv.receipt.txHash ?? null,
              order_id: requestedOrderId
            };
            const prHeaders = buildPaymentResponseHeaders({
              settled: true,
              txHash: resv.receipt.txHash,
              network: opts.config.network
            });
            return jsonGatewayResponse(replayPayload, 200, prHeaders);
          }
          if (resv.status === "conflict") {
            return jsonGatewayResponse(
              {
                ok: false,
                order_id: requestedOrderId,
                error: {
                  code: "ORDER_ID_CONFLICT",
                  message: "orderId was already used with different tool or input parameters"
                }
              },
              409
            );
          }
          if (resv.status === "payer_mismatch") {
            return jsonGatewayResponse(
              {
                ok: false,
                order_id: requestedOrderId,
                error: {
                  code: "ORDER_PAYER_MISMATCH",
                  message: "orderId belongs to a different payer"
                }
              },
              403
            );
          }
          if (resv.status === "settlement_unknown") {
            return settlementUnknownResponse(requestedOrderId);
          }
          if (resv.status === "in_progress") {
            return jsonGatewayResponse(
              {
                ok: false,
                order_id: requestedOrderId,
                error: {
                  code: "ORDER_IN_PROGRESS",
                  message: "orderId is currently being processed by another request"
                }
              },
              409
            );
          }
          orderReservation = resv;
        }

        const verifier =
          opts.verifier ?? createFacilitatorVerifier(effectiveConfig, opts.fetchImpl);
        const verification = await verifier(paymentHeader, requirement);
        if (!verification.valid) {
          await orderReservation?.abort();
          try {
            await opts.metricsStore?.recordFunnelEvent?.({
              timestamp: new Date().toISOString(),
              tool: tool.name,
              route: "rest",
              eventType: "verify_failed",
              facilitator: facilitatorLabel
            });
          } catch {
            // fail-open
          }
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

    const startedAtMs = Date.now();
    let result: X402GatewayToolResult;
    try {
      result = await opts.executeTool(tool.name, rawArgs, paymentChannel);
      if (requestedOrderId && result.ok && !result.payload.order_id) {
        result.payload.order_id = requestedOrderId;
      }
    } catch (err) {
      await orderReservation?.abort();
      throw err;
    }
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
      requestedOrderId ??
      (typeof result.payload.order_id === "string" ? result.payload.order_id : undefined);
    const parentOrderId =
      (typeof rawArgs.parentOrderId === "string" ? rawArgs.parentOrderId : undefined) ??
      (typeof rawArgs.previousOrderId === "string" ? rawArgs.previousOrderId : undefined) ??
      (request.headers.get("x-parent-order-id") ?? undefined);
    const offerId =
      (typeof rawArgs.offerId === "string" ? rawArgs.offerId : undefined) ??
      (request.headers.get("x-offer-id") ?? undefined);

    if (paymentChannel === "free" && result.ok) {
      try {
        await opts.metricsStore?.recordFunnelEvent?.({
          timestamp: new Date().toISOString(),
          tool: tool.name,
          route: "rest",
          eventType: "free_call",
          facilitator: "free"
        });
      } catch {
        // fail-open
      }
    }

    if (paymentChannel === "x402" && (!result.ok || !result.billable)) {
      await orderReservation?.abort();
    }

    if (paymentChannel === "x402" && result.ok && result.billable && paymentHeader && requirement) {
      await orderReservation?.markSettling(result.payload);
      const effectiveConfig = resolveRequestFacilitatorConfig(opts.config, request.headers);
      const settler =
        opts.settler ?? createFacilitatorSettler(effectiveConfig, opts.fetchImpl);
      const settlement = await settler(paymentHeader, requirement);

      if (!settlement.settled) {
        if (settlement.state === "unknown") {
          await orderReservation?.markUnknown();
          return settlementUnknownResponse(orderId, settlement.reason);
        }
        await orderReservation?.abort();
        await result.onSettlementFailed?.(settlement.reason);
        try {
          await opts.metricsStore?.recordFunnelEvent?.({
            timestamp: new Date().toISOString(),
            tool: tool.name,
            route: "rest",
            eventType: "settle_failed",
            facilitator: detectFacilitatorLabel(effectiveConfig)
          });
        } catch {
          // fail-open
        }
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
            iconUrl: opts.meta.iconUrl,
            tags: tool.tags ?? opts.meta.tags,
            bazaar
          }
        );
      }

      try {
        await orderReservation?.commit(result.payload, settlement.txHash);
        await result.onSettlementConfirmed?.(settlement.txHash);
      } catch (persistErr) {
        console.warn("Receipt persistence degraded after settlement:", persistErr);
        extraHeaders["X-Receipt-Persistence"] = "degraded";
      }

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
        const ts = new Date().toISOString();
        const facilitator = detectFacilitatorLabel(effectiveConfig);
        await opts.metricsStore?.recordSettlement({
          timestamp: ts,
          tool: tool.name,
          route: "rest",
          amountUsd: tool.priceUsd,
          txHash: settlement.txHash,
          orderId,
          network: toCaip2Network(opts.config.network),
          cacheHit: Boolean(result.payload.cached),
          facilitator
        });
        await opts.metricsStore?.recordFunnelEvent?.({
          timestamp: ts,
          tool: tool.name,
          route: "rest",
          eventType: "paid_settled",
          facilitator
        });
      } catch {
        // Fail-open: metrics recording must never break paid tool delivery
      }
    }

    return jsonGatewayResponse(result.payload, result.ok ? 200 : 400, extraHeaders);
  }

  return null;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

/**
 * Shared Streamable HTTP /mcp JSON-RPC 2.0 handler used across all Heimo Studio Workers.
 * Supports B2B API keys (with 429 quota enforcement), x402 HTTP headers AND native
 * MCP `_meta["x402/payment"]`, Bazaar JSON-RPC 2.0 402 challenges, D1 order idempotency,
 * and `settlement_unknown` 503 reconciliation.
 */
export async function handleMcpJsonRpcRoute(
  request: Request,
  opts: X402GatewayRouteOptions
): Promise<Response | null> {
  const url = new URL(request.url);
  if (request.method !== "POST" || url.pathname !== "/mcp") {
    return null;
  }

  let rpc: JsonRpcRequest;
  try {
    rpc = (await request.json()) as JsonRpcRequest;
  } catch {
    return jsonGatewayResponse(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: invalid JSON" } },
      400
    );
  }

  const id = rpc.id ?? null;

  if (rpc.method === "initialize") {
    return jsonGatewayResponse({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: opts.meta.serviceId, version: opts.meta.version }
      }
    });
  }

  if (rpc.method === "ping") {
    return jsonGatewayResponse({ jsonrpc: "2.0", id, result: {} });
  }

  if (rpc.method === "notifications/initialized") {
    return new Response(null, { status: 202, headers: X402_CORS_HEADERS });
  }

  if (rpc.method === "tools/list") {
    return jsonGatewayResponse({
      jsonrpc: "2.0",
      id,
      result: {
        tools: opts.tools.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.jsonSchema,
          ...(t.outputSchema ? { outputSchema: t.outputSchema } : {}),
          ...(t.annotations ? { annotations: t.annotations } : {})
        }))
      }
    });
  }

  if (rpc.method === "tools/call") {
    const toolName = String(rpc.params?.name ?? "");
    const rawArgs =
      rpc.params?.arguments &&
      typeof rpc.params.arguments === "object" &&
      !Array.isArray(rpc.params.arguments)
        ? (rpc.params.arguments as Record<string, unknown>)
        : {};
    const toolEntry = opts.tools.find((t) => t.name === toolName);

    const metaObj =
      rpc.params?._meta &&
      typeof rpc.params._meta === "object" &&
      !Array.isArray(rpc.params._meta)
        ? (rpc.params._meta as Record<string, unknown>)
        : null;
    const headerPayment = extractX402Header(request.headers);
    const metaPayment = normalizeMcpMetaPayment(metaObj?.["x402/payment"]);
    const paidViaNativeMcpMeta = !headerPayment && Boolean(metaPayment);

    let paymentChannel: "free" | "x402" | "b2b_api_key" | "disabled_dev" =
      !toolEntry || toolEntry.priceUsd === 0 ? "free" : "disabled_dev";
    let paymentHeader: string | null = headerPayment ?? metaPayment;
    let requirement: ReturnType<typeof buildX402Requirement> | null = null;
    let b2bKeyId: string | undefined;
    const requestedOrderId = extractOrderId(rawArgs, request);
    let orderReservation: Extract<D1OrderReservationResult, { status: "reserved" }> | null = null;
    let mcpChallengeOpts: X402ChallengeOptions | undefined;

    if (toolEntry && toolEntry.priceUsd > 0 && opts.config.enabled) {
      const b2bResult = await verifyB2BApiKey(request, opts.b2bAuth);
      if (b2bResult.headerPresent && !b2bResult.authenticated) {
        if (b2bResult.quotaExceeded || b2bResult.statusCode === 429) {
          return jsonGatewayResponse(
            {
              jsonrpc: "2.0",
              id,
              error: { code: -32029, message: b2bResult.reason ?? "B2B API key monthly quota exceeded" }
            },
            429
          );
        }
        return jsonGatewayResponse(
          {
            jsonrpc: "2.0",
            id,
            error: { code: -32001, message: b2bResult.reason ?? "Invalid B2B API key" }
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
              jsonrpc: "2.0",
              id,
              error: { code: -32002, message: "x402 recipientAddress is not configured (zero address)" }
            },
            503
          );
        }

        const mcpBazaar = buildMcpBazaarExtension({
          toolName: toolEntry.name,
          inputSchema: toolEntry.jsonSchema,
          exampleInput: toolEntry.exampleInput,
          exampleOutput: toolEntry.exampleOutput,
          outputSchema: toolEntry.outputSchema,
          iconUrl: opts.meta.iconUrl
        });
        const challengeOpts = {
          resourceUrl: url.toString(),
          description: toolEntry.description,
          serviceName: opts.meta.serviceName,
          iconUrl: opts.meta.iconUrl,
          tags: toolEntry.tags ?? opts.meta.tags,
          bazaar: mcpBazaar
        };
        mcpChallengeOpts = challengeOpts;
        requirement = buildX402Requirement({
          config: opts.config,
          priceUsd: toolEntry.priceUsd,
          resource: url.toString(),
          description: `Execute ${toolEntry.name}`
        });

        const effectiveConfig = resolveRequestFacilitatorConfig(opts.config, request.headers);
        const facilitatorLabel = detectFacilitatorLabel(effectiveConfig);

        if (!paymentHeader) {
          try {
            await opts.metricsStore?.recordFunnelEvent?.({
              timestamp: new Date().toISOString(),
              tool: toolEntry.name,
              route: "mcp",
              eventType: "challenge_402",
              facilitator: facilitatorLabel
            });
          } catch {
            // fail-open
          }
          return create402Response(requirement, undefined, challengeOpts);
        }

        if (requestedOrderId) {
          const orderStore = getOrderStore(opts);
          const inputHash = await sha256Hex(stableStringify({ tool: toolEntry.name, args: rawArgs }));
          const payerScope = await extractPayerFromPaymentHeader(paymentHeader);
          const paymentNonceHash = await extractPaymentNonceHash(paymentHeader);
          const resv = await orderStore.reserveOrder({
            orderId: requestedOrderId,
            serviceId: opts.meta.serviceId,
            toolName: toolEntry.name,
            toolVersion: opts.meta.version,
            payerScope,
            inputHash,
            priceVersion: "v1",
            priceUsd: toolEntry.priceUsd,
            paymentNonceHash
          });

          if (resv.status === "settled") {
            const replayPayload = {
              ...(resv.receipt.preparedPayload ?? {}),
              replayed_receipt: true,
              replayed_from_receipt: true,
              settled_tx_hash: resv.receipt.txHash ?? null,
              order_id: requestedOrderId
            };
            const prHeaders = buildPaymentResponseHeaders({
              settled: true,
              txHash: resv.receipt.txHash,
              network: opts.config.network
            });
            return jsonGatewayResponse(
              {
                jsonrpc: "2.0",
                id,
                result: {
                  content: [{ type: "text", text: JSON.stringify(replayPayload) }],
                  isError: false,
                  ...(paidViaNativeMcpMeta
                    ? {
                        structuredContent: replayPayload,
                        _meta: {
                          "x402/payment-response": {
                            success: true,
                            transaction: resv.receipt.txHash ?? null,
                            network: toCaip2Network(opts.config.network)
                          }
                        }
                      }
                    : {})
                }
              },
              200,
              prHeaders
            );
          }
          if (resv.status === "conflict") {
            return jsonGatewayResponse(
              {
                ok: false,
                order_id: requestedOrderId,
                error: {
                  code: "ORDER_ID_CONFLICT",
                  message: "orderId was already used with different tool or input parameters"
                }
              },
              409
            );
          }
          if (resv.status === "payer_mismatch") {
            return jsonGatewayResponse(
              {
                ok: false,
                order_id: requestedOrderId,
                error: {
                  code: "ORDER_PAYER_MISMATCH",
                  message: "orderId belongs to a different payer"
                }
              },
              403
            );
          }
          if (resv.status === "settlement_unknown") {
            return settlementUnknownResponse(requestedOrderId);
          }
          if (resv.status === "in_progress") {
            return jsonGatewayResponse(
              {
                ok: false,
                order_id: requestedOrderId,
                error: {
                  code: "ORDER_IN_PROGRESS",
                  message: "orderId is currently being processed by another request"
                }
              },
              409
            );
          }
          orderReservation = resv;
        }

        const verifier =
          opts.verifier ?? createFacilitatorVerifier(effectiveConfig, opts.fetchImpl);
        const verification = await verifier(paymentHeader, requirement);
        if (!verification.valid) {
          await orderReservation?.abort();
          try {
            await opts.metricsStore?.recordFunnelEvent?.({
              timestamp: new Date().toISOString(),
              tool: toolEntry.name,
              route: "mcp",
              eventType: "verify_failed",
              facilitator: facilitatorLabel
            });
          } catch {
            // fail-open
          }
          return create402Response(requirement, verification.reason, challengeOpts);
        }
        paymentChannel = "x402";
      }
    }

    const startedAtMs = Date.now();
    let result: X402GatewayToolResult;
    try {
      result = await opts.executeTool(toolName, rawArgs, paymentChannel);
      if (requestedOrderId && result.ok && !result.payload.order_id) {
        result.payload.order_id = requestedOrderId;
      }
    } catch (err) {
      await orderReservation?.abort();
      throw err;
    }
    const latencyMs = Date.now() - startedAtMs;

    try {
      await opts.reliabilityIndex?.recordOutcome({
        serviceId: opts.meta.serviceId,
        dimension: `tool:${toolName}`,
        ok: result.ok && result.payload.available !== false,
        latencyMs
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
      requestedOrderId ??
      (typeof result.payload.order_id === "string" ? result.payload.order_id : undefined);

    if (paymentChannel === "free" && result.ok) {
      try {
        await opts.metricsStore?.recordFunnelEvent?.({
          timestamp: new Date().toISOString(),
          tool: toolName,
          route: "mcp",
          eventType: "free_call",
          facilitator: "free"
        });
      } catch {
        // fail-open
      }
    }

    if (paymentChannel === "x402" && (!result.ok || !result.billable)) {
      await orderReservation?.abort();
    }

    let settledTxHash: string | undefined;
    let didSettle = false;

    if (paymentChannel === "x402" && result.ok && result.billable && paymentHeader && requirement) {
      await orderReservation?.markSettling(result.payload);
      const effectiveConfig = resolveRequestFacilitatorConfig(opts.config, request.headers);
      const settler =
        opts.settler ?? createFacilitatorSettler(effectiveConfig, opts.fetchImpl);
      const settlement = await settler(paymentHeader, requirement);

      if (!settlement.settled) {
        if (settlement.state === "unknown") {
          await orderReservation?.markUnknown();
          return settlementUnknownResponse(orderId, settlement.reason);
        }
        await orderReservation?.abort();
        await result.onSettlementFailed?.(settlement.reason);
        try {
          await opts.metricsStore?.recordFunnelEvent?.({
            timestamp: new Date().toISOString(),
            tool: toolName,
            route: "mcp",
            eventType: "settle_failed",
            facilitator: detectFacilitatorLabel(effectiveConfig)
          });
        } catch {
          // fail-open
        }
        return create402Response(
          requirement,
          settlement.reason ?? "Payment settlement failed; tool result withheld",
          mcpChallengeOpts
        );
      }

      didSettle = true;
      settledTxHash = settlement.txHash;

      try {
        await orderReservation?.commit(result.payload, settlement.txHash);
        await result.onSettlementConfirmed?.(settlement.txHash);
      } catch (persistErr) {
        console.warn("Receipt persistence degraded after settlement:", persistErr);
        extraHeaders["X-Receipt-Persistence"] = "degraded";
      }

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
        tool: toolName,
        durationMs: latencyMs,
        cacheHit: Boolean(result.payload.cached),
        success: true,
        paymentChannel: "x402",
        amountUsd: toolEntry?.priceUsd ?? 0,
        txHash: settlement.txHash
      });

      try {
        const ts = new Date().toISOString();
        const facilitator = detectFacilitatorLabel(effectiveConfig);
        await opts.metricsStore?.recordSettlement({
          timestamp: ts,
          tool: toolName,
          route: "mcp",
          amountUsd: toolEntry?.priceUsd ?? 0,
          txHash: settlement.txHash,
          orderId,
          network: toCaip2Network(opts.config.network),
          cacheHit: Boolean(result.payload.cached),
          facilitator
        });
        await opts.metricsStore?.recordFunnelEvent?.({
          timestamp: ts,
          tool: toolName,
          route: "mcp",
          eventType: "paid_settled",
          facilitator
        });
      } catch {
        // fail-open
      }
    }

    return jsonGatewayResponse(
      {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result.payload) }],
          isError: !result.ok,
          ...(paidViaNativeMcpMeta && didSettle
            ? {
                structuredContent: result.payload,
                _meta: {
                  "x402/payment-response": {
                    success: true,
                    transaction: settledTxHash ?? null,
                    network: toCaip2Network(opts.config.network)
                  }
                }
              }
            : {})
        }
      },
      200,
      extraHeaders
    );
  }

  return jsonGatewayResponse(
    { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${rpc.method}` } },
    404
  );
}
