const IBAN_LENGTHS: Record<string, number> = {
  FI: 18,
  NO: 15,
  SE: 24,
  DK: 18,
  EE: 20,
  DE: 22,
  FR: 27,
  NL: 18,
  BE: 16,
  ES: 24,
  IT: 27,
  PL: 28,
  AT: 20,
  IE: 22,
  GB: 22,
  CH: 21
};

function mod97(numericStr: string): number {
  let remainder = 0;
  for (let i = 0; i < numericStr.length; i++) {
    const ch = numericStr.charCodeAt(i) - 48;
    remainder = (remainder * 10 + ch) % 97;
  }
  return remainder;
}

function alphaNumericToDigits(str: string): string {
  let out = "";
  for (const ch of str) {
    const code = ch.charCodeAt(0);
    if (code >= 48 && code <= 57) out += ch;
    else if (code >= 65 && code <= 90) out += String(code - 55);
  }
  return out;
}

export function validateIban(raw: string): { valid: boolean; normalized: string; reason?: string } {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(cleaned)) {
    return { valid: false, normalized: cleaned, reason: "Invalid IBAN character format" };
  }
  const cc = cleaned.slice(0, 2);
  const expectedLen = IBAN_LENGTHS[cc];
  if (expectedLen && cleaned.length !== expectedLen) {
    return {
      valid: false,
      normalized: cleaned,
      reason: `Expected length ${expectedLen} for ${cc} IBAN, got ${cleaned.length}`
    };
  }
  const rearranged = `${cleaned.slice(4)}${cleaned.slice(0, 4)}`;
  const valid = mod97(alphaNumericToDigits(rearranged)) === 1;
  return valid ? { valid: true, normalized: cleaned } : { valid: false, normalized: cleaned, reason: "MOD-97 checksum mismatch" };
}

/**
 * Validates Finnish domestic payment reference (7-3-1 weighting, 4-20 digits).
 */
export function validateFiReference(raw: string): { valid: boolean; normalized: string; reason?: string } {
  const digits = raw.replace(/\s+/g, "").replace(/^0+/, "");
  if (!/^\d{4,20}$/.test(digits)) {
    return { valid: false, normalized: digits, reason: "Finnish reference must be 4-20 digits" };
  }
  const body = digits.slice(0, -1);
  const check = Number(digits[digits.length - 1]);
  const weights = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    sum += Number(body[body.length - 1 - i]) * weights[i % 3]!;
  }
  const expected = (10 - (sum % 10)) % 10;
  return check === expected
    ? { valid: true, normalized: digits }
    : { valid: false, normalized: digits, reason: `Expected check digit ${expected}, got ${check}` };
}

export function generateFiReference(baseDigits: string): string {
  const clean = baseDigits.replace(/\D/g, "");
  const weights = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < clean.length; i++) {
    sum += Number(clean[clean.length - 1 - i]) * weights[i % 3]!;
  }
  const check = (10 - (sum % 10)) % 10;
  return `${clean}${check}`;
}

/**
 * Validates ISO 11649 Creditor Reference (RFxx...).
 */
export function validateRfReference(raw: string): { valid: boolean; normalized: string; reason?: string } {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (!/^RF\d{2}[A-Z0-9]{1,21}$/.test(cleaned)) {
    return { valid: false, normalized: cleaned, reason: "RF reference must start with RF + 2 digits + 1-21 chars" };
  }
  const rearranged = `${cleaned.slice(4)}${cleaned.slice(0, 4)}`;
  const valid = mod97(alphaNumericToDigits(rearranged)) === 1;
  return valid ? { valid: true, normalized: cleaned } : { valid: false, normalized: cleaned, reason: "ISO 11649 MOD-97 checksum mismatch" };
}

export function fiToRfReference(fiRef: string): string {
  const clean = fiRef.replace(/\s+/g, "");
  const check = 98 - mod97(alphaNumericToDigits(`${clean}RF00`));
  return `RF${String(check).padStart(2, "0")}${clean}`;
}

function luhnCheckDigitValid(digits: string): boolean {
  let sum = 0;
  const body = digits.slice(0, -1);
  const check = Number(digits[digits.length - 1]);
  for (let i = 0; i < body.length; i++) {
    let val = Number(body[body.length - 1 - i]);
    if (i % 2 === 0) {
      val *= 2;
      if (val > 9) val -= 9;
    }
    sum += val;
  }
  const expected = (10 - (sum % 10)) % 10;
  return check === expected;
}

/**
 * Validates Norwegian KID (MOD10 Luhn or MOD11) or Swedish OCR (MOD10 Luhn).
 */
export function validateNordicOcrOrKid(
  raw: string,
  kind: "NO_KID" | "SE_OCR"
): { valid: boolean; normalized: string; reason?: string } {
  const digits = raw.replace(/\s+/g, "");
  if (!/^\d{2,25}$/.test(digits)) {
    return { valid: false, normalized: digits, reason: `${kind} must be 2-25 digits` };
  }
  if (luhnCheckDigitValid(digits)) {
    return { valid: true, normalized: digits };
  }
  if (kind === "NO_KID") {
    // Norwegian KID also permits MOD11 with weights 2,3,4,5,6,7
    const body = digits.slice(0, -1);
    const checkChar = digits[digits.length - 1]!;
    let sum = 0;
    for (let i = 0; i < body.length; i++) {
      sum += Number(body[body.length - 1 - i]) * ((i % 6) + 2);
    }
    const rem = sum % 11;
    const expected = rem === 0 ? "0" : rem === 1 ? "-" : String(11 - rem);
    if (checkChar === expected) {
      return { valid: true, normalized: digits };
    }
  }
  return { valid: false, normalized: digits, reason: `${kind} checksum mismatch` };
}
