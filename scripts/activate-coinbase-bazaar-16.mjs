import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

const EXPECTED_NETWORK = "eip155:8453";
const EXPECTED_ASSET = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const EXPECTED_PAY_TO = "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d";
const EXPECTED_TOTAL_USD = 0.72;
const HARD_CAP_USD = 1.0;
const WALLET_SCRIPT = "C:\\Users\\tonil\\.jarvis\\agent-wallet\\wallet.mjs";

const SAMPLE_UBL_XML =
  '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:ID>BAZAAR-1</cbc:ID><cbc:IssueDate>2026-01-15</cbc:IssueDate></Invoice>';

export const MISSING_12_ROUTES = [
  {
    server: "nordic-kyb-mcp",
    tool: "verify_nordic_company",
    url: "https://kyb.heimostudio.com/tools/verify_nordic_company",
    expectedUsd: 0.08,
    expectedAtomic: "80000",
    body: { country: "FI", companyId: "0112038-9" }
  },
  {
    server: "nordic-kyb-mcp",
    tool: "get_nordic_financials",
    url: "https://kyb.heimostudio.com/tools/get_nordic_financials",
    expectedUsd: 0.12,
    expectedAtomic: "120000",
    body: { country: "FI", companyId: "0112038-9" }
  },
  {
    server: "nordic-kyb-mcp",
    tool: "full_due_diligence",
    url: "https://kyb.heimostudio.com/tools/full_due_diligence",
    expectedUsd: 0.15,
    expectedAtomic: "150000",
    body: { country: "FI", companyId: "0112038-9" }
  },
  {
    server: "nordic-kyb-mcp",
    tool: "search_nordic_tenders",
    url: "https://kyb.heimostudio.com/tools/search_nordic_tenders",
    expectedUsd: 0.05,
    expectedAtomic: "50000",
    body: { countries: ["FI"], limit: 1 }
  },
  {
    server: "nordic-kyb-mcp",
    tool: "resolve_fi_company_batch",
    url: "https://kyb.heimostudio.com/tools/resolve_fi_company_batch",
    expectedUsd: 0.05,
    expectedAtomic: "50000",
    body: { clientId: "bazaar-activation", rows: [{ name: "Nokia Oyj", city: "Espoo" }] }
  },
  {
    server: "nordic-vat-einvoice-mcp",
    tool: "validate_eu_vat_and_rules",
    url: "https://vat.heimostudio.com/tools/validate_eu_vat_and_rules",
    expectedUsd: 0.03,
    expectedAtomic: "30000",
    body: { vatId: "FI01120389", sellerCountry: "FI", buyerCountry: "FI", netAmountEur: 1000 }
  },
  {
    server: "nordic-vat-einvoice-mcp",
    tool: "validate_einvoice_xml",
    url: "https://vat.heimostudio.com/tools/validate_einvoice_xml",
    expectedUsd: 0.06,
    expectedAtomic: "60000",
    body: { xml: SAMPLE_UBL_XML }
  },
  {
    server: "global-peppol-einvoice-mcp",
    tool: "validate_global_einvoice",
    url: "https://peppol.heimostudio.com/tools/validate_global_einvoice",
    expectedUsd: 0.04,
    expectedAtomic: "40000",
    body: { xmlPayload: SAMPLE_UBL_XML, expectedProfile: "BIS_3_0" }
  },
  {
    server: "global-peppol-einvoice-mcp",
    tool: "get_einvoice_mandate_route",
    url: "https://peppol.heimostudio.com/tools/get_einvoice_mandate_route",
    expectedUsd: 0.02,
    expectedAtomic: "20000",
    body: { country: "FI" }
  },
  {
    server: "eudr-compliance-mcp",
    tool: "get_eudr_country_risk",
    url: "https://eudr.heimostudio.com/tools/get_eudr_country_risk",
    expectedUsd: 0.02,
    expectedAtomic: "20000",
    body: { countryCode: "FI" }
  },
  {
    server: "eudr-compliance-mcp",
    tool: "validate_eudr_geojson",
    url: "https://eudr.heimostudio.com/tools/validate_eudr_geojson",
    expectedUsd: 0.04,
    expectedAtomic: "40000",
    body: {
      geojson: { type: "Point", coordinates: [24.938401, 60.169901] },
      commodity: "wood",
      declaredAreaHectares: 1.5
    }
  },
  {
    server: "eudr-compliance-mcp",
    tool: "eudr_preflight_assessment",
    url: "https://eudr.heimostudio.com/tools/eudr_preflight_assessment",
    expectedUsd: 0.06,
    expectedAtomic: "60000",
    body: {
      cnCode: "4407",
      countryCode: "FI",
      enterpriseSize: "MEDIUM_OR_LARGE",
      geojson: { type: "Point", coordinates: [24.938401, 60.169901] },
      declaredAreaHectares: 1.5
    }
  }
];

function decodeBase64Json(b64) {
  const clean = b64.trim().replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(Buffer.from(clean, "base64").toString("utf8"));
}

async function verify402Challenge(route) {
  const res = await fetch(route.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(route.body)
  });

  if (res.status !== 402) {
    throw new Error(`${route.url} expected HTTP 402, got ${res.status}`);
  }

  const prHeader = res.headers.get("payment-required");
  if (!prHeader) {
    throw new Error(`${route.url} missing PAYMENT-REQUIRED header`);
  }

  const challenge = decodeBase64Json(prHeader);
  const accepts = Array.isArray(challenge.accepts) ? challenge.accepts : [];
  const exact = accepts.find((a) => a.network === EXPECTED_NETWORK);
  if (!exact) {
    throw new Error(`${route.url} missing ${EXPECTED_NETWORK} in accepts`);
  }

  const asset = String(exact.asset ?? "").toLowerCase();
  if (asset !== EXPECTED_ASSET.toLowerCase()) {
    throw new Error(`${route.url} unexpected asset ${exact.asset}, expected ${EXPECTED_ASSET}`);
  }

  const payTo = String(exact.payTo ?? "");
  if (payTo.toLowerCase() !== EXPECTED_PAY_TO.toLowerCase()) {
    throw new Error(`${route.url} unexpected payTo ${payTo}, expected ${EXPECTED_PAY_TO}`);
  }

  const amount = String(exact.amount ?? exact.maxAmountRequired ?? "");
  if (amount !== route.expectedAtomic) {
    throw new Error(`${route.url} unexpected amount ${amount}, expected ${route.expectedAtomic}`);
  }

  return {
    tool: route.tool,
    url: route.url,
    status: res.status,
    network: exact.network,
    asset: exact.asset,
    payTo: exact.payTo,
    amountAtomic: amount,
    amountUsd: route.expectedUsd
  };
}

function redactSecrets(text) {
  return String(text)
    .replace(/0x[a-fA-F0-9]{64}/g, "[REDACTED_HEX_64]")
    .replace(/(sk-[a-zA-Z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._-]+)/g, "[REDACTED_TOKEN]");
}

async function main() {
  const execute = process.argv.includes("--execute");
  const dryRun = !execute;

  const totalUsd = Number(
    MISSING_12_ROUTES.reduce((acc, r) => acc + r.expectedUsd, 0).toFixed(2)
  );
  if (totalUsd !== EXPECTED_TOTAL_USD) {
    throw new Error(`Expected total $${EXPECTED_TOTAL_USD.toFixed(2)}, got $${totalUsd.toFixed(2)}`);
  }
  if (totalUsd > HARD_CAP_USD) {
    throw new Error(`Total $${totalUsd.toFixed(2)} exceeds hard cap $${HARD_CAP_USD.toFixed(2)}`);
  }

  console.log(
    `[bazaar-activate] mode=${dryRun ? "dry-run" : "execute"} routes=${MISSING_12_ROUTES.length} expectedTotalUsd=$${totalUsd.toFixed(2)} hardCapUsd=$${HARD_CAP_USD.toFixed(2)}`
  );

  const challenges = [];
  for (const route of MISSING_12_ROUTES) {
    const c = await verify402Challenge(route);
    challenges.push(c);
    console.log(`[402 OK] ${c.tool} -> $${c.amountUsd.toFixed(2)} (${c.network}, ${c.payTo})`);
  }

  if (dryRun) {
    console.log(`[bazaar-activate] DRY RUN PASSED: all ${challenges.length} routes verified ($${totalUsd.toFixed(2)} USDC on ${EXPECTED_NETWORK}).`);
    return;
  }

  let spentUsd = 0;
  const executions = [];
  for (const route of MISSING_12_ROUTES) {
    if (spentUsd + route.expectedUsd > HARD_CAP_USD + 1e-9) {
      throw new Error(`Hard cap $${HARD_CAP_USD.toFixed(2)} reached before ${route.tool}`);
    }
    const bodyJson = JSON.stringify(route.body);
    try {
      const stdout = execFileSync(
        "node",
        [WALLET_SCRIPT, "pay", route.url, "--body", bodyJson, "--max-usd", "0.20", "--execute"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
      );
      spentUsd = Number((spentUsd + route.expectedUsd).toFixed(2));
      executions.push({
        tool: route.tool,
        url: route.url,
        ok: true,
        usd: route.expectedUsd,
        output: redactSecrets(stdout).trim()
      });
      console.log(`[PAID OK] ${route.tool} ($${route.expectedUsd.toFixed(2)}, cumulative $${spentUsd.toFixed(2)})`);
    } catch (err) {
      const msg = redactSecrets(err?.stderr || err?.message || String(err));
      executions.push({
        tool: route.tool,
        url: route.url,
        ok: false,
        usd: route.expectedUsd,
        error: msg
      });
      console.error(`[PAID FAIL] ${route.tool}: ${msg}`);
    }
  }

  const logsDir = resolve(root, "logs");
  mkdirSync(logsDir, { recursive: true });
  const outPath = resolve(logsDir, "bazaar-activation-latest.json");
  writeFileSync(
    outPath,
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        network: EXPECTED_NETWORK,
        asset: EXPECTED_ASSET,
        payTo: EXPECTED_PAY_TO,
        expectedTotalUsd: totalUsd,
        spentUsd,
        challenges,
        executions
      },
      null,
      2
    ),
    "utf8"
  );
  console.log(`[bazaar-activate] Saved results to ${outPath}`);
}

main().catch((err) => {
  console.error(`[bazaar-activate] FATAL: ${err.message}`);
  process.exit(1);
});
