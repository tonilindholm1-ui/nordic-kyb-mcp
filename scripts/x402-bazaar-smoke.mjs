const BASE_USDC_ASSET = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

export const EXPECTED_CATALOG = Object.freeze({
  kyb: {
    search_nordic_companies: "50000",
    verify_nordic_company: "80000",
    get_nordic_financials: "120000",
    full_due_diligence: "150000",
    search_nordic_tenders: "50000",
    resolve_fi_company_batch: "50000",
    eu_supplier_onboarding_audit: "450000"
  },
  vat: {
    validate_eu_vat_and_rules: "30000",
    validate_einvoice_xml: "60000",
    validate_nordic_payment_ids: "20000"
  },
  peppol: {
    lookup_peppol_participant: "20000",
    validate_global_einvoice: "40000",
    get_einvoice_mandate_route: "20000"
  },
  eudr: {
    check_eudr_cn_scope: "20000",
    get_eudr_country_risk: "20000",
    validate_eudr_geojson: "40000",
    eudr_preflight_assessment: "60000"
  },
  risk: {
    get_perp_market_pulse: "3000",
    get_extreme_funding_alerts: "4000",
    get_funding_and_oi_snapshot: "10000",
    evaluate_position_liquidation_risk: "20000",
    portfolio_risk_shield_audit: "50000",
    get_funding_arbitrage_scanner: "20000"
  }
});

const SERVICES = [
  { key: "kyb", origin: "https://kyb.heimostudio.com" },
  { key: "vat", origin: "https://vat.heimostudio.com" },
  { key: "peppol", origin: "https://peppol.heimostudio.com" },
  { key: "eudr", origin: "https://eudr.heimostudio.com" },
  { key: "risk", origin: "https://risk.heimostudio.com" },
  { key: "kyb", origin: "https://nordic-kyb-mcp.tonilindholm1.workers.dev" },
  { key: "vat", origin: "https://nordic-vat-einvoice-mcp.tonilindholm1.workers.dev" },
  { key: "peppol", origin: "https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev" },
  { key: "eudr", origin: "https://eudr-compliance-mcp.tonilindholm1.workers.dev" },
  { key: "risk", origin: "https://crypto-risk-shield-mcp.tonilindholm1.workers.dev" }
];

function decodeBase64Json(b64) {
  const clean = b64.trim().replace(/-/g, "+").replace(/_/g, "/");
  const json = Buffer.from(clean, "base64").toString("utf8");
  return JSON.parse(json);
}

async function checkService({ key, origin }) {
  const expectedCatalog = EXPECTED_CATALOG[key];
  const expectedToolNames = Object.keys(expectedCatalog);

  // 1. CORS / OPTIONS preflight on /mcp
  const optRes = await fetch(`${origin}/mcp`, {
    method: "OPTIONS",
    headers: {
      Origin: "https://heimostudio.com",
      "Access-Control-Request-Method": "POST"
    }
  });
  const optBody = await optRes.text();
  if (optRes.status !== 204) {
    throw new Error(`${origin}/mcp OPTIONS expected HTTP 204, got ${optRes.status}`);
  }
  if (optBody !== "") {
    throw new Error(`${origin}/mcp OPTIONS expected empty body, got ${optBody.length} bytes`);
  }
  if (!optRes.headers.get("access-control-allow-origin")) {
    throw new Error(`${origin}/mcp OPTIONS missing Access-Control-Allow-Origin header`);
  }

  // 2. /.well-known/x402 discovery
  const wkRes = await fetch(`${origin}/.well-known/x402`);
  if (!wkRes.ok) throw new Error(`${origin}/.well-known/x402 -> HTTP ${wkRes.status}`);
  const wk = await wkRes.json();
  if (wk.x402Version !== 2 || wk.network !== "eip155:8453") {
    throw new Error(`${origin}/.well-known/x402 invalid x402Version/network: ${wk.x402Version}/${wk.network}`);
  }

  for (const path of ["/.well-known/agent-card.json", "/openapi.json", "/llms.txt"]) {
    const r = await fetch(`${origin}${path}`);
    if (!r.ok) throw new Error(`${origin}${path} -> HTTP ${r.status}`);
  }

  // 3. Exact paidServices count and tool set check (never pass on empty list)
  const paidServices = (wk.services ?? []).filter((s) => s.billingMode === "x402");
  if (paidServices.length === 0 || paidServices.length !== expectedToolNames.length) {
    throw new Error(
      `${origin} expected ${expectedToolNames.length} paid x402 services, got ${paidServices.length}`
    );
  }

  const paidByTool = new Map();
  for (const svc of paidServices) {
    const m = String(svc.url ?? "").match(/\/tools\/([^/?#]+)$/);
    const toolName = m ? m[1] : null;
    if (!toolName || !(toolName in expectedCatalog)) {
      throw new Error(`${origin} unexpected x402 service url in /.well-known/x402: ${svc.url}`);
    }
    paidByTool.set(toolName, svc);
  }

  for (const toolName of expectedToolNames) {
    const svc = paidByTool.get(toolName);
    if (!svc) {
      throw new Error(`${origin} missing expected tool ${toolName} in /.well-known/x402`);
    }
    const expectedAtomicAmount = expectedCatalog[toolName];

    const res = await fetch(svc.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    if (res.status !== 402) {
      throw new Error(`${svc.url} expected HTTP 402, got ${res.status}`);
    }
    const prHeader = res.headers.get("payment-required");
    if (!prHeader) {
      throw new Error(`${svc.url} missing PAYMENT-REQUIRED header`);
    }
    const decoded = decodeBase64Json(prHeader);
    if (decoded.x402Version !== 2) {
      throw new Error(`${svc.url} PAYMENT-REQUIRED x402Version=${decoded.x402Version}`);
    }
    const accept = decoded.accepts?.[0];
    if (!accept || accept.network !== "eip155:8453") {
      throw new Error(`${svc.url} invalid CAIP-2 accept network: ${accept?.network}`);
    }
    if (String(accept.asset ?? "").toLowerCase() !== BASE_USDC_ASSET) {
      throw new Error(`${svc.url} unexpected accept.asset: ${accept.asset}`);
    }
    if (String(accept.amount ?? "") !== expectedAtomicAmount) {
      throw new Error(
        `${svc.url} amount mismatch: expected ${expectedAtomicAmount}, got ${accept.amount}`
      );
    }
    if (!decoded.extensions?.bazaar?.schema || !decoded.extensions?.bazaar?.info?.input) {
      throw new Error(`${svc.url} missing extensions.bazaar schema/info`);
    }
  }

  console.log(
    `OK: ${origin} (OPTIONS 204 + v2 eip155:8453 + ${paidServices.length}/${expectedToolNames.length} exact /tools/* Bazaar 402 routes)`
  );
}

async function main() {
  for (const svc of SERVICES) {
    await checkService(svc);
  }
}

main().catch((err) => {
  console.error("SMOKE_FAIL:", err);
  process.exit(1);
});
