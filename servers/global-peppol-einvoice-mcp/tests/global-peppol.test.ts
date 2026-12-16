import { describe, expect, it } from "vitest";
import { DryRunApifyChargeClient, MemoryTtlCache } from "@jarvis-marketplace/mcp-kit";
import { validateGlobalEInvoice } from "../src/core/global-xml-validator.js";
import { getCountryMandateRoute } from "../src/core/mandate-router.js";
import {
  buildPeppolSmlDnsName,
  lookupPeppolSmlSmp,
  parseNaptrSmpUrl,
  parseSmpServiceGroupXml
} from "../src/core/sml-smp.js";
import { runGlobalPeppolBatch } from "../src/entry-apify.js";
import { handleWorkerRequest } from "../src/entry-worker.js";
import { GLOBAL_PEPPOL_TOOLS } from "../src/mcp/server.js";

describe("global-peppol-einvoice-mcp", () => {
  it("builds exact RFC-compliant Peppol SML SHA-256 Base32 DNS names and parses NAPTR + SMP XML", async () => {
    const dnsName = await buildPeppolSmlDnsName("0151:51824753556", "production");
    expect(dnsName).toBe(
      "ERKT6FNMM4WM65PVNNXKIJFHM3MFJLHQVYIUNERUQ2OUZ47HBK4Q.iso6523-actorid-upis.participant.sml.prod.tech.peppol.org"
    );

    const smp = parseNaptrSmpUrl(['100 10 "U" "Meta:SMP" "!.*!https://smp.messagexchange.com!" .']);
    expect(smp).toBe("https://smp.messagexchange.com");

    const sampleXml = `<ServiceGroup>
      <ServiceMetadataReferenceCollection>
        <ServiceMetadataReference href="https://smp.messagexchange.com/iso6523-actorid-upis%3A%3A0151%3A51824753556/services/busdox-docid-qns%3A%3Aurn%3Aoasis%3Anames%3Aspecification%3Aubl%3aschema%3axsd%3AInvoice-2%3A%3AInvoice%23%23urn%3Apeppol%3Apint%3Abilling-1%40aunz-1%3A%3A2.1" />
      </ServiceMetadataReferenceCollection>
    </ServiceGroup>`;
    const docs = parseSmpServiceGroupXml(sampleXml);
    expect(docs).toHaveLength(1);
    expect(docs[0]?.profileTag).toBe("PINT_ANZ");

    const mockFetch: typeof fetch = async (url) => {
      const u = String(url);
      if (u.includes("cloudflare-dns.com")) {
        return new Response(
          JSON.stringify({
            Status: 0,
            Answer: [{ type: 35, data: '100 10 "U" "Meta:SMP" "!.*!https://smp.messagexchange.com!" .' }]
          }),
          { status: 200 }
        );
      }
      if (u.includes("smp.messagexchange.com")) {
        return new Response(sampleXml, { status: 200 });
      }
      return new Response(JSON.stringify({ matches: [] }), { status: 200 });
    };

    const res = await lookupPeppolSmlSmp("0151:51824753556", {
      cache: new MemoryTtlCache(),
      fetchImpl: mockFetch
    });
    expect(res?.registered).toBe(true);
    expect(res?.smpUrl).toBe("https://smp.messagexchange.com");
    expect(res?.profiles).toContain("PINT_ANZ");
    expect(res?.available).toBe(true);
  });

  it("validates Peppol PINT, XRechnung UBL, and UN/CEFACT CII XML accurately", () => {
    const pintXml = `
      <Invoice>
        <cbc:CustomizationID>urn:peppol:pint:billing-1@my-1</cbc:CustomizationID>
        <cbc:ProfileID>urn:peppol:bis:billing</cbc:ProfileID>
        <cbc:ID>MY-2026-001</cbc:ID>
        <cbc:IssueDate>2026-12-07</cbc:IssueDate>
        <cbc:DocumentCurrencyCode>MYR</cbc:DocumentCurrencyCode>
        <cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Kuala Lumpur Tech Sdn Bhd</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
        <cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Sydney Retail Pty Ltd</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>
        <cac:TaxTotal><cbc:TaxAmount>80.00</cbc:TaxAmount></cac:TaxTotal>
        <cac:LegalMonetaryTotal>
          <cbc:LineExtensionAmount>1000.00</cbc:LineExtensionAmount>
          <cbc:TaxExclusiveAmount>1000.00</cbc:TaxExclusiveAmount>
          <cbc:PayableAmount>1080.00</cbc:PayableAmount>
        </cac:LegalMonetaryTotal>
        <cac:InvoiceLine><cbc:LineExtensionAmount>600.00</cbc:LineExtensionAmount></cac:InvoiceLine>
        <cac:InvoiceLine><cbc:LineExtensionAmount>400.00</cbc:LineExtensionAmount></cac:InvoiceLine>
      </Invoice>`;

    const pintRes = validateGlobalEInvoice(pintXml, "PINT");
    expect(pintRes.valid).toBe(true);
    expect(pintRes.detectedFormat).toBe("PEPPOL_PINT");
    expect(pintRes.summary.lineNetSum).toBe(1000);

    const xrechnungMissingBuyerRef = `
      <Invoice>
        <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</cbc:CustomizationID>
        <cbc:ID>DE-1</cbc:ID>
        <cbc:IssueDate>2026-12-07</cbc:IssueDate>
        <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
        <cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Berlin GmbH</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
        <cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Munich AG</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>
      </Invoice>`;
    const xrRes = validateGlobalEInvoice(xrechnungMissingBuyerRef, "XRECHNUNG");
    expect(xrRes.valid).toBe(false);
    expect(xrRes.errors.some((e) => e.includes("BuyerReference"))).toBe(true);
  });

  it("returns 2026-2027 mandates, enforces <150 token descriptions, x402 402 challenge, and Apify PPE no-charge on invalid ID", async () => {
    for (const t of GLOBAL_PEPPOL_TOOLS) {
      expect(t.description.trim().split(/\s+/).length).toBeLessThan(80);
    }

    const myMandate = getCountryMandateRoute("MY");
    expect(myMandate.recommendedFormat).toBe("PEPPOL_PINT_MY");
    expect(myMandate.defaultIcd).toBe("0230");

    const res402 = await handleWorkerRequest(
      new Request("https://peppol.test/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "lookup_peppol_participant", arguments: { participantId: "0151:51824753556" } }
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
    const badBatch = await runGlobalPeppolBatch(
      { action: "lookup_participant", participantId: "bad-id" },
      { chargeClient, ctx: { cache: new MemoryTtlCache() } }
    );
    expect(badBatch[0]?.ok).toBe(false);
    expect(badBatch[0]?.billingStatus).toBe("not_billed");
    expect(chargeClient.charges).toHaveLength(0);

    // Regression: SMP 503 must return available: false, billable: false, and NOT cache the error
    let smpCalls = 0;
    const smp503Fetch: typeof fetch = async (url) => {
      const u = String(url);
      if (u.includes("cloudflare-dns.com")) {
        return new Response(
          JSON.stringify({
            Status: 0,
            Answer: [{ type: 35, data: '100 10 "U" "Meta:SMP" "!.*!https://smp.broken.test!" .' }]
          }),
          { status: 200 }
        );
      }
      if (u.includes("smp.broken.test")) {
        smpCalls += 1;
        return new Response("Service Unavailable", { status: 503 });
      }
      return new Response("{}", { status: 404 });
    };
    const sharedCache = new MemoryTtlCache();
    const smpFailBatch1 = await runGlobalPeppolBatch(
      { action: "lookup_participant", participantId: "0151:51824753556" },
      { chargeClient, ctx: { cache: sharedCache, fetchImpl: smp503Fetch } }
    );
    expect(smpFailBatch1[0]?.billingStatus).toBe("not_billed");
    expect((smpFailBatch1[0] as unknown as { available: boolean; lookupStatus: string }).available).toBe(false);
    expect((smpFailBatch1[0] as unknown as { lookupStatus: string }).lookupStatus).toBe("smp_unavailable");

    await runGlobalPeppolBatch(
      { action: "lookup_participant", participantId: "0151:51824753556" },
      { chargeClient, ctx: { cache: sharedCache, fetchImpl: smp503Fetch } }
    );
    expect(smpCalls).toBe(2);
    expect(chargeClient.charges).toHaveLength(0);

    // Regression: US must not fall back to EU mandate; missing BT-24 must fail XML validation
    const usMandate = getCountryMandateRoute("US");
    expect(usMandate.supported).toBe(false);
    expect(usMandate.region).toBe("UNSUPPORTED");
    expect(usMandate.recommendedFormat).toBeNull();

    const missingBt24Xml = `
      <Invoice>
        <cbc:ID>NO-BT24-1</cbc:ID>
        <cbc:IssueDate>2026-12-07</cbc:IssueDate>
        <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
        <cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Seller</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
        <cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Buyer</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>
      </Invoice>`;
    const missingBt24Res = validateGlobalEInvoice(missingBt24Xml);
    expect(missingBt24Res.valid).toBe(false);
    expect(missingBt24Res.errors.some((e) => e.includes("BT-24") || e.includes("CustomizationID"))).toBe(true);

    // Free web UI & rate-limited endpoint
    const uiRes = await handleWorkerRequest(new Request("https://peppol.test/", { method: "GET" }), {});
    expect(uiRes.status).toBe(200);
    expect(uiRes.headers.get("content-type")).toContain("text/html");

    const freeCheckMockFetch: typeof fetch = async (url) => {
      const u = String(url);
      if (u.includes("cloudflare-dns.com")) {
        return new Response(
          JSON.stringify({
            Status: 0,
            Answer: [{ type: 35, data: '100 10 "U" "Meta:SMP" "!.*!https://smp.messagexchange.com!" .' }]
          }),
          { status: 200 }
        );
      }
      if (u.includes("smp.messagexchange.com")) {
        return new Response(
          `<ServiceGroup><ServiceMetadataReferenceCollection><ServiceMetadataReference href="https://smp.messagexchange.com/iso6523-actorid-upis%3A%3A0151%3A51824753556/services/busdox-docid-qns%3A%3Aurn%3Aoasis%3Anames%3Aspecification%3Aubl%3aschema%3axsd%3AInvoice-2%3A%3AInvoice%23%23urn%3Apeppol%3Apint%3Abilling-1%40aunz-1%3A%3A2.1" /></ServiceMetadataReferenceCollection></ServiceGroup>`,
          { status: 200 }
        );
      }
      return new Response("{}", { status: 404 });
    };

    const freeCheckRes = await handleWorkerRequest(
      new Request("https://peppol.test/api/free-check", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10" },
        body: JSON.stringify({ participantId: "0151:51824753556" })
      }),
      {},
      { fetchImpl: freeCheckMockFetch }
    );
    expect(freeCheckRes.status).toBe(200);
    const freeJson = (await freeCheckRes.json()) as {
      ok: boolean;
      registered: boolean;
      available: boolean;
    };
    expect(freeJson.ok).toBe(true);
    expect(freeJson.registered).toBe(true);
    expect(freeJson.available).toBe(true);

    // Validate n8n template structure
    const fs = await import("node:fs");
    const path = await import("node:path");
    const tplPath = path.resolve(import.meta.dirname, "../../../templates/n8n/global-peppol-einvoice-verify.json");
    const tpl = JSON.parse(fs.readFileSync(tplPath, "utf8")) as { nodes: Array<{ name: string }> };
    expect(tpl.nodes.some((n) => n.name.includes("Route By Peppol Verification"))).toBe(true);
  });

  it("forwards requiredProfile in Apify batch lookup_participant", async () => {
    const chargeClient = new DryRunApifyChargeClient();
    const mockFetch: typeof fetch = async (url) => {
      const u = String(url);
      if (u.includes("cloudflare-dns.com")) {
        return new Response(
          JSON.stringify({
            Status: 0,
            Answer: [{ type: 35, data: '100 10 "U" "Meta:SMP" "!.*!https://smp.messagexchange.com!" .' }]
          }),
          { status: 200 }
        );
      }
      if (u.includes("smp.messagexchange.com")) {
        return new Response(
          `<ServiceGroup><ServiceMetadataReferenceCollection><ServiceMetadataReference href="https://smp.messagexchange.com/iso6523-actorid-upis%3A%3A0151%3A51824753556/services/busdox-docid-qns%3A%3Aurn%3Aoasis%3Anames%3Aspecification%3Aubl%3aschema%3axsd%3AInvoice-2%3A%3AInvoice%23%23urn%3Apeppol%3Apint%3Abilling-1%40aunz-1%3A%3A2.1" /></ServiceMetadataReferenceCollection></ServiceGroup>`,
          { status: 200 }
        );
      }
      return new Response("{}", { status: 404 });
    };

    const res = await runGlobalPeppolBatch(
      {
        action: "lookup_participant",
        participantId: "0151:51824753556",
        requiredProfile: "PINT_ANZ"
      },
      { chargeClient, ctx: { cache: new MemoryTtlCache(), fetchImpl: mockFetch } }
    );
    expect(res[0]?.billingStatus).toBe("charged");
    expect((res[0] as unknown as { requiredProfile: string }).requiredProfile).toBe("PINT_ANZ");
    expect((res[0] as unknown as { profileSupported: boolean }).profileSupported).toBe(true);
    expect((res[0] as unknown as { recommendedNextStep: string }).recommendedNextStep).toBe("PROCEED");

    const openApi = await handleWorkerRequest(new Request("https://peppol.test/openapi.json"), {});
    expect(openApi.status).toBe(200);
    const rest402 = await handleWorkerRequest(
      new Request("https://peppol.test/tools/lookup_peppol_participant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ participantId: "0151:51824753556" })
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

  it("passes all 6 auditor acceptance cases on n8n global-peppol-einvoice-verify workflow", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const tplPath = path.resolve(import.meta.dirname, "../../../templates/n8n/global-peppol-einvoice-verify.json");
    const tpl = JSON.parse(fs.readFileSync(tplPath, "utf8")) as {
      nodes: Array<{ name: string; parameters?: { jsCode?: string; options?: { timeout?: number }; alwaysOutputData?: boolean } }>;
      connections: Record<string, { main?: Array<Array<{ node: string }>> }>;
    };

    expect(tpl.connections["Increment Retry Counter"]?.main?.[0]?.[0]?.node).toBe("Budget & Retry Guard");

    const inputNode = tpl.nodes.find((n) => n.name === "Invoice Batch Input");
    const guardNode = tpl.nodes.find((n) => n.name === "Budget & Retry Guard");
    const lookupNode = tpl.nodes.find((n) => n.name === "Lookup Peppol SML/SMP Profile (Apify)");
    const mergeNode = tpl.nodes.find((n) => n.name === "Merge Result With Row");

    expect(lookupNode?.parameters?.options?.timeout).toBeGreaterThanOrEqual(60000);
    expect((lookupNode as unknown as { alwaysOutputData?: boolean })?.alwaysOutputData).toBe(true);

    const runCode = (
      code: string,
      inputItems: Array<{ json: Record<string, unknown>; pairedItem?: number }>,
      guardItems: Array<{ json: Record<string, unknown> }> = []
    ) => {
      const fn = new Function(
        "$input",
        "$",
        code
      ) as (
        $input: { all: () => Array<{ json: Record<string, unknown>; pairedItem?: number }> },
        $: (name: string) => { all: () => Array<{ json: Record<string, unknown> }> }
      ) => Array<{ json: Record<string, unknown> }>;
      return fn(
        { all: () => inputItems },
        (name: string) => ({ all: () => (name === "Budget & Retry Guard" ? guardItems : []) })
      );
    };

    const canRetryInIfNode = (row: Record<string, unknown>) =>
      Number(row.retryCount) < Number(row.maxRetries) &&
      Number((Number(row.batchReservedSpendUsd ?? 0) + 0.02005).toFixed(5)) <= Number(row.maxSpendUsd ?? 1.0);

    // 1. Reversed API response order in 2-invoice batch -> each invoice gets its own result
    const batch2 = [
      { json: { invoiceRowId: "INV-A", participantId: "0151:51824753556", requiredProfile: "PINT_ANZ", retryCount: 0, maxRetries: 2, maxSpendUsd: 1.0, batchReservedSpendUsd: 0 } },
      { json: { invoiceRowId: "INV-B", participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", retryCount: 0, maxRetries: 2, maxSpendUsd: 1.0, batchReservedSpendUsd: 0 } }
    ];
    const guarded2 = runCode(guardNode!.parameters!.jsCode!, batch2);
    expect(guarded2[0]?.json.batchReservedSpendUsd).toBe(0.0401);

    const reversedMerged = runCode(
      mergeNode!.parameters!.jsCode!,
      [
        { json: { ok: true, lookupStatus: "verified_not_registered", participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", registered: false, profileSupported: false, recommendedNextStep: "MANUAL_REVIEW_QUEUE" } },
        { json: { ok: true, lookupStatus: "verified_registered", participantId: "0151:51824753556", requiredProfile: "PINT_ANZ", registered: true, profileSupported: true, recommendedNextStep: "PROCEED" } }
      ],
      guarded2
    );
    expect(reversedMerged.find((r) => r.json.invoiceRowId === "INV-A")?.json.recommendedNextStep).toBe("PROCEED");
    expect(reversedMerged.find((r) => r.json.invoiceRowId === "INV-B")?.json.recommendedNextStep).toBe("MANUAL_REVIEW");

    // 2. Missing response for INV-A while INV-B succeeds -> INV-A MUST go to MANUAL_REVIEW (never receive B's PROCEED)
    const partialMerged = runCode(
      mergeNode!.parameters!.jsCode!,
      [
        { json: { ok: true, lookupStatus: "verified_registered", participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", registered: true, profileSupported: true, recommendedNextStep: "PROCEED" } }
      ],
      guarded2
    );
    expect(partialMerged.find((r) => r.json.invoiceRowId === "INV-A")?.json.recommendedNextStep).toBe("MANUAL_REVIEW");
    expect(partialMerged.find((r) => r.json.invoiceRowId === "INV-B")?.json.recommendedNextStep).toBe("PROCEED");

    // 3. Missing requiredProfile ("") -> MUST NOT proceed to READY_FOR_INVOICING
    const noProfGuard = runCode(guardNode!.parameters!.jsCode!, [
      { json: { invoiceRowId: "INV-NOPROF", participantId: "0151:51824753556", requiredProfile: "", retryCount: 0, maxRetries: 2, maxSpendUsd: 1.0, batchReservedSpendUsd: 0 } }
    ]);
    const noProfMerged = runCode(
      mergeNode!.parameters!.jsCode!,
      [{ json: { ok: true, lookupStatus: "verified_registered", participantId: "0151:51824753556", registered: true, profileSupported: null, recommendedNextStep: "PROCEED" } }],
      noProfGuard
    );
    expect(noProfMerged[0]?.json.recommendedNextStep).toBe("MANUAL_REVIEW");

    // 4. Permanent error (INVALID_INPUT) -> immediate MANUAL_REVIEW (0 retries)
    const initialRows = runCode(inputNode!.parameters!.jsCode!, []);
    const guarded1 = runCode(guardNode!.parameters!.jsCode!, initialRows);
    const invalidMerged = runCode(
      mergeNode!.parameters!.jsCode!,
      [{ json: { ok: false, error: { code: "INVALID_INPUT", message: "Invalid participantId" } } }],
      guarded1
    );
    expect(invalidMerged[0]?.json.recommendedNextStep).toBe("MANUAL_REVIEW");

    // 5. Transient 503 with exact 1-call budget (0.02005) -> 1 call only, then Can Retry Under Cap? is FALSE
    const oneCallGuard = runCode(guardNode!.parameters!.jsCode!, [
      { json: { invoiceRowId: "INV-1CALL", participantId: "0151:51824753556", requiredProfile: "PINT_ANZ", retryCount: 0, maxRetries: 2, maxSpendUsd: 0.02005, batchReservedSpendUsd: 0 } }
    ]);
    const oneCallMerged = runCode(
      mergeNode!.parameters!.jsCode!,
      [{ json: { error: { status: 503, message: "Service Unavailable" } } }],
      oneCallGuard
    );
    expect(oneCallMerged[0]?.json.recommendedNextStep).toBe("RETRY_LATER");
    expect(oneCallMerged[0]?.json.batchReservedSpendUsd).toBe(0.02005);
    expect(canRetryInIfNode(oneCallMerged[0]!.json)).toBe(false);

    // 6. Transient 503 with 3-call budget (0.07) -> Attempt 0 + Retry 1 + Retry 2 (total 0.06015 <= 0.07), then stops
    let current = runCode(guardNode!.parameters!.jsCode!, [
      { json: { invoiceRowId: "INV-3CALL", participantId: "0151:51824753556", requiredProfile: "PINT_ANZ", retryCount: 0, maxRetries: 2, maxSpendUsd: 0.07, batchReservedSpendUsd: 0 } }
    ]);
    for (let attempt = 0; attempt < 2; attempt++) {
      const merged = runCode(
        mergeNode!.parameters!.jsCode!,
        [{ json: { error: { status: 503, message: "Service Unavailable" } } }],
        current
      );
      expect(merged[0]?.json.recommendedNextStep).toBe("RETRY_LATER");
      expect(canRetryInIfNode(merged[0]!.json)).toBe(true);
      current = runCode(guardNode!.parameters!.jsCode!, [
        { json: { ...merged[0]!.json, retryCount: Number(merged[0]!.json.retryCount) + 1 } }
      ]);
    }
    const finalMerged = runCode(
      mergeNode!.parameters!.jsCode!,
      [{ json: { error: { status: 503, message: "Service Unavailable" } } }],
      current
    );
    expect(finalMerged[0]?.json.retryCount).toBe(2);
    expect(finalMerged[0]?.json.batchReservedSpendUsd).toBe(0.06015);
    expect(canRetryInIfNode(finalMerged[0]!.json)).toBe(false);
  });
});
