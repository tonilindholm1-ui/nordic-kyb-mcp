import { verifyB2BApiKey } from "./b2b-auth.js";
import { CloudflareKvCache, MemoryTtlCache, type CacheStore, type KvNamespaceLike } from "./cache.js";
import {
  KvSettlementMetricsStore,
  MemorySettlementMetricsStore,
  type SettlementMetricsStore
} from "./metrics-store.js";
import {
  buildBazaarExtension,
  buildPaymentResponseHeaders,
  buildX402Requirement,
  create402Response,
  createFacilitatorSettler,
  createFacilitatorVerifier,
  extractX402Header,
  isValidRecipientAddress,
  resolveX402ConfigFromEnv,
  toCaip2Network,
  X402_CORS_HEADERS,
  type X402Config,
  type X402Settler,
  type X402Verifier
} from "./payments/x402.js";
import {
  handleX402GatewayRoute,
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

/**
 * Reusable Heimo Studio Tool Factory worker handler.
 * Wires CORS, x402 v2 discovery manifests, REST /tools/*, hybrid B2B API keys,
 * Streamable HTTP /mcp, KV settlement metrics, and GDPR-clean Reliability Index.
 */
export function createMcpX402WorkerHandler<TEnv extends FactoryWorkerEnv = FactoryWorkerEnv>(
  opts: CreateMcpX402WorkerOptions<TEnv>
) {
  const fallbackCache = new MemoryTtlCache({ maxEntries: 500 });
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
    const metricsStore =
      deps.metricsStore ??
      (env.METRICS_KV ? new KvSettlementMetricsStore(env.METRICS_KV, opts.meta.serviceId) : fallbackMetricsStore);
    const reliabilityIndex =
      deps.reliabilityIndex ??
      (env.METRICS_KV ? new KvReliabilityIndexStore(env.METRICS_KV) : fallbackReliabilityIndex);
    const b2bAuth = { kv: env.METRICS_KV, envKeysCsv: env.B2B_API_KEYS };

    const gatewayRes = await handleX402GatewayRoute(request, {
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
    });
    if (gatewayRes) return gatewayRes;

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
            serverInfo: { name: opts.meta.serviceId, version: opts.meta.version }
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
            tools: opts.tools.map((t) => ({
              name: t.name,
              description: t.description,
              inputSchema: t.jsonSchema,
              ...(t.annotations ? { annotations: t.annotations } : {})
            }))
          }
        });
      }

      if (rpc.method === "tools/call") {
        const toolName = String(rpc.params?.name ?? "");
        const toolArgs = (rpc.params?.arguments ?? {}) as Record<string, unknown>;
        const toolEntry = opts.tools.find((t) => t.name === toolName);

        let paymentChannel: PaymentChannel =
          !toolEntry || toolEntry.priceUsd === 0 ? "free" : "disabled_dev";
        let paymentHeader: string | null = null;
        let requirement: ReturnType<typeof buildX402Requirement> | null = null;
        let b2bKeyId: string | undefined;

        if (toolEntry && toolEntry.priceUsd > 0 && x402Config.enabled) {
          const b2bResult = await verifyB2BApiKey(request, b2bAuth);
          if (b2bResult.headerPresent && !b2bResult.authenticated) {
            return jsonResponse(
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
              inputSchema: toolEntry.jsonSchema,
              exampleInput: toolEntry.exampleInput,
              exampleOutput: toolEntry.exampleOutput
            });
            const challengeOpts = {
              resourceUrl: url.toString(),
              description: toolEntry.description,
              serviceName: opts.meta.serviceName,
              tags: opts.meta.tags,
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
        }

        const startedAtMs = Date.now();
        const result = await opts.executeTool({
          toolName,
          args: toolArgs,
          paymentChannel,
          cache,
          env,
          fetchImpl: deps.fetchImpl,
          telemetry,
          reliabilityIndex
        });
        const latencyMs = Date.now() - startedAtMs;

        try {
          await reliabilityIndex.recordOutcome({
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
            durationMs: latencyMs,
            cacheHit: Boolean(result.payload.cached),
            success: true,
            paymentChannel: "x402",
            amountUsd: toolEntry?.priceUsd ?? 0,
            txHash: settlement.txHash
          });
          try {
            await metricsStore.recordSettlement({
              timestamp: new Date().toISOString(),
              tool: toolName,
              route: "mcp",
              amountUsd: toolEntry?.priceUsd ?? 0,
              txHash: settlement.txHash,
              network: toCaip2Network(x402Config.network)
            });
          } catch {
            // fail-open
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
  };
}
