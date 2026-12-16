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
import { executeVatTool, VAT_EINVOICE_TOOLS, type VatValidatorContext } from "./mcp/server.js";

export interface VatApifyInput {
  action?: "validate_vat" | "validate_einvoice" | "validate_payment_ids";
  vatId?: string;
  sellerCountry?: string;
  buyerCountry?: string;
  isConstructionService?: boolean;
  xmlPayload?: string;
  iban?: string;
  reference?: string;
  referenceType?: "FI_VIITE" | "RF" | "NO_KID" | "SE_OCR";
}

const DEFAULT_INPUT: VatApifyInput = {
  action: "validate_vat",
  vatId: "FI01120389",
  sellerCountry: "FI",
  buyerCountry: "FI"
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

async function readApifyInputFromKv(): Promise<VatApifyInput> {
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
  const parsed = (await res.json()) as VatApifyInput | null;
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

export async function runVatApifyBatch(
  input: VatApifyInput,
  opts: { chargeClient?: ApifyChargeClient; ctx?: VatValidatorContext } = {}
): Promise<Array<Record<string, unknown>>> {
  const env = getApifyEnv();
  const ctx: VatValidatorContext = opts.ctx ?? { cache: new MemoryTtlCache({ maxEntries: 500 }) };
  const chargeClient =
    opts.chargeClient ??
    (env.isAtHome
      ? new ApifyPlatformChargeClient({ token: env.token, actorRunId: env.actorRunId })
      : new DryRunApifyChargeClient());
  const telemetry = new ConsoleJsonTelemetry();
  const action = input.action ?? "validate_vat";

  const toolName =
    action === "validate_einvoice"
      ? "validate_einvoice_xml"
      : action === "validate_payment_ids"
        ? "validate_nordic_payment_ids"
        : "validate_eu_vat_and_rules";

  const args =
    action === "validate_einvoice"
      ? { xml: input.xmlPayload ?? "" }
      : action === "validate_payment_ids"
        ? { iban: input.iban, reference: input.reference, referenceType: input.referenceType ?? "FI_VIITE" }
        : {
            vatId: input.vatId,
            sellerCountry: input.sellerCountry ?? "FI",
            buyerCountry: input.buyerCountry ?? "FI",
            isConstructionService: input.isConstructionService ?? false
          };

  const res = await executeVatTool(toolName, args, ctx, { telemetry, paymentChannel: "apify_ppe" });
  if (!res.ok || !res.billable || !res.apifyEvent) {
    return [{ ...res.payload, billingStatus: res.ok ? "not_charged_no_data" : "not_charged_error" }];
  }

  const chargeRes = await chargeClient.charge(res.apifyEvent, 1, {
    idempotencyKey: `${env.actorRunId ?? "local"}-${toolName}-${action}`
  });
  if (!chargeRes.charged) {
    return [];
  }
  return [{ ...res.payload, billingStatus: "charged" }];
}

function startStandbyServer(): void {
  const env = getApifyEnv();
  const port = Number(process.env.ACTOR_WEB_SERVER_PORT ?? 8080);
  const chargeClient = env.isAtHome
    ? new ApifyPlatformChargeClient({ token: env.token, actorRunId: env.actorRunId })
    : new DryRunApifyChargeClient();

  const server = createServer(async (req: IncomingMessage, nodeRes: ServerResponse) => {
    const url = `http://localhost:${port}${req.url ?? "/"}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === "string") headers.set(k, v);
    }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    const body = req.method === "POST" ? Buffer.concat(chunks).toString("utf8") : undefined;

    let toolName: string | null = null;
    if (body) {
      try {
        const rpc = JSON.parse(body) as { method?: string; params?: { name?: string } };
        if (rpc.method === "tools/call" && rpc.params?.name) toolName = rpc.params.name;
      } catch {
        // handled downstream
      }
    }

    const webRes = await handleWorkerRequest(new Request(url, { method: req.method, headers, body }), {
      X402_ENABLED: "false"
    });
    if (toolName && webRes.ok) {
      const entry = VAT_EINVOICE_TOOLS.find((t) => t.name === toolName);
      if (entry?.apifyEvent) {
        const clone = (await webRes.clone().json().catch(() => null)) as {
          result?: { isError?: boolean; content?: Array<{ text?: string }> };
        } | null;
        if (clone?.result && !clone.result.isError) {
          let payloadObj: Record<string, unknown> = {};
          try {
            payloadObj = JSON.parse(clone.result.content?.[0]?.text ?? "{}") as Record<string, unknown>;
          } catch {
            payloadObj = {};
          }
          if (payloadObj.available === false) {
            nodeRes.statusCode = webRes.status;
            webRes.headers.forEach((v, k) => nodeRes.setHeader(k, v));
            nodeRes.end(Buffer.from(await webRes.arrayBuffer()));
            return;
          }
          const requestId = req.headers["x-actor-request-id"];
          const reqIdStr = typeof requestId === "string" ? requestId : undefined;
          const chargeRes = await chargeClient.charge(entry.apifyEvent, 1, {
            idempotencyKey: reqIdStr ? `${reqIdStr}-${toolName}` : undefined,
            requestId: reqIdStr
          });
          if (!chargeRes.charged) {
            nodeRes.statusCode = 402;
            nodeRes.setHeader("Content-Type", "application/json");
            nodeRes.end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: null,
                error: { code: -32002, message: "Payment/charge failed or budget exceeded" }
              })
            );
            return;
          }
        }
      }
    }
    nodeRes.statusCode = webRes.status;
    webRes.headers.forEach((v, k) => nodeRes.setHeader(k, v));
    nodeRes.end(Buffer.from(await webRes.arrayBuffer()));
  });

  server.listen(port, () => {
    console.log(JSON.stringify({ type: "standby_ready", port, service: "nordic-vat-einvoice-mcp" }));
  });
}

async function runCliOrApify(): Promise<void> {
  if (process.env.APIFY_META_ORIGIN === "STANDBY" || process.env.APIFY_STANDBY_MODE === "1") {
    startStandbyServer();
    return;
  }
  const env = getApifyEnv();
  const input = env.isAtHome ? await readApifyInputFromKv() : DEFAULT_INPUT;
  const out = await runVatApifyBatch(input);

  if (env.isAtHome) {
    await pushApifyDatasetItems(out);
    // Log anonymized summary only (never log invoice numbers, names, or IBANs!)
    const first = out[0] as Record<string, unknown> | undefined;
    console.log(
      JSON.stringify({
        type: "apify_batch_done",
        action: input.action ?? "validate_vat",
        ok: Boolean(first?.ok),
        valid: first?.valid ?? null,
        format: first?.format ?? null
      })
    );
  } else {
    console.log(JSON.stringify({ ok: true, count: out.length }, null, 2));
  }
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]!).href;
if (isMain) {
  runCliOrApify().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
