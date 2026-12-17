import type { z } from "zod";
import { ToolError } from "@jarvis-marketplace/mcp-kit";
import { isPeppolProfileSupported } from "../providers/peppol.js";
import type { ProviderContext } from "../providers/types.js";
import { getNordicFinancials, verifyNordicCompany } from "./aggregator.js";
import type { EuSupplierOnboardingAuditInputSchema } from "./schemas.js";

export type OnboardingAuditVerdict = "GO" | "HOLD" | "REJECT";

export interface IbanAuditCheck {
  provided: boolean;
  normalizedIban?: string;
  countryCode?: string;
  validChecksum?: boolean;
  countryMatchesSupplier?: boolean;
}

export function validateIbanMod97(rawIban: string): { valid: boolean; normalized: string; countryCode: string } {
  const normalized = rawIban.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(normalized)) {
    return { valid: false, normalized, countryCode: normalized.slice(0, 2) };
  }
  const rearranged = normalized.slice(4) + normalized.slice(0, 4);
  let remainder = 0;
  for (let i = 0; i < rearranged.length; i += 1) {
    const ch = rearranged.charCodeAt(i);
    const digits = ch >= 65 && ch <= 90 ? String(ch - 55) : rearranged[i]!;
    for (let j = 0; j < digits.length; j += 1) {
      remainder = (remainder * 10 + Number(digits[j])) % 97;
    }
  }
  return {
    valid: remainder === 1,
    normalized,
    countryCode: normalized.slice(0, 2)
  };
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function signAuditPayload(
  canonicalPayload: string,
  signingSecret?: string
): Promise<{
  payload_sha256: string;
  signature_alg: "HMAC-SHA256" | "UNSIGNED_SHA256";
  verified_issuer_signature: boolean;
  signature: string | null;
}> {
  const bytes = new TextEncoder().encode(canonicalPayload);
  const hashBuf = await crypto.subtle.digest("SHA-256", bytes);
  const payload_sha256 = toHex(hashBuf);

  if (signingSecret && signingSecret.trim() !== "") {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(signingSecret.trim()),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sigBuf = await crypto.subtle.sign("HMAC", key, bytes);
    return {
      payload_sha256,
      signature_alg: "HMAC-SHA256",
      verified_issuer_signature: true,
      signature: toHex(sigBuf)
    };
  }

  return {
    payload_sha256,
    signature_alg: "UNSIGNED_SHA256",
    verified_issuer_signature: false,
    signature: null
  };
}

/**
 * Composite high-ticket EU/Nordic supplier onboarding audit ($0.45):
 * combines official registry KYB, live EU VIES (FI) or MVA (NO), Peppol SML/SMP + Directory,
 * optional financial health, ISO 13616 IBAN MOD-97 check, and a
 * cryptographic GO / HOLD / REJECT audit receipt.
 */
export async function runEuSupplierOnboardingAudit(
  input: z.infer<typeof EuSupplierOnboardingAuditInputSchema>,
  ctx: ProviderContext,
  opts: { signingSecret?: string } = {}
) {
  const [kyb, financials] = await Promise.all([
    verifyNordicCompany(
      {
        country: input.country,
        companyId: input.companyId,
        includeVies: input.country !== "NO",
        includePeppol: true
      },
      ctx
    ),
    input.includeFinancials
      ? getNordicFinancials({ country: input.country, companyId: input.companyId }, ctx).catch(() => null)
      : Promise.resolve(null)
  ]);

  if (kyb.status === "UNKNOWN") {
    throw new ToolError({
      code: "UPSTREAM_UNAVAILABLE",
      message: "Mandatory company registry status could not be verified (UNKNOWN).",
      recoveryHint: "Retry shortly; no charge is applied for unverified registry status.",
      retryable: true
    });
  }

  const ibanCheck: IbanAuditCheck = input.iban
    ? (() => {
        const res = validateIbanMod97(input.iban);
        return {
          provided: true,
          normalizedIban: res.normalized,
          countryCode: res.countryCode,
          validChecksum: res.valid,
          countryMatchesSupplier: res.countryCode === input.country
        };
      })()
    : { provided: false };

  const blockers: string[] = [];
  const holdReasons: string[] = [];
  const incompleteSources: string[] = [];

  if (kyb.status === "INACTIVE_OR_DISSOLVED" || kyb.status === "BANKRUPTCY_OR_LIQUIDATION") {
    blockers.push(`COMPANY_STATUS_${kyb.status}`);
  }
  if (kyb.risk_flags.some((f) => f.severity === "CRITICAL" || f.severity === "HIGH")) {
    for (const f of kyb.risk_flags.filter((x) => x.severity === "CRITICAL" || x.severity === "HIGH")) {
      if (f.code === "BANKRUPTCY_OR_LIQUIDATION" || f.code === "COMPANY_DISSOLVED_OR_INACTIVE") {
        if (!blockers.includes(f.code)) blockers.push(f.code);
      } else {
        holdReasons.push(f.code);
      }
    }
  }

  if (ibanCheck.provided && ibanCheck.validChecksum === false) {
    blockers.push("INVALID_IBAN_CHECKSUM");
  } else if (ibanCheck.provided && ibanCheck.countryMatchesSupplier === false) {
    holdReasons.push("IBAN_COUNTRY_MISMATCH");
  }

  // F11: Norway is non-EU (VIES not applicable); verify Norwegian MVA registration via vatRegister.
  if (input.country === "NO") {
    if (kyb.registers.vatRegister !== true) {
      holdReasons.push("NO_MVA_NOT_REGISTERED");
    }
  } else {
    if (kyb.vies.status === "unavailable") {
      incompleteSources.push("eu_vies");
      holdReasons.push("VIES_UNAVAILABLE");
    } else if (kyb.vies.isValid !== true) {
      holdReasons.push("VIES_NOT_VALID");
    }
  }

  const peppolRaw = kyb.peppol as {
    status: string;
    registered: boolean | null;
    participantIds: string[];
    supportsBisBilling3: boolean;
    profiles?: string[];
    profileSupported?: boolean | null;
    source?: string;
    observedAt?: string;
  };
  const peppolProfiles = Array.isArray(peppolRaw.profiles) ? peppolRaw.profiles : [];
  const profileSupported =
    peppolRaw.registered === true
      ? isPeppolProfileSupported(peppolProfiles, input.requiredPeppolProfile)
      : null;

  const peppolUnavailable =
    peppolRaw.status === "unavailable" || peppolRaw.status === "source_unavailable";
  if (peppolUnavailable) {
    incompleteSources.push("peppol");
    holdReasons.push("PEPPOL_SOURCE_UNAVAILABLE");
  } else if (peppolRaw.registered !== true) {
    holdReasons.push("PEPPOL_NOT_REGISTERED");
  } else if (
    input.requiredPeppolProfile &&
    input.requiredPeppolProfile.trim() !== "" &&
    profileSupported === false
  ) {
    // F03: Registered in Peppol but lacks the required document/profile capability
    holdReasons.push("PEPPOL_PROFILE_UNSUPPORTED");
  }

  if (input.includeFinancials) {
    if (!financials || financials.available === false) {
      incompleteSources.push("financial_statements");
      holdReasons.push("FINANCIALS_UNAVAILABLE");
    } else if (
      typeof financials.metrics.totalEquity === "number" &&
      financials.metrics.totalEquity < 0
    ) {
      holdReasons.push("NEGATIVE_EQUITY");
    }
  }

  const available = incompleteSources.length === 0;
  const verdict: OnboardingAuditVerdict =
    blockers.length > 0 ? "REJECT" : holdReasons.length > 0 ? "HOLD" : "GO";

  const issuedAt = new Date().toISOString();
  const sourceObservedAt = peppolRaw.observedAt ?? issuedAt;
  const ttlSeconds = 86400;
  const receiptId = `aud_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

  const financialsSummary = financials
    ? {
        available: financials.available,
        periodEnd: financials.periodEnd,
        currency: financials.currency,
        revenue: financials.metrics.revenue,
        netProfit: financials.metrics.netProfit,
        totalEquity: financials.metrics.totalEquity,
        equityRatioPct: financials.metrics.equityRatioPct
      }
    : null;

  const peppolSummary = {
    registered: peppolRaw.registered,
    participantIds: peppolRaw.participantIds,
    profiles: peppolProfiles,
    requiredPeppolProfile: input.requiredPeppolProfile ?? null,
    profileSupported
  };

  const viesSummary = {
    status: kyb.vies.status,
    isValid: kyb.vies.isValid
  };

  const canonical = JSON.stringify({
    receipt_id: receiptId,
    country: kyb.country,
    companyId: kyb.companyId,
    name: kyb.name,
    verdict,
    available,
    blockers,
    hold_reasons: holdReasons,
    incomplete_sources: incompleteSources,
    registers: kyb.registers,
    vies: viesSummary,
    peppol: peppolSummary,
    iban_check: ibanCheck,
    financials_summary: financialsSummary,
    ttl_seconds: ttlSeconds,
    issued_at: issuedAt,
    source_observed_at: sourceObservedAt
  });
  const sig = await signAuditPayload(canonical, opts.signingSecret);

  return {
    ok: true as const,
    available,
    verdict,
    blockers,
    hold_reasons: holdReasons,
    incomplete_sources: incompleteSources,
    supplier: {
      country: kyb.country,
      companyId: kyb.companyId,
      name: kyb.name,
      status: kyb.status,
      registers: kyb.registers,
      viesValid: kyb.vies.isValid,
      peppolRegistered: peppolRaw.registered,
      peppolParticipantIds: peppolRaw.participantIds,
      peppolProfiles,
      requiredPeppolProfile: input.requiredPeppolProfile ?? null,
      peppolProfileSupported: profileSupported
    },
    iban_check: ibanCheck,
    financials_summary: financialsSummary,
    audit_receipt: {
      receipt_id: receiptId,
      issuer: "Heimo Studio (heimostudio.com)",
      issued_at: issuedAt,
      source_observed_at: sourceObservedAt,
      ttl_seconds: ttlSeconds,
      ...sig
    },
    attribution: `${kyb.attribution}${financials ? `; ${financials.attribution}` : ""}`
  };
}
