import crypto from "node:crypto";

/**
 * Reference x402 v2 buyer client for Nordic Verify's 2-step Peppol -> NO KYB flow.
 *
 * Supports all 3 execution modes:
 * - "auto_within_cap": automatically authorizes Step 2 if within maxTotalUsd and allowedHosts
 * - "human_approval": passes 3-sentence `human_approval_summary` to `onHumanApproval` before Step 2
 * - "skip_followup": completes Step 1 and stops without Step 2
 */

export const DEFAULT_ALLOWED_MERCHANT_HOSTS = [
  "peppol.heimostudio.com",
  "kyb.heimostudio.com",
  "global-peppol-einvoice-mcp.tonilindholm1.workers.dev",
  "nordic-kyb-mcp.tonilindholm1.workers.dev"
];

export const BASE_USDC_ASSET = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const BASE_CAIP2_NETWORK = "eip155:8453";

export async function discoverPeppolToolsFromPayAi(fetchImpl = fetch) {
  const res = await fetchImpl("https://facilitator.payai.network/discovery/search?query=Peppol&limit=20");
  if (!res.ok) throw new Error(`PayAI search failed: HTTP ${res.status}`);
  const data = await res.json();
  return (data.resources || []).filter((r) => String(r.resource || "").includes("lookup_peppol_participant"));
}

function parsePaymentRequiredHeader(res) {
  const raw = res.headers.get("payment-required") || res.headers.get("x-payment-required");
  if (!raw) throw new Error("Missing PAYMENT-REQUIRED header on HTTP 402 response");
  return JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
}

export async function executePaidX402Call({
  url,
  body,
  maxUsd,
  expectedPayTo,
  expectedAtomicAmount,
  extraHeaders = {},
  timeoutMs = 15000,
  fetchImpl = fetch,
  signPayment
}) {
  const requestBody =
    body && typeof body === "object" && !Array.isArray(body) && !body.orderId
      ? { ...body, orderId: `ord_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}` }
      : body;

  // 1. Probe for live 402 challenge
  const probe = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...extraHeaders },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (probe.status !== 402) {
    const json = await probe.json().catch(() => ({}));
    return { status: probe.status, paidUsd: 0, payload: json, txHash: null };
  }

  const challenge = parsePaymentRequiredHeader(probe);
  const req = challenge.accepts?.[0];
  if (!req) throw new Error("No payment requirement in 402 challenge");

  const amountAtomic = BigInt(req.amount || "0");
  const priceUsd = Number(amountAtomic) / 1_000_000;

  if (req.network !== BASE_CAIP2_NETWORK) {
    throw new Error(`Unexpected network ${req.network}; expected ${BASE_CAIP2_NETWORK}`);
  }
  if (String(req.asset || "").toLowerCase() !== BASE_USDC_ASSET.toLowerCase()) {
    throw new Error(`Unexpected asset ${req.asset}; expected Base USDC`);
  }
  if (expectedPayTo && String(req.payTo || "").toLowerCase() !== expectedPayTo.toLowerCase()) {
    throw new Error(`Merchant payTo mismatch: ${req.payTo} !== ${expectedPayTo}`);
  }
  if (expectedAtomicAmount !== undefined && String(amountAtomic) !== String(expectedAtomicAmount)) {
    throw new Error(`Price changed from ${expectedAtomicAmount} to ${amountAtomic}`);
  }
  if (priceUsd > maxUsd) {
    throw new Error(`Price $${priceUsd.toFixed(4)} exceeds remaining budget $${maxUsd.toFixed(4)}`);
  }
  if (typeof signPayment !== "function") {
    throw new Error("MISSING_PAYMENT_AUTHORIZATION: signPayment callback is required to authorize x402 payment");
  }

  const paymentHeader = await signPayment({ url, requirement: req, challenge });
  if (!paymentHeader) {
    throw new Error("MISSING_PAYMENT_AUTHORIZATION: signPayment returned empty signature");
  }

  const paidRes = await fetchImpl(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "PAYMENT-SIGNATURE": paymentHeader,
      ...extraHeaders
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(timeoutMs)
  });

  const payload = await paidRes.json().catch(() => ({}));
  if (
    paidRes.status === 503 &&
    (payload?.status === "settlement_unknown" || payload?.do_not_resign_new_payment === true)
  ) {
    return {
      status: 503,
      settlement_unknown: true,
      do_not_resign_new_payment: true,
      reservedUsd: priceUsd,
      paidUsd: 0,
      orderId: requestBody?.orderId ?? payload?.order_id ?? null,
      payload,
      txHash: null
    };
  }

  const prRaw = paidRes.headers.get("payment-response") || paidRes.headers.get("x-payment-response");
  const paymentResponse = prRaw ? JSON.parse(Buffer.from(prRaw, "base64").toString("utf8")) : null;
  const settledConfirmed = Boolean(
    paymentResponse && (paymentResponse.success === true || paymentResponse.settled === true)
  );
  const paidUsd =
    paidRes.status === 200 && settledConfirmed && payload?.billable !== false ? priceUsd : 0;

  return {
    status: paidRes.status,
    paidUsd,
    payload,
    txHash: paymentResponse?.transaction ?? paymentResponse?.txHash ?? null
  };
}

export async function runTwoStepBuyerFlow({
  peppolUrl = "https://peppol.heimostudio.com/tools/lookup_peppol_participant",
  participantId,
  requiredProfile = "BIS_BILLING_3_0",
  goal = "onboard_supplier",
  maxTotalUsd = 0.12,
  approvalMode = "auto_within_cap",
  onHumanApproval,
  expectedPayTo = "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d",
  allowedHosts = DEFAULT_ALLOWED_MERCHANT_HOSTS,
  timeoutMs = 15000,
  fetchImpl = fetch,
  signPayment
}) {
  let remainingUsd = maxTotalUsd;

  const step1 = await executePaidX402Call({
    url: peppolUrl,
    body: {
      participantId,
      requiredProfile,
      network: "production",
      ...(goal ? { goal } : {}),
      maxTotalUsd
    },
    maxUsd: remainingUsd,
    expectedPayTo,
    timeoutMs,
    fetchImpl,
    signPayment
  });
  const step1BudgetUsed = step1.reservedUsd ?? step1.paidUsd;
  remainingUsd = Number((remainingUsd - step1BudgetUsed).toFixed(6));

  if (step1.settlement_unknown) {
    return {
      step1,
      step2: null,
      totalPaidUsd: step1.paidUsd,
      reservedUsd: step1.reservedUsd ?? 0,
      skippedReason: "SETTLEMENT_UNKNOWN_RECONCILE_REQUIRED"
    };
  }

  const offer = step1.payload?.next_action;
  if (!offer || !offer.url) {
    return { step1, step2: null, totalPaidUsd: step1.paidUsd, skippedReason: "NO_OFFER" };
  }

  if (approvalMode === "skip_followup") {
    return { step1, step2: null, totalPaidUsd: step1.paidUsd, skippedReason: "SKIP_FOLLOWUP_MODE" };
  }

  const offerHost = new URL(offer.url).hostname;
  if (!allowedHosts.includes(offerHost)) {
    throw new Error(`Refusing untrusted next_action host: ${offerHost}`);
  }

  const offerUsd = Number(offer.price?.amount_usd ?? Number(offer.price?.amount_atomic || 0) / 1_000_000);
  if (offerUsd > remainingUsd) {
    return {
      step1,
      step2: null,
      totalPaidUsd: step1.paidUsd,
      skippedReason: "INSUFFICIENT_REMAINING_BUDGET"
    };
  }

  if (approvalMode === "human_approval") {
    const approved =
      typeof onHumanApproval === "function"
        ? await onHumanApproval({
            summary: offer.human_approval_summary || offer.purpose,
            offer,
            remainingUsd
          })
        : false;
    if (!approved) {
      return {
        step1,
        step2: null,
        totalPaidUsd: step1.paidUsd,
        skippedReason: "HUMAN_APPROVAL_REQUIRED",
        approvalSummary: offer.human_approval_summary || offer.purpose
      };
    }
  }

  const step2 = await executePaidX402Call({
    url: offer.url,
    body: offer.suggested_input,
    maxUsd: remainingUsd,
    expectedPayTo,
    expectedAtomicAmount: offer.price?.amount_atomic,
    extraHeaders: {
      "X-Offer-Id": String(offer.offer_id || ""),
      "X-Parent-Order-Id": String(offer.parent_order_id || "")
    },
    timeoutMs,
    fetchImpl,
    signPayment
  });

  return {
    step1,
    step2,
    totalPaidUsd: Number((step1.paidUsd + step2.paidUsd).toFixed(6)),
    skippedReason: null
  };
}
