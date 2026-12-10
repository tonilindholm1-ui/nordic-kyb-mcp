const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/gi,
  /disregard\s+(all\s+)?prior\s+instructions/gi,
  /system\s*:\s*/gi,
  /<\s*\/?\s*(system|assistant|tool_call|prompt)\s*>/gi
];

/**
 * Strips control characters, collapses whitespace, neutralizes common
 * prompt-injection framing from external registry text, and enforces max length.
 */
export function sanitizeText(input: string | null | undefined, maxLength = 300): string {
  if (!input) return "";
  let cleaned = input
    // Remove ASCII control characters except standard space
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  for (const pattern of INJECTION_PATTERNS) {
    cleaned = cleaned.replace(pattern, "[filtered]");
  }

  if (cleaned.length > maxLength) {
    cleaned = `${cleaned.slice(0, Math.max(0, maxLength - 3)).trimEnd()}...`;
  }
  return cleaned;
}

export function sanitizeOptional(
  input: string | null | undefined,
  maxLength = 300
): string | null {
  const s = sanitizeText(input, maxLength);
  return s.length > 0 ? s : null;
}
