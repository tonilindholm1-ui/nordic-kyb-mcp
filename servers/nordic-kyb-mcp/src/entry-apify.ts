import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import {
  type ApifyChargeClient,
  ApifyPlatformChargeClient,
  ConsoleJsonTelemetry,
  DryRunApifyChargeClient,
  MemoryTtlCache
} from "@jarvis-marketplace/mcp-kit";
import {
  type AllowedWriteField,
  type FiInputRow,
  MAX_FI_BATCH_ROWS,
  resolveFiCompanyBatch
} from "./core/fi-entity-resolver.js";
import { handleWorkerRequest } from "./entry-worker.js";
import { evaluateKybBillingDecision, executeTool, NORDIC_KYB_TOOLS } from "./mcp/server.js";
import type { ProviderContext } from "./providers/types.js";

export interface ApifyBatchInput {
  action?:
    | "search_companies"
    | "verify_company"
    | "get_financials"
    | "full_due_diligence"
    | "search_tenders"
    | "resolve_fi_company_batch";
  country?: "FI" | "NO";
  companyIds?: string[];
  searchQuery?: string;
  location?: string;
  businessLine?: string;
  countries?: Array<"FI" | "NO" | "SE" | "DK" | "IS">;
  keyword?: string;
  cpvPrefix?: string;
  limit?: number;
  clientId?: string;
  batchId?: string;
  rows?: FiInputRow[];
  csvText?: string;
  datasetId?: string;
  maxBatchBudgetUsd?: number;
  previewOnly?: boolean;
  previewLimit?: number;
  allowedWriteFields?: AllowedWriteField[];
}

const DEFAULT_INPUT: ApifyBatchInput = {
  action: "verify_company",
  country: "FI",
  companyIds: ["0112038-9"]
};

function getApifyEnv() {
  return {
    isAtHome: process.env.APIFY_IS_AT_HOME === "1",
    token: process.env.APIFY_TOKEN,
    actorRunId: process.env.ACTOR_RUN_ID ?? process.env.APIFY_ACTOR_RUN_ID,
    kvStoreId:
      process.env.ACTOR_DEFAULT_KEY_VALUE_STORE_ID ?? process.env.APIFY_DEFAULT_KEY_VALUE_STORE_ID,
    datasetId:
      process.env.ACTOR_DEFAULT_DATASET_ID ?? process.env.APIFY_DEFAULT_DATASET_ID
  };
}

async function readApifyInputFromKv(): Promise<ApifyBatchInput> {
  const { kvStoreId, token } = getApifyEnv();
  if (!kvStoreId || !token) {
    throw new Error("Missing ACTOR_DEFAULT_KEY_VALUE_STORE_ID or APIFY_TOKEN in Apify runtime.");
  }

  const url = `https://api.apify.com/v2/key-value-stores/${encodeURIComponent(
    kvStoreId
  )}/records/INPUT?token=${encodeURIComponent(token)}`;
  const res = await fetch(url);
  if (res.status === 404) {
    throw new Error("Apify INPUT record not found (HTTP 404). Aborting without charging.");
  }
  if (!res.ok) {
    throw new Error(`Failed to read Apify INPUT from KV store (HTTP ${res.status}).`);
  }
  const parsed = (await res.json()) as ApifyBatchInput | null;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Apify INPUT is empty or invalid JSON object.");
  }
  return parsed;
}

async function pushApifyDatasetItems(items: Array<Record<string, unknown>>): Promise<void> {
  const { datasetId, token } = getApifyEnv();
  if (!datasetId || !token || items.length === 0) return;

  const url = `https://api.apify.com/v2/datasets/${encodeURIComponent(
    datasetId
  )}/items?token=${encodeURIComponent(token)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(items)
  });
  if (!res.ok) {
    throw new Error(`Failed to push items to Apify dataset (HTTP ${res.status})`);
  }
}

export function getApifyEventPricesUsd(): Record<string, number> {
  const prices: Record<string, number> = {};
  for (const tool of NORDIC_KYB_TOOLS) {
    if (tool.apifyEvent) {
      prices[tool.apifyEvent] = tool.priceUsd;
    }
  }
  return prices;
}

function isBillablePayload(
  toolName: string,
  res: { ok: boolean; billable?: boolean; payload: Record<string, unknown> }
): boolean {
  const entry = NORDIC_KYB_TOOLS.find((t) => t.name === toolName);
  return evaluateKybBillingDecision(toolName, res.ok, res.payload, entry?.priceUsd ?? 0).billable;
}

/**
 * Runs an Apify Pay-Per-Event batch or single lookup.
 * Charges ONLY when data was actually delivered, verifies `chargeRes.charged`,
 * and aborts immediately if charging fails (e.g. user budget reached).
 */
export async function runApifyBatch(
  input: ApifyBatchInput,
  opts: { chargeClient?: ApifyChargeClient; ctx?: ProviderContext } = {}
): Promise<Array<Record<string, unknown>>> {
  const env = getApifyEnv();
  const ctx: ProviderContext = opts.ctx ?? {
    cache: new MemoryTtlCache({ maxEntries: 500 }),
    hilmaApiKey: process.env.HILMA_API_KEY
  };
  const eventPricesUsd = getApifyEventPricesUsd();
  const maxTotalChargeUsd =
    typeof input.maxBatchBudgetUsd === "number" && Number.isFinite(input.maxBatchBudgetUsd)
      ? input.maxBatchBudgetUsd
      : undefined;
  const chargeClient =
    opts.chargeClient ??
    (env.isAtHome
      ? new ApifyPlatformChargeClient({
          token: env.token,
          actorRunId: env.actorRunId,
          eventPricesUsd,
          maxTotalChargeUsd
        })
      : new DryRunApifyChargeClient({ eventPricesUsd, maxTotalChargeUsd }));
  const telemetry = new ConsoleJsonTelemetry();
  const action = input.action ?? "verify_company";
  const results: Array<Record<string, unknown>> = [];
  let deliveredCount = 0;
  let chargedCount = 0;

  const chargeAndPush = async (
    toolName: string,
    res: { ok: boolean; payload: Record<string, unknown>; apifyEvent: string | null },
    itemKey: string
  ): Promise<boolean> => {
    if (res.ok) deliveredCount++;
    if (!isBillablePayload(toolName, res) || !res.apifyEvent) {
      results.push({
        ...res.payload,
        billingStatus: res.ok ? "not_charged_no_data" : "not_charged_error",
        deliveredCount,
        chargedCount
      });
      return true;
    }
    const idempotencyKey = `${env.actorRunId ?? "local"}-${toolName}-${itemKey}`;
    const chargeRes = await chargeClient.charge(res.apifyEvent, 1, { idempotencyKey });
    if (!chargeRes.charged) {
      return false;
    }
    chargedCount += chargeRes.chargedCount ?? chargeRes.count;
    results.push({ ...res.payload, billingStatus: "charged", deliveredCount, chargedCount });
    return true;
  };

  if (action === "search_tenders") {
    const res = await executeTool(
      "search_nordic_tenders",
      {
        countries: input.countries ?? ["FI", "NO"],
        keyword: input.keyword,
        cpvPrefix: input.cpvPrefix,
        limit: input.limit ?? 10
      },
      ctx,
      { telemetry, paymentChannel: "apify_ppe" }
    );
    await chargeAndPush("search_nordic_tenders", res, `${Date.now()}`);
    return results;
  }

  if (action === "search_companies") {
    const res = await executeTool(
      "search_nordic_companies",
      {
        country: input.country ?? "FI",
        name: input.searchQuery,
        location: input.location,
        businessLine: input.businessLine,
        limit: input.limit ?? 10
      },
      ctx,
      { telemetry, paymentChannel: "apify_ppe" }
    );
    await chargeAndPush("search_nordic_companies", res, `${Date.now()}`);
    return results;
  }

  if (action === "resolve_fi_company_batch") {
    const fetchFn = ctx.fetchImpl ?? fetch;
    const datasetFetcher = async (datasetId: string): Promise<FiInputRow[]> => {
      const tokenParam = env.token ? `&token=${encodeURIComponent(env.token)}` : "";
      const dsUrl = `https://api.apify.com/v2/datasets/${encodeURIComponent(datasetId)}/items?clean=true&limit=${MAX_FI_BATCH_ROWS + 1}${tokenParam}`;
      const res = await fetchFn(dsUrl);
      if (!res.ok) {
        throw new Error(`Failed to fetch Apify dataset ${datasetId} (HTTP ${res.status}).`);
      }
      const data = (await res.json()) as unknown;
      if (!Array.isArray(data)) {
        throw new Error(`Apify dataset ${datasetId} did not return a JSON array.`);
      }
      return data as FiInputRow[];
    };

    const batchRes = await resolveFiCompanyBatch(
      {
        clientId: input.clientId?.trim() || env.actorRunId || "apify-client",
        batchId: input.batchId ?? env.actorRunId,
        rows: Array.isArray(input.rows) ? input.rows : undefined,
        csvText: input.csvText,
        datasetId: input.datasetId,
        maxBatchBudgetUsd: input.maxBatchBudgetUsd,
        previewOnly: input.previewOnly,
        previewLimit: input.previewLimit,
        allowedWriteFields: input.allowedWriteFields
      },
      { providerContext: ctx, datasetFetcher }
    );

    for (let i = 0; i < batchRes.rows.length; i++) {
      const row = batchRes.rows[i]!;
      deliveredCount++;
      if (row.billingDecision === "charge" && row.billingEvent === "resolved-company" && row.businessId) {
        const idempotencyKey = `${env.actorRunId ?? "local"}-resolved-company-${row.businessId}`;
        const chargeRes = await chargeClient.charge("resolved-company", 1, { idempotencyKey });
        if (!chargeRes.charged) {
          break;
        }
        chargedCount += chargeRes.chargedCount ?? chargeRes.count;
        results.push({
          ...row,
          clientId: batchRes.summary.clientId,
          batchId: batchRes.summary.batchId,
          billingStatus: "charged",
          deliveredCount,
          chargedCount
        });
      } else {
        results.push({
          ...row,
          clientId: batchRes.summary.clientId,
          batchId: batchRes.summary.batchId,
          billingStatus: row.billingDecision === "preview" ? "preview_not_charged" : "not_charged_free_exception",
          deliveredCount,
          chargedCount
        });
      }
    }
    return results;
  }

  const toolName =
    action === "get_financials"
      ? "get_nordic_financials"
      : action === "full_due_diligence"
        ? "full_due_diligence"
        : "verify_nordic_company";

  const ids = input.companyIds && input.companyIds.length > 0 ? input.companyIds : [];
  if (ids.length === 0) {
    throw new Error("companyIds array must contain at least one Business ID or Org.nr.");
  }

  for (let i = 0; i < ids.length; i++) {
    const companyId = ids[i]!;
    const res = await executeTool(
      toolName,
      { country: input.country ?? "FI", companyId },
      ctx,
      { telemetry, paymentChannel: "apify_ppe" }
    );
    const okToContinue = await chargeAndPush(toolName, res, `${i}-${companyId}`);
    if (!okToContinue) {
      break;
    }
  }
  return results;
}

/**
 * Handles a single HTTP request in Apify Standby MCP mode (Streamable HTTP /mcp)
 * and charges Apify Pay-Per-Event with idempotency-key + requestId ONLY when billable.
 */
export async function handleStandbyHttpRequest(
  req: Request,
  chargeClient: ApifyChargeClient
): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "POST" && url.pathname === "/mcp") {
    const rawBody = await req.text();
    let toolName: string | null = null;
    try {
      const rpc = JSON.parse(rawBody) as { method?: string; params?: { name?: string } };
      if (rpc.method === "tools/call" && rpc.params?.name) {
        toolName = rpc.params.name;
      }
    } catch {
      // handled downstream
    }

    const forwarded = new Request(req.url, {
      method: req.method,
      headers: req.headers,
      body: rawBody
    });
    const res = await handleWorkerRequest(forwarded, {
      X402_ENABLED: "false",
      HILMA_API_KEY: process.env.HILMA_API_KEY
    });

    if (toolName && res.ok) {
      const entry = NORDIC_KYB_TOOLS.find((t) => t.name === toolName);
      if (entry?.apifyEvent) {
        const clone = (await res.clone().json().catch(() => null)) as {
          result?: { isError?: boolean; content?: Array<{ text?: string }> };
        } | null;
        if (clone?.result && !clone.result.isError) {
          let payloadObj: Record<string, unknown> = {};
          try {
            payloadObj = JSON.parse(clone.result.content?.[0]?.text ?? "{}") as Record<string, unknown>;
          } catch {
            payloadObj = {};
          }
          const decision = evaluateKybBillingDecision(
            toolName,
            true,
            payloadObj,
            entry.priceUsd
          );
          if (!decision.billable) {
            return res;
          }
          const chargeCount =
            toolName === "resolve_fi_company_batch"
              ? Math.min(
                  5,
                  Math.max(
                    0,
                    Number(
                      (payloadObj.summary as { billableResolvedCount?: number } | undefined)
                        ?.billableResolvedCount ?? 0
                    )
                  )
                )
              : 1;
          if (chargeCount <= 0) {
            return res;
          }
          const requestId = req.headers.get("x-actor-request-id") ?? undefined;
          const chargeRes = await chargeClient.charge(entry.apifyEvent, chargeCount, {
            idempotencyKey: requestId ? `${requestId}-${toolName}` : undefined,
            requestId
          });
          if (!chargeRes.charged) {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: null,
                error: { code: -32002, message: "Payment/charge failed or budget exceeded" }
              }),
              { status: 402, headers: { "Content-Type": "application/json" } }
            );
          }
        }
      }
    }
    return res;
  }

  return handleWorkerRequest(req, {
    X402_ENABLED: "false",
    HILMA_API_KEY: process.env.HILMA_API_KEY
  });
}

async function readNodeBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function startStandbyServer(): void {
  const env = getApifyEnv();
  const port = Number(process.env.ACTOR_WEB_SERVER_PORT ?? 8080);
  const eventPricesUsd = getApifyEventPricesUsd();
  const chargeClient = env.isAtHome
    ? new ApifyPlatformChargeClient({
        token: env.token,
        actorRunId: env.actorRunId,
        eventPricesUsd
      })
    : new DryRunApifyChargeClient({ eventPricesUsd });

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = `http://localhost:${port}${req.url ?? "/"}`;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === "string") headers.set(k, v);
      }
      const body =
        req.method === "POST" || req.method === "PUT" ? await readNodeBody(req) : undefined;
      const webReq = new Request(url, { method: req.method, headers, body });
      const webRes = await handleStandbyHttpRequest(webReq, chargeClient);

      res.statusCode = webRes.status;
      webRes.headers.forEach((value, key) => res.setHeader(key, value));
      res.end(Buffer.from(await webRes.arrayBuffer()));
    } catch (err) {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : "Internal error" }));
    }
  });

  server.listen(port, () => {
    console.log(JSON.stringify({ type: "standby_ready", port, service: "nordic-kyb-mcp" }));
  });
}

async function runCliOrApify(): Promise<void> {
  if (process.env.APIFY_META_ORIGIN === "STANDBY" || process.env.APIFY_STANDBY_MODE === "1") {
    startStandbyServer();
    return;
  }

  const env = getApifyEnv();
  const input = env.isAtHome
    ? await readApifyInputFromKv()
    : process.env.APIFY_INPUT_JSON
      ? (JSON.parse(process.env.APIFY_INPUT_JSON) as ApifyBatchInput)
      : DEFAULT_INPUT;

  const out = await runApifyBatch(input);

  if (env.isAtHome) {
    await pushApifyDatasetItems(out);
    console.log(JSON.stringify({ type: "apify_batch_done", action: input.action ?? "verify_company", items: out.length }));
  } else {
    console.log(JSON.stringify(out, null, 2));
  }
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]!).href;
if (isMain) {
  runCliOrApify().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
