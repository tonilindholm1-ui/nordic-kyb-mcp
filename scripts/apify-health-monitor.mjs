import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { computeLedgerSummary } from "./unified-event-ledger.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const logsDir = resolve(root, "logs");

export const APIFY_PAYOUT_RULES = "Wise/PayPal min $20, other $100, monthly 21-25th";

const ACTORS = [
  "nordic-verify~nordic-kyb-mcp",
  "nordic-verify~nordic-vat-einvoice-mcp",
  "nordic-verify~global-peppol-einvoice-mcp",
  "nordic-verify~eudr-compliance-mcp"
];

const WORKERS = [
  { name: "nordic-kyb-mcp", url: "https://kyb.heimostudio.com/health" },
  { name: "nordic-vat-einvoice-mcp", url: "https://vat.heimostudio.com/health" },
  { name: "global-peppol-einvoice-mcp", url: "https://peppol.heimostudio.com/health" },
  { name: "eudr-compliance-mcp", url: "https://eudr.heimostudio.com/health" },
  { name: "crypto-risk-shield-mcp", url: "https://risk.heimostudio.com/health" }
];

async function fetchWithTimeout(url, opts = {}, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const res = await fetch(url, {
      ...opts,
      signal: controller.signal,
      headers: {
        "User-Agent": "JarvisHQ-ApifyMonitor/0.1",
        Accept: "application/json",
        ...(opts.headers ?? {})
      }
    });
    return { ok: res.ok, status: res.status, ms: Date.now() - started, res };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      ms: Date.now() - started,
      error: err instanceof Error ? err.message : "Network error"
    };
  } finally {
    clearTimeout(timer);
  }
}

async function checkActor(slug) {
  const r = await fetchWithTimeout(`https://api.apify.com/v2/acts/${slug}`, {}, 5000);
  if (!r.ok || !r.res) {
    return { slug, ok: false, status: r.status, error: r.error ?? `HTTP ${r.status}` };
  }
  const body = await r.res.json();
  const d = body?.data ?? {};
  const stats = d.stats ?? {};
  const ppeList = (d.pricingInfos ?? []).filter((p) => p.pricingModel === "PAY_PER_EVENT");
  const ppe = ppeList.length > 0 ? ppeList[ppeList.length - 1] : undefined;
  const categories = Array.isArray(d.categories) ? d.categories : [];
  const memoryMbytes = d.defaultRunOptions?.memoryMbytes ?? null;
  const standbyMemoryMbytes = d.actorStandby?.memoryMbytes ?? null;
  const pictureUrl = d.pictureUrl ?? null;

  return {
    slug,
    ok: true,
    id: d.id,
    title: d.title,
    isPublic: Boolean(d.isPublic),
    standbyEnabled: Boolean(d.actorStandby?.isEnabled),
    memoryMbytes,
    standbyMemoryMbytes,
    pictureUrl,
    categories,
    totalRuns: stats.totalRuns ?? 0,
    totalUsers: stats.totalUsers ?? 0,
    totalUsers7Days: stats.totalUsers7Days ?? 0,
    totalUsers30Days: stats.totalUsers30Days ?? 0,
    actorReviewCount: stats.actorReviewCount ?? 0,
    actorReviewRating: stats.actorReviewRating ?? 0,
    bookmarkCount: stats.bookmarkCount ?? 0,
    lastRunStartedAt: stats.lastRunStartedAt ?? null,
    pricingEvents: Object.keys(ppe?.pricingPerEvent?.actorChargeEvents ?? {}),
    hasSeoTitle: Boolean(d.seoTitle),
    hasSeoDescription: Boolean(d.seoDescription),
    exampleInputOk: Boolean(d.defaultRunOptions) && !Boolean(d.isDeprecated) && (typeof d.exampleRunInput?.body !== "string" || !d.exampleRunInput.body.includes("helloWorld") || Object.keys(ppe?.pricingPerEvent?.actorChargeEvents ?? {}).length > 0)
  };
}

async function checkPublicProfile() {
  const r = await fetchWithTimeout(
    "https://apify.com/nordic-verify",
    { headers: { Accept: "text/html" } },
    5000
  );
  if (!r.ok || !r.res) {
    return { ok: false, profileListedCount: null, foundSlugs: [], error: r.error ?? `HTTP ${r.status}` };
  }
  const html = await r.res.text();
  const slugs = [
    "nordic-kyb-mcp",
    "nordic-vat-einvoice-mcp",
    "global-peppol-einvoice-mcp",
    "eudr-compliance-mcp"
  ];
  const foundSlugs = slugs.filter((s) => html.includes(s));
  return { ok: true, profileListedCount: foundSlugs.length, foundSlugs };
}

async function checkApifyStore() {
  const [rDefault, rAll] = await Promise.all([
    fetchWithTimeout("https://api.apify.com/v2/store?username=nordic-verify&limit=100", {}, 5000),
    fetchWithTimeout("https://api.apify.com/v2/store?username=nordic-verify&limit=100&includeUnrunnableActors=true", {}, 5000)
  ]);
  if (!rDefault.ok || !rDefault.res) {
    return {
      ok: false,
      storeListedCount: null,
      unrunnableStoreCount: null,
      listedSlugs: [],
      storeCategoriesByName: {},
      isVerifiedByName: {},
      error: rDefault.error ?? `HTTP ${rDefault.status}`
    };
  }
  const body = await rDefault.res.json();
  const items = Array.isArray(body?.data?.items) ? body.data.items : [];

  let unrunnableStoreCount = null;
  const storeCategoriesByName = {};
  const isVerifiedByName = {};
  if (rAll.ok && rAll.res) {
    const allBody = await rAll.res.json();
    const allItems = Array.isArray(allBody?.data?.items) ? allBody.data.items : [];
    unrunnableStoreCount = allBody?.data?.total ?? allItems.length;
    for (const item of allItems) {
      if (item?.name) {
        storeCategoriesByName[item.name] = Array.isArray(item.categories) ? item.categories : [];
        isVerifiedByName[item.name] = Boolean(item.isVerified);
      }
    }
  }

  return {
    ok: true,
    storeListedCount: body?.data?.total ?? items.length,
    unrunnableStoreCount,
    listedSlugs: items.map((i) => `${i.username}/${i.name}`),
    storeCategoriesByName,
    isVerifiedByName
  };
}

async function checkBaseUsdcBalance() {
  const r = await fetchWithTimeout(
    "https://mainnet.base.org",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [
          {
            to: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
            data: "0x70a08231000000000000000000000000e4e0e6f6fa7a69a9aa4977e8d579f122ffe5ba3d"
          },
          "latest"
        ]
      })
    },
    5000
  );
  if (!r.ok || !r.res) {
    return { ok: false, x402OnChainUsdcBalance: null, error: r.error ?? `HTTP ${r.status}` };
  }
  const body = await r.res.json();
  const hex = body?.result;
  if (typeof hex !== "string" || !hex.startsWith("0x")) {
    return { ok: false, x402OnChainUsdcBalance: null, error: "Invalid eth_call result" };
  }
  const raw = BigInt(hex);
  const whole = raw / 1_000_000n;
  const frac = (raw % 1_000_000n).toString().padStart(6, "0");
  return { ok: true, x402OnChainUsdcBalance: `${whole}.${frac}` };
}

export async function checkUpstreams(fetchFn = fetchWithTimeout) {
  const checks = [
    {
      name: "PRH_YTJ_V3",
      url: "https://avoindata.prh.fi/opendata-ytj-api/v3/companies?businessId=0112038-9",
      validate: (body) => body?.companies?.[0]?.businessId?.value === "0112038-9"
    },
    {
      name: "BRREG_ENHET",
      url: "https://data.brreg.no/enhetsregisteret/api/enheter/923609016",
      validate: (body) => body?.organisasjonsnummer === "923609016"
    },
    {
      name: "EU_VIES",
      url: "https://ec.europa.eu/taxation_customs/vies/rest-api/ms/FI/vat/01120389",
      validate: (body) =>
        (body?.isValid === true && (body?.vatNumber === "01120389" || body?.originalVatNumber === "01120389")) ||
        (body?.valid === true && body?.countryCode === "FI")
    },
    {
      name: "EU_TED_V3",
      url: "https://api.ted.europa.eu/v3/notices/search",
      opts: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: "buyer-country IN (FIN, NOR)",
          fields: ["ND", "publication-date"],
          scope: "ACTIVE",
          limit: 1
        })
      },
      validate: (body) =>
        Array.isArray(body?.notices) &&
        body.notices.length >= 1 &&
        Boolean(body.notices[0]?.ND || body.notices[0]?.["publication-date"])
    },
    {
      name: "PEPPOL_SML_NAPTR",
      url: "https://cloudflare-dns.com/dns-query?name=ERKT6FNMM4WM65PVNNXKIJFHM3MFJLHQVYIUNERUQ2OUZ47HBK4Q.iso6523-actorid-upis.participant.sml.prod.tech.peppol.org&type=NAPTR",
      opts: { headers: { Accept: "application/dns-json" } },
      validate: (body) =>
        body?.Status === 0 &&
        Array.isArray(body?.Answer) &&
        body.Answer.some((a) => /Meta:SMP/i.test(String(a?.data ?? "")))
    }
  ];

  const results = [];
  for (const c of checks) {
    const r = await fetchFn(c.url, c.opts, 4500);
    if (r.status !== 200 || !r.res) {
      results.push({
        name: c.name,
        ok: false,
        contentValid: false,
        status: r.status,
        latencyMs: r.ms,
        error: r.error ?? `HTTP ${r.status}`
      });
      continue;
    }

    const body = await r.res.json().catch(() => null);
    const contentValid = Boolean(body && c.validate(body));
    const ok = r.status === 200 && contentValid;
    results.push({
      name: c.name,
      ok,
      contentValid,
      status: r.status,
      latencyMs: r.ms,
      ...(!contentValid ? { error: `Unexpected or empty ${c.name} JSON content on HTTP 200` } : {})
    });
  }
  return results;
}

export const EXPECTED_X402_ROUTES = Object.freeze([
  "https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/search_nordic_companies",
  "https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/verify_nordic_company",
  "https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/get_nordic_financials",
  "https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/full_due_diligence",
  "https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/search_nordic_tenders",
  "https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/resolve_fi_company_batch",
  "https://nordic-vat-einvoice-mcp.tonilindholm1.workers.dev/tools/validate_eu_vat_and_rules",
  "https://nordic-vat-einvoice-mcp.tonilindholm1.workers.dev/tools/validate_einvoice_xml",
  "https://nordic-vat-einvoice-mcp.tonilindholm1.workers.dev/tools/validate_nordic_payment_ids",
  "https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/lookup_peppol_participant",
  "https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/validate_global_einvoice",
  "https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/get_einvoice_mandate_route",
  "https://eudr-compliance-mcp.tonilindholm1.workers.dev/tools/check_eudr_cn_scope",
  "https://eudr-compliance-mcp.tonilindholm1.workers.dev/tools/get_eudr_country_risk",
  "https://eudr-compliance-mcp.tonilindholm1.workers.dev/tools/validate_eudr_geojson",
  "https://eudr-compliance-mcp.tonilindholm1.workers.dev/tools/eudr_preflight_assessment",
  "https://nordic-kyb-mcp.tonilindholm1.workers.dev/tools/eu_supplier_onboarding_audit",
  "https://crypto-risk-shield-mcp.tonilindholm1.workers.dev/tools/get_funding_and_oi_snapshot",
  "https://crypto-risk-shield-mcp.tonilindholm1.workers.dev/tools/evaluate_position_liquidation_risk",
  "https://crypto-risk-shield-mcp.tonilindholm1.workers.dev/tools/portfolio_risk_shield_audit"
]);

export async function checkPayAiBazaarIndex(fetchFn = fetchWithTimeout) {
  const PAGE_LIMIT = 1000;
  const MAX_PAGES = 35;
  const seenResources = new Set();
  const ourResources = new Set();
  let scannedCount = 0;
  let rawItemsScanned = 0;
  let reachedEndOfPagination = false;
  let totalCount = null;
  let pagesFetched = 0;
  let abortedOnError = false;
  let lastError = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const offset = page * PAGE_LIMIT;
    const r = await fetchFn(
      `https://facilitator.payai.network/discovery/resources?limit=${PAGE_LIMIT}&offset=${offset}`,
      {},
      6000
    );
    if (!r.ok || !r.res) {
      if (page === 0) {
        return {
          ok: false,
          status: "ERROR",
          partial: false,
          payaiBazaarIndexedCount: null,
          matchedInSampleCount: 0,
          expectedCount: EXPECTED_X402_ROUTES.length,
          missingRoutes: [...EXPECTED_X402_ROUTES],
          scannedCount: 0,
          uniqueResourcesCount: 0,
          totalCount: null,
          error: r.error ?? `HTTP ${r.status}`
        };
      }
      abortedOnError = true;
      lastError = r.error ?? `HTTP ${r.status}`;
      break;
    }

    const body = await r.res.json();
    const items = Array.isArray(body?.items) ? body.items : [];
    const pageTotal = typeof body?.pagination?.total === "number" ? body.pagination.total : items.length;
    if (totalCount === null) totalCount = pageTotal;
    pagesFetched += 1;

    if (items.length === 0) {
      reachedEndOfPagination = true;
      break;
    }

    let newlyAdded = 0;
    for (const item of items) {
      const resourceUrl = String(item?.resource ?? "").trim();
      if (!resourceUrl) continue;
      if (!seenResources.has(resourceUrl)) {
        seenResources.add(resourceUrl);
        newlyAdded += 1;
      }
      if (resourceUrl.includes("tonilindholm1.workers.dev")) {
        ourResources.add(resourceUrl);
      }
    }

    // Guard against non-paginating mock responses repeating page 0 forever
    if (newlyAdded === 0) {
      break;
    }

    rawItemsScanned += items.length;
    scannedCount = rawItemsScanned;
    if (rawItemsScanned >= totalCount) {
      reachedEndOfPagination = true;
      break;
    }
  }

  const matchedExpectedRoutes = EXPECTED_X402_ROUTES.filter((u) => ourResources.has(u));
  const missingRoutes = EXPECTED_X402_ROUTES.filter((u) => !ourResources.has(u));
  const extraRoutes = [...ourResources].filter((u) => !EXPECTED_X402_ROUTES.includes(u));
  const partial =
    abortedOnError || (!reachedEndOfPagination && totalCount !== null && rawItemsScanned < totalCount);

  if (partial) {
    return {
      ok: true,
      status: "UNKNOWN",
      partial: true,
      payaiBazaarIndexedCount: null,
      matchedExpectedCount: matchedExpectedRoutes.length,
      matchedInSampleCount: matchedExpectedRoutes.length,
      expectedCount: EXPECTED_X402_ROUTES.length,
      missingRoutes,
      extraRoutes,
      scannedCount,
      uniqueResourcesCount: seenResources.size,
      totalCount,
      pagesFetched,
      ...(lastError ? { error: lastError } : {})
    };
  }

  return {
    ok: true,
    status: "OK",
    partial: false,
    payaiBazaarIndexedCount: matchedExpectedRoutes.length,
    matchedExpectedCount: matchedExpectedRoutes.length,
    matchedInSampleCount: matchedExpectedRoutes.length,
    expectedCount: EXPECTED_X402_ROUTES.length,
    missingRoutes,
    extraRoutes,
    scannedCount,
    uniqueResourcesCount: seenResources.size,
    totalCount,
    pagesFetched
  };
}

function extractToolIdFromUrl(urlStr) {
  const m = String(urlStr ?? "").match(/\/tools\/([^/?#]+)/);
  return m ? m[1] : null;
}

export async function checkCoinbaseBazaarIndex(fetchFn = fetchWithTimeout) {
  const queries = ["heimostudio", "peppol", "eudr", "nordic", "iban", "risk"];
  const limitPerQuery = 20;
  const responses = await Promise.all(
    queries.map((q) =>
      fetchFn(
        `https://api.cdp.coinbase.com/platform/v2/x402/discovery/search?query=${encodeURIComponent(q)}&limit=${limitPerQuery}`,
        {},
        6000
      )
    )
  );
  const okResponses = responses.filter((r) => r.ok && r.res);
  if (okResponses.length === 0) {
    const first = responses[0];
    return {
      ok: false,
      coinbaseBazaarIndexedCount: null,
      uniqueToolsFoundCount: 0,
      uniqueToolsFound: [],
      urlHitsCount: 0,
      expectedCount: EXPECTED_X402_ROUTES.length,
      matchedRoutes: [],
      primaryDomainHits: [],
      alternateDomainHits: [],
      missingRoutes: [...EXPECTED_X402_ROUTES],
      partialResults: false,
      searchCoverage: {
        queries,
        limitPerQuery,
        partialResults: false,
        isFullCatalogScan: false
      },
      error: first?.error ?? `HTTP ${first?.status ?? 0}`
    };
  }
  const ourResources = new Set();
  const primaryDomainSet = new Set();
  const alternateDomainSet = new Set();
  const uniqueToolsSet = new Set();
  let partialResults = false;
  for (const r of okResponses) {
    const body = await r.res.json().catch(() => null);
    if (!body) continue;
    if (body.partialResults) partialResults = true;
    const items = Array.isArray(body?.resources)
      ? body.resources
      : Array.isArray(body?.items)
        ? body.items
        : [];
    for (const item of items) {
      const resourceUrl = String(item?.resource ?? "").trim();
      if (!resourceUrl) continue;
      let host = "";
      try {
        host = new URL(resourceUrl).hostname.toLowerCase();
      } catch {
        continue;
      }
      const isPrimary = host === "heimostudio.com" || host.endsWith(".heimostudio.com");
      const isAlternate = host.endsWith(".tonilindholm1.workers.dev");
      if (!isPrimary && !isAlternate) continue;
      ourResources.add(resourceUrl);
      if (isPrimary) primaryDomainSet.add(resourceUrl);
      if (isAlternate) alternateDomainSet.add(resourceUrl);
      const toolId = extractToolIdFromUrl(resourceUrl);
      if (toolId) uniqueToolsSet.add(toolId);
    }
  }
  const matchedRoutes = [...ourResources].sort();
  const primaryDomainHits = [...primaryDomainSet].sort();
  const alternateDomainHits = [...alternateDomainSet].sort();
  const uniqueToolsFound = [...uniqueToolsSet].sort();
  const missingRoutes = EXPECTED_X402_ROUTES.filter((u) => {
    const toolId = extractToolIdFromUrl(u);
    return toolId ? !uniqueToolsSet.has(toolId) : !ourResources.has(u);
  });
  return {
    ok: true,
    coinbaseBazaarIndexedCount: uniqueToolsFound.length,
    uniqueToolsFoundCount: uniqueToolsFound.length,
    uniqueToolsFound,
    urlHitsCount: matchedRoutes.length,
    expectedCount: EXPECTED_X402_ROUTES.length,
    matchedRoutes,
    primaryDomainHits,
    alternateDomainHits,
    missingRoutes,
    partialResults,
    searchCoverage: {
      queries,
      limitPerQuery,
      partialResults,
      isFullCatalogScan: false
    }
  };
}

export async function checkX402ListIndex(fetchFn = fetchWithTimeout) {
  const [r1, r2, r3] = await Promise.all([
    fetchFn("https://x402-list.com/api/v1/services?q=heimostudio", {}, 6000),
    fetchFn("https://x402-list.com/api/v1/services?q=tonilindholm1", {}, 6000),
    fetchFn("https://x402-list.com/api/v1/services?q=nordic-verify", {}, 6000)
  ]);
  if (!r1.ok && !r2.ok && !r3.ok) {
    return {
      ok: false,
      x402ListIndexedCount: null,
      matchedSlugs: [],
      error: r1.error ?? r2.error ?? r3.error ?? `HTTP ${r1.status || r2.status || r3.status}`
    };
  }
  const matchedSlugs = new Set();
  for (const r of [r1, r2, r3]) {
    if (!r.ok || !r.res) continue;
    const body = await r.res.json().catch(() => null);
    const rows = Array.isArray(body?.data) ? body.data : [];
    for (const row of rows) {
      const hay = JSON.stringify(row).toLowerCase();
      if (hay.includes("heimostudio") || hay.includes("tonilindholm1") || hay.includes("nordic-verify")) {
        if (row?.slug) matchedSlugs.add(String(row.slug));
      }
    }
  }
  return {
    ok: true,
    x402ListIndexedCount: matchedSlugs.size,
    matchedSlugs: [...matchedSlugs]
  };
}

async function checkWorker(w) {
  const origin = new URL(w.url).origin;
  const [r, wk] = await Promise.all([
    fetchWithTimeout(w.url, {}, 4500),
    fetchWithTimeout(`${origin}/.well-known/x402`, {}, 4500)
  ]);
  if (!r.ok || !r.res) {
    return { name: w.name, ok: false, status: r.status, latencyMs: r.ms, error: r.error ?? `HTTP ${r.status}` };
  }
  const j = await r.res.json();
  let x402DiscoveryOk = false;
  if (wk.ok && wk.res) {
    try {
      const wkJson = await wk.res.json();
      x402DiscoveryOk = wkJson?.x402Version === 2 && wkJson?.network === "eip155:8453";
    } catch {
      x402DiscoveryOk = false;
    }
  }
  return {
    name: w.name,
    ok: j?.status === "ok",
    status: r.status,
    latencyMs: r.ms,
    x402Enabled: Boolean(j?.payment?.enabled),
    x402Network: j?.payment?.network ?? null,
    facilitator: j?.payment?.facilitator ?? null,
    facilitatorProvider: j?.payment?.facilitatorProvider ?? null,
    x402DiscoveryOk
  };
}

export function computeMonitorMetrics({
  actors = [],
  workers = [],
  payaiBazaar = { ok: false, status: "UNKNOWN", partial: true, payaiBazaarIndexedCount: null },
  coinbaseBazaar = { ok: false, coinbaseBazaarIndexedCount: null },
  storeStatus = { ok: false, storeListedCount: null },
  publicProfile = { ok: false, profileListedCount: null },
  ledgerEvents = []
}) {
  const ledgerAvailable = Array.isArray(ledgerEvents);
  const ledgerSummary = ledgerAvailable ? computeLedgerSummary(ledgerEvents) : null;
  const apifyOwnActivationRuns = actors.reduce(
    (sum, a) => sum + (a?.ok && (a.totalUsers ?? 0) <= 1 ? (a.totalRuns ?? 0) : 0),
    0
  );

  return {
    salesDataStatus: ledgerAvailable ? "OK" : "UNKNOWN",
    discoveredRoutes: {
      workerX402Routes: workers.filter((w) => w.ok && w.x402DiscoveryOk).length,
      payaiBazaarRoutes:
        payaiBazaar.partial || payaiBazaar.status === "UNKNOWN"
          ? "UNKNOWN"
          : (payaiBazaar.payaiBazaarIndexedCount ?? "UNKNOWN"),
      coinbaseBazaarRoutes: coinbaseBazaar.ok ? coinbaseBazaar.coinbaseBazaarIndexedCount : "UNKNOWN",
      apifyStoreListed: storeStatus.ok ? storeStatus.storeListedCount : null,
      apifyProfileListed: publicProfile.ok ? publicProfile.profileListedCount : null
    },
    externalPayers: ledgerSummary ? ledgerSummary.externalPayers : "UNKNOWN",
    settledPayments: ledgerSummary ? ledgerSummary.settledPayments : "UNKNOWN",
    repeatPurchases: ledgerSummary ? ledgerSummary.repeatPurchases : "UNKNOWN",
    ownTestRuns: (ledgerSummary ? ledgerSummary.ownTestRuns : 0) + apifyOwnActivationRuns,
    ownTestRunsBreakdown: {
      ledgerTestRuns: ledgerSummary ? ledgerSummary.ownTestRuns : "UNKNOWN",
      apifySingleUserActivationRuns: apifyOwnActivationRuns
    },
    grossExternalSalesEur: ledgerSummary ? ledgerSummary.grossExternalSalesEur : "UNKNOWN",
    grossExternalSalesUsd: ledgerSummary ? ledgerSummary.grossExternalSalesUsd : "UNKNOWN"
  };
}

export function buildReport({
  generatedAt = new Date().toISOString(),
  actors = [],
  workers = [],
  upstreams = [],
  storeStatus = { ok: false, storeListedCount: null, listedSlugs: [] },
  publicProfile = { ok: false, profileListedCount: null, foundSlugs: [] },
  baseUsdc = { ok: false, x402OnChainUsdcBalance: null },
  payaiBazaar = { ok: false, status: "ERROR", partial: false, payaiBazaarIndexedCount: null, scannedCount: 0, totalCount: null },
  coinbaseBazaar = { ok: false, coinbaseBazaarIndexedCount: null, matchedRoutes: [], missingRoutes: [] },
  x402List = { ok: false, x402ListIndexedCount: null, matchedSlugs: [] },
  ledgerEvents = []
}) {
  const findings = [];

  if (storeStatus.ok && storeStatus.storeListedCount === 0 && (storeStatus.unrunnableStoreCount ?? 0) > 0) {
    findings.push({
      severity: "HIGH",
      code: "APIFY_STORE_FILTERED_KYC",
      actor: "nordic-verify",
      message: `Default Apify Store & MCP search hides all actors (${storeStatus.storeListedCount}/${ACTORS.length} default vs ${storeStatus.unrunnableStoreCount}/${ACTORS.length} with includeUnrunnableActors=true; isVerified=false). Complete Apify developer KYC to unlock Store & MCP discovery.`
    });
  } else if (storeStatus.ok && (storeStatus.storeListedCount ?? 0) < ACTORS.length) {
    findings.push({
      severity: "INFO",
      code: "STORE_NOT_LISTED",
      actor: "nordic-verify",
      message: `Apify Store search API currently lists ${storeStatus.storeListedCount}/${ACTORS.length} actors (public profile shows ${publicProfile.profileListedCount ?? "?"}/${ACTORS.length}).`
    });
  }

  if (payaiBazaar.ok && (payaiBazaar.partial || payaiBazaar.status === "UNKNOWN")) {
    findings.push({
      severity: "INFO",
      code: "PAYAI_PARTIAL_SCAN",
      actor: "payai-bazaar",
      message: `PayAI Bazaar scan is partial (${payaiBazaar.scannedCount}/${payaiBazaar.totalCount}); status is UNKNOWN (cannot confirm zero indexed routes from sample).`
    });
  }

  for (const a of actors) {
    if (!a.ok) {
      findings.push({ severity: "HIGH", code: "ACTOR_FETCH_FAILED", actor: a.slug, message: a.error });
      continue;
    }
    if (!a.isPublic) {
      findings.push({ severity: "HIGH", code: "ACTOR_NOT_PUBLIC", actor: a.slug, message: "Actor is still Private." });
    }
    const shortName = a.slug.split("~")[1] ?? a.slug;
    const storeCats = storeStatus.storeCategoriesByName?.[shortName] ?? [];
    const effectiveCategories = a.categories?.length > 0 ? a.categories : storeCats;
    if (effectiveCategories.length === 0) {
      findings.push({
        severity: "INFO",
        code: "LISTING_PENDING",
        actor: a.slug,
        message: "Categories empty — Apify automated Store listing checks still in progress (up to 3 days)."
      });
    }
    if (a.memoryMbytes && a.memoryMbytes > 512) {
      findings.push({
        severity: "MEDIUM",
        code: "HIGH_MEMORY_DEFAULT",
        actor: a.slug,
        message: `Default memory is ${a.memoryMbytes} MB; lowering to 256 MB reduces platform usage cost.`
      });
    }
    if (a.standbyMemoryMbytes && a.standbyMemoryMbytes > 512) {
      findings.push({
        severity: "MEDIUM",
        code: "HIGH_STANDBY_MEMORY",
        actor: a.slug,
        message: `Standby memory is ${a.standbyMemoryMbytes} MB; lowering to 256 MB reduces Standby usage cost.`
      });
    }
    if (!a.pictureUrl) {
      findings.push({
        severity: "MEDIUM",
        code: "MISSING_ICON",
        actor: a.slug,
        message: "Actor icon (pictureUrl) is missing."
      });
    }
    if (!a.hasSeoTitle || !a.hasSeoDescription) {
      findings.push({
        severity: "MEDIUM",
        code: "MISSING_SEO_METADATA",
        actor: a.slug,
        message: "Actor seoTitle or seoDescription is missing in Apify Store metadata."
      });
    }
    if (!a.exampleInputOk) {
      findings.push({
        severity: "MEDIUM",
        code: "DEFAULT_EXAMPLE_INPUT",
        actor: a.slug,
        message: "Actor exampleRunInput still contains default helloWorld payload."
      });
    }
    if (a.totalUsers > 1) {
      findings.push({
        severity: "POSITIVE",
        code: "NEW_USERS_DETECTED",
        actor: a.slug,
        message: `Total users reached ${a.totalUsers} (runs: ${a.totalRuns}, 7d users: ${a.totalUsers7Days}).`
      });
    }
  }

  for (const w of workers) {
    if (!w.ok || !w.x402Enabled) {
      findings.push({
        severity: "HIGH",
        code: "WORKER_OR_X402_DOWN",
        actor: w.name,
        message: `Worker ok=${w.ok}, x402=${w.x402Enabled} (${w.error ?? "check config"})`
      });
    }
  }

  for (const u of upstreams) {
    if (!u.ok) {
      findings.push({
        severity: "HIGH",
        code: "UPSTREAM_DEGRADED",
        upstream: u.name,
        message: `${u.name} returned HTTP ${u.status} (${u.error ?? "non-200"})`
      });
    }
  }

  if (payaiBazaar.ok && !payaiBazaar.partial && (payaiBazaar.missingRoutes?.length ?? 0) > 0) {
    findings.push({
      severity: "HIGH",
      code: "PAYAI_MISSING_EXPECTED_ROUTES",
      actor: "payai-bazaar",
      message: `PayAI Bazaar full scan missing ${payaiBazaar.missingRoutes.length}/${payaiBazaar.expectedCount} expected routes: ${payaiBazaar.missingRoutes.join(", ")}`
    });
  }

  if (coinbaseBazaar.ok && (coinbaseBazaar.coinbaseBazaarIndexedCount ?? 0) === 0) {
    const anyCdp = workers.some((w) => w.facilitatorProvider === "coinbase-cdp");
    findings.push({
      severity: "HIGH",
      code: "COINBASE_BAZAAR_NOT_INDEXED",
      actor: "coinbase-cdp",
      message: anyCdp
        ? "Workers use coinbase-cdp facilitator, but 0/16 routes are indexed in Coinbase Bazaar / Agentic Market yet — run 1 paid call per route to trigger indexing."
        : "0/16 routes indexed in Coinbase Bazaar / Agentic Market because workers are still on PayAI; configure CDP_API_KEY_ID & CDP_API_KEY_SECRET via scripts/setup-cdp-secrets.ps1 and run activation calls."
    });
  }

  if (x402List.ok && (x402List.x402ListIndexedCount ?? 0) === 0) {
    findings.push({
      severity: "INFO",
      code: "X402_LIST_NOT_SUBMITTED",
      actor: "x402-list",
      message: "0 Nordic Verify services found on x402-list.com — submit worker URLs at https://x402-list.com/submit."
    });
  }

  const commercialMetrics = computeMonitorMetrics({
    actors,
    workers,
    payaiBazaar,
    coinbaseBazaar,
    storeStatus,
    publicProfile,
    ledgerEvents
  });

  return {
    generatedAt,
    revenueAndStore: {
      profileListedCount: publicProfile.profileListedCount,
      profileFoundSlugs: publicProfile.foundSlugs,
      storeApiCount: storeStatus.storeListedCount,
      unrunnableStoreCount: storeStatus.unrunnableStoreCount ?? null,
      storeCategoriesByName: storeStatus.storeCategoriesByName ?? {},
      listedSlugs: storeStatus.listedSlugs,
      payaiBazaarStatus: payaiBazaar.status,
      payaiBazaarPartial: Boolean(payaiBazaar.partial),
      payaiBazaarScannedCount: payaiBazaar.scannedCount ?? 0,
      payaiBazaarTotalCount: payaiBazaar.totalCount ?? null,
      payaiBazaarIndexedCount: payaiBazaar.payaiBazaarIndexedCount,
      payaiBazaarExpectedCount: payaiBazaar.expectedCount ?? EXPECTED_X402_ROUTES.length,
      payaiBazaarMissingRoutes: payaiBazaar.missingRoutes ?? [],
      payaiBazaarExtraRoutes: payaiBazaar.extraRoutes ?? [],
      coinbaseBazaarIndexedCount: coinbaseBazaar.coinbaseBazaarIndexedCount ?? null,
      coinbaseBazaarMatchedRoutes: coinbaseBazaar.matchedRoutes ?? [],
      x402ListIndexedCount: x402List.x402ListIndexedCount ?? null,
      x402ListMatchedSlugs: x402List.matchedSlugs ?? [],
      x402OnChainUsdcBalance: baseUsdc.x402OnChainUsdcBalance,
      x402RecipientAddress: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d",
      storeImpressions: "unknown (verify in Apify Console)",
      apifyNetPayoutUsd: "unknown (verify in Apify Console Billing/Payouts)",
      apifyPayoutRules: APIFY_PAYOUT_RULES
    },
    commercialMetrics,
    actors,
    workers,
    upstreams,
    findings,
    _meta: {
      storeStatusOk: storeStatus.ok,
      storeStatusError: storeStatus.error ?? null,
      publicProfileOk: publicProfile.ok,
      publicProfileError: publicProfile.error ?? null,
      baseUsdcOk: baseUsdc.ok,
      baseUsdcError: baseUsdc.error ?? null,
      payaiBazaarOk: payaiBazaar.ok,
      payaiBazaarError: payaiBazaar.error ?? null,
      coinbaseBazaarOk: coinbaseBazaar.ok,
      coinbaseBazaarError: coinbaseBazaar.error ?? null,
      x402ListOk: x402List.ok,
      x402ListError: x402List.error ?? null
    }
  };
}

export function renderMarkdownReport(report) {
  const { generatedAt, revenueAndStore, commercialMetrics, actors, workers, upstreams, findings, _meta = {} } = report;

  const missingList = revenueAndStore.payaiBazaarMissingRoutes ?? [];
  const extraList = revenueAndStore.payaiBazaarExtraRoutes ?? [];
  const missingSuffix = missingList.length > 0 ? `, missing: ${missingList.join(" | ")}` : "";
  const extraSuffix = extraList.length > 0 ? `, extra: ${extraList.length}` : "";
  const payaiText =
    _meta.payaiBazaarOk === false
      ? `error (${_meta.payaiBazaarError ?? "fetch failed"})`
      : revenueAndStore.payaiBazaarStatus === "UNKNOWN" || revenueAndStore.payaiBazaarPartial
        ? `UNKNOWN (partial scan: ${revenueAndStore.payaiBazaarScannedCount}/${revenueAndStore.payaiBazaarTotalCount})`
        : `${revenueAndStore.payaiBazaarIndexedCount}/${revenueAndStore.payaiBazaarExpectedCount ?? EXPECTED_X402_ROUTES.length} expected endpoints (full scan: ${revenueAndStore.payaiBazaarScannedCount}/${revenueAndStore.payaiBazaarTotalCount}${missingSuffix}${extraSuffix})`;

  const lines = [
    `# Apify & Global MCP Portfolio Monitor (${generatedAt})`,
    "",
    "## 1. Apify Actors",
    ...actors.map((a) => {
      if (!a.ok) return `- **${a.slug}**: ERROR (${a.error})`;
      const shortName = a.slug.split("~")[1] ?? a.slug;
      const storeCats = revenueAndStore.storeCategoriesByName?.[shortName] ?? [];
      const cats = a.categories?.length > 0 ? a.categories : storeCats;
      return `- **${a.slug}**: public=${a.isPublic}, standby=${a.standbyEnabled}, mem=${a.memoryMbytes}MB, standbyMem=${a.standbyMemoryMbytes}MB, icon=${a.pictureUrl ? "yes" : "no"}, categories=${cats.length > 0 ? `${cats.length} (${cats.slice(0, 3).join(",")})` : "pending"}, seo=${a.hasSeoTitle && a.hasSeoDescription ? "ok" : "missing"}, exampleInput=${a.exampleInputOk ? "ok" : "default"}, runs=${a.totalRuns}, users=${a.totalUsers}, reviews=${a.actorReviewCount}, configuredPricingEvents=${a.pricingEvents.length}`;
    }),
    "",
    "## 2. Revenue, Store Listing & On-Chain Balance",
    `- **profileListedCount**: ${_meta.publicProfileOk !== false ? `${revenueAndStore.profileListedCount}/${ACTORS.length}` : `error (${_meta.publicProfileError})`} (https://apify.com/nordic-verify)`,
    `- **storeApiCount**: ${_meta.storeStatusOk !== false ? `${revenueAndStore.storeApiCount}/${ACTORS.length}` : `error (${_meta.storeStatusError})`} (${(revenueAndStore.listedSlugs ?? []).join(", ") || "none"}${revenueAndStore.unrunnableStoreCount != null ? `; includeUnrunnableActors=${revenueAndStore.unrunnableStoreCount}/${ACTORS.length}` : ""})`,
    `- **payaiBazaarIndexedCount**: ${payaiText}`,
    `- **coinbaseBazaarIndexedCount**: ${_meta.coinbaseBazaarOk !== false ? `${revenueAndStore.coinbaseBazaarIndexedCount ?? 0}/${revenueAndStore.payaiBazaarExpectedCount ?? EXPECTED_X402_ROUTES.length}` : `error (${_meta.coinbaseBazaarError})`} (Agentic Market / CDP Bazaar)`,
    `- **x402ListIndexedCount**: ${_meta.x402ListOk !== false ? `${revenueAndStore.x402ListIndexedCount ?? 0}` : `error (${_meta.x402ListError})`} (https://x402-list.com)`,
    `- **x402OnChainUsdcBalance**: ${_meta.baseUsdcOk !== false ? `${revenueAndStore.x402OnChainUsdcBalance} USDC` : `error (${_meta.baseUsdcError})`} (Base Mainnet \`0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d\`)`,
    `- **storeImpressions**: ${revenueAndStore.storeImpressions}`,
    `- **apifyNetPayoutUsd**: ${revenueAndStore.apifyNetPayoutUsd}`,
    `- **apifyPayoutRules**: ${revenueAndStore.apifyPayoutRules}`,
    "",
    "## 3. Separated Commercial Metrics (Own Tests Excluded)",
    `- **discoveredRoutes**: workers=${commercialMetrics.discoveredRoutes.workerX402Routes}, payai=${commercialMetrics.discoveredRoutes.payaiBazaarRoutes}, coinbase=${commercialMetrics.discoveredRoutes.coinbaseBazaarRoutes ?? "unknown"}, store=${commercialMetrics.discoveredRoutes.apifyStoreListed ?? "unknown"}, profile=${commercialMetrics.discoveredRoutes.apifyProfileListed ?? "unknown"}`,
    `- **externalPayers**: ${commercialMetrics.externalPayers}`,
    `- **settledPayments**: ${commercialMetrics.settledPayments}`,
    `- **repeatPurchases**: ${commercialMetrics.repeatPurchases}`,
    `- **ownTestRuns**: ${commercialMetrics.ownTestRuns} (ledgerTestRuns=${commercialMetrics.ownTestRunsBreakdown.ledgerTestRuns}, apifySingleUserActivationRuns=${commercialMetrics.ownTestRunsBreakdown.apifySingleUserActivationRuns}; never mixed with external sales)`,
    "",
    "## 4. Cloudflare Workers (Base Mainnet x402)",
    ...workers.map((w) =>
      w.ok
        ? `- **${w.name}**: OK (HTTP ${w.status}, ${w.latencyMs} ms, x402=${w.x402Enabled}, network=${w.x402Network}, facilitator=${w.facilitatorProvider ?? "unknown"}, x402DiscoveryOk=${w.x402DiscoveryOk})`
        : `- **${w.name}**: FAIL (${w.error})`
    ),
    "",
    "## 5. Upstream APIs",
    ...upstreams.map((u) => `- **${u.name}**: ${u.ok ? "OK" : "FAIL"} (HTTP ${u.status}, ${u.latencyMs} ms)`),
    "",
    "## 6. Findings",
    ...(findings.length > 0
      ? findings.map((f) => `- [${f.severity}] **${f.code}** (${f.actor ?? f.upstream ?? "system"}): ${f.message}`)
      : ["- No issues detected."])
  ];

  return lines.join("\n");
}

function loadLocalLedgerEvents() {
  const ledgerPath = resolve(logsDir, "unified-event-ledger.json");
  if (!existsSync(ledgerPath)) {
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(ledgerPath, "utf8"));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function main() {
  mkdirSync(logsDir, { recursive: true });
  const generatedAt = new Date().toISOString();
  const [actors, workers, upstreams, storeStatus, publicProfile, baseUsdc, payaiBazaar, coinbaseBazaar, x402List] =
    await Promise.all([
      Promise.all(ACTORS.map(checkActor)),
      Promise.all(WORKERS.map(checkWorker)),
      checkUpstreams(),
      checkApifyStore(),
      checkPublicProfile(),
      checkBaseUsdcBalance(),
      checkPayAiBazaarIndex(),
      checkCoinbaseBazaarIndex(),
      checkX402ListIndex()
    ]);

  const ledgerEvents = loadLocalLedgerEvents();
  const report = buildReport({
    generatedAt,
    actors,
    workers,
    upstreams,
    storeStatus,
    publicProfile,
    baseUsdc,
    payaiBazaar,
    coinbaseBazaar,
    x402List,
    ledgerEvents
  });

  writeFileSync(resolve(logsDir, "apify-monitor-latest.json"), JSON.stringify(report, null, 2), "utf8");
  const dayStamp = generatedAt.slice(0, 10);
  writeFileSync(resolve(logsDir, `monitor-history-${dayStamp}.json`), JSON.stringify(report, null, 2), "utf8");
  const md = renderMarkdownReport(report);
  writeFileSync(resolve(logsDir, "apify-monitor-latest.md"), md, "utf8");
  console.log(md);
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
