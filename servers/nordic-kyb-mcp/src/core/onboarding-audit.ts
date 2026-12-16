import type { z } from "zod";
import { ToolError } from "@jarvis-marketplace/mcp-kit";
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
): Promise<{ payload_sha256: string; signature_alg: "HMAC-SHA256" | "SHA-256"; signature: string }> {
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
      signature: toHex(sigBuf)
    };
  }

  return {
    payload_sha256,
    signature_alg: "SHA-256",
    signature: payload_sha256
  };
}

/**
 * Composite high-ticket EU/Nordic supplier onboarding audit ($0.45):
 * combines official registry KYB, live EU VIES, Peppol Directory,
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
        includeVies: true,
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

  if (kyb.vies.isValid !== true) {
    holdReasons.push(kyb.vies.status === "unavailable" ? "VIES_UNAVAILABLE" : "VIES_NOT_VALID");
  }

  if (kyb.peppol.registered !== true) {
    holdReasons.push("PEPPOL_NOT_REGISTERED");
  }

  if (input.includeFinancials) {
    if (!financials || financials.available === false) {
      holdReasons.push("FINANCIALS_UNAVAILABLE");
    } else if (
      typeof financials.metrics.totalEquity === "number" &&
      financials.metrics.totalEquity < 0
    ) {
      holdReasons.push("NEGATIVE_EQUITY");
    }
  }

  const verdict: OnboardingAuditVerdict =
    blockers.length > 0 ? "REJECT" : holdReasons.length > 0 ? "HOLD" : "GO";

  const issuedAt = new Date().toISOString();
  const receiptId = `aud_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const canonical = JSON.stringify({
    receipt_id: receiptId,
    country: kyb.country,
    companyId: kyb.companyId,
    name: kyb.name,
    verdict,
    blockers,
    holdReasons,
    ibanValid: ibanCheck.validChecksum ?? null,
    issued_at: issuedAt
  });
  const sig = await signAuditPayload(canonical, opts.signingSecret);

  return {
    ok: true as const,
    available: true as const,
    verdict,
    blockers,
    hold_reasons: holdReasons,
    supplier: {
      country: kyb.country,
      companyId: kyb.companyId,
      name: kyb.name,
      status: kyb.status,
      registers: kyb.registers,
      viesValid: kyb.vies.isValid,
      peppolRegistered: kyb.peppol.registered,
      peppolParticipantIds: kyb.peppol.participantIds,
      requiredPeppolProfile: input.requiredPeppolProfile ?? null
    },
    iban_check: ibanCheck,
    financials_summary: financials
      ? {
          available: financials.available,
          periodEnd: financials.periodEnd,
          currency: financials.currency,
          revenue: financials.metrics.revenue,
          netProfit: financials.metrics.netProfit,
          totalEquity: financials.metrics.totalEquity,
          equityRatioPct: financials.metrics.equityRatioPct
        }
      : null,
    audit_receipt: {
      receipt_id: receiptId,
      issuer: "Heimo Studio (heimostudio.com)",
      issued_at: issuedAt,
      ttl_seconds: 86400,
      ...sig
    },
    attribution: `${kyb.attribution}${financials ? `; ${financials.attribution}` : ""}`
  };
}
