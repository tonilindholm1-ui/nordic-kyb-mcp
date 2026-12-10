import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import {
  type ApifyChargeClient,
  ApifyPlatformChargeClient,
  ConsoleJsonTelemetry,
  DryRunApifyChargeClient,
  MemoryTtlCache
} from "@jarvis-marketplace/mcp-kit";
import { handleWorkerRequest } from "./entry-worker.js";
import { executeGlobalPeppolTool, GLOBAL_PEPPOL_TOOLS, type GlobalPeppolContext } from "./mcp/server.js";

export interface GlobalPeppolApifyInput {
  action?: "lookup_participant" | "validate_einvoice" | "mandate_route";
  participantId?: string;
  requiredProfile?: string;
  network?: "production" | "test";
  xmlPayload?: string;
  expectedProfile?: "AUTO" | "PINT" | "BIS_3_0" | "XRECHNUNG" | "CII";
  country?: string;
}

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

async function readApifyInputFromKv(): Promise<GlobalPeppolApifyInput> {
  const { kvStoreId, token } = getApifyEnv();
  if (!kvStoreId || !token) {
    throw new Error("Missing ACTOR_DEFAULT_KEY_VALUE_STORE_ID or APIFY_TOKEN in Apify runtime.");
  }
  const res = await fetch(
    `https://api.apify.com/v2/key-value-stores/${encodeURIComponent(kvStoreId)}/records/INPUT?token=${encodeURIComponent(token)}`
  );
  if (res.status === 404) {
    throw new Error("Apify INPUT record not found (HTTP 404). Aborting without charging.");
  }
  if (!res.ok) {
    throw new Error(`Failed to read Apify INPUT from KV store (HTTP ${res.status}).`);
  }
  const parsed = (await res.json()) as GlobalPeppolApifyInput | null;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Apify INPUT is empty or invalid JSON object.");
  }
  return parsed;
}

async function pushApifyDatasetItems(items: Array<Record<string, unknown>>): Promise<void> {
  const { datasetId, token } = getApifyEnv();
  if (!datasetId || !token || items.length === 0) return;
  const res = await fetch(
    `https://api.apify.com/v2/datasets/${encodeURIComponent(datasetId)}/items?token=${encodeURIComponent(token)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(items)
    }
  );
  if (!res.ok) {
    throw new Error(`Failed to push items to Apify dataset (HTTP ${res.status})`);
  }
}

function createChargeClient(): ApifyChargeClient {
  const { token, actorRunId, isAtHome } = getApifyEnv();
  if (isAtHome && token && actorRunId) {
    return new ApifyPlatformChargeClient({ token, actorRunId });
  }
  return new DryRunApifyChargeClient();
}

export async function runGlobalPeppolBatch(
  input: GlobalPeppolApifyInput,
  deps: { chargeClient?: ApifyChargeClient; ctx?: GlobalPeppolContext } = {}
): Promise<Array<Record<string, unknown>>> {
  const chargeClient = deps.chargeClient ?? createChargeClient();
  const ctx = deps.ctx ?? { cache: new MemoryTtlCache() };
  const telemetry = new ConsoleJsonTelemetry();
  const action = input.action ?? "lookup_participant";

  let toolName = "lookup_peppol_participant";
  let args: Record<string, unknown> = {
    participantId: input.participantId ?? "",
    ...(input.requiredProfile ? { requiredProfile: input.requiredProfile } : {}),
    network: input.network ?? "production"
  };

  if (action === "validate_einvoice") {
    toolName = "validate_global_einvoice";
    args = {
      xmlPayload: input.xmlPayload ?? "",
      expectedProfile: input.expectedProfile ?? "AUTO"
    };
  } else if (action === "mandate_route") {
    toolName = "get_einvoice_mandate_route";
    args = {
      country: input.country ?? "MY"
    };
  }

  const res = await executeGlobalPeppolTool(toolName, args, ctx, {
    telemetry,
    paymentChannel: "apify_ppe"
  });
  const toolDef = GLOBAL_PEPPOL_TOOLS.find((t) => t.name === toolName);
  let billingStatus: "charged" | "not_billed" | "charge_failed" = "not_billed";

  if (res.ok && res.billable && toolDef?.apifyEventName) {
    const { actorRunId } = getApifyEnv();
    const idempotencyKey = `${actorRunId ?? "local"}:${toolName}:${action}`;
    const chargeRes = await chargeClient.charge(toolDef.apifyEventName, 1, { idempotencyKey });
    if (!chargeRes.charged) {
      return [
        {
          ok: false,
          billingStatus: "charge_failed",
          error: {
            code: "PAYMENT_CHARGE_FAILED",
            message: `Apify charge failed (HTTP ${chargeRes.status}): ${chargeRes.error ?? "limit reached"}`
          }
        }
      ];
    }
    billingStatus = "charged";
  }

  return [{ ...res.payload, billingStatus }];
}

async function readNodeBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks).toString("utf8");
}

function startStandbyServer() {
  const port = Number(process.env.ACTOR_WEB_SERVER_PORT ?? process.env.PORT ?? 8080);
  const chargeClient = createChargeClient();
  const cache = new MemoryTtlCache({ maxEntries: 500 });
  const telemetry = new ConsoleJsonTelemetry();

  const server = createServer(async (req: IncomingMessage, nodeRes: ServerResponse) => {
    try {
      const origin = `http://${req.headers.host ?? "localhost"}`;
      const bodyText = req.method === "POST" ? await readNodeBody(req) : undefined;
      const webReq = new Request(`${origin}${req.url ?? "/"}`, {
        method: req.method ?? "GET",
        headers: req.headers as Record<string, string>,
        body: bodyText
      });

      if (req.method === "POST" && (req.url ?? "").startsWith("/mcp") && bodyText) {
        try {
          const rpc = JSON.parse(bodyText) as { method?: string; params?: { name?: string } };
          if (rpc.method === "tools/call") {
            const toolName = String(rpc.params?.name ?? "");
            const toolDef = GLOBAL_PEPPOL_TOOLS.find((t) => t.name === toolName);
            const webRes = await handleWorkerRequest(webReq, { X402_ENABLED: "false" }, { telemetry });
            const resText = await webRes.text();
            let parsedPayload: { ok?: boolean; available?: boolean } = {};
            try {
              const outer = JSON.parse(resText) as { result?: { isError?: boolean; content?: Array<{ text?: string }> } };
              if (!outer.result?.isError && outer.result?.content?.[0]?.text) {
                parsedPayload = JSON.parse(outer.result.content[0].text) as { ok?: boolean; available?: boolean };
              }
            } catch {
              // ignore
            }
            const shouldBill =
              Boolean(toolDef?.apifyEventName) &&
              parsedPayload.ok === true &&
              parsedPayload.available !== false;
            if (shouldBill && toolDef?.apifyEventName) {
              const rawReqId = req.headers["x-actor-request-id"];
              const reqId = typeof rawReqId === "string" ? rawReqId : undefined;
              const chargeRes = await chargeClient.charge(toolDef.apifyEventName, 1, {
                idempotencyKey: reqId,
                requestId: reqId
              });
              if (!chargeRes.charged) {
                nodeRes.writeHead(402, { "Content-Type": "application/json" });
                nodeRes.end(JSON.stringify({ error: "Apify Pay-Per-Event charge failed or spending limit reached" }));
                return;
              }
            }
            nodeRes.writeHead(webRes.status, { "Content-Type": "application/json" });
            nodeRes.end(resText);
            return;
          }
        } catch {
          // fall through
        }
      }

      const webRes = await handleWorkerRequest(webReq, { X402_ENABLED: "false" }, { telemetry });
      nodeRes.statusCode = webRes.status;
      webRes.headers.forEach((v, k) => nodeRes.setHeader(k, v));
      nodeRes.end(await webRes.text());
    } catch (err) {
      nodeRes.writeHead(500, { "Content-Type": "application/json" });
      nodeRes.end(JSON.stringify({ error: err instanceof Error ? err.message : "Internal error" }));
    }
  });

  void cache;
  server.listen(port, "0.0.0.0", () => {
    console.log(JSON.stringify({ type: "apify_standby_ready", port, server: "global-peppol-einvoice-mcp" }));
  });
}

async function main() {
  if (process.env.APIFY_META_ORIGIN === "STANDBY") {
    startStandbyServer();
    return;
  }
  const input = await readApifyInputFromKv();
  const items = await runGlobalPeppolBatch(input);
  await pushApifyDatasetItems(items);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
