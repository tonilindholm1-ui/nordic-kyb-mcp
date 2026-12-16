import { describe, expect, it } from "vitest";
import { MemoryTtlCache, type CacheStore } from "@jarvis-marketplace/mcp-kit";
import { executeTool } from "../src/mcp/server.js";
import { searchPrhYtjCompanies } from "../src/providers/prh-ytj.js";

const FI_ID = "0112038-9";
const FI_ID_2 = "1629284-5";
const NO_ID = "923609016";

function makeJsonFetch(status: number, body: unknown): typeof fetch {
  return async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" }
    });
}

function makeTrackingCache(inner: CacheStore = new MemoryTtlCache()) {
  const keysSet: string[] = [];
  const cache: CacheStore = {
    get: <T>(key: string) => inner.get<T>(key),
    set: async <T>(key: string, value: T, ttlSeconds: number) => {
      keysSet.push(key);
      await inner.set(key, value, ttlSeconds);
    }
  };
  return { cache, keysSet };
}

describe("nordic-kyb-mcp registry integrity", () => {
  it("covers all 7 Codex registry integrity cases", async () => {
    const cases = [
      {
        name: "FI eri tunnus",
        country: "FI" as const,
        companyId: FI_ID,
        status: 200,
        body: { companies: [{ businessId: { value: "1234567-1" }, names: [{ name: "OTHER_TEST_OY" }] }] },
        wantOk: false,
        wantCode: "UPSTREAM_IDENTITY_MISMATCH"
      },
      {
        name: "NO eri tunnus",
        country: "NO" as const,
        companyId: NO_ID,
        status: 200,
        body: { organisasjonsnummer: "999999999", navn: "OTHER_TEST_AS" },
        wantOk: false,
        wantCode: "UPSTREAM_IDENTITY_MISMATCH"
      },
      {
        name: "FI tyhjä olio",
        country: "FI" as const,
        companyId: FI_ID,
        status: 200,
        body: { companies: [{}] },
        wantOk: false,
        wantCode: "UPSTREAM_INVALID_RESPONSE"
      },
      {
        name: "FI huoltokatko",
        country: "FI" as const,
        companyId: FI_ID,
        status: 503,
        body: { error: "maintenance" },
        wantOk: false,
        wantCode: "UPSTREAM_UNAVAILABLE"
      },
      {
        name: "NO huoltokatko",
        country: "NO" as const,
        companyId: NO_ID,
        status: 503,
        body: { error: "maintenance" },
        wantOk: false,
        wantCode: "UPSTREAM_UNAVAILABLE"
      },
      {
        name: "FI ei osumaa",
        country: "FI" as const,
        companyId: FI_ID,
        status: 200,
        body: { companies: [], totalResults: 0 },
        wantOk: false,
        wantCode: "ENTITY_NOT_FOUND"
      },
      {
        name: "FI täsmäosuma",
        country: "FI" as const,
        companyId: FI_ID,
        status: 200,
        body: {
          companies: [
            {
              businessId: { value: FI_ID },
              names: [{ name: "CONTROL_TEST_OY", type: "1" }],
              status: "2",
              tradeRegisterStatus: "1",
              registeredEntries: [{ register: "1", type: "1" }]
            }
          ],
          totalResults: 1
        },
        wantOk: true,
        wantCode: undefined
      }
    ];

    for (const c of cases) {
      const { cache, keysSet } = makeTrackingCache();
      const res = await executeTool(
        "verify_nordic_company",
        { country: c.country, companyId: c.companyId, includeVies: false, includePeppol: false },
        { cache, fetchImpl: makeJsonFetch(c.status, c.body) }
      );

      expect(res.ok, c.name).toBe(c.wantOk);
      if (c.wantOk) {
        expect(res.billable, c.name).toBe(true);
        expect(keysSet.length, c.name).toBe(1);
        expect(res.payload.companyId, c.name).toBe(c.companyId);
        expect(res.payload.name, c.name).toBe("CONTROL_TEST_OY");
        expect(res.payload.status, c.name).toBe("ACTIVE");
      } else {
        expect(res.billable, c.name).toBe(false);
        expect(keysSet.length, c.name).toBe(0);
        expect((res.payload.error as { code?: string } | undefined)?.code, c.name).toBe(c.wantCode);
      }
    }
  });

  it("never infers ACTIVE when status evidence is missing and does not bill or cache UNKNOWN", async () => {
    const fiTrack = makeTrackingCache();
    const fiRes = await executeTool(
      "verify_nordic_company",
      { country: "FI", companyId: FI_ID, includeVies: false, includePeppol: false },
      {
        cache: fiTrack.cache,
        fetchImpl: makeJsonFetch(200, {
          companies: [{ businessId: { value: FI_ID }, names: [{ name: "NO_STATUS_OY", type: "1" }] }]
        })
      }
    );
    expect(fiRes.ok).toBe(true);
    expect(fiRes.payload.status).toBe("UNKNOWN");
    expect(fiRes.billable).toBe(false);
    expect(fiTrack.keysSet).toEqual([]);

    const noTrack = makeTrackingCache();
    const noRes = await executeTool(
      "verify_nordic_company",
      { country: "NO", companyId: NO_ID, includeVies: false, includePeppol: false },
      {
        cache: noTrack.cache,
        fetchImpl: makeJsonFetch(200, {
          organisasjonsnummer: NO_ID,
          navn: "NO_STATUS_AS"
        })
      }
    );
    expect(noRes.ok).toBe(true);
    expect(noRes.payload.status).toBe("UNKNOWN");
    expect(noRes.billable).toBe(false);
    expect(noTrack.keysSet).toEqual([]);
  });

  it("rejects missing or whitespace-only names and empty Brreg payloads as UPSTREAM_INVALID_RESPONSE", async () => {
    const fiMissingName = await executeTool(
      "verify_nordic_company",
      { country: "FI", companyId: FI_ID, includeVies: false, includePeppol: false },
      {
        cache: new MemoryTtlCache(),
        fetchImpl: makeJsonFetch(200, {
          companies: [{ businessId: { value: FI_ID }, names: [{ name: "   ", type: "1" }], status: "2" }]
        })
      }
    );
    expect(fiMissingName.ok).toBe(false);
    expect(fiMissingName.billable).toBe(false);
    expect((fiMissingName.payload.error as { code?: string }).code).toBe("UPSTREAM_INVALID_RESPONSE");

    const noEmpty = await executeTool(
      "verify_nordic_company",
      { country: "NO", companyId: NO_ID, includeVies: false, includePeppol: false },
      {
        cache: new MemoryTtlCache(),
        fetchImpl: makeJsonFetch(200, {})
      }
    );
    expect(noEmpty.ok).toBe(false);
    expect((noEmpty.payload.error as { code?: string }).code).toBe("UPSTREAM_INVALID_RESPONSE");
  });

  it("uses v2 cache keys and ignores stale v1 cache entries", async () => {
    const inner = new MemoryTtlCache();
    await inner.set(`prh:ytj:${FI_ID}`, { name: "STALE_V1_OY", status: "ACTIVE" }, 86_400);
    const { cache, keysSet } = makeTrackingCache(inner);

    const res = await executeTool(
      "verify_nordic_company",
      { country: "FI", companyId: FI_ID, includeVies: false, includePeppol: false },
      {
        cache,
        fetchImpl: makeJsonFetch(200, {
          companies: [
            {
              businessId: { value: FI_ID },
              names: [{ name: "FRESH_V2_OY", type: "1" }],
              status: "2"
            }
          ]
        })
      }
    );
    expect(res.ok).toBe(true);
    expect(res.payload.name).toBe("FRESH_V2_OY");
    expect(keysSet).toEqual([`prh:ytj:v2:${FI_ID}`]);
  });

  it("handles multi-candidate PRH responses by matching exact normalized businessId", async () => {
    const { cache } = makeTrackingCache();
    const res = await executeTool(
      "verify_nordic_company",
      { country: "FI", companyId: FI_ID, includeVies: false, includePeppol: false },
      {
        cache,
        fetchImpl: makeJsonFetch(200, {
          companies: [
            {
              businessId: { value: "1234567-1" },
              names: [{ name: "WRONG_CANDIDATE_OY", type: "1" }],
              status: "2"
            },
            {
              businessId: { value: FI_ID },
              names: [{ name: "EXACT_CANDIDATE_OY", type: "1" }],
              status: "2"
            }
          ]
        })
      }
    );
    expect(res.ok).toBe(true);
    expect(res.billable).toBe(true);
    expect(res.payload.companyId).toBe(FI_ID);
    expect(res.payload.name).toBe("EXACT_CANDIDATE_OY");
  });

  it("prefers current active name over ended old name", async () => {
    const res = await executeTool(
      "verify_nordic_company",
      { country: "FI", companyId: FI_ID, includeVies: false, includePeppol: false },
      {
        cache: new MemoryTtlCache(),
        fetchImpl: makeJsonFetch(200, {
          companies: [
            {
              businessId: { value: FI_ID },
              names: [
                { name: "VANHA_NIMI_OY", type: "1", endDate: "2020-01-01" },
                { name: "NYKYINEN_NIMI_OY", type: "1" }
              ],
              status: "2"
            }
          ]
        })
      }
    );
    expect(res.ok).toBe(true);
    expect(res.payload.name).toBe("NYKYINEN_NIMI_OY");
  });

  it("isolates distinct companies in a shared cache without cross-contamination", async () => {
    const { cache, keysSet } = makeTrackingCache();
    const sharedFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes(encodeURIComponent(FI_ID))) {
        return new Response(
          JSON.stringify({
            companies: [{ businessId: { value: FI_ID }, names: [{ name: "FIRST_SHARED_OY", type: "1" }], status: "2" }]
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          companies: [{ businessId: { value: FI_ID_2 }, names: [{ name: "SECOND_SHARED_OY", type: "1" }], status: "2" }]
        }),
        { status: 200 }
      );
    };

    const [r1, r2] = await Promise.all([
      executeTool("verify_nordic_company", { country: "FI", companyId: FI_ID, includeVies: false, includePeppol: false }, { cache, fetchImpl: sharedFetch }),
      executeTool("verify_nordic_company", { country: "FI", companyId: FI_ID_2, includeVies: false, includePeppol: false }, { cache, fetchImpl: sharedFetch })
    ]);

    expect(r1.ok && r2.ok).toBe(true);
    expect(r1.payload.companyId).toBe(FI_ID);
    expect(r1.payload.name).toBe("FIRST_SHARED_OY");
    expect(r2.payload.companyId).toBe(FI_ID_2);
    expect(r2.payload.name).toBe("SECOND_SHARED_OY");
    expect(keysSet.sort()).toEqual([`prh:ytj:v2:${FI_ID}`, `prh:ytj:v2:${FI_ID_2}`].sort());
  });

  it("does not cache or bill concurrent 503 failures and succeeds on retry", async () => {
    const { cache, keysSet } = makeTrackingCache();
    let return503 = true;
    const flakyFetch: typeof fetch = async () => {
      if (return503) {
        return new Response(JSON.stringify({ error: "maintenance" }), { status: 503 });
      }
      return new Response(
        JSON.stringify({
          companies: [{ businessId: { value: FI_ID }, names: [{ name: "RECOVERED_OY", type: "1" }], status: "2" }]
        }),
        { status: 200 }
      );
    };

    const [fail1, fail2] = await Promise.all([
      executeTool("verify_nordic_company", { country: "FI", companyId: FI_ID, includeVies: false, includePeppol: false }, { cache, fetchImpl: flakyFetch }),
      executeTool("verify_nordic_company", { country: "FI", companyId: FI_ID, includeVies: false, includePeppol: false }, { cache, fetchImpl: flakyFetch })
    ]);

    expect(fail1.ok).toBe(false);
    expect(fail2.ok).toBe(false);
    expect(fail1.billable).toBe(false);
    expect(fail2.billable).toBe(false);
    expect((fail1.payload.error as { code?: string }).code).toBe("UPSTREAM_UNAVAILABLE");
    expect((fail2.payload.error as { code?: string }).code).toBe("UPSTREAM_UNAVAILABLE");
    expect(keysSet).toEqual([]);

    return503 = false;
    const retryOk = await executeTool(
      "verify_nordic_company",
      { country: "FI", companyId: FI_ID, includeVies: false, includePeppol: false },
      { cache, fetchImpl: flakyFetch }
    );
    expect(retryOk.ok).toBe(true);
    expect(retryOk.billable).toBe(true);
    expect(retryOk.payload.name).toBe("RECOVERED_OY");
    expect(keysSet).toEqual([`prh:ytj:v2:${FI_ID}`]);
  });

  it("searchPrhYtjCompanies returns UNKNOWN instead of ACTIVE when status evidence is missing", async () => {
    const res = await searchPrhYtjCompanies(
      { name: "Test", limit: 5 },
      {
        cache: new MemoryTtlCache(),
        fetchImpl: makeJsonFetch(200, {
          totalResults: 2,
          companies: [
            { businessId: { value: FI_ID }, names: [{ name: "NO_STATUS_SEARCH_OY", type: "1" }] },
            { businessId: { value: FI_ID_2 }, names: [{ name: "ACTIVE_SEARCH_OY", type: "1" }], status: "2" }
          ]
        })
      }
    );

    expect(res.companies[0]?.status).toBe("UNKNOWN");
    expect(res.companies[1]?.status).toBe("ACTIVE");
  });
});
