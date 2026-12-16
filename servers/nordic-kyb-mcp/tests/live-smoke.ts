import { MemoryTtlCache } from "@jarvis-marketplace/mcp-kit";
import {
  fullDueDiligence,
  getNordicFinancials,
  searchNordicCompanies,
  searchNordicTenders,
  verifyNordicCompany
} from "../src/core/aggregator.js";

async function main() {
  const ctx = {
    cache: new MemoryTtlCache({ maxEntries: 100 }),
    hilmaApiKey: process.env.HILMA_API_KEY
  };

  console.log("1) Live FI KYB: Nokia Oyj (0112038-9)...");
  const t0 = Date.now();
  const fiLive = await verifyNordicCompany(
    { country: "FI", companyId: "0112038-9", includeVies: false, includePeppol: true },
    ctx
  );
  const tLiveMs = Date.now() - t0;

  const t1 = Date.now();
  const fiCached = await verifyNordicCompany(
    { country: "FI", companyId: "0112038-9", includeVies: false, includePeppol: true },
    ctx
  );
  const tCacheMs = Date.now() - t1;
  console.log({
    name: fiLive.name,
    status: fiLive.status,
    registers: fiLive.registers,
    vies: fiLive.vies.status,
    sources_status: fiLive.sources_status,
    liveMs: tLiveMs,
    cacheMs: tCacheMs,
    cachedFlag: fiCached.cached
  });
  if (!fiLive.ok || !fiCached.cached || tCacheMs > 100) {
    throw new Error("FI KYB or cache check failed");
  }

  console.log("2) Live FI Financials (PRH XBRL v3): Mittaritalo Oy (0100843-4)...");
  const fiFin = await getNordicFinancials({ country: "FI", companyId: "0100843-4" }, ctx);
  console.log({
    companyName: fiFin.companyName,
    available: fiFin.available,
    periodEnd: fiFin.periodEnd,
    metrics: fiFin.metrics
  });
  if (!fiFin.available || fiFin.metrics.revenue === null) {
    throw new Error("FI XBRL financials check failed");
  }

  console.log("3) Live NO KYB + Financials + Peppol: Equinor ASA (923609016)...");
  const noKyb = await verifyNordicCompany(
    { country: "NO", companyId: "923609016", includeVies: true, includePeppol: true },
    ctx
  );
  const noFin = await getNordicFinancials({ country: "NO", companyId: "923609016" }, ctx);
  console.log({
    name: noKyb.name,
    peppol: noKyb.peppol,
    finPeriodEnd: noFin.periodEnd,
    currency: noFin.currency,
    revenue: noFin.metrics.revenue
  });
  if (!noKyb.ok || !noKyb.peppol.registered || !noFin.available) {
    throw new Error("NO Brreg/Peppol check failed");
  }

  console.log("4) Live Nordic Tenders (EU TED v3): FI + NO...");
  const tenders = await searchNordicTenders({ countries: ["FI", "NO"], limit: 3 }, ctx);
  console.log({
    totalReturned: tenders.totalReturned,
    sources_status: tenders.sources_status,
    firstNotice: tenders.notices[0]
  });
  if (!tenders.ok || tenders.totalReturned === 0) {
    throw new Error("EU TED v3 tender search failed");
  }

  console.log("5) Live Company Search (FI Reaktor + NO Equinor) & Full DD (NO Equinor)...");
  const fiSearch = await searchNordicCompanies({ country: "FI", name: "Reaktor", location: "Helsinki", limit: 3 }, ctx);
  const noSearch = await searchNordicCompanies({ country: "NO", name: "Equinor", limit: 2 }, ctx);
  const dd = await fullDueDiligence({ country: "NO", companyId: "923609016" }, ctx);
  console.log({
    fiSearchCount: fiSearch.returned,
    noSearchCount: noSearch.returned,
    ddVerdict: dd.dd_verdict,
    ddScore: dd.dd_score
  });
  if (fiSearch.returned === 0 || noSearch.returned === 0 || !dd.ok) {
    throw new Error("Company search or full due diligence check failed");
  }

  console.log("\nALL LIVE SMOKE TESTS PASSED!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
