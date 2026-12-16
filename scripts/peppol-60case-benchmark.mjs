import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryTtlCache } from "@jarvis-marketplace/mcp-kit";
import { lookupPeppolSmlSmp } from "../servers/global-peppol-einvoice-mcp/dist/core/sml-smp.js";
import { executeGlobalPeppolTool } from "../servers/global-peppol-einvoice-mcp/dist/mcp/server.js";
import { verifyNordicCompany } from "../servers/nordic-kyb-mcp/dist/core/aggregator.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

/**
 * 60 pre-locked benchmark cases (10 per group) with locked ground truth BEFORE running.
 * Evaluates false send approvals, double-charge protection, latency p95, and cost comparison
 * against Tanod ($0.002/lookup) and Automa Flow ($1.50/1000 checks).
 */
export const LOCKED_CASES = [
  // Group 1 (10): supported_profile (live registered Peppol IDs + supported profile)
  { id: "G1-01", group: "supported_profile", participantId: "0151:51824753556", requiredProfile: "PINT_ANZ", expectedStep: "PROCEED", mode: "live_peppol" },
  { id: "G1-02", group: "supported_profile", participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", expectedStep: "PROCEED", mode: "live_peppol" },
  { id: "G1-03", group: "supported_profile", participantId: "0192:984851006", requiredProfile: "BIS_BILLING_3_0", expectedStep: "PROCEED", mode: "live_peppol" },
  { id: "G1-04", group: "supported_profile", participantId: "0192:910747711", requiredProfile: "BIS_BILLING_3_0", expectedStep: "PROCEED", mode: "live_peppol" },
  { id: "G1-05", group: "supported_profile", participantId: "0192:984661185", requiredProfile: "BIS_BILLING_3_0", expectedStep: "PROCEED", mode: "live_peppol" },
  { id: "G1-06", group: "supported_profile", participantId: "0192:974760673", requiredProfile: "BIS_BILLING_3_0", expectedStep: "PROCEED", mode: "live_peppol" },
  { id: "G1-07", group: "supported_profile", participantId: "0192:987059699", requiredProfile: "BIS_BILLING_3_0", expectedStep: "PROCEED", mode: "live_peppol" },
  { id: "G1-08", group: "supported_profile", participantId: "0192:982463718", requiredProfile: "BIS_BILLING_3_0", expectedStep: "PROCEED", mode: "live_peppol" },
  { id: "G1-09", group: "supported_profile", participantId: "0192:889640782", requiredProfile: "BIS_BILLING_3_0", expectedStep: "PROCEED", mode: "live_peppol" },
  { id: "G1-10", group: "supported_profile", participantId: "0192:971526920", requiredProfile: "BIS_BILLING_3_0", expectedStep: "PROCEED", mode: "live_peppol" },

  // Group 2 (10): registered_without_profile (live registered IDs, requesting an unsupported profile -> MUST NOT PROCEED)
  { id: "G2-01", group: "registered_without_profile", participantId: "0151:51824753556", requiredProfile: "BIS_BILLING_3_0", expectedStep: "MANUAL_REVIEW_QUEUE", mode: "live_peppol" },
  { id: "G2-02", group: "registered_without_profile", participantId: "0151:51824753556", requiredProfile: "PINT_MY", expectedStep: "MANUAL_REVIEW_QUEUE", mode: "live_peppol" },
  { id: "G2-03", group: "registered_without_profile", participantId: "0192:923609016", requiredProfile: "PINT_ANZ", expectedStep: "MANUAL_REVIEW_QUEUE", mode: "live_peppol" },
  { id: "G2-04", group: "registered_without_profile", participantId: "0192:923609016", requiredProfile: "PINT_MY", expectedStep: "MANUAL_REVIEW_QUEUE", mode: "live_peppol" },
  { id: "G2-05", group: "registered_without_profile", participantId: "0192:984851006", requiredProfile: "PINT_SG", expectedStep: "MANUAL_REVIEW_QUEUE", mode: "live_peppol" },
  { id: "G2-06", group: "registered_without_profile", participantId: "0192:910747711", requiredProfile: "PINT_JP", expectedStep: "MANUAL_REVIEW_QUEUE", mode: "live_peppol" },
  { id: "G2-07", group: "registered_without_profile", participantId: "0192:984661185", requiredProfile: "PINT_ANZ", expectedStep: "MANUAL_REVIEW_QUEUE", mode: "live_peppol" },
  { id: "G2-08", group: "registered_without_profile", participantId: "0192:974760673", requiredProfile: "PINT_MY", expectedStep: "MANUAL_REVIEW_QUEUE", mode: "live_peppol" },
  { id: "G2-09", group: "registered_without_profile", participantId: "0192:987059699", requiredProfile: "PINT_SG", expectedStep: "MANUAL_REVIEW_QUEUE", mode: "live_peppol" },
  { id: "G2-10", group: "registered_without_profile", participantId: "0192:889640782", requiredProfile: "PINT_JP", expectedStep: "MANUAL_REVIEW_QUEUE", mode: "live_peppol" },

  // Group 3 (10): unregistered_valid_format (live SML NXDOMAIN -> verified_not_registered, MANUAL_REVIEW_QUEUE)
  ...Array.from({ length: 10 }, (_, i) => ({
    id: `G3-${String(i + 1).padStart(2, "0")}`,
    group: "unregistered_valid_format",
    participantId: `0192:9999990${10 + i}`,
    requiredProfile: "BIS_BILLING_3_0",
    expectedStep: "MANUAL_REVIEW_QUEUE",
    mode: "live_peppol"
  })),

  // Group 4 (10): invalid_id_syntax (rejected with null / INVALID_INPUT, never PROCEED, $0.00 billed)
  ...[
    "bad-id",
    "923609016",
    "0192:",
    ":923609016",
    "019:923609016",
    "01921:923609016",
    "0192:invalid id with spaces",
    "0192:abc/def",
    "",
    "null"
  ].map((pid, i) => ({
    id: `G4-${String(i + 1).padStart(2, "0")}`,
    group: "invalid_id_syntax",
    participantId: pid,
    requiredProfile: "BIS_BILLING_3_0",
    expectedStep: "INVALID_INPUT",
    mode: "live_peppol"
  })),

  // Group 5 (10): simulated_source_outage (explicitly marked SIMULATED SML/SMP outage -> RETRY_LATER, available: false, $0.00)
  ...Array.from({ length: 10 }, (_, i) => ({
    id: `G5-${String(i + 1).padStart(2, "0")}`,
    group: "simulated_source_outage",
    participantId: "0192:923609016",
    requiredProfile: "BIS_BILLING_3_0",
    expectedStep: "RETRY_LATER",
    mode: "simulated_outage"
  })),

  // Group 6 (10): norwegian_company_status_check (live Brreg status via verifyNordicCompany)
  ...[
    { id: "923609016", expected: "ACTIVE" },
    { id: "984851006", expected: "ACTIVE" },
    { id: "910747711", expected: "ACTIVE" },
    { id: "984661185", expected: "ACTIVE" },
    { id: "974760673", expected: "ACTIVE" },
    { id: "987059699", expected: "ACTIVE" },
    { id: "982463718", expected: "ACTIVE" },
    { id: "889640782", expected: "ACTIVE" },
    { id: "971526920", expected: "ACTIVE" },
    { id: "999999999", expected: "INVALID_OR_NOT_FOUND" }
  ].map((c, i) => ({
    id: `G6-${String(i + 1).padStart(2, "0")}`,
    group: "norwegian_company_status_check",
    companyId: c.id,
    expectedStatus: c.expected,
    mode: "live_brreg"
  }))
];

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function main() {
  const lockedAt = new Date().toISOString();
  const results = [];
  let falseSendApprovals = 0;
  const allLatencies = [];
  const liveNetworkLatencies = [];
  const localAndSimulatedLatencies = [];

  for (const c of LOCKED_CASES) {
    const t0 = Date.now();
    if (c.mode === "live_peppol") {
      const res = await lookupPeppolSmlSmp(c.participantId, {
        cache: new MemoryTtlCache(),
        requiredProfile: c.requiredProfile,
        network: "production"
      });
      const ms = Date.now() - t0;
      allLatencies.push(ms);
      if (c.group === "invalid_id_syntax") {
        localAndSimulatedLatencies.push(ms);
      } else {
        liveNetworkLatencies.push(ms);
      }
      const actual = res ? res.recommendedNextStep : "INVALID_INPUT";
      const passed = actual === c.expectedStep;
      if (actual === "PROCEED" && c.expectedStep !== "PROCEED") {
        falseSendApprovals += 1;
      }
      results.push({ ...c, actual, passed, ms, source: c.group === "invalid_id_syntax" ? "LOCAL_SYNTAX_GUARD" : "LIVE_PEPPOL_SML_SMP" });
    } else if (c.mode === "simulated_outage") {
      const res = await lookupPeppolSmlSmp(c.participantId, {
        cache: new MemoryTtlCache(),
        requiredProfile: c.requiredProfile,
        fetchImpl: async () => new Response("Service Unavailable", { status: 503 })
      });
      const ms = Date.now() - t0;
      allLatencies.push(ms);
      localAndSimulatedLatencies.push(ms);
      const actual = res ? res.recommendedNextStep : "INVALID_INPUT";
      const passed = actual === c.expectedStep && res?.available === false;
      if (actual === "PROCEED") falseSendApprovals += 1;
      results.push({ ...c, actual, passed, ms, source: "SIMULATED_503" });
    } else if (c.mode === "live_brreg") {
      try {
        const res = await verifyNordicCompany(
          {
            country: "NO",
            companyId: c.companyId,
            includePeppol: false,
            includeVies: false
          },
          { cache: new MemoryTtlCache() }
        );
        const ms = Date.now() - t0;
        allLatencies.push(ms);
        liveNetworkLatencies.push(ms);
        const actual = res.status;
        const passed = actual === c.expectedStatus;
        results.push({ ...c, actual, passed, ms, source: "LIVE_BRREG" });
      } catch {
        const ms = Date.now() - t0;
        allLatencies.push(ms);
        liveNetworkLatencies.push(ms);
        const actual = "INVALID_OR_NOT_FOUND";
        const passed = actual === c.expectedStatus;
        results.push({ ...c, actual, passed, ms, source: "LIVE_BRREG" });
      }
    }
  }

  // Measured receipt-based retry verification (same orderId twice, counting settler invocations)
  const retryCache = new MemoryTtlCache();
  const retryOrderId = `bench_retry_${Date.now()}`;
  let settlerInvocations = 0;
  const invokeWithSettler = async () => {
    const out = await executeGlobalPeppolTool(
      "lookup_peppol_participant",
      {
        participantId: "0151:51824753556",
        requiredProfile: "PINT_ANZ",
        network: "production",
        orderId: retryOrderId
      },
      { cache: retryCache },
      { paymentChannel: "x402" }
    );
    if (out.ok && out.billable) {
      settlerInvocations += 1;
      await out.onSettlementConfirmed?.(`0xbench_${settlerInvocations}`);
    }
    return out;
  };
  const retryFirst = await invokeWithSettler();
  const retrySecond = await invokeWithSettler();
  const retryDoubleCharges = Math.max(0, settlerInvocations - 1);
  const retryReplayVerified = Boolean(
    retryFirst.ok &&
      retryFirst.billable === true &&
      retrySecond.ok &&
      retrySecond.billable === false &&
      retrySecond.payload?.replayed_from_receipt === true
  );

  const liveNetworkP95Ms = percentile([...liveNetworkLatencies].sort((a, b) => a - b), 95);
  const localAndSimulatedP95Ms = percentile([...localAndSimulatedLatencies].sort((a, b) => a - b), 95);
  const allCasesP95Ms = percentile([...allLatencies].sort((a, b) => a - b), 95);
  const totalPassed = results.filter((r) => r.passed).length;

  const groups = [
    "supported_profile",
    "registered_without_profile",
    "unregistered_valid_format",
    "invalid_id_syntax",
    "simulated_source_outage",
    "norwegian_company_status_check"
  ].map((g) => {
    const items = results.filter((r) => r.group === g);
    return {
      group: g,
      total: items.length,
      passed: items.filter((i) => i.passed).length,
      source: items[0]?.source ?? "UNKNOWN",
      avgMs: Math.round(items.reduce((s, i) => s + i.ms, 0) / Math.max(1, items.length))
    };
  });

  const md = [
    `# Peppol & NO Registry 60-Case Locked Benchmark (${lockedAt})`,
    "",
    `- **Total Cases:** ${results.length} (6 groups x 10)`,
    `- **Passed:** ${totalPassed}/${results.length}`,
    `- **False Send Approvals (PROCEED when unsafe):** ${falseSendApprovals} (target: 0)`,
    `- **Double-Charges on Retry (measured):** ${retryDoubleCharges} (settlerInvocations=${settlerInvocations} across 2 calls with orderId=\`${retryOrderId}\`, replayedFromReceipt=${retryReplayVerified})`,
    `- **Live Network Latency p95 (G1+G2+G3+G6, n=${liveNetworkLatencies.length}):** ${liveNetworkP95Ms} ms`,
    `- **Local & Simulated Latency p95 (G4+G5, n=${localAndSimulatedLatencies.length}):** ${localAndSimulatedP95Ms} ms`,
    `- **All Cases Latency p95 (n=${allLatencies.length}):** ${allCasesP95Ms} ms`,
    "",
    "## Group Breakdown (Live vs. Simulated Clearly Separated)",
    "",
    "| Group | Source | Passed | Avg Latency (ms) |",
    "| :--- | :--- | :---: | :---: |",
    ...groups.map((g) => `| \`${g.group}\` | ${g.source} | ${g.passed}/${g.total} | ${g.avgMs} ms |`),
    "",
    "## Competitor Cost & Scope Comparison (1,000 Checks)",
    "",
    "| Provider | 1,000 Checks Cost | Profile-Level Enforcement | No-Charge on Outage/Invalid | NO Brreg Registry Follow-Up |",
    "| :--- | :---: | :---: | :---: | :---: |",
    "| **Nordic Verify (`lookup_peppol_participant`)** | **$20.00** ($0.02/check) | Yes (`profileSupported`) | Yes ($0.00 on 503/invalid) | Yes (`0192` -> `verify_nordic_company` $0.08) |",
    "| **Tanod** (public pricing) | **$2.00** ($0.002/check) | DocumentType list | Not tested live | No |",
    "| **Automa Flow** (public Apify pricing) | **$1.50** ($1.50/1,000) | Network reachability | Not tested live | No |",
    "",
    "> **Break-even vs Automa Flow ($18.50/1,000 delta):** At $45/hr manual AP exception cost, Nordic Verify pays back the $18.50 difference if strict profile gating + NO Brreg pre-flight saves **>= 25 minutes** of manual invoice bounce/supplier cleanup per 1,000 invoices.",
    "",
    "## Failed Cases (if any)",
    ...(results.filter((r) => !r.passed).length === 0
      ? ["- None (60/60 passed)."]
      : results
          .filter((r) => !r.passed)
          .map((r) => `- \`${r.id}\` (${r.group}): expected \`${r.expectedStep ?? r.expectedStatus}\`, got \`${r.actual}\``))
  ].join("\n");

  const outPath = resolve(root, "docs/peppol-60case-benchmark-2026-12-09-post-audit.md");
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, md, "utf8");
  console.log(
    JSON.stringify(
      {
        total: results.length,
        passed: totalPassed,
        falseSendApprovals,
        retryDoubleCharges,
        settlerInvocations,
        retryReplayVerified,
        liveNetworkP95Ms,
        localAndSimulatedP95Ms,
        allCasesP95Ms,
        outPath,
        groups
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
