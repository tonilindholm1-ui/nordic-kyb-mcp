import { describe, expect, it } from "vitest";
import { ApifyPlatformChargeClient, DryRunApifyChargeClient } from "../src/payments/apify.js";

describe("Apify run budget cap (Finding 11)", () => {
  it("enforces maxTotalChargeUsd in DryRunApifyChargeClient across 3-row delivery with 1-charge budget", async () => {
    const client = new DryRunApifyChargeClient({
      maxTotalChargeUsd: 0.08,
      eventPricesUsd: { "company-kyb-verified": 0.08 }
    });

    const deliveredRows = ["row-1", "row-2", "row-3"];
    let deliveredCount = 0;
    let chargedCount = 0;

    for (const row of deliveredRows) {
      deliveredCount++;
      const res = await client.charge("company-kyb-verified", 1, { idempotencyKey: `k-${row}` });
      if (res.charged) {
        chargedCount += res.chargedCount ?? res.count;
      }
    }

    expect(deliveredCount).toBe(3);
    expect(chargedCount).toBeLessThanOrEqual(1);
    expect(chargedCount).toBe(1);
    expect(client.charges).toHaveLength(1);

    const summary = client.getChargeSummary();
    expect(summary.attemptedCount).toBe(3);
    expect(summary.chargedCount).toBe(1);
    expect(summary.chargedUsd).toBeCloseTo(0.08, 6);
    expect(summary.budgetExceeded).toBe(true);
  });

  it("clamps multi-unit charge request to remaining budget", async () => {
    const client = new DryRunApifyChargeClient({
      maxTotalChargeUsd: 0.05,
      eventPricesUsd: { "resolved-company": 0.05 }
    });

    const res = await client.charge("resolved-company", 3, { idempotencyKey: "batch-1" });
    expect(res.charged).toBe(true);
    expect(res.chargedCount).toBe(1);
    expect(res.budgetExceeded).toBe(true);
    expect(client.getChargeSummary().chargedUsd).toBeCloseTo(0.05, 6);

    const next = await client.charge("resolved-company", 1, { idempotencyKey: "batch-2" });
    expect(next.charged).toBe(false);
    expect(next.chargedCount).toBe(0);
    expect(next.budgetExceeded).toBe(true);
    expect(next.status).toBe(402);
  });

  it("handles simulated Apify HTTP 201 on over-budget (chargedCount=0 in body) without misreporting charged=true", async () => {
    let callNum = 0;
    const mockFetch: typeof fetch = async () => {
      callNum++;
      if (callNum === 1) {
        return new Response(JSON.stringify({ data: { chargedCount: 1 } }), { status: 201 });
      }
      // Simulated Apify HTTP 201 where platform capped charge to 0 due to user budget
      return new Response(JSON.stringify({ data: { chargedCount: 0 } }), { status: 201 });
    };

    const client = new ApifyPlatformChargeClient({
      token: "apify-tok",
      actorRunId: "run-123",
      fetchImpl: mockFetch,
      eventPricesUsd: { "company-kyb-verified": 0.08 }
    });

    let deliveredCount = 0;
    let chargedCount = 0;
    for (const id of ["1", "2", "3"]) {
      deliveredCount++;
      const res = await client.charge("company-kyb-verified", 1, { idempotencyKey: `k-${id}` });
      if (res.charged) {
        chargedCount += res.chargedCount ?? res.count;
      } else {
        break;
      }
    }

    expect(deliveredCount).toBe(2);
    expect(chargedCount).toBeLessThanOrEqual(1);
    expect(chargedCount).toBe(1);
    const summary = client.getChargeSummary();
    expect(summary.chargedCount).toBe(1);
    expect(summary.budgetExceeded).toBe(true);
  });

  it("reads default maxTotalChargeUsd from ACTOR_MAX_TOTAL_CHARGE_USD env var when not explicitly passed", async () => {
    const prev = process.env.ACTOR_MAX_TOTAL_CHARGE_USD;
    process.env.ACTOR_MAX_TOTAL_CHARGE_USD = "0.08";
    try {
      const client = new DryRunApifyChargeClient({
        eventPricesUsd: { "company-kyb-verified": 0.08 }
      });
      const r1 = await client.charge("company-kyb-verified", 1);
      const r2 = await client.charge("company-kyb-verified", 1);
      expect(r1.charged).toBe(true);
      expect(r2.charged).toBe(false);
      expect(r2.budgetExceeded).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.ACTOR_MAX_TOTAL_CHARGE_USD;
      else process.env.ACTOR_MAX_TOTAL_CHARGE_USD = prev;
    }
  });
});
