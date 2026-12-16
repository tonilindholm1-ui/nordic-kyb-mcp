import { describe, expect, it } from "vitest";
import { DryRunApifyChargeClient } from "@jarvis-marketplace/mcp-kit";
import { checkEudrCnScope } from "../src/core/annex1-cn.js";
import {
  getEudrCountryRisk,
  HIGH_RISK_COUNTRIES,
  LOW_RISK_COUNTRIES,
  STANDARD_RISK_COUNTRIES
} from "../src/core/country-risk.js";
import { validateEudrGeoJson } from "../src/core/geojson-validator.js";
import { runEudrBatch } from "../src/entry-apify.js";
import { handleWorkerRequest } from "../src/entry-worker.js";
import { EUDR_TOOLS, executeEudrTool } from "../src/mcp/server.js";

describe("eudr-compliance-mcp", () => {
  it("classifies Annex I HS/CN codes including 'ex' rules and out-of-scope codes", () => {
    const palm = checkEudrCnScope("1511 10 90");
    expect(palm?.inScope).toBe(true);
    expect(palm?.matchedRule?.commodity).toBe("oil_palm");
    expect(palm?.requiresMaterialCheck).toBe(false);

    const tyres = checkEudrCnScope("401110");
    expect(tyres?.inScope).toBe(true);
    expect(tyres?.matchedRule?.commodity).toBe("rubber");
    expect(tyres?.requiresMaterialCheck).toBe(true);

    const steel = checkEudrCnScope("720810");
    expect(steel?.inScope).toBe(false);
  });

  it("applies Commission Implementing Regulation (EU) 2025/1093 risk tiers", () => {
    expect(HIGH_RISK_COUNTRIES.size).toBe(4);
    expect(STANDARD_RISK_COUNTRIES.size).toBe(50);
    expect(LOW_RISK_COUNTRIES.size).toBe(140);
    for (const c of HIGH_RISK_COUNTRIES) {
      expect(STANDARD_RISK_COUNTRIES.has(c)).toBe(false);
      expect(LOW_RISK_COUNTRIES.has(c)).toBe(false);
    }
    for (const c of STANDARD_RISK_COUNTRIES) {
      expect(LOW_RISK_COUNTRIES.has(c)).toBe(false);
    }

    const br = getEudrCountryRisk("BR");
    expect(br?.riskTier).toBe("STANDARD");
    expect(br?.simplifiedDueDiligenceEligible).toBe(false);

    const il = getEudrCountryRisk("IL");
    expect(il?.riskTier).toBe("STANDARD");
    expect(il?.simplifiedDueDiligenceEligible).toBe(false);

    const my = getEudrCountryRisk("MY");
    expect(my?.riskTier).toBe("STANDARD");
    expect(my?.authorityCheckRatePct).toBe(3);

    const gh = getEudrCountryRisk("GH");
    expect(gh?.riskTier).toBe("LOW");

    const fi = getEudrCountryRisk("FI");
    expect(fi?.riskTier).toBe("LOW");
    expect(fi?.simplifiedDueDiligenceEligible).toBe(true);

    const by = getEudrCountryRisk("BY");
    expect(by?.riskTier).toBe("HIGH");
    expect(by?.authorityCheckRatePct).toBe(9);

    expect(getEudrCountryRisk("ZZ")).toBeNull();
    expect(getEudrCountryRisk("HK")).toBeNull();
  });

  it("validates EU TRACES WGS84 GeoJSON: >4ha Point rejection, cattle exception, self-intersection, 6 decimals, and valid Polygon", () => {
    // Valid ~12 ha polygon in Malaysia (6 decimal places, closed ring, non-intersecting)
    const validPolygon = {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [101.686855, 3.139003],
            [101.690855, 3.139003],
            [101.690855, 3.142003],
            [101.686855, 3.142003],
            [101.686855, 3.139003]
          ]
        ]
      }
    };
    const okPoly = validateEudrGeoJson(validPolygon, { commodity: "oil_palm" });
    expect(okPoly.valid).toBe(true);
    expect(okPoly.tracesReady).toBe(true);
    expect(okPoly.totalAreaHectares).toBeGreaterThan(10);

    // > 4 ha Point must be rejected for oil_palm, but allowed for cattle
    const largePoint = {
      type: "Feature",
      properties: { Area: 6.5 },
      geometry: { type: "Point", coordinates: [101.686855, 3.139003] }
    };
    const badPoint = validateEudrGeoJson(largePoint, { commodity: "oil_palm" });
    expect(badPoint.valid).toBe(false);
    expect(badPoint.errors.some((e) => e.includes("4 ha"))).toBe(true);

    const cattlePoint = validateEudrGeoJson(largePoint, { commodity: "cattle" });
    expect(cattlePoint.valid).toBe(true);

    // Bowtie self-intersecting polygon must fail
    const bowtie = {
      type: "Polygon",
      coordinates: [
        [
          [101.686855, 3.139003],
          [101.690855, 3.142003],
          [101.690855, 3.139003],
          [101.686855, 3.142003],
          [101.686855, 3.139003]
        ]
      ]
    };
    const badBowtie = validateEudrGeoJson(bowtie);
    expect(badBowtie.valid).toBe(false);
    expect(badBowtie.errors.some((e) => e.includes("self-intersecting"))).toBe(true);

    // < 6 decimals must fail
    const lowPrecision = { type: "Point", coordinates: [101.686, 3.139] };
    const badDec = validateEudrGeoJson(lowPrecision);
    expect(badDec.valid).toBe(false);
    expect(badDec.errors.some((e) => e.includes("6 decimals"))).toBe(true);
  });

  it("enforces <150 token descriptions, x402 402 challenge, and Apify PPE no-charge on invalid input", async () => {
    for (const t of EUDR_TOOLS) {
      expect(t.description.trim().split(/\s+/).length).toBeLessThan(80);
    }

    const res402 = await handleWorkerRequest(
      new Request("https://eudr.test/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "eudr_preflight_assessment", arguments: { cnCode: "151110", countryCode: "MY" } }
        })
      }),
      {
        X402_ENABLED: "true",
        X402_NETWORK: "base",
        X402_RECIPIENT_ADDRESS: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d"
      }
    );
    expect(res402.status).toBe(402);

    const chargeClient = new DryRunApifyChargeClient();
    const badBatch = await runEudrBatch({ action: "check_cn", cnCode: "12" }, { chargeClient });
    expect(badBatch[0]?.ok).toBe(false);
    expect(badBatch[0]?.billingStatus).toBe("not_billed");
    expect(chargeClient.charges).toHaveLength(0);

    // Regression: (EU) 2025/2650 removed Chapter 49; (EU) 2025/1093 sets GH=LOW & rejects ZZ
    const ch49 = checkEudrCnScope("49019900");
    expect(ch49?.inScope).toBe(false);
    expect(getEudrCountryRisk("GH")?.riskTier).toBe("LOW");
    expect(getEudrCountryRisk("ZZ")).toBeNull();

    // Regression: Point without area for non-cattle must be NEEDS_DATA (never READY_FOR_TRACES)
    const pointNoArea = validateEudrGeoJson(
      { type: "Point", coordinates: [101.686855, 3.139003] },
      { commodity: "coffee" }
    );
    expect(pointNoArea.valid).toBe(false);
    expect(pointNoArea.tracesReady).toBe(false);
    expect(pointNoArea.technicalStatus).toBe("NEEDS_DATA");

    // Free web UI & rate-limited endpoint
    const uiRes = await handleWorkerRequest(new Request("https://eudr.test/", { method: "GET" }), {});
    expect(uiRes.status).toBe(200);
    expect(uiRes.headers.get("content-type")).toContain("text/html");

    const freeRes = await handleWorkerRequest(
      new Request("https://eudr.test/api/free-check", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.11" },
        body: JSON.stringify({ cnCode: "4901", countryCode: "GH" })
      }),
      {}
    );
    expect(freeRes.status).toBe(200);
    const freeJson = (await freeRes.json()) as {
      ok: boolean;
      cnScope: { inScope: boolean };
      countryRisk: { riskTier: string };
    };
    expect(freeJson.ok).toBe(true);
    expect(freeJson.cnScope.inScope).toBe(false);
    expect(freeJson.countryRisk.riskTier).toBe("LOW");

    // Validate n8n template structure
    const fs = await import("node:fs");
    const path = await import("node:path");
    const tplPath = path.resolve(import.meta.dirname, "../../../templates/n8n/eudr-preflight-check.json");
    const tpl = JSON.parse(fs.readFileSync(tplPath, "utf8")) as {
      nodes: Array<{ type?: string; parameters?: { jsonBody?: string } }>;
    };
    expect(tpl.nodes.some((n) => n.parameters?.jsonBody?.includes("$json.geojson"))).toBe(true);
    expect(tpl.nodes.some((n) => n.type === "n8n-nodes-base.stickyNote")).toBe(true);

    const llms = await handleWorkerRequest(new Request("https://eudr.test/llms.txt"), {});
    expect(llms.status).toBe(200);
    const rest402 = await handleWorkerRequest(
      new Request("https://eudr.test/tools/eudr_preflight_assessment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cnCode: "151110", countryCode: "MY" })
      }),
      {
        X402_ENABLED: "true",
        X402_NETWORK: "base",
        X402_RECIPIENT_ADDRESS: "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d"
      }
    );
    expect(rest402.status).toBe(402);
    const pr = JSON.parse(atob(rest402.headers.get("payment-required") ?? "")) as {
      x402Version: number;
      extensions: { bazaar?: unknown };
    };
    expect(pr.x402Version).toBe(2);
    expect(pr.extensions?.bazaar).toBeTruthy();
  });

  it("handles (EU) 2026/2102 CN removals/deferred additions and SME EUTR timber deadlines", async () => {
    for (const code of ["4101", "4104", "4107"]) {
      const res = checkEudrCnScope(code);
      expect(res?.inScope).toBe(false);
      expect(res?.scopeStatus).toBe("repealed");
      expect(res?.effectiveFrom).toBe("2026-09-18");
    }

    const solubleCoffee = checkEudrCnScope("210111");
    expect(solubleCoffee?.inScope).toBe(true);
    expect(solubleCoffee?.scopeStatus).toBe("in_scope_deferred_2027_12_30");
    expect(solubleCoffee?.effectiveFrom).toBe("2027-12-30");

    const bovineTongues = checkEudrCnScope("020621");
    expect(bovineTongues?.inScope).toBe(true);
    expect(bovineTongues?.scopeStatus).toBe("in_scope_deferred_2027_12_30");
    expect(bovineTongues?.effectiveFrom).toBe("2027-12-30");

    const smeWoodCovered = await executeEudrTool("eudr_preflight_assessment", {
      cnCode: "4407",
      countryCode: "FI",
      enterpriseSize: "MICRO_OR_SMALL",
      previouslyCoveredByEutr: true
    });
    expect(smeWoodCovered.ok).toBe(true);
    expect(smeWoodCovered.payload.applicableFrom).toBe("2026-12-30");

    const smeWoodNotCovered = await executeEudrTool("eudr_preflight_assessment", {
      cnCode: "4407",
      countryCode: "FI",
      enterpriseSize: "MICRO_OR_SMALL",
      previouslyCoveredByEutr: false
    });
    expect(smeWoodNotCovered.ok).toBe(true);
    expect(smeWoodNotCovered.payload.applicableFrom).toBe("2027-06-30");

    const smeWoodOmitted = await executeEudrTool("eudr_preflight_assessment", {
      cnCode: "4407",
      countryCode: "FI",
      enterpriseSize: "MICRO_OR_SMALL"
    });
    expect(smeWoodOmitted.ok).toBe(true);
    expect(smeWoodOmitted.payload.applicableFrom).toBeNull();
    expect(smeWoodOmitted.payload.missingData).toContain("eutr_prior_coverage_confirmation");
    expect(typeof smeWoodOmitted.payload.applicableFromNote).toBe("string");
  });

  it("flags missing/null geometry in FeatureCollection instead of silently dropping it", () => {
    const fcWithNullGeom = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [101.686855, 3.139003],
                [101.690855, 3.139003],
                [101.690855, 3.142003],
                [101.686855, 3.142003],
                [101.686855, 3.139003]
              ]
            ]
          }
        },
        {
          type: "Feature",
          geometry: null
        }
      ]
    };
    const res = validateEudrGeoJson(fcWithNullGeom, { commodity: "oil_palm" });
    expect(res.valid).toBe(false);
    expect(res.technicalStatus).toBe("INVALID");
    expect(res.featureCount).toBe(2);
    expect(res.issues.some((i) => i.featureIndex === 1 && i.code === "MISSING_GEOMETRY")).toBe(true);
  });

  it("returns empty 204 response with CORS headers on OPTIONS preflight", async () => {
    const res = await handleWorkerRequest(new Request("https://eudr.test/mcp", { method: "OPTIONS" }), {});
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});
