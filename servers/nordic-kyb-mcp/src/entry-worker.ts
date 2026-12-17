import {
  buildAgentCardManifest,
  buildPaymentResponseHeaders,
  buildX402Requirement,
  type CacheStore,
  CloudflareKvCache,
  ConsoleJsonTelemetry,
  create402Response,
  createFacilitatorSettler,
  createFacilitatorVerifier,
  type D1DatabaseLike,
  D1OrderReceiptStore,
  type D1OrderReservationResult,
  D1ReliabilityIndexStore,
  D1SettlementMetricsStore,
  extractPayerFromPaymentHeader,
  extractPaymentNonceHash,
  extractX402Header,
  handleMcpJsonRpcRoute,
  handleX402GatewayRoute,
  isValidRecipientAddress,
  type KvNamespaceLike,
  KvReliabilityIndexStore,
  KvSettlementMetricsStore,
  MemoryTtlCache,
  resolveRequestFacilitatorConfig,
  resolveX402ConfigFromEnv,
  type SettlementMetricsStore,
  type TelemetrySink,
  toCaip2Network,
  toGatewayToolSpecs,
  verifyB2BApiKey,
  X402_CORS_HEADERS,
  type X402Config,
  type X402GatewayToolSpec,
  type X402Settler,
  type X402Verifier
} from "@jarvis-marketplace/mcp-kit";
import { executeFiBatchJob, type ExecuteFiBatchJobSuccess } from "./core/fi-batch-job.js";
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

interface StoredFiBatchQuoteLike {
  jobId: string;
  clientId: string;
  priceVersion: string;
  inputHash: string;
  billableResolvedCount: number;
  quotedUsd: number;
  status: "quoted" | "settled";
  expiresAt?: string;
  settlementRef?: string | null;
  settledResult?: ExecuteFiBatchJobSuccess | null;
}

function createWorkerCache(env: WorkerEnv): CacheStore {
  if (!env.CACHE_KV) return fallbackCache;
  const kvCache = new CloudflareKvCache(env.CACHE_KV);
  return {
    async get<T>(key: string): Promise<T | null> {
      const val = await kvCache.get<T>(key);
      if (typeof val === "string") {
        try {
          return JSON.parse(val) as T;
        } catch {
          return val;
        }
      }
      return val;
    },
    async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
      return kvCache.set(key, value, ttlSeconds);
    }
  };
}

function normalizeStoredFiBatchQuoteRow(row: Record<string, unknown>): StoredFiBatchQuoteLike | null {
  if (typeof row.payload_json === "string") {
    return JSON.parse(row.payload_json) as StoredFiBatchQuoteLike;
  }
  const jobId =
    typeof row.jobId === "string"
      ? row.jobId
      : typeof row.job_id === "string"
        ? row.job_id
        : typeof row.quote_id === "string"
          ? row.quote_id
          : null;
  if (!jobId) return null;

  const settledRaw = row.settledResult ?? row.settled_result;
  const settledResult =
    typeof settledRaw === "string"
      ? (JSON.parse(settledRaw) as ExecuteFiBatchJobSuccess)
      : settledRaw && typeof settledRaw === "object"
        ? (settledRaw as ExecuteFiBatchJobSuccess)
        : null;

  const rawQuotedUsd = row.quotedUsd ?? row.quoted_usd;
  const quotedUsd = typeof rawQuotedUsd === "number" ? rawQuotedUsd : Number(rawQuotedUsd ?? 0);
  const rawBillableCount = row.billableResolvedCount ?? row.billable_resolved_count;
  const billableResolvedCount =
    typeof rawBillableCount === "number" ? rawBillableCount : Number(rawBillableCount ?? 0);

  return {
    jobId,
    clientId: String(row.clientId ?? row.client_id ?? ""),
    priceVersion: String(row.priceVersion ?? row.price_version ?? "2026-12-17-fi-v1"),
    inputHash: String(row.inputHash ?? row.input_hash ?? ""),
    billableResolvedCount: Number.isFinite(billableResolvedCount) ? billableResolvedCount : 0,
    quotedUsd: Number.isFinite(quotedUsd) ? quotedUsd : 0,
    status: row.status === "settled" ? "settled" : "quoted",
    expiresAt:
      typeof row.expiresAt === "string"
        ? row.expiresAt
        : typeof row.expires_at === "string"
          ? row.expires_at
          : undefined,
    settlementRef:
      typeof row.settlementRef === "string"
        ? row.settlementRef
        : typeof row.settlement_ref === "string"
          ? row.settlement_ref
          : null,
    settledResult
  };
}

async function loadFiBatchQuoteForPay(
  jobId: string,
  d1: D1DatabaseLike | undefined,
  cache: CacheStore
): Promise<StoredFiBatchQuoteLike | null> {
  if (d1) {
    for (const sql of [
      "SELECT * FROM fi_batch_quotes WHERE job_id = ? LIMIT 1",
      "SELECT payload_json FROM fi_batch_quotes WHERE quote_id = ? LIMIT 1"
    ]) {
      try {
        const row = await d1.prepare(sql).bind(jobId).first<Record<string, unknown>>();
        if (row) {
          const normalized = normalizeStoredFiBatchQuoteRow(row);
          if (normalized) return normalized;
        }
      } catch {
        // Try next query or fall back to cache
      }
    }
  }
  return cache.get<StoredFiBatchQuoteLike>(`fi-batch-quote-v1:${jobId}`);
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
        cache: createWorkerCache(env),
        fetchImpl: deps.fetchImpl,
        hilmaApiKey: env.HILMA_API_KEY
      };
      const res = await executeTool(toolName, args, ctx, {
        telemetry: paymentChannel === "x402" ? undefined : telemetry,
        paymentChannel,
        signingSecret: env.AUDIT_SIGNING_SECRET
      });
      if (
        toolName === "quote_fi_company_batch" &&
        res.ok &&
        typeof res.payload.jobId === "string" &&
        !res.payload.pay_url
      ) {
        res.payload.pay_url = `https://kyb.heimostudio.com/jobs/${res.payload.jobId}/pay`;
      }
      return res;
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

  const jobPayMatch =
    request.method === "POST"
      ? url.pathname.match(/^\/jobs\/(fibatch_[a-zA-Z0-9_-]{6,64})\/pay\/?$/)
      : null;
  if (jobPayMatch) {
    const jobId = jobPayMatch[1]!;
    const cache = createWorkerCache(env);
    const ctx: ProviderContext = {
      cache,
      fetchImpl: deps.fetchImpl,
      hilmaApiKey: env.HILMA_API_KEY
    };

    const record = await loadFiBatchQuoteForPay(jobId, env.COMMERCE_DB, cache);
    if (!record) {
      return jsonResponse(
        {
          ok: false,
          error: {
            code: "JOB_NOT_FOUND",
            message: `Batch quote "${jobId}" was not found.`
          }
        },
        404
      );
    }

    if (record.expiresAt && Date.parse(record.expiresAt) <= Date.now()) {
      return jsonResponse(
        {
          ok: false,
          error: {
            code: "QUOTE_EXPIRED",
            message: `Batch quote "${jobId}" expired at ${record.expiresAt}.`
          }
        },
        410
      );
    }

    if (record.status === "settled" && record.settledResult) {
      const txHash = record.settlementRef ?? record.settledResult.settlementRef ?? null;
      const prHeaders = buildPaymentResponseHeaders({
        settled: true,
        txHash,
        network: x402Config.network
      });
      return jsonResponse(
        {
          ...record.settledResult,
          replayed: true,
          billable: false
        },
        200,
        prHeaders
      );
    }

    if (record.quotedUsd === 0) {
      const zeroResult = await executeFiBatchJob(
        {
          clientId: record.clientId,
          jobId: record.jobId,
          priceVersion: record.priceVersion,
          inputHash: record.inputHash,
          settlementRef: "zero-quoted"
        },
        { providerContext: ctx, cache, d1: env.COMMERCE_DB }
      );
      return jsonResponse(
        {
          ...zeroResult,
          billable: false
        },
        200
      );
    }

    if (x402Config.enabled) {
      const b2bResult = await verifyB2BApiKey(request, {
        kv: env.METRICS_KV,
        envKeysCsv: env.B2B_API_KEYS,
        d1: env.COMMERCE_DB
      });
      if (b2bResult.headerPresent && !b2bResult.authenticated) {
        if (b2bResult.quotaExceeded || b2bResult.statusCode === 429) {
          return jsonResponse(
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
        return jsonResponse(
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
        const b2bPayload = await executeFiBatchJob(
          {
            clientId: record.clientId,
            jobId: record.jobId,
            priceVersion: record.priceVersion,
            inputHash: record.inputHash,
            settlementRef: `b2b:${b2bResult.keyId ?? "key"}`
          },
          { providerContext: ctx, cache, d1: env.COMMERCE_DB }
        );
        return jsonResponse(b2bPayload, 200, {
          "X-Heimo-Auth": "b2b_api_key",
          ...(b2bResult.keyId ? { "X-Heimo-Key-Id": b2bResult.keyId } : {})
        });
      }

      if (!isValidRecipientAddress(x402Config.recipientAddress)) {
        return jsonResponse(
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

      const reqConfig = resolveRequestFacilitatorConfig(x402Config, request.headers);
      const description = `Settle FI company batch job ${record.jobId} (${record.billableResolvedCount} resolved companies at $${record.quotedUsd.toFixed(2)} USDC)`;
      const requirement = buildX402Requirement({
        config: reqConfig,
        priceUsd: record.quotedUsd,
        resource: url.toString(),
        description
      });
      const challengeOpts = {
        resourceUrl: url.toString(),
        description,
        serviceName: SERVICE_META.serviceName,
        iconUrl: SERVICE_META.iconUrl,
        tags: SERVICE_META.tags
      };

      const paymentHeader = extractX402Header(request.headers);
      if (!paymentHeader) {
        return create402Response(requirement, undefined, challengeOpts);
      }

      let orderReservation: Extract<D1OrderReservationResult, { status: "reserved" }> | null = null;
      if (orderStore) {
        const payerScope = await extractPayerFromPaymentHeader(paymentHeader);
        const paymentNonceHash = await extractPaymentNonceHash(paymentHeader);
        const resv = await orderStore.reserveOrder({
          orderId: record.jobId,
          serviceId: SERVICE_META.serviceId,
          toolName: "quote_fi_company_batch_pay",
          toolVersion: SERVICE_VERSION,
          payerScope,
          inputHash: record.inputHash,
          priceVersion: record.priceVersion,
          priceUsd: record.quotedUsd,
          paymentNonceHash
        });
        if (resv.status === "settled") {
          const prHeaders = buildPaymentResponseHeaders({
            settled: true,
            txHash: resv.receipt.txHash,
            network: reqConfig.network
          });
          return jsonResponse(
            {
              ...(resv.receipt.preparedPayload ?? {}),
              replayed: true,
              billable: false
            },
            200,
            prHeaders
          );
        }
        if (resv.status === "settlement_unknown") {
          return jsonResponse(
            {
              ok: false,
              status: "settlement_unknown",
              order_id: record.jobId,
              do_not_resign_new_payment: true,
              retryable_reconcile: true,
              error: {
                code: "SETTLEMENT_UNKNOWN_RECONCILE_REQUIRED",
                message: "Payment settlement outcome is unknown; reconcile before retrying and do not re-sign"
              }
            },
            503
          );
        }
        if (resv.status === "reserved") {
          orderReservation = resv;
        }
      }

      const verifier = deps.verifier ?? createFacilitatorVerifier(reqConfig, deps.fetchImpl);
      const verification = await verifier(paymentHeader, requirement);
      if (!verification.valid) {
        await orderReservation?.abort();
        return create402Response(requirement, verification.reason, challengeOpts);
      }

      const settler = deps.settler ?? createFacilitatorSettler(reqConfig, deps.fetchImpl);
      const settlement = await settler(paymentHeader, requirement);
      if (!settlement.settled) {
        if (settlement.state === "unknown") {
          await orderReservation?.markUnknown();
          return jsonResponse(
            {
              ok: false,
              status: "settlement_unknown",
              order_id: record.jobId,
              do_not_resign_new_payment: true,
              retryable_reconcile: true,
              error: {
                code: "SETTLEMENT_UNKNOWN_RECONCILE_REQUIRED",
                message:
                  settlement.reason ??
                  "Payment settlement outcome is unknown; reconcile before retrying and do not re-sign"
              }
            },
            503
          );
        }
        await orderReservation?.abort();
        return create402Response(
          requirement,
          settlement.reason ?? "Payment settlement failed; batch job result withheld",
          challengeOpts
        );
      }

      const jobResult = await executeFiBatchJob(
        {
          clientId: record.clientId,
          jobId: record.jobId,
          priceVersion: record.priceVersion,
          inputHash: record.inputHash,
          settlementRef: settlement.txHash ?? "x402-settled"
        },
        { providerContext: ctx, cache, d1: env.COMMERCE_DB }
      );

      await orderReservation?.commit(jobResult as unknown as Record<string, unknown>, settlement.txHash);

      const prHeaders = buildPaymentResponseHeaders({
        settled: true,
        txHash: settlement.txHash,
        network: reqConfig.network,
        extensionResponses: settlement.extensionResponses
      });
      return jsonResponse(jobResult, 200, prHeaders);
    }

    const devResult = await executeFiBatchJob(
      {
        clientId: record.clientId,
        jobId: record.jobId,
        priceVersion: record.priceVersion,
        inputHash: record.inputHash,
        settlementRef: "disabled_dev"
      },
      { providerContext: ctx, cache, d1: env.COMMERCE_DB }
    );
    return jsonResponse(devResult, 200);
  }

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
