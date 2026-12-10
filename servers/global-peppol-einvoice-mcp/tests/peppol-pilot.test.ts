import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { InMemoryTelemetry, MemoryTtlCache } from "@jarvis-marketplace/mcp-kit";
import { handleWorkerRequest as handlePeppolRequest } from "../src/entry-worker.js";
import { validateGlobalEInvoice } from "../src/core/global-xml-validator.js";
import {
  evaluatePeppolSendDecision,
  lookupPeppolSmlSmp,
  RECOGNIZED_INVOICE_PROFILES
} from "../src/core/sml-smp.js";
import { handleWorkerRequest as handleKybRequest } from "../../nordic-kyb-mcp/src/entry-worker.js";
import { runTwoStepBuyerFlow } from "../../../examples/x402-peppol-two-step-buyer.mjs";

const RECIPIENT = "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d";
const PEPPOL_ENV = {
  X402_ENABLED: "true",
  X402_NETWORK: "base" as const,
  X402_RECIPIENT_ADDRESS: RECIPIENT
};
const KYB_ENV = {
  X402_ENABLED: "true",
  X402_NETWORK: "base" as const,
  X402_RECIPIENT_ADDRESS: RECIPIENT
};

function makeKvShim() {
  const store = new Map<string, string>();
  return {
    async get(key: string, type?: "json") {
      const raw = store.get(key);
      if (raw === undefined) return null;
      return type === "json" ? JSON.parse(raw) : raw;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    }
  };
}

function makeMockFetch(): typeof fetch {
  return (async (url: string | URL) => {
    const u = String(url);
    if (u.includes("cloudflare-dns.com")) {
      return new Response(
        JSON.stringify({
          Status: 0,
          Answer: [{ type: 35, data: '100 10 "U" "Meta:SMP" "!.*!https://smp.example.no!" .' }]
        }),
        { status: 200 }
      );
    }
    if (u.includes("smp.example.no")) {
      return new Response(
        `<ServiceGroup><ServiceMetadataReferenceCollection><ServiceMetadataReference href="https://smp.example.no/iso6523-actorid-upis%3A%3A0192%3A923609016/services/busdox-docid-qns%3A%3Aurn%3Aoasis%3Anames%3Aspecification%3Aubl%3aschema%3axsd%3AInvoice-2%3A%3AInvoice%23%23urn%3Acen.eu%3Aen16931%3A2017%23compliant%23urn%3Afdc%3Apeppol.eu%3A2017%3Apoacc%3Abilling%3A3.0%3A%3A2.1" /></ServiceMetadataReferenceCollection></ServiceGroup>`,
        { status: 200 }
      );
    }
    if (u.includes("directory.peppol.eu")) {
      return new Response(
        JSON.stringify({ matches: [{ entities: [{ name: [{ name: "Equinor ASA" }], countryCode: "NO" }] }] }),
        { status: 200 }
      );
    }
    if (u.includes("data.brreg.no")) {
      return new Response(
        JSON.stringify({
          organisasjonsnummer: "923609016",
          navn: "EQUINOR ASA",
          organisasjonsform: { kode: "ASA", beskrivelse: "Allmennaksjeselskap" },
          stiftelsesdato: "1972-09-18",
          naeringskode1: { kode: "06.100", beskrivelse: "Utvinning av råolje" },
          forretningsadresse: { adresse: ["Forusbeen 50"], postnummer: "4035", poststed: "STAVANGER" },
          registrertIMvaregisteret: true,
          registrertIForetaksregisteret: true,
          konkurs: false,
          underAvvikling: false,
          underTvangsavviklingEllerTvangsopplosning: false
        }),
        { status: 200 }
      );
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
}

describe("Peppol 14-day pilot: 2-step x402, demand capture & XML profile fixes", () => {
  it("supports legacy x402 client without goal (backwards-compatible) and executes full 2-step 0192 -> NO KYB flow", async () => {
    const fetchImpl = makeMockFetch();
    const peppolKv = makeKvShim();
    const peppolTel = new InMemoryTelemetry();
    const kybTel = new InMemoryTelemetry();
    let settleCounter = 0;

    const routedFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const req = new Request(url, init);
      const deps = {
        fetchImpl,
        verifier: async () => ({ valid: true }),
        settler: async () => ({ settled: true, txHash: `0xtx_${++settleCounter}` })
      };
      if (url.includes("global-peppol-einvoice-mcp") || url.includes("peppol.heimostudio.com")) {
        return handlePeppolRequest(req, { ...PEPPOL_ENV, CACHE_KV: peppolKv }, { ...deps, telemetry: peppolTel });
      }
      return handleKybRequest(req, KYB_ENV, { ...deps, telemetry: kybTel });
    };

    // 1. Legacy client without goal -> no next_action, valid order_id
    const legacy = await runTwoStepBuyerFlow({
      participantId: "0192:923609016",
      requiredProfile: "BIS_BILLING_3_0",
      goal: undefined as unknown as string,
      maxTotalUsd: 0.05,
      fetchImpl: routedFetch,
      signPayment: async () => Buffer.from(JSON.stringify({ sig: "legacy" })).toString("base64")
    });
    expect(legacy.step1.status).toBe(200);
    expect(legacy.step1.paidUsd).toBe(0.02);
    expect(legacy.step1.payload.order_id).toMatch(/^ord_/);
    expect(legacy.step1.payload.next_action).toBeUndefined();
    expect(legacy.step2).toBeNull();
    expect(legacy.totalPaidUsd).toBe(0.02);

    // 2. Full 2-step flow: Step 1 ($0.02) -> next_action -> Step 2 ($0.08) with two distinct settlements
    const twoStep = await runTwoStepBuyerFlow({
      participantId: "0192:923609016",
      requiredProfile: "BIS_BILLING_3_0",
      goal: "onboard_supplier",
      maxTotalUsd: 0.12,
      fetchImpl: routedFetch,
      signPayment: async ({ url }) => Buffer.from(JSON.stringify({ sigFor: url, nonce: Math.random() })).toString("base64")
    });
    expect(twoStep.step1.status).toBe(200);
    expect(twoStep.step1.paidUsd).toBe(0.02);
    expect(twoStep.step1.txHash).toBe("0xtx_2");
    expect(twoStep.step1.payload.next_action).toBeTruthy();
    expect(twoStep.step2?.status).toBe(200);
    expect(twoStep.step2?.paidUsd).toBe(0.08);
    expect(twoStep.step2?.txHash).toBe("0xtx_3");
    expect((twoStep.step2?.payload as { companyId?: string })?.companyId).toBe("923609016");
    expect(twoStep.totalPaidUsd).toBe(0.1);
    expect(peppolTel.events.some((e) => e.eventType === "offer_sent")).toBe(true);
    expect(kybTel.events.some((e) => e.eventType === "payment_settled" && e.parentOrderId)).toBe(true);
  });

  it("enforces remaining budget cap ($0.05), handles non-0192 without NO offer, and blocks tampered Step 2 prices/hosts", async () => {
    const fetchImpl = makeMockFetch();
    let settleCounter = 0;
    const routedFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const req = new Request(url, init);
      const deps = {
        fetchImpl,
        verifier: async () => ({ valid: true }),
        settler: async () => ({ settled: true, txHash: `0xtx_${++settleCounter}` })
      };
      if (url.includes("global-peppol-einvoice-mcp") || url.includes("peppol.heimostudio.com")) {
        return handlePeppolRequest(req, PEPPOL_ENV, deps);
      }
      return handleKybRequest(req, KYB_ENV, deps);
    };

    // Insufficient budget: $0.05 total -> $0.02 Step 1 succeeds, $0.08 Step 2 skipped cleanly
    const lowBudget = await runTwoStepBuyerFlow({
      participantId: "0192:923609016",
      requiredProfile: "BIS_BILLING_3_0",
      goal: "onboard_supplier",
      maxTotalUsd: 0.05,
      fetchImpl: routedFetch,
      signPayment: async () => "sig"
    });
    expect(lowBudget.step1.status).toBe(200);
    expect(lowBudget.step1.payload.next_action).toBeUndefined();
    expect(lowBudget.step1.payload.next_action_skipped?.reason).toBe("INSUFFICIENT_REMAINING_BUDGET");
    expect(lowBudget.totalPaidUsd).toBe(0.02);

    // Non-Norwegian ID (0151) with onboard_supplier -> demand_capture pointer, no NO KYB offer
    const nonNo = await runTwoStepBuyerFlow({
      participantId: "0151:51824753556",
      requiredProfile: "BIS_BILLING_3_0",
      goal: "onboard_supplier",
      maxTotalUsd: 0.2,
      fetchImpl: routedFetch,
      signPayment: async () => "sig"
    });
    expect(nonNo.step1.payload.next_action).toBeUndefined();
    expect(nonNo.step1.payload.demand_capture?.free_tool).toBe("request_custom_tool");

    // Viewing next_action alone triggers 0 second payments (settleCounter stayed at 2 for 2 Step-1 calls)
    expect(settleCounter).toBe(2);

    // Tampered Step 2 merchant host -> buyer client throws before any Step 2 call
    await expect(
      runTwoStepBuyerFlow({
        participantId: "0192:923609016",
        requiredProfile: "BIS_BILLING_3_0",
        goal: "onboard_supplier",
        maxTotalUsd: 0.2,
        allowedHosts: ["only-trusted.example"],
        fetchImpl: routedFetch,
        signPayment: async () => "sig"
      })
    ).rejects.toThrow(/untrusted next_action host/i);

    // Live 402 price jump on Step 2 -> buyer client refuses payment before signing Step 2
    const priceJumpFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("verify_nordic_company")) {
        const res = await routedFetch(input, init);
        if (res.status === 402) {
          const pr = JSON.parse(Buffer.from(res.headers.get("payment-required")!, "base64").toString("utf8"));
          pr.accepts[0].amount = "500000"; // jumped from $0.08 to $0.50
          const h = new Headers(res.headers);
          h.set("payment-required", Buffer.from(JSON.stringify(pr)).toString("base64"));
          return new Response(res.body, { status: 402, headers: h });
        }
      }
      return routedFetch(input, init);
    };
    await expect(
      runTwoStepBuyerFlow({
        participantId: "0192:923609016",
        requiredProfile: "BIS_BILLING_3_0",
        goal: "onboard_supplier",
        maxTotalUsd: 0.2,
        fetchImpl: priceJumpFetch,
        signPayment: async () => "sig"
      })
    ).rejects.toThrow(/Price changed/i);
  });

  it("prevents double-billing on orderId replay across isolates (shared KV) and withholds on failed settlement", async () => {
    const fetchImpl = makeMockFetch();
    const sharedKv = makeKvShim();
    let settlements = 0;

    // 1. Failed settlement -> returns 402, does NOT store receipt, retry can succeed once
    const failRes = await handlePeppolRequest(
      new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/lookup_peppol_participant", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
        body: JSON.stringify({ participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", orderId: "ord_client_1" })
      }),
      { ...PEPPOL_ENV, CACHE_KV: sharedKv },
      {
        fetchImpl,
        verifier: async () => ({ valid: true }),
        settler: async () => ({ settled: false, reason: "insufficient_allowance" })
      }
    );
    expect(failRes.status).toBe(402);

    // 2. First successful settlement on Isolate A
    const okRes = await handlePeppolRequest(
      new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/lookup_peppol_participant", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
        body: JSON.stringify({ participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", orderId: "ord_client_1" })
      }),
      { ...PEPPOL_ENV, CACHE_KV: sharedKv },
      {
        fetchImpl,
        verifier: async () => ({ valid: true }),
        settler: async () => ({ settled: true, txHash: `0xsettled_${++settlements}` })
      }
    );
    expect(okRes.status).toBe(200);
    expect(settlements).toBe(1);

    // 3. Replay on Isolate B (different isolate, same sharedKv, same orderId) -> returns receipt without settling again!
    const replayRes = await handlePeppolRequest(
      new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/lookup_peppol_participant", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
        body: JSON.stringify({ participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", orderId: "ord_client_1" })
      }),
      { ...PEPPOL_ENV, CACHE_KV: sharedKv },
      {
        fetchImpl,
        verifier: async () => ({ valid: true }),
        settler: async () => ({ settled: true, txHash: `0xsettled_${++settlements}` })
      }
    );
    expect(replayRes.status).toBe(200);
    const replayJson = (await replayRes.json()) as { replayed_from_receipt?: boolean; settled_tx_hash?: string };
    expect(replayJson.replayed_from_receipt).toBe(true);
    expect(replayJson.settled_tx_hash).toBe("0xsettled_1");
    expect(settlements).toBe(1);
  });

  it("handles free request_custom_tool (records demand, rejects PII/XML, deduplicates) and rejects wrong XML profiles", async () => {
    const cacheKv = makeKvShim();
    const tel = new InMemoryTelemetry();

    // Valid structured demand for Germany
    const okDemand = await handlePeppolRequest(
      new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/request_custom_tool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal: "onboard_supplier",
          country: "DE",
          desired_output_type: "company_registry_status",
          price_band_usd: "0.05_to_0.15",
          expected_frequency: "weekly",
          need_monthly_invoice: true
        })
      }),
      { ...PEPPOL_ENV, CACHE_KV: cacheKv },
      { telemetry: tel }
    );
    expect(okDemand.status).toBe(200);
    const okJson = (await okDemand.json()) as { ok: boolean; status: string; request_id: string };
    expect(okJson.ok).toBe(true);
    expect(okJson.status).toBe("recorded");
    expect(tel.events.some((e) => e.eventType === "demand_recorded" && e.orderId === okJson.request_id)).toBe(true);

    // Duplicate identical demand -> deduplicated
    const dupDemand = await handlePeppolRequest(
      new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/request_custom_tool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal: "onboard_supplier",
          country: "DE",
          desired_output_type: "company_registry_status",
          price_band_usd: "0.05_to_0.15",
          expected_frequency: "weekly",
          need_monthly_invoice: true
        })
      }),
      { ...PEPPOL_ENV, CACHE_KV: cacheKv }
    );
    const dupJson = (await dupDemand.json()) as { deduplicated: boolean; request_id: string };
    expect(dupJson.deduplicated).toBe(true);
    expect(dupJson.request_id).toBe(okJson.request_id);

    // Extra free-text / PII / XML field -> strictly rejected (HTTP 400)
    const piiRejected = await handlePeppolRequest(
      new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/request_custom_tool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal: "other",
          country: "DE",
          desired_output_type: "other",
          rawInvoiceXml: "<Invoice>secret</Invoice>"
        })
      }),
      { ...PEPPOL_ENV, CACHE_KV: cacheKv }
    );
    expect(piiRejected.status).toBe(400);

    // Negative XML profile mismatch tests (Malaysian PINT must fail BIS_3_0 and CII)
    const myPintXml = `<Invoice>
      <cbc:CustomizationID>urn:peppol:pint:billing-1@my-1</cbc:CustomizationID>
      <cbc:ID>MY-001</cbc:ID>
      <cbc:IssueDate>2026-12-09</cbc:IssueDate>
      <cbc:DocumentCurrencyCode>MYR</cbc:DocumentCurrencyCode>
      <cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Seller Sdn Bhd</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
      <cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Buyer Sdn Bhd</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>
      <cac:TaxTotal><cbc:TaxAmount>6.00</cbc:TaxAmount></cac:TaxTotal>
      <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount>100.00</cbc:TaxExclusiveAmount><cbc:PayableAmount>106.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
      <cac:InvoiceLine><cbc:LineExtensionAmount>100.00</cbc:LineExtensionAmount></cac:InvoiceLine>
    </Invoice>`;

    expect(validateGlobalEInvoice(myPintXml, "PINT").valid).toBe(true);
    expect(validateGlobalEInvoice(myPintXml, "BIS_3_0").valid).toBe(false);
    expect(validateGlobalEInvoice(myPintXml, "CII").valid).toBe(false);

    const ciiXml = `<rsm:CrossIndustryInvoice>
      <rsm:ExchangedDocument><ram:ID>CII-1</ram:ID><ram:IssueDateTime><udt:DateTimeString>20261209</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument>
      <rsm:SupplyChainTradeTransaction>
        <ram:ApplicableHeaderTradeAgreement>
          <ram:SellerTradeParty><ram:Name>Seller GmbH</ram:Name></ram:SellerTradeParty>
          <ram:BuyerTradeParty><ram:Name>Buyer GmbH</ram:Name></ram:BuyerTradeParty>
        </ram:ApplicableHeaderTradeAgreement>
        <ram:ApplicableHeaderTradeSettlement>
          <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
          <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
            <ram:TaxBasisTotalAmount>100.00</ram:TaxBasisTotalAmount>
            <ram:TaxTotalAmount>19.00</ram:TaxTotalAmount>
            <ram:GrandTotalAmount>119.00</ram:GrandTotalAmount>
          </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        </ram:ApplicableHeaderTradeSettlement>
      </rsm:SupplyChainTradeTransaction>
    </rsm:CrossIndustryInvoice>`;
    expect(validateGlobalEInvoice(ciiXml, "CII").valid).toBe(true);
    expect(validateGlobalEInvoice(ciiXml, "BIS_3_0").valid).toBe(false);
  });

  it("supports human_approval & skip_followup modes, missing authorization, upstream timeout, and demand status endpoint", async () => {
    const fetchImpl = makeMockFetch();
    const sharedKv = makeKvShim();
    let settleCounter = 0;
    const routedFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const req = new Request(url, init);
      const deps = {
        fetchImpl,
        verifier: async () => ({ valid: true }),
        settler: async () => ({ settled: true, txHash: `0xtx_${++settleCounter}` })
      };
      if (url.includes("global-peppol-einvoice-mcp") || url.includes("peppol.heimostudio.com")) {
        return handlePeppolRequest(req, { ...PEPPOL_ENV, CACHE_KV: sharedKv }, deps);
      }
      return handleKybRequest(req, KYB_ENV, deps);
    };

    // 1. human_approval declined -> Step 1 succeeds ($0.02), Step 2 skipped with 3-sentence summary
    const declined = await runTwoStepBuyerFlow({
      participantId: "0192:923609016",
      requiredProfile: "BIS_BILLING_3_0",
      goal: "onboard_supplier",
      maxTotalUsd: 0.12,
      approvalMode: "human_approval",
      onHumanApproval: async ({ summary }) => {
        expect(summary).toContain("0192:923609016");
        expect(summary).toContain("$0.08 USDC");
        return false;
      },
      fetchImpl: routedFetch,
      signPayment: async () => "sig"
    });
    expect(declined.skippedReason).toBe("HUMAN_APPROVAL_REQUIRED");
    expect(declined.totalPaidUsd).toBe(0.02);
    expect(declined.step1.payload.recommended_ttl_seconds).toBe(86400);
    expect(declined.step1.payload.next_action?.new_evidence).toBe("official_registry_status");

    // 2. human_approval approved -> executes Step 2 ($0.10 total)
    const approved = await runTwoStepBuyerFlow({
      participantId: "0192:923609016",
      requiredProfile: "BIS_BILLING_3_0",
      goal: "onboard_supplier",
      maxTotalUsd: 0.12,
      approvalMode: "human_approval",
      onHumanApproval: async () => true,
      fetchImpl: routedFetch,
      signPayment: async () => "sig"
    });
    expect(approved.skippedReason).toBeNull();
    expect(approved.totalPaidUsd).toBe(0.1);

    // 3. skip_followup -> stops after Step 1 even with offer present
    const skipped = await runTwoStepBuyerFlow({
      participantId: "0192:923609016",
      requiredProfile: "BIS_BILLING_3_0",
      goal: "onboard_supplier",
      maxTotalUsd: 0.12,
      approvalMode: "skip_followup",
      fetchImpl: routedFetch,
      signPayment: async () => "sig"
    });
    expect(skipped.skippedReason).toBe("SKIP_FOLLOWUP_MODE");
    expect(skipped.totalPaidUsd).toBe(0.02);

    // 4. Missing payment authorization -> explicit MISSING_PAYMENT_AUTHORIZATION error
    await expect(
      runTwoStepBuyerFlow({
        participantId: "0192:923609016",
        fetchImpl: routedFetch,
        signPayment: undefined as unknown as () => Promise<string>
      })
    ).rejects.toThrow(/MISSING_PAYMENT_AUTHORIZATION/);

    // 5. Upstream timeout (AbortError) -> RETRY_LATER, available: false, $0.00 settled
    let timeoutSettles = 0;
    const timeoutRes = await handlePeppolRequest(
      new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/lookup_peppol_participant", {
        method: "POST",
        headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
        body: JSON.stringify({ participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0" })
      }),
      { ...PEPPOL_ENV, CACHE_KV: makeKvShim() },
      {
        fetchImpl: async () => {
          throw new DOMException("The operation was aborted due to timeout", "AbortError");
        },
        verifier: async () => ({ valid: true }),
        settler: async () => {
          timeoutSettles += 1;
          return { settled: true, txHash: "0xshould_never_settle" };
        }
      }
    );
    expect(timeoutRes.status).toBe(200);
    const timeoutJson = (await timeoutRes.json()) as { available: boolean; recommendedNextStep: string };
    expect(timeoutJson.available).toBe(false);
    expect(timeoutJson.recommendedNextStep).toBe("RETRY_LATER");
    expect(timeoutSettles).toBe(0);

    // 6. Anonymous demand status endpoint GET /tools/request_custom_tool/status/:request_id
    const postDemand = await handlePeppolRequest(
      new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/request_custom_tool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal: "onboard_supplier",
          country: "SE",
          desired_output_type: "company_registry_status",
          target_system: "n8n"
        })
      }),
      { ...PEPPOL_ENV, CACHE_KV: sharedKv }
    );
    const postJson = (await postDemand.json()) as { request_id: string };
    const statusRes = await handlePeppolRequest(
      new Request(`https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/request_custom_tool/status/${postJson.request_id}`),
      { ...PEPPOL_ENV, CACHE_KV: sharedKv }
    );
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as { request_id: string; status: string; country: string; target_system: string };
    expect(statusJson.request_id).toBe(postJson.request_id);
    expect(statusJson.status).toBe("recorded");
    expect(statusJson.country).toBe("SE");
    expect(statusJson.target_system).toBe("n8n");
  });

  it("Finding 2: routes empty or non-invoice Peppol profiles to MANUAL_REVIEW_QUEUE on both fresh and cached lookups", async () => {
    expect(RECOGNIZED_INVOICE_PROFILES.has("BIS_BILLING_3_0")).toBe(true);
    expect(RECOGNIZED_INVOICE_PROFILES.has("PINT_ANZ")).toBe(true);
    expect(RECOGNIZED_INVOICE_PROFILES.has("INVOICE_RESPONSE")).toBe(false);
    expect(evaluatePeppolSendDecision({ available: false, registered: false, profiles: [], requiredProfile: null })).toEqual({
      profileSupported: null,
      recommendedNextStep: "RETRY_LATER"
    });

    const makeSmpFetch = (hrefs: string[]): typeof fetch =>
      (async (url: string | URL) => {
        const u = String(url);
        if (u.includes("cloudflare-dns.com")) {
          return new Response(
            JSON.stringify({
              Status: 0,
              Answer: [{ type: 35, data: '100 10 "U" "Meta:SMP" "!.*!https://smp.profile.test!" .' }]
            }),
            { status: 200 }
          );
        }
        if (u.includes("smp.profile.test")) {
          const refs = hrefs
            .map((h) => `<ServiceMetadataReference href="${h}" />`)
            .join("");
          return new Response(
            `<ServiceGroup><ServiceMetadataReferenceCollection>${refs}</ServiceMetadataReferenceCollection></ServiceGroup>`,
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ matches: [] }), { status: 200 });
      }) as typeof fetch;

    // 1. Empty [] with omitted requiredProfile -> MANUAL_REVIEW_QUEUE (fresh + cached)
    const emptyCache = new MemoryTtlCache();
    const emptyFresh = await lookupPeppolSmlSmp("0192:923609016", {
      cache: emptyCache,
      fetchImpl: makeSmpFetch([])
    });
    expect(emptyFresh?.cached).toBe(false);
    expect(emptyFresh?.profiles).toEqual([]);
    expect(emptyFresh?.profileSupported).toBe(false);
    expect(emptyFresh?.recommendedNextStep).toBe("MANUAL_REVIEW_QUEUE");

    const emptyCached = await lookupPeppolSmlSmp("0192:923609016", {
      cache: emptyCache,
      fetchImpl: makeSmpFetch([])
    });
    expect(emptyCached?.cached).toBe(true);
    expect(emptyCached?.profileSupported).toBe(false);
    expect(emptyCached?.recommendedNextStep).toBe("MANUAL_REVIEW_QUEUE");

    // 2. ["INVOICE_RESPONSE"]-only -> MANUAL_REVIEW_QUEUE (fresh + cached)
    const respOnlyCache = new MemoryTtlCache();
    const respOnlyHref =
      "https://smp.profile.test/iso6523-actorid-upis%3A%3A0192%3A923609016/services/busdox-docid-qns%3A%3Aurn%3Aoasis%3Anames%3Aspecification%3Aubl%3Aschema%3Axsd%3AApplicationResponse-2%3A%3AApplicationResponse%23%23urn%3Afdc%3Apeppol.eu%3Apoacc%3Atrns%3Ainvoice_response%3A3%3A%3A2.1";
    const respFresh = await lookupPeppolSmlSmp("0192:923609016", {
      cache: respOnlyCache,
      fetchImpl: makeSmpFetch([respOnlyHref])
    });
    expect(respFresh?.cached).toBe(false);
    expect(respFresh?.profiles).toEqual(["INVOICE_RESPONSE"]);
    expect(respFresh?.profileSupported).toBe(false);
    expect(respFresh?.recommendedNextStep).toBe("MANUAL_REVIEW_QUEUE");

    const respCached = await lookupPeppolSmlSmp("0192:923609016", {
      cache: respOnlyCache,
      fetchImpl: makeSmpFetch([respOnlyHref])
    });
    expect(respCached?.cached).toBe(true);
    expect(respCached?.profileSupported).toBe(false);
    expect(respCached?.recommendedNextStep).toBe("MANUAL_REVIEW_QUEUE");

    // 3. Valid BIS_BILLING_3_0 / PINT_ANZ -> PROCEED on fresh + cached, wrong requiredProfile -> MANUAL_REVIEW_QUEUE
    const validCache = new MemoryTtlCache();
    const bisHref =
      "https://smp.profile.test/iso6523-actorid-upis%3A%3A0192%3A923609016/services/busdox-docid-qns%3A%3Aurn%3Aoasis%3Anames%3Aspecification%3Aubl%3Aschema%3Axsd%3AInvoice-2%3A%3AInvoice%23%23urn%3Acen.eu%3Aen16931%3A2017%23compliant%23urn%3Afdc%3Apeppol.eu%3A2017%3Apoacc%3Abilling%3A3.0%3A%3A2.1";
    const validFresh = await lookupPeppolSmlSmp("0192:923609016", {
      cache: validCache,
      fetchImpl: makeSmpFetch([bisHref])
    });
    expect(validFresh?.cached).toBe(false);
    expect(validFresh?.profileSupported).toBe(true);
    expect(validFresh?.recommendedNextStep).toBe("PROCEED");

    const validCached = await lookupPeppolSmlSmp("0192:923609016", {
      cache: validCache,
      fetchImpl: makeSmpFetch([bisHref])
    });
    expect(validCached?.cached).toBe(true);
    expect(validCached?.profileSupported).toBe(true);
    expect(validCached?.recommendedNextStep).toBe("PROCEED");

    const wrongReqFresh = await lookupPeppolSmlSmp("0192:923609016", {
      cache: new MemoryTtlCache(),
      fetchImpl: makeSmpFetch([bisHref]),
      requiredProfile: "PINT_MY"
    });
    expect(wrongReqFresh?.profileSupported).toBe(false);
    expect(wrongReqFresh?.recommendedNextStep).toBe("MANUAL_REVIEW_QUEUE");

    const wrongReqCached = await lookupPeppolSmlSmp("0192:923609016", {
      cache: validCache,
      fetchImpl: makeSmpFetch([bisHref]),
      requiredProfile: "PINT_MY"
    });
    expect(wrongReqCached?.cached).toBe(true);
    expect(wrongReqCached?.profileSupported).toBe(false);
    expect(wrongReqCached?.recommendedNextStep).toBe("MANUAL_REVIEW_QUEUE");
  });

  it("Finding 4: enforces atomic orderId idempotency across REST, /mcp, cross-route retries, concurrency, and post-settlement disconnects", async () => {
    const fetchImpl = makeMockFetch();

    // 1. Sequential retry on REST -> 1 settlement + replay
    {
      const kv = makeKvShim();
      let settlements = 0;
      const deps = {
        fetchImpl,
        verifier: async () => ({ valid: true }),
        settler: async () => ({ settled: true, txHash: `0xrest_${++settlements}` })
      };
      const makeRestReq = (orderId: string) =>
        new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/lookup_peppol_participant", {
          method: "POST",
          headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
          body: JSON.stringify({ participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", orderId })
        });
      const r1 = await handlePeppolRequest(makeRestReq("ord_seq_rest_1"), { ...PEPPOL_ENV, CACHE_KV: kv }, deps);
      const j1 = (await r1.json()) as { order_id: string; replayed_from_receipt?: boolean };
      expect(r1.status).toBe(200);
      expect(j1.replayed_from_receipt).toBeUndefined();

      const r2 = await handlePeppolRequest(makeRestReq("ord_seq_rest_1"), { ...PEPPOL_ENV, CACHE_KV: kv }, deps);
      const j2 = (await r2.json()) as { order_id: string; replayed_from_receipt?: boolean; settled_tx_hash?: string };
      expect(r2.status).toBe(200);
      expect(j2.replayed_from_receipt).toBe(true);
      expect(j2.settled_tx_hash).toBe("0xrest_1");
      expect(settlements).toBe(1);
    }

    // 2. Sequential retry on /mcp -> 1 settlement + replay
    {
      const kv = makeKvShim();
      let settlements = 0;
      const deps = {
        fetchImpl,
        verifier: async () => ({ valid: true }),
        settler: async () => ({ settled: true, txHash: `0xmcp_${++settlements}` })
      };
      const makeMcpReq = (orderId: string) =>
        new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "lookup_peppol_participant",
              arguments: { participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", orderId }
            }
          })
        });
      const m1 = await handlePeppolRequest(makeMcpReq("ord_seq_mcp_1"), { ...PEPPOL_ENV, CACHE_KV: kv }, deps);
      const mj1 = JSON.parse(((await m1.json()) as { result: { content: Array<{ text: string }> } }).result.content[0]!.text) as {
        replayed_from_receipt?: boolean;
      };
      expect(m1.status).toBe(200);
      expect(mj1.replayed_from_receipt).toBeUndefined();

      const m2 = await handlePeppolRequest(makeMcpReq("ord_seq_mcp_1"), { ...PEPPOL_ENV, CACHE_KV: kv }, deps);
      const mj2 = JSON.parse(((await m2.json()) as { result: { content: Array<{ text: string }> } }).result.content[0]!.text) as {
        replayed_from_receipt?: boolean;
        settled_tx_hash?: string;
      };
      expect(m2.status).toBe(200);
      expect(mj2.replayed_from_receipt).toBe(true);
      expect(mj2.settled_tx_hash).toBe("0xmcp_1");
      expect(settlements).toBe(1);
    }

    // 3. Cross-route retry: 1st /mcp, 2nd REST /tools/lookup_peppol_participant -> 1 settlement total
    {
      const kv = makeKvShim();
      let settlements = 0;
      const deps = {
        fetchImpl,
        verifier: async () => ({ valid: true }),
        settler: async () => ({ settled: true, txHash: `0xcross_${++settlements}` })
      };
      const mcpRes = await handlePeppolRequest(
        new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "lookup_peppol_participant",
              arguments: { participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", orderId: "ord_cross_1" }
            }
          })
        }),
        { ...PEPPOL_ENV, CACHE_KV: kv },
        deps
      );
      expect(mcpRes.status).toBe(200);

      const restRes = await handlePeppolRequest(
        new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/tools/lookup_peppol_participant", {
          method: "POST",
          headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
          body: JSON.stringify({ participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", orderId: "ord_cross_1" })
        }),
        { ...PEPPOL_ENV, CACHE_KV: kv },
        deps
      );
      const restJson = (await restRes.json()) as { replayed_from_receipt?: boolean; settled_tx_hash?: string };
      expect(restRes.status).toBe(200);
      expect(restJson.replayed_from_receipt).toBe(true);
      expect(restJson.settled_tx_hash).toBe("0xcross_1");
      expect(settlements).toBe(1);
    }

    // 4. Concurrent duplicate requests -> 1 settlement total (tested on shared fallbackCache without CACHE_KV)
    {
      let settlements = 0;
      const slowFetch: typeof fetch = async (url, init) => {
        await new Promise((r) => setTimeout(r, 25));
        return fetchImpl(url, init);
      };
      const deps = {
        fetchImpl: slowFetch,
        verifier: async () => ({ valid: true }),
        settler: async () => {
          await new Promise((r) => setTimeout(r, 15));
          return { settled: true, txHash: `0xconc_${++settlements}` };
        }
      };
      const makeConcurrentReq = () =>
        new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "lookup_peppol_participant",
              arguments: { participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", orderId: "ord_concurrent_1" }
            }
          })
        });
      const [c1, c2] = await Promise.all([
        handlePeppolRequest(makeConcurrentReq(), { ...PEPPOL_ENV }, deps),
        handlePeppolRequest(makeConcurrentReq(), { ...PEPPOL_ENV }, deps)
      ]);
      expect(c1.status).toBe(200);
      expect(c2.status).toBe(200);
      expect(settlements).toBe(1);
    }

    // 5. Disconnect/aborted response after settlement -> retry returns stored receipt with 0 extra settlements
    {
      const kv = makeKvShim();
      let settlements = 0;
      const deps = {
        fetchImpl,
        verifier: async () => ({ valid: true }),
        settler: async () => ({ settled: true, txHash: `0xdisc_${++settlements}` })
      };
      // Simulate caller disconnecting before reading response body
      void (await handlePeppolRequest(
        new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "lookup_peppol_participant",
              arguments: { participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", orderId: "ord_disconnect_1" }
            }
          })
        }),
        { ...PEPPOL_ENV, CACHE_KV: kv },
        deps
      ));
      const retryRes = await handlePeppolRequest(
        new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json", "PAYMENT-SIGNATURE": "sig" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: {
              name: "lookup_peppol_participant",
              arguments: { participantId: "0192:923609016", requiredProfile: "BIS_BILLING_3_0", orderId: "ord_disconnect_1" }
            }
          })
        }),
        { ...PEPPOL_ENV, CACHE_KV: kv },
        deps
      );
      const retryJson = JSON.parse(((await retryRes.json()) as { result: { content: Array<{ text: string }> } }).result.content[0]!.text) as {
        replayed_from_receipt?: boolean;
        settled_tx_hash?: string;
      };
      expect(retryJson.replayed_from_receipt).toBe(true);
      expect(retryJson.settled_tx_hash).toBe("0xdisc_1");
      expect(settlements).toBe(1);
    }
  });

  it("Finding 7: validates Peppol BR-CO-13/15/16 prepaid, allowance, charge, and rounding arithmetic in UBL and CII", () => {
    const baseUbl = (monetaryXml: string, linesXml = "<cac:InvoiceLine><cbc:LineExtensionAmount>100.00</cbc:LineExtensionAmount></cac:InvoiceLine>") => `
      <Invoice>
        <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID>
        <cbc:ID>INV-BRCO16</cbc:ID>
        <cbc:IssueDate>2026-12-09</cbc:IssueDate>
        <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
        <cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Seller AS</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
        <cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Buyer AS</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>
        <cac:TaxTotal><cbc:TaxAmount>25.50</cbc:TaxAmount></cac:TaxTotal>
        <cac:LegalMonetaryTotal>${monetaryXml}</cac:LegalMonetaryTotal>
        ${linesXml}
      </Invoice>`;

    // 1. Net 100 + VAT 25.50 - Prepaid 50 = Payable 75.50 PASSES
    const prepaidPass = validateGlobalEInvoice(
      baseUbl(`
        <cbc:LineExtensionAmount>100.00</cbc:LineExtensionAmount>
        <cbc:TaxExclusiveAmount>100.00</cbc:TaxExclusiveAmount>
        <cbc:TaxInclusiveAmount>125.50</cbc:TaxInclusiveAmount>
        <cbc:PrepaidAmount>50.00</cbc:PrepaidAmount>
        <cbc:PayableAmount>75.50</cbc:PayableAmount>
      `),
      "BIS_3_0"
    );
    expect(prepaidPass.valid).toBe(true);
    expect(prepaidPass.summary.prepaidAmount).toBe(50);
    expect(prepaidPass.summary.declaredTaxInclusiveTotal).toBe(125.5);

    // 2. Allowance (10) & Charge (5) & Rounding (0.02) PASSES
    const allowChargeRoundPass = validateGlobalEInvoice(
      baseUbl(
        `
        <cbc:LineExtensionAmount>105.00</cbc:LineExtensionAmount>
        <cbc:AllowanceTotalAmount>10.00</cbc:AllowanceTotalAmount>
        <cbc:ChargeTotalAmount>5.00</cbc:ChargeTotalAmount>
        <cbc:TaxExclusiveAmount>100.00</cbc:TaxExclusiveAmount>
        <cbc:TaxInclusiveAmount>125.50</cbc:TaxInclusiveAmount>
        <cbc:PrepaidAmount>50.00</cbc:PrepaidAmount>
        <cbc:PayableRoundingAmount>0.02</cbc:PayableRoundingAmount>
        <cbc:PayableAmount>75.52</cbc:PayableAmount>
      `,
        `<cac:InvoiceLine><cbc:LineExtensionAmount>105.00</cbc:LineExtensionAmount></cac:InvoiceLine>`
      ),
      "BIS_3_0"
    );
    expect(allowChargeRoundPass.valid).toBe(true);
    expect(allowChargeRoundPass.summary.allowanceTotalAmount).toBe(10);
    expect(allowChargeRoundPass.summary.chargeTotalAmount).toBe(5);
    expect(allowChargeRoundPass.summary.payableRoundingAmount).toBe(0.02);

    // 3. Wrong Payable FAILS
    const wrongPayable = validateGlobalEInvoice(
      baseUbl(`
        <cbc:LineExtensionAmount>100.00</cbc:LineExtensionAmount>
        <cbc:TaxExclusiveAmount>100.00</cbc:TaxExclusiveAmount>
        <cbc:TaxInclusiveAmount>125.50</cbc:TaxInclusiveAmount>
        <cbc:PrepaidAmount>50.00</cbc:PrepaidAmount>
        <cbc:PayableAmount>99.00</cbc:PayableAmount>
      `),
      "BIS_3_0"
    );
    expect(wrongPayable.valid).toBe(false);
    expect(wrongPayable.errors.some((e) => e.includes("BR-CO-16"))).toBe(true);

    // 4. CII TotalPrepaidAmount & RoundingAmount PASSES
    const ciiPass = validateGlobalEInvoice(
      `<rsm:CrossIndustryInvoice>
        <rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
        <rsm:ExchangedDocument><ram:ID>CII-1</ram:ID><ram:IssueDateTime><udt:DateTimeString>20261209</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument>
        <rsm:SupplyChainTradeTransaction>
          <ram:IncludedSupplyChainTradeLineItem><ram:SpecifiedLineTradeSettlement><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>100.00</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement></ram:IncludedSupplyChainTradeLineItem>
          <ram:ApplicableHeaderTradeAgreement>
            <ram:SellerTradeParty><ram:Name>Seller GmbH</ram:Name></ram:SellerTradeParty>
            <ram:BuyerTradeParty><ram:Name>Buyer GmbH</ram:Name></ram:BuyerTradeParty>
          </ram:ApplicableHeaderTradeAgreement>
          <ram:ApplicableHeaderTradeSettlement>
            <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
            <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
              <ram:TaxBasisTotalAmount>100.00</ram:TaxBasisTotalAmount>
              <ram:TaxTotalAmount>19.00</ram:TaxTotalAmount>
              <ram:GrandTotalAmount>119.00</ram:GrandTotalAmount>
              <ram:TotalPrepaidAmount>40.00</ram:TotalPrepaidAmount>
              <ram:RoundingAmount>0.01</ram:RoundingAmount>
              <ram:DuePayableAmount>79.01</ram:DuePayableAmount>
            </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
          </ram:ApplicableHeaderTradeSettlement>
        </rsm:SupplyChainTradeTransaction>
      </rsm:CrossIndustryInvoice>`,
      "CII"
    );
    expect(ciiPass.valid).toBe(true);
    expect(ciiPass.summary.prepaidAmount).toBe(40);
    expect(ciiPass.summary.payableRoundingAmount).toBe(0.01);
  });

  it("Finding 9: executes n8n 3-branch template JS, Switch routing, and Branch 1 companyIds payload across all paths", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const templatePath = resolve(here, "../../../templates/n8n/peppol-norway-onboarding-3branch.json");
    const wf = JSON.parse(readFileSync(templatePath, "utf8")) as {
      nodes: Array<{
        name: string;
        parameters?: {
          content?: string;
          jsCode?: string;
          jsonBody?: string;
          rules?: { values?: Array<{ outputKey: string; conditions: { conditions: Array<{ rightValue: string }> } }> };
        };
      }>;
    };

    const sticky = wf.nodes.find((n) => n.name === "Sticky Note - Overview");
    expect(sticky?.parameters?.content).toContain("https://peppol.heimostudio.com/");

    const branch1Http = wf.nodes.find((n) => n.name === "Branch 1 - Auto Verify Brreg (Apify)");
    expect(branch1Http?.parameters?.jsonBody).toContain('"companyIds": {{ JSON.stringify([$json.companyId]) }}');
    expect(branch1Http?.parameters?.jsonBody).not.toContain('"companyId":');

    const decideNode = wf.nodes.find((n) => n.name === "Decide Onboarding Branch");
    const postBrregNode = wf.nodes.find((n) => n.name === "Branch 1 - Validate Brreg Result");
    const switchNode = wf.nodes.find((n) => n.name === "Route 3 Approval Branches");
    expect(decideNode?.parameters?.jsCode).toBeTruthy();
    expect(postBrregNode?.parameters?.jsCode).toBeTruthy();

    const runCode = (
      code: string,
      inputJson: Record<string, unknown>,
      supplierInput: Record<string, unknown>,
      decidedCtx?: Record<string, unknown>
    ) => {
      const fn = new Function(
        "$",
        "$input",
        code
      ) as (
        $: (name: string) => { first: () => { json: Record<string, unknown> } },
        $input: { first: () => { json: Record<string, unknown> } }
      ) => Array<{ json: Record<string, unknown> }>;
      return fn(
        (name: string) => ({
          first: () => ({
            json: name === "Supplier Input" ? supplierInput : (decidedCtx ?? {})
          })
        }),
        { first: () => ({ json: inputJson }) }
      )[0]!.json;
    };

    const evalSwitch = (branchValue: string) => {
      const rule = switchNode?.parameters?.rules?.values?.find((r) =>
        r.conditions.conditions.some((c) => c.rightValue === branchValue)
      );
      return rule?.outputKey ?? null;
    };

    const baseInput = {
      supplierRowId: "SUP-1",
      participantId: "0192:923609016",
      requiredProfile: "BIS_BILLING_3_0",
      maxTotalUsd: 0.12,
      autoApproveRegistryCheck: true,
      wantRegistryCheck: true
    };

    // 1. HTTP/Actor error -> ERROR
    const errOut = runCode(decideNode!.parameters!.jsCode!, { error: { message: "502 Bad Gateway" } }, baseInput);
    expect(errOut.branch).toBe("ERROR");
    expect(evalSwitch(String(errOut.branch))).toBe("ERROR");

    // 2. Source outage -> RETRY_LATER
    const outageOut = runCode(
      decideNode!.parameters!.jsCode!,
      { ok: true, available: false, lookupStatus: "sml_unavailable", recommendedNextStep: "RETRY_LATER" },
      baseInput
    );
    expect(outageOut.branch).toBe("RETRY_LATER");
    expect(evalSwitch(String(outageOut.branch))).toBe("RETRY_LATER");

    // 3. Missing profile -> MANUAL_REVIEW
    const missingProfOut = runCode(
      decideNode!.parameters!.jsCode!,
      {
        ok: true,
        available: true,
        lookupStatus: "verified_registered",
        registered: true,
        profileSupported: false,
        recommendedNextStep: "MANUAL_REVIEW_QUEUE",
        icd: "0192",
        identifier: "923609016"
      },
      baseInput
    );
    expect(missingProfOut.branch).toBe("MANUAL_REVIEW");
    expect(evalSwitch(String(missingProfOut.branch))).toBe("MANUAL_REVIEW");

    // 4. Auto-approve -> AUTO_VERIFY_REGISTRY -> Branch 1 companyIds array + post-Brreg validation
    const autoOut = runCode(
      decideNode!.parameters!.jsCode!,
      {
        ok: true,
        available: true,
        lookupStatus: "verified_registered",
        registered: true,
        profileSupported: true,
        recommendedNextStep: "PROCEED",
        participantId: "0192:923609016",
        icd: "0192",
        identifier: "923609016"
      },
      baseInput
    );
    expect(autoOut.branch).toBe("AUTO_VERIFY_REGISTRY");
    expect(evalSwitch(String(autoOut.branch))).toBe("AUTO_VERIFY_REGISTRY");
    const renderedBody = JSON.parse(
      branch1Http!.parameters!.jsonBody!
        .replace(/^=/, "")
        .replace("{{ JSON.stringify([$json.companyId]) }}", JSON.stringify([autoOut.companyId]))
    ) as { companyIds: string[] };
    expect(renderedBody.companyIds).toEqual(["923609016"]);

    const brregOk = runCode(
      postBrregNode!.parameters!.jsCode!,
      { ok: true, available: true, companyId: "923609016", bankruptcy: false },
      baseInput,
      autoOut
    );
    expect(brregOk.status).toBe("READY_VERIFIED");

    // 5. Manual approve -> HUMAN_APPROVAL_REQUIRED
    const manualOut = runCode(
      decideNode!.parameters!.jsCode!,
      {
        ok: true,
        available: true,
        lookupStatus: "verified_registered",
        registered: true,
        profileSupported: true,
        recommendedNextStep: "PROCEED",
        participantId: "0192:923609016",
        icd: "0192",
        identifier: "923609016"
      },
      { ...baseInput, autoApproveRegistryCheck: false }
    );
    expect(manualOut.branch).toBe("HUMAN_APPROVAL_REQUIRED");
    expect(evalSwitch(String(manualOut.branch))).toBe("HUMAN_APPROVAL_REQUIRED");
  });

  it("Finding 10: returns 204 with empty body and Access-Control-Allow-Origin: * for OPTIONS preflight", async () => {
    const res = await handlePeppolRequest(
      new Request("https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/mcp", { method: "OPTIONS" }),
      PEPPOL_ENV
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await res.text()).toBe("");
  });
});
