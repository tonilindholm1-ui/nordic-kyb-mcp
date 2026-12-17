#!/usr/bin/env node
/**
 * Read-only diagnostic script for external x402 & Apify catalog listings.
 *
 * Checks:
 *  - PayAI discovery (https://facilitator.payai.network/discovery/resources)
 *  - Coinbase CDP Bazaar discovery (https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources)
 *  - x402-list.com
 *  - Apify Store (default vs includeUnrunnableActors=true, isVerified status)
 *  - Live 402 / discovery endpoint probes (EXTENSION-RESPONSES header, iconUrl, serviceName)
 */

const EXPECTED_ROUTE_COUNT = 20;
const HEIMO_MATCH_RE = /(heimostudio\.com|nordic-verify|tonilindholm1\.workers\.dev|nordic-kyb|global-peppol)/i;

const ENDPOINTS = {
  payai: "https://facilitator.payai.network/discovery/resources",
  cdpBazaar: "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources",
  x402List: "https://x402-list.com/api/resources",
  apifyDefault: "https://api.apify.com/v2/store?search=nordic-verify",
  apifyUnrunnable: "https://api.apify.com/v2/store?search=nordic-verify&includeUnrunnableActors=true",
  liveProbes: [
    { service: "nordic-kyb-mcp", baseUrl: "https://kyb.heimostudio.com", paidTool: "verify_nordic_company" },
    { service: "global-peppol-einvoice-mcp", baseUrl: "https://peppol.heimostudio.com", paidTool: "lookup_peppol_participant" },
    { service: "eu-vat-compliance-mcp", baseUrl: "https://vat.heimostudio.com", paidTool: "validate_eu_vat_and_rules" },
    { service: "nordic-ted-tenders-mcp", baseUrl: "https://ted.heimostudio.com", paidTool: "search_nordic_tenders" }
  ]
};

function isPlaceholderOkExample(example) {
  if (!example || typeof example !== "object" || Array.isArray(example)) return false;
  const keys = Object.keys(example);
  return keys.length === 1 && keys[0] === "ok" && example.ok === true;
}

async function fetchJson(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, headers: res.headers, json, text };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      headers: new Headers(),
      json: null,
      text: "",
      error: err instanceof Error ? err.message : String(err)
    };
  } finally {
    clearTimeout(timer);
  }
}

function inspectDiscoveryItems(rawJson) {
  const items = Array.isArray(rawJson)
    ? rawJson
    : Array.isArray(rawJson?.items)
      ? rawJson.items
      : Array.isArray(rawJson?.resources)
        ? rawJson.resources
        : [];

  const matched = items.filter((item) => HEIMO_MATCH_RE.test(JSON.stringify(item)));
  let placeholderExamples = 0;
  let nullServiceName = 0;
  let nullIconUrl = 0;

  const routes = matched.map((item) => {
    const resource = item.resource ?? item.url ?? item.endpoint ?? "unknown";
    const meta = item.metadata ?? item.meta ?? item;
    const serviceName = meta?.serviceName ?? item?.serviceName ?? null;
    const iconUrl = meta?.iconUrl ?? item?.iconUrl ?? null;
    const exampleOutput =
      item?.output?.example ??
      item?.accepts?.[0]?.outputSchema?.example ??
      item?.bazaar?.info?.output?.example ??
      null;

    const hasPlaceholder = isPlaceholderOkExample(exampleOutput);
    if (hasPlaceholder) placeholderExamples += 1;
    if (!serviceName) nullServiceName += 1;
    if (!iconUrl) nullIconUrl += 1;

    return {
      resource,
      serviceName,
      iconUrl,
      placeholderOkExample: hasPlaceholder
    };
  });

  return {
    totalCatalogItems: items.length,
    indexedCount: routes.length,
    expectedCount: EXPECTED_ROUTE_COUNT,
    missingCount: Math.max(0, EXPECTED_ROUTE_COUNT - routes.length),
    placeholderOkExamples: placeholderExamples,
    nullServiceNameCount: nullServiceName,
    nullIconUrlCount: nullIconUrl,
    routes
  };
}

async function checkApify() {
  const [defRes, unrunRes] = await Promise.all([
    fetchJson(ENDPOINTS.apifyDefault),
    fetchJson(ENDPOINTS.apifyUnrunnable)
  ]);

  const extractActors = (res) => {
    const items = res.json?.data?.items ?? [];
    return items.map((a) => ({
      username: a.username ?? null,
      name: a.name ?? null,
      title: a.title ?? null,
      isVerified: Boolean(a.isVerified),
      stats: a.stats ?? null
    }));
  };

  const defaultActors = extractActors(defRes);
  const allActors = extractActors(unrunRes);

  return {
    defaultEndpointStatus: defRes.status,
    defaultCount: defaultActors.length,
    includeUnrunnableStatus: unrunRes.status,
    includeUnrunnableCount: allActors.length,
    defaultSummary: `${defaultActors.length}/${allActors.length || 4}`,
    actors: allActors
  };
}

async function probeLiveEndpoints() {
  const results = [];
  for (const target of ENDPOINTS.liveProbes) {
    const [agentCardRes, x402Res, paidRes] = await Promise.all([
      fetchJson(`${target.baseUrl}/.well-known/agent-card.json`),
      fetchJson(`${target.baseUrl}/.well-known/x402`),
      fetchJson(`${target.baseUrl}/tools/${target.paidTool}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      })
    ]);

    results.push({
      service: target.service,
      baseUrl: target.baseUrl,
      agentCardStatus: agentCardRes.status,
      iconUrl: agentCardRes.json?.iconUrl ?? null,
      x402Status: x402Res.status,
      x402ServiceName: x402Res.json?.serviceName ?? null,
      x402RouteCount: Array.isArray(x402Res.json?.services) ? x402Res.json.services.length : 0,
      paidProbeStatus: paidRes.status,
      hasPaymentRequiredHeader: paidRes.headers.has("payment-required"),
      hasExtensionResponsesHeader: paidRes.headers.has("extension-responses")
    });
  }
  return results;
}

async function main() {
  const jsonMode = process.argv.includes("--json");

  const [payaiRes, cdpRes, x402ListRes, apify, liveProbes] = await Promise.all([
    fetchJson(ENDPOINTS.payai),
    fetchJson(ENDPOINTS.cdpBazaar),
    fetchJson(ENDPOINTS.x402List),
    checkApify(),
    probeLiveEndpoints()
  ]);

  const report = {
    generatedAt: new Date().toISOString(),
    expectedRoutes: EXPECTED_ROUTE_COUNT,
    payai: {
      status: payaiRes.status,
      error: payaiRes.error ?? null,
      ...inspectDiscoveryItems(payaiRes.json)
    },
    cdpBazaar: {
      status: cdpRes.status,
      error: cdpRes.error ?? null,
      ...inspectDiscoveryItems(cdpRes.json)
    },
    x402List: {
      status: x402ListRes.status,
      error: x402ListRes.error ?? null,
      ...inspectDiscoveryItems(x402ListRes.json)
    },
    apify,
    liveProbes
  };

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log("=== Catalog Listing Diagnostics (Read-Only) ===");
  console.log(`Timestamp: ${report.generatedAt}`);
  for (const [label, data] of [
    ["PayAI", report.payai],
    ["Coinbase CDP Bazaar", report.cdpBazaar],
    ["x402-list.com", report.x402List]
  ]) {
    console.log(
      `\n[${label}] HTTP ${data.status}${data.error ? ` (${data.error})` : ""}: ${data.indexedCount}/${data.expectedCount} indexed routes | placeholder {ok:true}: ${data.placeholderOkExamples} | serviceName null: ${data.nullServiceNameCount} | iconUrl null: ${data.nullIconUrlCount}`
    );
  }
  console.log(
    `\n[Apify Store] default=${report.apify.defaultSummary} (HTTP ${report.apify.defaultEndpointStatus}) | includeUnrunnableActors=${report.apify.includeUnrunnableCount} (HTTP ${report.apify.includeUnrunnableStatus})`
  );
  for (const actor of report.apify.actors) {
    console.log(`  - ${actor.username}/${actor.name}: isVerified=${actor.isVerified}`);
  }
  console.log("\n[Live 402 & Discovery Probes]");
  for (const p of report.liveProbes) {
    console.log(
      `  - ${p.service}: agentCard=${p.agentCardStatus} iconUrl=${p.iconUrl ?? "null"} | x402=${p.x402Status} routes=${p.x402RouteCount} serviceName=${p.x402ServiceName ?? "null"} | 402=${p.paidProbeStatus} PAYMENT-REQUIRED=${p.hasPaymentRequiredHeader} EXTENSION-RESPONSES=${p.hasExtensionResponsesHeader}`
    );
  }
}

main().catch((err) => {
  console.error("Diagnostic failed:", err);
  process.exit(1);
});
