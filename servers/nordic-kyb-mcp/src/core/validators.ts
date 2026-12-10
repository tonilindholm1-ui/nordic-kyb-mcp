import { ToolError } from "@jarvis-marketplace/mcp-kit";

export type NordicCountry = "FI" | "NO" | "SE" | "DK" | "IS";
export type CompanyCountry = "FI" | "NO";

export interface NormalizedFiId {
  country: "FI";
  businessId: string; // "0112038-9"
  digits: string; // "01120389"
  vatId: string; // "FI01120389"
  ovtCandidate: string; // "003701120389"
}

export interface NormalizedNoId {
  country: "NO";
  orgNumber: string; // "923609016"
  vatId: string; // "NO923609016MVA"
  peppolParticipantId: string; // "0192:923609016"
}

const FI_WEIGHTS = [7, 9, 10, 5, 8, 4, 2] as const;
const NO_WEIGHTS = [3, 2, 7, 6, 5, 4, 3, 2] as const;

/**
 * Validates and normalizes Finnish Y-tunnus (e.g. 0112038-9, 01120389, FI01120389)
 * using the official Finnish Modulo 11 checksum.
 */
export function normalizeFiBusinessId(raw: string): NormalizedFiId {
  let cleaned = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (cleaned.startsWith("FI")) {
    cleaned = cleaned.slice(2);
  }
  if (cleaned.startsWith("0037") && cleaned.length >= 12) {
    cleaned = cleaned.slice(4, 12);
  }
  const digits = cleaned.replace(/-/g, "");
  if (!/^\d{8}$/.test(digits)) {
    throw new ToolError({
      code: "INVALID_BUSINESS_ID",
      message: `Invalid Finnish Business ID (Y-tunnus): "${raw}"`,
      recoveryHint: "Provide an 8-digit Finnish Y-tunnus such as '0112038-9' or 'FI01120389'."
    });
  }

  let sum = 0;
  for (let i = 0; i < 7; i++) {
    sum += Number(digits[i]) * FI_WEIGHTS[i]!;
  }
  const rem = sum % 11;
  if (rem === 1) {
    throw new ToolError({
      code: "INVALID_BUSINESS_ID",
      message: `Invalid Finnish Y-tunnus checksum: "${raw}"`,
      recoveryHint: "Verify the 8th check digit of the Finnish Y-tunnus."
    });
  }
  const expectedCheck = rem === 0 ? 0 : 11 - rem;
  if (Number(digits[7]) !== expectedCheck) {
    throw new ToolError({
      code: "INVALID_BUSINESS_ID",
      message: `Finnish Y-tunnus checksum mismatch: "${raw}"`,
      recoveryHint: "Check the Y-tunnus digits; expected format 'NNNNNNN-C' (e.g. '0112038-9')."
    });
  }

  return {
    country: "FI",
    businessId: `${digits.slice(0, 7)}-${digits[7]}`,
    digits,
    vatId: `FI${digits}`,
    ovtCandidate: `0037${digits}`
  };
}

/**
 * Validates and normalizes Norwegian Organisasjonsnummer (9 digits + Mod11).
 */
export function normalizeNoOrgNumber(raw: string): NormalizedNoId {
  let cleaned = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (cleaned.startsWith("NO")) {
    cleaned = cleaned.slice(2);
  }
  if (cleaned.endsWith("MVA")) {
    cleaned = cleaned.slice(0, -3);
  }
  if (!/^\d{9}$/.test(cleaned)) {
    throw new ToolError({
      code: "INVALID_BUSINESS_ID",
      message: `Invalid Norwegian Organisasjonsnummer: "${raw}"`,
      recoveryHint: "Provide a 9-digit Norwegian org number such as '923609016' or 'NO923609016MVA'."
    });
  }

  let sum = 0;
  for (let i = 0; i < 8; i++) {
    sum += Number(cleaned[i]) * NO_WEIGHTS[i]!;
  }
  const rem = sum % 11;
  const expectedCheck = rem === 0 ? 0 : 11 - rem;
  if (expectedCheck === 10 || Number(cleaned[8]) !== expectedCheck) {
    throw new ToolError({
      code: "INVALID_BUSINESS_ID",
      message: `Norwegian Organisasjonsnummer checksum mismatch: "${raw}"`,
      recoveryHint: "Verify the 9-digit Norwegian organization number (e.g. '923609016')."
    });
  }

  return {
    country: "NO",
    orgNumber: cleaned,
    vatId: `NO${cleaned}MVA`,
    peppolParticipantId: `0192:${cleaned}`
  };
}

const ISO2_TO_ISO3: Record<NordicCountry, string> = {
  FI: "FIN",
  NO: "NOR",
  SE: "SWE",
  DK: "DNK",
  IS: "ISL"
};

export function toTedCountryCode(country: NordicCountry): string {
  return ISO2_TO_ISO3[country];
}

export function normalizeCpvPrefix(raw: string | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^0-9]/g, "");
  if (digits.length < 2 || digits.length > 8) {
    throw new ToolError({
      code: "INVALID_INPUT",
      message: `Invalid CPV code prefix: "${raw}"`,
      recoveryHint: "Provide a 2 to 8 digit numeric CPV code or prefix, e.g. '45' or '72000000'."
    });
  }
  return digits;
}
