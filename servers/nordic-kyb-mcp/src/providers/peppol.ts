import { fetchJson, TokenBucketRateLimiter } from "@jarvis-marketplace/mcp-kit";
import type { ProviderContext } from "./types.js";

const DOH_URL = "https://cloudflare-dns.com/dns-query";
const PEPPOL_DIR_URL = "https://directory.peppol.eu/search/1.0/json";
const peppolLimiter = new TokenBucketRateLimiter(2); // Peppol Directory enforces max 2 req/s

interface DnsJsonResponse {
  Status?: number;
  Answer?: Array<{
    name?: string;
    type?: number;
    data?: string;
  }>;
}

interface PeppolSearchRaw {
  "total-result-count"?: number;
  matches?: Array<{
    participantID?: { scheme?: string; value?: string };
    docTypes?: Array<{ value?: string }>;
  }>;
}

export type PeppolLegacyStatus = "found" | "not_found" | "unavailable";
export type PeppolAuditStatus =
  | "registered"
  | "not_registered"
  | "profile_unsupported"
  | "source_unavailable";

export interface PeppolBaseResult {
  registered: boolean | null;
  participantIds: string[];
  supportsBisBilling3: boolean;
  profiles: string[];
  profileSupported: boolean | null;
  source: "sml_smp" | "peppol_directory" | "none";
  observedAt: string;
}

export interface PeppolLegacyResult extends PeppolBaseResult {
  status: PeppolLegacyStatus;
}

export interface PeppolResult extends PeppolBaseResult {
  status: PeppolAuditStatus;
}

interface CachedPeppolEntry {
  registered: boolean;
  participantIds: string[];
  supportsBisBilling3: boolean;
  profiles: string[];
  source: "sml_smp" | "peppol_directory";
  observedAt: string;
}

/**
 * Pure-JS RFC 1321 MD5 hex digest for Peppol SML B-<md5> DNS lookups
 * (works in Cloudflare Workers without node:crypto).
 */
export function md5Hex(input: string): string {
  const utf8 = new TextEncoder().encode(input);
  const len = utf8.length;
  const wordCount = (((len + 8) >>> 6) + 1) * 16;
  const words = new Uint32Array(wordCount);

  for (let i = 0; i < len; i += 1) {
    const idx = i >>> 2;
    words[idx] = (words[idx] ?? 0) | (utf8[i]! << ((i % 4) * 8));
  }
  const padIdx = len >>> 2;
  words[padIdx] = (words[padIdx] ?? 0) | (0x80 << ((len % 4) * 8));
  words[wordCount - 2] = (len * 8) >>> 0;
  words[wordCount - 1] = Math.floor((len * 8) / 0x100000000);

  const S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
  ];
  const K = [
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391
  ];

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let i = 0; i < words.length; i += 16) {
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let j = 0; j < 64; j += 1) {
      let F: number;
      let g: number;
      if (j < 16) {
        F = (B & C) | (~B & D);
        g = j;
      } else if (j < 32) {
        F = (D & B) | (~D & C);
        g = (5 * j + 1) % 16;
      } else if (j < 48) {
        F = B ^ C ^ D;
        g = (3 * j + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * j) % 16;
      }
      const temp = D;
      D = C;
      C = B;
      const sum = (A + F + K[j]! + words[i + g]!) >>> 0;
      const s = S[j]!;
      const rotated = ((sum << s) | (sum >>> (32 - s))) >>> 0;
      B = (B + rotated) >>> 0;
      A = temp;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  return [a0, b0, c0, d0]
    .map((w) =>
      [w & 0xff, (w >>> 8) & 0xff, (w >>> 16) & 0xff, (w >>> 24) & 0xff]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
    )
    .join("");
}

export function extractProfilesFromDocTypes(rawDocTypes: string[]): string[] {
  const profiles = new Set<string>();
  for (const raw of rawDocTypes) {
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      decoded = raw;
    }
    const lower = decoded.toLowerCase();

    if (lower.includes("peppol.eu:2017:poacc:billing:3.0") || lower.includes("poacc:billing:3.0")) {
      profiles.add("BIS_BILLING_3_0");
    }
    if (lower.includes("pint") && (lower.includes("aunz") || lower.includes("au-nz") || lower.includes("anz"))) {
      profiles.add("PINT_ANZ");
    } else if (lower.includes("pint") && (lower.includes(":my") || lower.includes("malaysia"))) {
      profiles.add("PINT_MY");
    } else if (lower.includes("pint") && (lower.includes(":sg") || lower.includes("singapore"))) {
      profiles.add("PINT_SG");
    } else if (lower.includes("pint") && (lower.includes(":jp") || lower.includes("japan"))) {
      profiles.add("PINT_JP");
    } else if (lower.includes("pint") && lower.includes(":eu")) {
      profiles.add("PINT_EU");
    } else if (lower.includes("peppol:pint") || lower.includes(":pint:")) {
      profiles.add("PINT");
    }

    if (lower.includes("invoice-response") || lower.includes("invoiceresponse") || lower.includes("invoice_response")) {
      profiles.add("INVOICE_RESPONSE");
    }
    if (lower.includes("poacc:ordering:3.0")) {
      profiles.add("BIS_ORDERING_3_0");
    }
    if (lower.includes("poacc:despatch_advice")) {
      profiles.add("DESPATCH_ADVICE");
    }
    if (lower.includes("selfbilling")) {
      profiles.add("SELF_BILLING");
    }
  }
  return Array.from(profiles);
}

export function normalizePeppolProfileLabel(label: string): string {
  const upper = label.trim().toUpperCase().replace(/[\s.-]+/g, "_");
  if (upper === "BIS_BILLING_3" || upper === "BIS_BILLING_3_0" || upper.includes("POACC:BILLING:3_0")) {
    return "BIS_BILLING_3_0";
  }
  return upper;
}

export function isPeppolProfileSupported(
  profiles: string[],
  requiredProfile?: string
): boolean | null {
  if (!requiredProfile || requiredProfile.trim() === "") return null;
  const target = normalizePeppolProfileLabel(requiredProfile);
  if (profiles.length === 0) return false;
  return profiles.some((p) => normalizePeppolProfileLabel(p) === target);
}

function parseNaptrSmpUrl(data: string): string | null {
  // NAPTR format: 100 10 "U" "Meta:SMP" "!^.*$!https://smp.example.com!" .
  const match = data.match(/!\^?\.\*\$?!([^!]+)!/);
  if (match?.[1]) {
    return match[1].replace(/\/+$/, "");
  }
  const urlMatch = data.match(/https?:\/\/[^\s"']+/);
  return urlMatch ? urlMatch[0].replace(/[!."']+$/, "").replace(/\/+$/, "") : null;
}

function parseSmpServiceGroupHrefs(xml: string): string[] {
  const hrefs: string[] = [];
  const regex = /href\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(xml)) !== null) {
    if (m[1]) hrefs.push(m[1]);
  }
  return hrefs;
}

async function lookupSmlSmp(
  participantId: string,
  ctx: ProviderContext
): Promise<{
  status: "found" | "not_found" | "unavailable";
  participantIds: string[];
  profiles: string[];
}> {
  const hash = md5Hex(participantId.toLowerCase());
  const smlDomain = "iso6523-actorid-upis.edelivery.tech.ec.europa.eu";
  const host = `B-${hash}.${smlDomain}`;
  const dohUrl = `${DOH_URL}?name=${encodeURIComponent(host)}&type=NAPTR`;

  try {
    const fetchFn = ctx.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    let dnsRes: Response;
    try {
      dnsRes = await fetchFn(dohUrl, {
        headers: { Accept: "application/dns-json" },
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }

    if (!dnsRes.ok) {
      return { status: "unavailable", participantIds: [], profiles: [] };
    }

    const dnsJson = (await dnsRes.json()) as DnsJsonResponse;
    if (dnsJson.Status === 3 || !dnsJson.Answer || dnsJson.Answer.length === 0) {
      return { status: "not_found", participantIds: [], profiles: [] };
    }

    let smpBaseUrl: string | null = null;
    for (const ans of dnsJson.Answer) {
      if (ans.data) {
        const parsed = parseNaptrSmpUrl(ans.data);
        if (parsed) {
          smpBaseUrl = parsed;
          break;
        }
      }
    }

    if (!smpBaseUrl) {
      return { status: "not_found", participantIds: [], profiles: [] };
    }

    const smpUrl = `${smpBaseUrl}/iso6523-actorid-upis::${encodeURIComponent(participantId)}`;
    const smpController = new AbortController();
    const smpTimer = setTimeout(() => smpController.abort(), 3500);
    let smpRes: Response;
    try {
      smpRes = await fetchFn(smpUrl, {
        headers: { Accept: "application/xml, text/xml" },
        signal: smpController.signal
      });
    } finally {
      clearTimeout(smpTimer);
    }

    if (smpRes.status === 404) {
      return { status: "not_found", participantIds: [], profiles: [] };
    }
    if (!smpRes.ok) {
      return { status: "unavailable", participantIds: [], profiles: [] };
    }

    const xml = await smpRes.text();
    const hrefs = parseSmpServiceGroupHrefs(xml);
    const profiles = extractProfilesFromDocTypes(hrefs);
    return {
      status: "found",
      participantIds: [participantId],
      profiles
    };
  } catch {
    return { status: "unavailable", participantIds: [], profiles: [] };
  }
}

async function lookupPeppolDirectory(
  opts: { country: "FI" | "NO"; digits: string },
  ctx: ProviderContext
): Promise<{
  status: "found" | "not_found" | "unavailable";
  participantIds: string[];
  profiles: string[];
}> {
  const url =
    opts.country === "NO"
      ? `${PEPPOL_DIR_URL}?participant=${encodeURIComponent(`iso6523-actorid-upis::0192:${opts.digits}`)}`
      : `${PEPPOL_DIR_URL}?q=${encodeURIComponent(`0037${opts.digits}`)}&country=FI`;

  try {
    await peppolLimiter.waitTurn();
    const { status, data } = await fetchJson<PeppolSearchRaw>(url, {
      timeoutMs: 3500,
      retries: 0,
      fetchImpl: ctx.fetchImpl
    });

    if (status >= 400) {
      return { status: "unavailable", participantIds: [], profiles: [] };
    }

    const matches = data?.matches ?? [];
    const participantIds = matches
      .map((m) => m.participantID?.value)
      .filter((v): v is string => Boolean(v));
    const rawDocTypes = matches.flatMap((m) =>
      (m.docTypes ?? []).map((d) => d.value).filter((v): v is string => Boolean(v))
    );
    const profiles = extractProfilesFromDocTypes(rawDocTypes);

    return participantIds.length > 0
      ? { status: "found", participantIds, profiles }
      : { status: "not_found", participantIds: [], profiles: [] };
  } catch {
    return { status: "unavailable", participantIds: [], profiles: [] };
  }
}

function buildResult(
  entry: CachedPeppolEntry | null,
  requiredProfile?: string,
  useAuditStatus = false
): PeppolLegacyResult | PeppolResult {
  const observedAt = entry?.observedAt ?? new Date().toISOString();
  if (!entry) {
    return {
      status: useAuditStatus ? "source_unavailable" : "unavailable",
      registered: null,
      participantIds: [],
      supportsBisBilling3: false,
      profiles: [],
      profileSupported: null,
      source: "none",
      observedAt
    };
  }

  if (!entry.registered) {
    return {
      status: useAuditStatus ? "not_registered" : "not_found",
      registered: false,
      participantIds: [],
      supportsBisBilling3: false,
      profiles: [],
      profileSupported: null,
      source: entry.source,
      observedAt
    };
  }

  const profileSupported = isPeppolProfileSupported(entry.profiles, requiredProfile);
  const status: PeppolLegacyStatus | PeppolAuditStatus = useAuditStatus
    ? profileSupported === false
      ? "profile_unsupported"
      : "registered"
    : "found";

  return {
    status,
    registered: true,
    participantIds: entry.participantIds,
    supportsBisBilling3: entry.supportsBisBilling3,
    profiles: entry.profiles,
    profileSupported,
    source: entry.source,
    observedAt
  };
}

export async function fetchPeppolStatus(
  opts: { country: "FI" | "NO"; digits: string },
  ctx: ProviderContext
): Promise<PeppolLegacyResult>;
export async function fetchPeppolStatus(
  opts: { country: "FI" | "NO"; digits: string; requiredProfile?: string },
  ctx: ProviderContext
): Promise<PeppolResult>;
export async function fetchPeppolStatus(
  opts: { country: "FI" | "NO"; digits: string; requiredProfile?: string },
  ctx: ProviderContext
): Promise<PeppolLegacyResult | PeppolResult> {
  const useAuditStatus = Object.prototype.hasOwnProperty.call(opts, "requiredProfile");
  const cacheKey = `peppol:v2:${opts.country}:${opts.digits}`;
  const cached = await ctx.cache.get<CachedPeppolEntry>(cacheKey);
  if (cached) {
    return buildResult(cached, opts.requiredProfile, useAuditStatus);
  }

  const candidateId = opts.country === "NO" ? `0192:${opts.digits}` : `0037:${opts.digits}`;
  const smlRes = await lookupSmlSmp(candidateId, ctx);

  if (smlRes.status === "found") {
    const entry: CachedPeppolEntry = {
      registered: true,
      participantIds: smlRes.participantIds,
      supportsBisBilling3: smlRes.profiles.includes("BIS_BILLING_3_0"),
      profiles: smlRes.profiles,
      source: "sml_smp",
      observedAt: new Date().toISOString()
    };
    await ctx.cache.set(cacheKey, entry, 86_400);
    return buildResult(entry, opts.requiredProfile, useAuditStatus);
  }

  const dirRes = await lookupPeppolDirectory(opts, ctx);
  if (dirRes.status === "unavailable") {
    return buildResult(null, opts.requiredProfile, useAuditStatus);
  }

  const entry: CachedPeppolEntry = {
    registered: dirRes.status === "found",
    participantIds: dirRes.participantIds,
    supportsBisBilling3: dirRes.profiles.includes("BIS_BILLING_3_0"),
    profiles: dirRes.profiles,
    source: "peppol_directory",
    observedAt: new Date().toISOString()
  };
  await ctx.cache.set(cacheKey, entry, 86_400);
  return buildResult(entry, opts.requiredProfile, useAuditStatus);
}
