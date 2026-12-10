import { describe, expect, it } from "vitest";
import { ToolError } from "@jarvis-marketplace/mcp-kit";
import {
  ALLOWED_WRITE_FIELDS,
  FI_RESOLVED_COMPANY_PRICE_USD,
  resolveFiCompanyBatch,
  type FiInputRow,
  type FiSearchFn,
  type FiSearchHit
} from "../src/core/fi-entity-resolver.js";
import {
  computeSourceDataHash,
  InMemoryFiResolverIdempotencyStore
} from "../src/core/fi-resolver-idempotency.js";

const FI_WEIGHTS = [7, 9, 10, 5, 8, 4, 2] as const;

function makeValidYtunnus(seed: number): string {
  let base = 1000000 + seed;
  while (true) {
    const digits7 = String(base).padStart(7, "0");
    let sum = 0;
    for (let i = 0; i < 7; i++) {
      sum += Number(digits7[i]) * FI_WEIGHTS[i]!;
    }
    const rem = sum % 11;
    if (rem !== 1) {
      const check = rem === 0 ? 0 : 11 - rem;
      return `${digits7}-${check}`;
    }
    base += 1;
  }
}

const FINNISH_CITIES = [
  "Helsinki",
  "Espoo",
  "Tampere",
  "Vantaa",
  "Oulu",
  "Turku",
  "Jyväskylä",
  "Lahti",
  "Kuopio",
  "Pori"
] as const;

interface BlindExpected {
  expectedStatus:
    | "resolved"
    | "resolved_duplicate_entity"
    | "already_resolved"
    | "needs_review"
    | "not_found"
    | "source_error";
  expectedBusinessId: string | null;
}

describe("fi-entity-resolver 320+ blind benchmark", () => {
  it("resolves >= 300 billable entities across >= 320 blind cases with falseMatches === 0", async () => {
    const directory = new Map<string, FiSearchHit[]>();
    const outageNames = new Set<string>();
    const inputRows: FiInputRow[] = [];
    const expectedByRowId = new Map<string, BlindExpected>();

    const registerHit = (queryKey: string, hit: FiSearchHit) => {
      const key = queryKey.trim().toLowerCase();
      const existing = directory.get(key) ?? [];
      existing.push(hit);
      directory.set(key, existing);
    };

    let idSeed = 100;

    // 1. 305 independent billable entities (including auxiliary names, old names, dissolved companies).
    for (let i = 0; i < 305; i++) {
      idSeed += 3;
      const businessId = makeValidYtunnus(idSeed);
      const city = FINNISH_CITIES[i % FINNISH_CITIES.length]!;
      const officialName = `Pohjanmaan Tekniikka ${i + 1} Oy`;
      const isAux = i % 25 === 0;
      const isOldName = i % 30 === 1;
      const isDissolved = i % 40 === 2;

      const inputName = isAux
        ? `Pohjanmaan Apunimi ${i + 1}`
        : isOldName
          ? `Vanha Tekniikka ${i + 1} Oy`
          : officialName;

      const hit: FiSearchHit = {
        country: "FI",
        companyId: businessId,
        name: officialName,
        legalForm: "Osakeyhtiö",
        city,
        industryCode: "43210",
        status: isDissolved ? "INACTIVE_OR_DISSOLVED" : "ACTIVE",
        auxiliaryNames: isAux ? [`Pohjanmaan Apunimi ${i + 1}`] : undefined,
        previousNames: isOldName ? [`Vanha Tekniikka ${i + 1} Oy`] : undefined
      };
      registerHit(inputName, hit);

      const rowId = `blind-ind-${i + 1}`;
      inputRows.push({
        rowId,
        name: inputName,
        city,
        domain: `tekniikka-${i + 1}.fi`
      });
      expectedByRowId.set(rowId, {
        expectedStatus: "resolved",
        expectedBusinessId: businessId
      });
    }

    // 2. Same-name collisions (2 disambiguated by city, 3 ambiguous in same city -> needs_review).
    const collisionA1 = makeValidYtunnus((idSeed += 3));
    const collisionA2 = makeValidYtunnus((idSeed += 3));
    registerHit("Rakennus Virtanen Oy", {
      country: "FI",
      companyId: collisionA1,
      name: "Rakennus Virtanen Oy",
      legalForm: "Osakeyhtiö",
      city: "Helsinki",
      industryCode: "41200",
      status: "ACTIVE"
    });
    registerHit("Rakennus Virtanen Oy", {
      country: "FI",
      companyId: collisionA2,
      name: "Rakennus Virtanen Oy",
      legalForm: "Osakeyhtiö",
      city: "Tampere",
      industryCode: "41200",
      status: "ACTIVE"
    });
    inputRows.push({ rowId: "col-city-1", name: "Rakennus Virtanen Oy", city: "Helsinki" });
    expectedByRowId.set("col-city-1", { expectedStatus: "resolved", expectedBusinessId: collisionA1 });
    inputRows.push({ rowId: "col-city-2", name: "Rakennus Virtanen Oy", city: "Tampere" });
    expectedByRowId.set("col-city-2", { expectedStatus: "resolved", expectedBusinessId: collisionA2 });

    for (let j = 0; j < 3; j++) {
      const ambName = `Sähköhuolto Korhonen ${j + 1} Oy`;
      const amb1 = makeValidYtunnus((idSeed += 3));
      const amb2 = makeValidYtunnus((idSeed += 3));
      registerHit(ambName, {
        country: "FI",
        companyId: amb1,
        name: ambName,
        legalForm: "Osakeyhtiö",
        city: "Espoo",
        industryCode: "43210",
        status: "ACTIVE"
      });
      registerHit(ambName, {
        country: "FI",
        companyId: amb2,
        name: ambName,
        legalForm: "Osakeyhtiö",
        city: "Espoo",
        industryCode: "43210",
        status: "ACTIVE"
      });
      const rowId = `col-amb-${j + 1}`;
      inputRows.push({ rowId, name: ambName, city: "Espoo" });
      expectedByRowId.set(rowId, { expectedStatus: "needs_review", expectedBusinessId: null });
    }

    // 3. Chains/franchises & shared domains -> needs_review ($0), plus 1 exact legal franchisee + city.
    const chainCases: Array<{ name: string; city: string; domain: string }> = [
      { name: "K-Market Kallio", city: "Helsinki", domain: "k-ruoka.fi" },
      { name: "R-Kioski Kamppi", city: "Helsinki", domain: "r-kioski.fi" },
      { name: "Subway Iso Omena", city: "Espoo", domain: "subway.fi" },
      { name: "Hesburger Turku Keskusta", city: "Turku", domain: "hesburger.fi" },
      { name: "Ole.Fit Tapiola", city: "Espoo", domain: "ole.fit" },
      { name: "Kotipizza Oulu", city: "Oulu", domain: "kotipizza.fi" },
      { name: "S-Market Jyväskylä", city: "Jyväskylä", domain: "s-kanava.fi" },
      { name: "ABC Kuopio", city: "Kuopio", domain: "abcasemat.fi" },
      { name: "Neste Espoo", city: "Espoo", domain: "neste.fi" },
      { name: "Kallio Kahvila", city: "Helsinki", domain: "gmail.com" }
    ];
    chainCases.forEach((c, idx) => {
      const rowId = `chain-${idx + 1}`;
      inputRows.push({ rowId, ...c });
      expectedByRowId.set(rowId, { expectedStatus: "needs_review", expectedBusinessId: null });
    });

    // Exact legal entity name + city for independent franchisee resolves cleanly.
    const franchiseeId = makeValidYtunnus((idSeed += 3));
    registerHit("Kallio Kauppa Oy", {
      country: "FI",
      companyId: franchiseeId,
      name: "Kallio Kauppa Oy",
      legalForm: "Osakeyhtiö",
      city: "Helsinki",
      industryCode: "47112",
      status: "ACTIVE"
    });
    inputRows.push({
      rowId: "franchisee-exact-1",
      name: "Kallio Kauppa Oy",
      city: "Helsinki",
      domain: "k-ruoka.fi"
    });
    expectedByRowId.set("franchisee-exact-1", {
      expectedStatus: "resolved",
      expectedBusinessId: franchiseeId
    });

    // 4. 503 source outages -> source_error ($0).
    for (let k = 0; k < 4; k++) {
      const name = `Katkos Yhtiö ${k + 1} Oy`;
      outageNames.add(name.toLowerCase());
      const rowId = `outage-${k + 1}`;
      inputRows.push({ rowId, name, city: "Helsinki" });
      expectedByRowId.set(rowId, { expectedStatus: "source_error", expectedBusinessId: null });
    }

    // 5. Duplicate physical locations of already-resolved entities -> resolved_duplicate_entity ($0).
    for (let d = 0; d < 4; d++) {
      const original = inputRows[d]!;
      const expected = expectedByRowId.get(original.rowId!)!;
      const rowId = `dup-${d + 1}`;
      inputRows.push({
        rowId,
        name: original.name,
        city: original.city,
        address: `Haarakatu ${d + 10}`
      });
      expectedByRowId.set(rowId, {
        expectedStatus: "resolved_duplicate_entity",
        expectedBusinessId: expected.expectedBusinessId
      });
    }

    // 6. Already resolved rows (valid Y-tunnus on input) -> already_resolved ($0).
    for (let a = 0; a < 2; a++) {
      const existingId = makeValidYtunnus((idSeed += 3));
      const rowId = `already-${a + 1}`;
      inputRows.push({
        rowId,
        name: `Valmis Yritys ${a + 1} Oy`,
        businessId: existingId,
        city: "Turku"
      });
      expectedByRowId.set(rowId, {
        expectedStatus: "already_resolved",
        expectedBusinessId: existingId
      });
    }

    // 7. Not found rows -> not_found ($0).
    for (let n = 0; n < 2; n++) {
      const rowId = `missing-${n + 1}`;
      inputRows.push({
        rowId,
        name: `Olematon Firma ${n + 1} Oy`,
        city: "Lahti"
      });
      expectedByRowId.set(rowId, { expectedStatus: "not_found", expectedBusinessId: null });
    }

    expect(inputRows.length).toBeGreaterThanOrEqual(320);

    const searchFn: FiSearchFn = async (opts) => {
      const key = (opts.name ?? "").trim().toLowerCase();
      if (outageNames.has(key)) {
        throw new ToolError({
          code: "UPSTREAM_UNAVAILABLE",
          message: "PRH YTJ returned HTTP 503",
          recoveryHint: "Retry shortly.",
          retryable: true
        });
      }
      const hits = directory.get(key) ?? [];
      return {
        totalResults: hits.length,
        companies: hits.slice(0, opts.limit),
        cached: false
      };
    };

    const result = await resolveFiCompanyBatch(
      {
        clientId: "client-benchmark-1",
        batchId: "bench-333",
        rows: inputRows
      },
      { searchFn }
    );

    let falseMatches = 0;
    for (const row of result.rows) {
      const exp = expectedByRowId.get(row.rowId)!;
      expect(row.resolutionStatus).toBe(exp.expectedStatus);
      if (exp.expectedBusinessId === null && row.businessId !== null) {
        falseMatches++;
      }
      if (exp.expectedBusinessId !== null && row.businessId !== exp.expectedBusinessId) {
        falseMatches++;
      }
      expect(row.allowedWriteFields).toEqual([...ALLOWED_WRITE_FIELDS]);
      expect(row.checkedAt).toBeTruthy();
      expect(row.reason).toBeTruthy();
    }

    expect(falseMatches).toBe(0);
    expect(result.summary.billableResolvedCount).toBeGreaterThanOrEqual(300);
    expect(result.summary.totalChargedUsd).toBe(
      Math.round(result.summary.billableResolvedCount * FI_RESOLVED_COMPANY_PRICE_USD * 100) / 100
    );
  });

  it("supports CSV input, Apify datasetId isolation, previewOnly/previewLimit, and maxBatchBudgetUsd", async () => {
    const id1 = makeValidYtunnus(5001);
    const id2 = makeValidYtunnus(5010);

    const searchFn: FiSearchFn = async (opts) => {
      if (opts.name === "Alfa Oy") {
        return {
          totalResults: 1,
          companies: [
            {
              country: "FI",
              companyId: id1,
              name: "Alfa Oy",
              legalForm: "Osakeyhtiö",
              city: "Helsinki",
              industryCode: "62010",
              status: "ACTIVE"
            }
          ],
          cached: false
        };
      }
      if (opts.name === "Beta Oy") {
        return {
          totalResults: 1,
          companies: [
            {
              country: "FI",
              companyId: id2,
              name: "Beta Oy",
              legalForm: "Osakeyhtiö",
              city: "Espoo",
              industryCode: "62010",
              status: "ACTIVE"
            }
          ],
          cached: false
        };
      }
      return { totalResults: 0, companies: [], cached: false };
    };

    // CSV + maxBatchBudgetUsd = $0.05 (only 1st entity charged, 2nd hits budget_exceeded)
    const csvRes = await resolveFiCompanyBatch(
      {
        clientId: "client-csv",
        batchId: "csv-1",
        csvText: "rowId,name,city\nr1,Alfa Oy,Helsinki\nr2,Beta Oy,Espoo",
        maxBatchBudgetUsd: 0.05
      },
      { searchFn }
    );
    expect(csvRes.rows[0]!.resolutionStatus).toBe("resolved");
    expect(csvRes.rows[0]!.chargedAmountUsd).toBe(0.05);
    expect(csvRes.rows[1]!.resolutionStatus).toBe("budget_exceeded");
    expect(csvRes.rows[1]!.chargedAmountUsd).toBe(0);
    expect(csvRes.summary.totalChargedUsd).toBe(0.05);

    // Apify datasetId + previewOnly + previewLimit
    let fetchedClientId = "";
    const previewRes = await resolveFiCompanyBatch(
      {
        clientId: "client-apify",
        batchId: "apify-1",
        datasetId: "ds-123",
        previewOnly: true,
        previewLimit: 1
      },
      {
        searchFn,
        datasetFetcher: async (_datasetId, cid) => {
          fetchedClientId = cid;
          return [
            { rowId: "d1", name: "Alfa Oy", city: "Helsinki" },
            { rowId: "d2", name: "Beta Oy", city: "Espoo" }
          ];
        }
      }
    );
    expect(fetchedClientId).toBe("client-apify");
    expect(previewRes.rows).toHaveLength(1);
    expect(previewRes.rows[0]!.billingDecision).toBe("preview");
    expect(previewRes.summary.totalChargedUsd).toBe(0);
  });
});

describe("fi-resolver-idempotency payment failure & isolation tests", () => {
  const makeSearch = (id: string): FiSearchFn => async () => ({
    totalResults: 1,
    companies: [
      {
        country: "FI",
        companyId: id,
        name: "Testi LVI Oy",
        legalForm: "Osakeyhtiö",
        city: "Vantaa",
        industryCode: "43220",
        status: "ACTIVE"
      }
    ],
    cached: false
  });

  it("coalesces concurrent identical requests and charges only once", async () => {
    const store = new InMemoryFiResolverIdempotencyStore();
    await store.setClientBudget("client-a", 1.0);
    const id = makeValidYtunnus(6001);
    const rows: FiInputRow[] = [{ rowId: "1", name: "Testi LVI Oy", city: "Vantaa" }];
    const hash = computeSourceDataHash(rows);

    let execCount = 0;
    const run = () =>
      store.executeOrder({
        clientId: "client-a",
        idempotencyKey: "order-concurrent-1",
        sourceDataHash: hash,
        reservedAmountUsd: 0.05,
        execute: async () => {
          execCount++;
          await new Promise((r) => setTimeout(r, 25));
          const result = await resolveFiCompanyBatch(
            { clientId: "client-a", batchId: "b1", rows },
            { searchFn: makeSearch(id) }
          );
          return { result, settlementRef: "tx_concurrent_1" };
        }
      });

    const [r1, r2] = await Promise.all([run(), run()]);
    expect(execCount).toBe(1);
    expect(r1.record.chargedAmountUsd).toBe(0.05);
    expect(r2.record.chargedAmountUsd).toBe(0.05);
    expect(r2.joinedInFlight).toBe(true);
    const budget = await store.getClientBudget("client-a");
    expect(budget?.spentUsd).toBe(0.05);
  });

  it("handles post-settlement timeout and returns cached paid response on retry without double-charging", async () => {
    const store = new InMemoryFiResolverIdempotencyStore();
    await store.setClientBudget("client-a", 1.0);
    const id = makeValidYtunnus(6002);
    const rows: FiInputRow[] = [{ rowId: "1", name: "Testi LVI Oy", city: "Vantaa" }];
    const hash = computeSourceDataHash(rows);

    await expect(
      store.executeOrder({
        clientId: "client-a",
        idempotencyKey: "order-timeout-1",
        sourceDataHash: hash,
        execute: async () => ({
          result: await resolveFiCompanyBatch(
            { clientId: "client-a", batchId: "b2", rows },
            { searchFn: makeSearch(id) }
          ),
          settlementRef: "tx_timeout_1"
        }),
        afterSettlement: async () => {
          throw new Error("Simulated HTTP gateway timeout after settlement");
        }
      })
    ).rejects.toThrow(/timeout/i);

    const retry = await store.executeOrder({
      clientId: "client-a",
      idempotencyKey: "order-timeout-1",
      sourceDataHash: hash,
      execute: async () => {
        throw new Error("Should not re-execute after settlement");
      }
    });

    expect(retry.fromCache).toBe(true);
    expect(retry.record.status).toBe("settled");
    expect(retry.record.chargedAmountUsd).toBe(0.05);
    const budget = await store.getClientBudget("client-a");
    expect(budget?.spentUsd).toBe(0.05);
  });

  it("rejects when budget is exhausted and charges $0 on free exception rows", async () => {
    const store = new InMemoryFiResolverIdempotencyStore();
    await store.setClientBudget("client-a", 0.04);
    const id = makeValidYtunnus(6003);
    const paidRows: FiInputRow[] = [{ rowId: "1", name: "Testi LVI Oy", city: "Vantaa" }];

    await expect(
      store.executeOrder({
        clientId: "client-a",
        idempotencyKey: "order-budget-fail",
        sourceDataHash: computeSourceDataHash(paidRows),
        reservedAmountUsd: 0.05,
        execute: async () => ({
          result: await resolveFiCompanyBatch(
            { clientId: "client-a", batchId: "b3", rows: paidRows },
            { searchFn: makeSearch(id) }
          )
        })
      })
    ).rejects.toThrow(/budget exhausted/i);

    expect((await store.getClientBudget("client-a"))?.spentUsd).toBe(0);

    // Free exception row (chain -> needs_review $0) succeeds with $0 spent
    const freeRows: FiInputRow[] = [{ rowId: "f1", name: "K-Market Kallio", city: "Helsinki" }];
    const freeOut = await store.executeOrder({
      clientId: "client-a",
      idempotencyKey: "order-free-1",
      sourceDataHash: computeSourceDataHash(freeRows),
      execute: async () => ({
        result: await resolveFiCompanyBatch(
          { clientId: "client-a", batchId: "b4", rows: freeRows },
          { searchFn: makeSearch(id) }
        )
      })
    });
    expect(freeOut.record.chargedAmountUsd).toBe(0);
    expect((await store.getClientBudget("client-a"))?.spentUsd).toBe(0);
  });

  it("returns cached response on retry reload, detects changed source data, and isolates clients", async () => {
    const store = new InMemoryFiResolverIdempotencyStore();
    await store.setClientBudget("client-a", 1.0);
    await store.setClientBudget("client-b", 1.0);

    const idA = makeValidYtunnus(6004);
    const idB = makeValidYtunnus(6005);
    const rowsA: FiInputRow[] = [{ rowId: "1", name: "Testi LVI Oy", city: "Vantaa" }];
    const rowsB: FiInputRow[] = [{ rowId: "1", name: "Testi LVI Oy", city: "Vantaa" }];

    const firstA = await store.executeOrder({
      clientId: "client-a",
      idempotencyKey: "shared-key-1",
      sourceDataHash: computeSourceDataHash(rowsA),
      execute: async () => ({
        result: await resolveFiCompanyBatch(
          { clientId: "client-a", batchId: "ba", rows: rowsA },
          { searchFn: makeSearch(idA) }
        ),
        settlementRef: "tx_client_a_1"
      })
    });
    expect(firstA.fromCache).toBe(false);

    // Retry reload for client-a -> cached, no double-charge
    const reloadA = await store.executeOrder({
      clientId: "client-a",
      idempotencyKey: "shared-key-1",
      sourceDataHash: computeSourceDataHash(rowsA),
      execute: async () => {
        throw new Error("Should not re-execute on reload");
      }
    });
    expect(reloadA.fromCache).toBe(true);
    expect(reloadA.record.result?.rows[0]?.businessId).toBe(idA);

    // Changed source data with same idempotencyKey -> SOURCE_DATA_CHANGED
    const changedRows = [{ rowId: "1", name: "Muu Yritys Oy", city: "Espoo" }];
    await expect(
      store.executeOrder({
        clientId: "client-a",
        idempotencyKey: "shared-key-1",
        sourceDataHash: computeSourceDataHash(changedRows),
        execute: async () => {
          throw new Error("Should not execute when source data changed");
        }
      })
    ).rejects.toThrow(/Source data changed/i);

    // Cross-client isolation: client-b with same idempotencyKey executes independently
    const firstB = await store.executeOrder({
      clientId: "client-b",
      idempotencyKey: "shared-key-1",
      sourceDataHash: computeSourceDataHash(rowsB),
      execute: async () => ({
        result: await resolveFiCompanyBatch(
          { clientId: "client-b", batchId: "bb", rows: rowsB },
          { searchFn: makeSearch(idB) }
        ),
        settlementRef: "tx_client_b_1"
      })
    });
    expect(firstB.fromCache).toBe(false);
    expect(firstB.record.result?.rows[0]?.businessId).toBe(idB);
    expect((await store.getClientBudget("client-a"))?.spentUsd).toBe(0.05);
    expect((await store.getClientBudget("client-b"))?.spentUsd).toBe(0.05);
  });

  it("enforces previewOnly default/max cap, treats truncated PRH search as needs_review, prevents :: key collision, and requires receipt for paid settlement", async () => {
    const id = makeValidYtunnus(7001);
    const manyRows: FiInputRow[] = Array.from({ length: 15 }, (_, idx) => ({
      rowId: `p-${idx + 1}`,
      name: `Yritys ${idx + 1} Oy`,
      city: "Helsinki"
    }));

    const truncatedSearch: FiSearchFn = async () => ({
      totalResults: 25,
      companies: [
        {
          country: "FI",
          companyId: id,
          name: "Yritys 1 Oy",
          legalForm: "Osakeyhtiö",
          city: "Helsinki",
          industryCode: "62010",
          status: "ACTIVE"
        }
      ],
      cached: false
    });

    // 1. previewOnly without previewLimit caps at default 5; previewLimit: 50 caps at 10.
    const defaultPreview = await resolveFiCompanyBatch(
      { clientId: "client-preview", batchId: "p-default", rows: manyRows, previewOnly: true },
      { searchFn: truncatedSearch }
    );
    expect(defaultPreview.rows).toHaveLength(5);

    const cappedPreview = await resolveFiCompanyBatch(
      {
        clientId: "client-preview",
        batchId: "p-max",
        rows: manyRows,
        previewOnly: true,
        previewLimit: 50
      },
      { searchFn: truncatedSearch }
    );
    expect(cappedPreview.rows).toHaveLength(10);

    // 2. Truncated PRH search (totalResults > companies.length) -> needs_review ($0).
    const truncatedRes = await resolveFiCompanyBatch(
      {
        clientId: "client-trunc",
        batchId: "t1",
        rows: [{ rowId: "t-1", name: "Yritys 1 Oy", city: "Helsinki" }]
      },
      { searchFn: truncatedSearch }
    );
    expect(truncatedRes.rows[0]!.resolutionStatus).toBe("needs_review");
    expect(truncatedRes.rows[0]!.chargedAmountUsd).toBe(0);
    expect(truncatedRes.summary.totalChargedUsd).toBe(0);

    // 3. No "::" key collision & paid order without receipt cannot settle.
    const store = new InMemoryFiResolverIdempotencyStore();
    const rows: FiInputRow[] = [{ rowId: "1", name: "Testi LVI Oy", city: "Vantaa" }];
    const hash = computeSourceDataHash(rows);

    await expect(
      store.executeOrder({
        clientId: "a::b",
        idempotencyKey: "c",
        sourceDataHash: hash,
        execute: async () => ({
          result: await resolveFiCompanyBatch(
            { clientId: "a::b", batchId: "b1", rows },
            { searchFn: makeSearch(id) }
          )
        })
      })
    ).rejects.toThrow(/requires a non-empty payment receipt/i);

    const failedOrder = await store.getOrder("a::b", "c");
    expect(failedOrder?.status).toBe("failed");

    const okFirst = await store.executeOrder({
      clientId: "a::b",
      idempotencyKey: "c",
      sourceDataHash: hash,
      execute: async () => ({
        result: await resolveFiCompanyBatch(
          { clientId: "a::b", batchId: "b2", rows },
          { searchFn: makeSearch(id) }
        ),
        settlementRef: "tx_ab_c"
      })
    });
    expect(okFirst.fromCache).toBe(false);

    const okSecond = await store.executeOrder({
      clientId: "a",
      idempotencyKey: "b::c",
      sourceDataHash: hash,
      execute: async () => ({
        result: await resolveFiCompanyBatch(
          { clientId: "a", batchId: "b3", rows },
          { searchFn: makeSearch(id) }
        ),
        settlementRef: "tx_a_bc"
      })
    });
    expect(okSecond.fromCache).toBe(false);
    expect(okSecond.record.settlementRef).toBe("tx_a_bc");
  });
});
