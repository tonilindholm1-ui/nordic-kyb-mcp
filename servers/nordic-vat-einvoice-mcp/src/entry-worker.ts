import {
  CloudflareKvCache,
  ConsoleJsonTelemetry,
  type D1DatabaseLike,
  D1OrderReceiptStore,
  D1ReliabilityIndexStore,
  D1SettlementMetricsStore,
  handleMcpJsonRpcRoute,
  handleX402GatewayRoute,
  InMemoryD1Database,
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
  type X402GatewayRouteOptions,
  type X402GatewayServiceMeta,
  type X402GatewayToolSpec,
  type X402Settler,
  type X402Verifier
} from "@jarvis-marketplace/mcp-kit";
import { executeVatTool, VAT_EINVOICE_TOOLS, type VatValidatorContext } from "./mcp/server.js";

export const SERVICE_VERSION = "0.4.1";

const SERVICE_META: X402GatewayServiceMeta = {
  serviceId: "nordic-vat-einvoice-mcp",
  serviceName: "EU & Nordic VAT, Finvoice/Peppol XML & IBAN Validator MCP",
  version: SERVICE_VERSION,
  provider: "Heimo Studio (Nordic Verify)",
  description:
    "Deterministic EU-27 & Norway VAT rules, live EU VIES check, Finnish AVL 8c construction reverse-charge, Finvoice 3.0 & Peppol BIS 3.0 XML validation, and IBAN/RF/KID/OCR payment ID checksums.",
  tags: ["vat", "vies", "einvoice", "finvoice", "peppol", "iban", "nordic", "mcp", "x402"],
  apifyUrl: "https://apify.com/nordic-verify/nordic-vat-einvoice-mcp"
};

const TOOL_EXAMPLES: Record<string, Record<string, unknown>> = {
  check_validator_coverage: { country: "FI" },
  validate_eu_vat_and_rules: {
    vatId: "FI01120389",
    sellerCountry: "FI",
    buyerCountry: "FI",
    isConstructionService: false,
    checkLiveVies: true
  },
  validate_einvoice_xml: {
    xml: "<Invoice><cbc:ID>INV-1</cbc:ID><cbc:IssueDate>2026-12-08</cbc:IssueDate><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode><cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>A</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty><cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>B</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty><cac:TaxTotal><cbc:TaxAmount>0</cbc:TaxAmount></cac:TaxTotal><cac:LegalMonetaryTotal><cbc:LineExtensionAmount>10</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount>10</cbc:TaxExclusiveAmount><cbc:PayableAmount>10</cbc:PayableAmount></cac:LegalMonetaryTotal><cac:InvoiceLine><cbc:LineExtensionAmount>10</cbc:LineExtensionAmount></cac:InvoiceLine></Invoice>"
  },
  validate_nordic_payment_ids: { iban: "FI2112345600000785", reference: "12344", referenceType: "FI_VIITE" }
};

function getGatewayTools(): X402GatewayToolSpec[] {
  return VAT_EINVOICE_TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    priceUsd: t.priceUsd,
    jsonSchema: t.jsonSchema as Record<string, unknown>,
    exampleInput: TOOL_EXAMPLES[t.name] ?? {}
  }));
}

export interface WorkerEnv {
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

export interface WorkerDeps {
  fetchImpl?: typeof fetch;
  verifier?: X402Verifier;
  settler?: X402Settler;
  telemetry?: TelemetrySink;
  metricsStore?: SettlementMetricsStore;
  d1?: D1DatabaseLike;
}

const fallbackCache = new MemoryTtlCache({ maxEntries: 500 });
const fallbackD1 = new InMemoryD1Database();
const fallbackOrderStore = new D1OrderReceiptStore(fallbackD1);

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
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: X402_CORS_HEADERS });

  const url = new URL(request.url);
  const x402Config = getX402Config(env);
  const telemetry = deps.telemetry ?? new ConsoleJsonTelemetry();
  const d1 = deps.d1 ?? env.COMMERCE_DB;
  const orderStore = d1 ? new D1OrderReceiptStore(d1) : fallbackOrderStore;
  const metricsStore =
    deps.metricsStore ??
    (d1
      ? new D1SettlementMetricsStore(d1, SERVICE_META.serviceId)
      : env.METRICS_KV
        ? new KvSettlementMetricsStore(env.METRICS_KV, SERVICE_META.serviceId)
        : undefined);
  const reliabilityIndex = d1
    ? new D1ReliabilityIndexStore(d1)
    : env.METRICS_KV
      ? new KvReliabilityIndexStore(env.METRICS_KV)
      : undefined;

  const gatewayOpts: X402GatewayRouteOptions = {
    meta: SERVICE_META,
    config: x402Config,
    tools: getGatewayTools(),
    fetchImpl: deps.fetchImpl,
    verifier: deps.verifier,
    settler: deps.settler,
    telemetry,
    metricsStore,
    metricsAdminToken: env.METRICS_ADMIN_TOKEN,
    b2bAuth: { kv: env.METRICS_KV, d1, envKeysCsv: env.B2B_API_KEYS },
    reliabilityIndex,
    d1,
    orderStore,
    executeTool: async (toolName, args, paymentChannel) => {
      const ctx: VatValidatorContext = {
        cache: env.CACHE_KV ? new CloudflareKvCache(env.CACHE_KV) : fallbackCache,
        fetchImpl: deps.fetchImpl
      };
      return executeVatTool(toolName, args, ctx, {
        telemetry: paymentChannel === "x402" ? undefined : telemetry,
        paymentChannel
      });
    }
  };

  const gatewayRes = await handleX402GatewayRoute(request, gatewayOpts);
  if (gatewayRes) return gatewayRes;

  const mcpRes = await handleMcpJsonRpcRoute(request, gatewayOpts);
  if (mcpRes) return mcpRes;

const VAT_LANDING_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Heimo Studio — EU &amp; Nordic VAT, E-Invoice XML &amp; IBAN MCP</title>
  <meta name="description" content="Deterministic EU-27 &amp; Norway VAT rules (incl. RO 21%, FI 25.5%), live EU VIES, Finvoice 3.0 / Peppol BIS 3.0 BR-CO-16 XML validation, and IBAN/RF/KID/OCR checksums." />
  <link rel="canonical" href="https://vat.heimostudio.com/" />
  <meta property="og:type" content="website" />
  <meta property="og:title" content="Heimo Studio — EU &amp; Nordic VAT, E-Invoice XML &amp; IBAN MCP" />
  <meta property="og:url" content="https://vat.heimostudio.com/" />
  <style>
    :root { color-scheme: dark; --bg: #0b101b; --card: #131b2e; --border: #24314d; --text: #eef2ff; --muted: #9aa7c7; --accent: #38bdf8; --ok: #34d399; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); line-height: 1.55; }
    .nav { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding: 14px 20px; border-bottom: 1px solid var(--border); background: rgba(11,16,27,0.9); }
    .nav a { color: var(--muted); text-decoration: none; font-size: 13px; font-weight: 600; }
    .nav a.brand { color: var(--text); font-size: 15px; font-weight: 700; }
    .nav .links { display: flex; flex-wrap: wrap; gap: 14px; }
    .nav a:hover { color: var(--accent); }
    main { max-width: 820px; margin: 2rem auto; padding: 0 1rem 3rem; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 1.25rem; margin-bottom: 1.25rem; }
    h1 { font-size: 1.65rem; margin: 0 0 0.5rem; }
    p.lead { color: var(--muted); margin: 0 0 1.4rem; }
    .tool { display: flex; justify-content: space-between; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--border); font-size: 14px; }
    .tool:last-child { border-bottom: none; }
    .price { color: var(--ok); font-family: ui-monospace, monospace; font-weight: 700; white-space: nowrap; }
    .cta { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 1rem; }
    a.btn { display: inline-flex; align-items: center; padding: 10px 16px; border-radius: 8px; border: 1px solid var(--accent); color: var(--text); text-decoration: none; font-size: 14px; font-weight: 600; background: #0f172a; }
    footer { margin-top: 2.5rem; padding-top: 1rem; border-top: 1px solid var(--border); color: var(--muted); font-size: 13px; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
    footer a { color: var(--accent); text-decoration: none; }
  </style>
</head>
<body>
  <header class="nav">
    <a class="brand" href="https://heimostudio.com/">Heimo Studio</a>
    <nav class="links">
      <a href="https://peppol.heimostudio.com/">Peppol</a>
      <a href="https://kyb.heimostudio.com/preview">KYB</a>
      <a href="https://vat.heimostudio.com/">VAT &amp; XML</a>
      <a href="https://eudr.heimostudio.com/">EUDR</a>
    </nav>
  </header>
  <main>
    <h1>EU &amp; Nordic VAT, E-Invoice XML &amp; Payment IDs</h1>
    <p class="lead">Deterministic EU-27 &amp; Norway VAT rules (official Your Europe table), live EU VIES, Finvoice 3.0 / Peppol BIS 3.0 BR-CO-16 XML validation, and IBAN/RF/KID/OCR checksums.</p>
    <section class="card">
      <div class="tool"><span><strong>check_validator_coverage</strong> — EU-27 + NO VAT rates &amp; regex table</span><span class="price">$0.00</span></div>
      <div class="tool"><span><strong>validate_eu_vat_and_rules</strong> — Live EU VIES + AVL 8c + EU B2B reverse charge</span><span class="price">$0.03 USDC</span></div>
      <div class="tool"><span><strong>validate_einvoice_xml</strong> — Finvoice 3.0 &amp; Peppol BIS 3.0 (BR-CO-16)</span><span class="price">$0.06 USDC</span></div>
      <div class="tool"><span><strong>validate_nordic_payment_ids</strong> — IBAN, FI Viite, ISO RF, NO KID, SE OCR</span><span class="price">$0.02 USDC</span></div>
      <div class="cta">
        <a class="btn" href="/llms.txt">llms.txt</a>
        <a class="btn" href="/openapi.json">OpenAPI</a>
        <a class="btn" href="/.well-known/x402">x402 Manifest</a>
        <a class="btn" href="https://apify.com/nordic-verify/nordic-vat-einvoice-mcp" rel="noopener">Apify Store</a>
      </div>
    </section>
    <footer>
      <span>&copy; 2026 Heimo Studio (Nordic Verify)</span>
      <span>Support: <a href="mailto:support@heimostudio.com">support@heimostudio.com</a></span>
    </footer>
  </main>
</body>
</html>`;

  if (request.method === "GET" && url.pathname === "/") {
    const accept = request.headers.get("accept") ?? "";
    if (accept.includes("text/html")) {
      return new Response(VAT_LANDING_HTML, {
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

  if (request.method === "GET" && url.pathname === "/health") {
    return jsonResponse({
      status: "ok",
      service: "nordic-vat-einvoice-mcp",
      version: SERVICE_VERSION,
      build_sha: env.BUILD_SHA ?? "dev",
      policy_version: env.POLICY_VERSION ?? "2026-12-17-a2a-v2",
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
      name: "nordic-vat-einvoice-mcp",
      version: SERVICE_VERSION,
      transport: "streamable-http",
      endpoint: `${url.origin}/mcp`,
      payment: { protocol: "x402", currency: "USDC", network: x402Config.network },
      tools: VAT_EINVOICE_TOOLS.map((t) => ({ name: t.name, priceUsd: t.priceUsd, description: t.description }))
    });
  }

  return jsonResponse({ error: "Not found" }, 404);
}

export default {
  fetch(request: Request, env: WorkerEnv) {
    return handleWorkerRequest(request, env);
  }
};
