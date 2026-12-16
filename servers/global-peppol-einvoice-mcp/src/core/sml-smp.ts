import { fetchJson, sanitizeOptional, type CacheStore } from "@jarvis-marketplace/mcp-kit";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const PROD_SML_ZONE = "participant.sml.prod.tech.peppol.org";
const TEST_SML_ZONE = "participant.sml.test.tech.peppol.org";

export interface IcdEntry {
  icd: string;
  country: string;
  schemeName: string;
  example: string;
}

export const PEPPOL_ICD_CATALOG: Record<string, IcdEntry> = {
  "0002": { icd: "0002", country: "FR", schemeName: "SIRENE", example: "0002:123456789" },
  "0007": { icd: "0007", country: "SE", schemeName: "Organisationsnummer", example: "0007:5560000001" },
  "0037": { icd: "0037", country: "FI", schemeName: "LY-tunnus (Y-tunnus)", example: "0037:01120389" },
  "0088": { icd: "0088", country: "GLOBAL", schemeName: "GS1 GLN", example: "0088:7300010000001" },
  "0151": { icd: "0151", country: "AU", schemeName: "Australian Business Number (ABN)", example: "0151:51824753556" },
  "0184": { icd: "0184", country: "DK", schemeName: "DIGSTORG / CVR", example: "0184:12345678" },
  "0188": { icd: "0188", country: "JP", schemeName: "Corporate Number (NTA)", example: "0188:1234567890123" },
  "0192": { icd: "0192", country: "NO", schemeName: "Organisasjonsnummer (Brreg)", example: "0192:923609016" },
  "0195": { icd: "0195", country: "SG", schemeName: "Singapore UEN (InvoiceNow)", example: "0195:sguen200001234a" },
  "0204": { icd: "0204", country: "DE", schemeName: "Leitweg-ID", example: "0204:991-12345-12" },
  "0208": { icd: "0208", country: "BE", schemeName: "KBO / BCE Enterprise Number", example: "0208:0123456789" },
  "0216": { icd: "0216", country: "FI", schemeName: "OVT-tunnus", example: "0216:003701120389" },
  "0230": { icd: "0230", country: "MY", schemeName: "Malaysia Peppol ID (MyInvois / PINT)", example: "0230:0123456789" },
  "9925": { icd: "9925", country: "BE", schemeName: "Belgium VAT", example: "9925:be0123456789" },
  "9930": { icd: "9930", country: "DE", schemeName: "Germany VAT (USt-IdNr)", example: "9930:de123456789" },
  "9944": { icd: "9944", country: "NL", schemeName: "Netherlands VAT", example: "9944:nl123456789b01" }
};

export interface PeppolDocumentSupport {
  rawHref: string;
  documentTypeId: string;
  profileTag: string;
}

export interface PeppolSmlSmpResult {
  ok: true;
  available: boolean;
  lookupStatus: "verified_registered" | "verified_not_registered" | "sml_unavailable" | "smp_unavailable";
  participantId: string;
  icd: string;
  identifier: string;
  countryHint: string | null;
  network: "production" | "test";
  smlDnsName: string;
  registered: boolean;
  smpUrl: string | null;
  supportedDocuments: PeppolDocumentSupport[];
  profiles: string[];
  requiredProfile: string | null;
  profileSupported: boolean | null;
  recommendedNextStep: "PROCEED" | "RETRY_LATER" | "MANUAL_REVIEW_QUEUE";
  directoryMatch: {
    name: string | null;
    countryCode: string | null;
    website: string | null;
  } | null;
  sources_status: {
    sml_dns: "ok" | "nxdomain" | "error";
    smp_http: "ok" | "not_queried" | "error";
    peppol_directory: "ok" | "not_found" | "error";
  };
  cached: boolean;
}

export function base32EncodeNoPad(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export async function buildPeppolSmlDnsName(
  participantId: string,
  network: "production" | "test" = "production"
): Promise<string> {
  const normalized = participantId.trim().toLowerCase();
  const encoded = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  const hashB32 = base32EncodeNoPad(new Uint8Array(digest));
  const zone = network === "test" ? TEST_SML_ZONE : PROD_SML_ZONE;
  return `${hashB32}.iso6523-actorid-upis.${zone}`;
}

export function parseNaptrSmpUrl(naptrDataList: string[]): string | null {
  for (const data of naptrDataList) {
    // Format: 100 10 "U" "Meta:SMP" "!.*!https://smp.example.com!" .
    if (!/Meta:SMP/i.test(data)) continue;
    const match = data.match(/!\.\*!(https?:\/\/[^!\s]+)!/i);
    if (match?.[1]) {
      return match[1].replace(/\/+$/, "");
    }
  }
  return null;
}

export function classifyPeppolDocId(docId: string): string {
  const lower = docId.toLowerCase();
  if (lower.includes("pint") && lower.includes("my")) return "PINT_MY";
  if (lower.includes("pint") && lower.includes("sg")) return "PINT_SG";
  if (lower.includes("pint") && (lower.includes("aunz") || lower.includes("au") || lower.includes("nz"))) return "PINT_ANZ";
  if (lower.includes("pint") && lower.includes("jp")) return "PINT_JP";
  if (lower.includes("pint")) return "PINT_GLOBAL";
  if (lower.includes("billing:3.0") && lower.includes("creditnote")) return "BIS_CREDIT_NOTE_3_0";
  if (lower.includes("billing:3.0")) return "BIS_BILLING_3_0";
  if (lower.includes("invoice_response")) return "INVOICE_RESPONSE";
  if (lower.includes("xrechnung")) return "XRECHNUNG";
  return "OTHER_PEPPOL_DOC";
}

export function parseSmpServiceGroupXml(xml: string): PeppolDocumentSupport[] {
  const docs: PeppolDocumentSupport[] = [];
  const re = /<[\w:-]*ServiceMetadataReference\b[^>]*\bhref="([^"]+)"/gi;
  for (const m of xml.matchAll(re)) {
    const rawHref = m[1];
    if (!rawHref) continue;
    const idx = rawHref.indexOf("/services/");
    const encodedDoc = idx >= 0 ? rawHref.slice(idx + "/services/".length) : rawHref;
    let decoded = encodedDoc;
    try {
      decoded = decodeURIComponent(encodedDoc);
    } catch {
      // keep raw
    }
    docs.push({
      rawHref,
      documentTypeId: sanitizeOptional(decoded, 260) ?? decoded,
      profileTag: classifyPeppolDocId(decoded)
    });
  }
  return docs;
}

export function parseParticipantId(raw: string): { icd: string; identifier: string; normalized: string } | null {
  const cleaned = raw.trim().toLowerCase().replace(/^iso6523-actorid-upis::/, "");
  const m = cleaned.match(/^(\d{4}):([a-z0-9._-]+)$/);
  if (!m?.[1] || !m?.[2]) return null;
  return { icd: m[1], identifier: m[2], normalized: `${m[1]}:${m[2]}` };
}

interface DohJsonResponse {
  Status?: number;
  Answer?: Array<{ type?: number; data?: string }>;
}

interface PeppolDirectoryResponse {
  matches?: Array<{
    entities?: Array<{
      name?: Array<{ name?: string }>;
      countryCode?: string;
      websites?: string[];
    }>;
  }>;
}

export const RECOGNIZED_INVOICE_PROFILES = new Set([
  "BIS_BILLING_3_0",
  "PINT_ANZ",
  "PINT_SG",
  "PINT_MY",
  "PINT_JP",
  "PINT_GLOBAL",
  "XRECHNUNG"
]);

export function evaluatePeppolSendDecision(args: {
  available: boolean;
  registered: boolean;
  profiles: string[];
  requiredProfile?: string | null;
}): {
  profileSupported: boolean | null;
  recommendedNextStep: PeppolSmlSmpResult["recommendedNextStep"];
} {
  if (!args.available) {
    return { profileSupported: null, recommendedNextStep: "RETRY_LATER" };
  }
  const hasInvoiceProfile = args.profiles.some((p) => RECOGNIZED_INVOICE_PROFILES.has(p));
  if (args.requiredProfile) {
    const profileSupported =
      args.profiles.includes(args.requiredProfile) &&
      RECOGNIZED_INVOICE_PROFILES.has(args.requiredProfile);
    return {
      profileSupported,
      recommendedNextStep:
        args.registered && profileSupported ? "PROCEED" : "MANUAL_REVIEW_QUEUE"
    };
  }
  const profileSupported = args.registered ? hasInvoiceProfile : false;
  return {
    profileSupported,
    recommendedNextStep:
      args.registered && hasInvoiceProfile ? "PROCEED" : "MANUAL_REVIEW_QUEUE"
  };
}

export async function lookupPeppolSmlSmp(
  rawParticipantId: string,
  opts: {
    cache?: CacheStore;
    fetchImpl?: typeof fetch;
    network?: "production" | "test";
    requiredProfile?: string;
  } = {}
): Promise<PeppolSmlSmpResult | null> {
  const parsed = parseParticipantId(rawParticipantId);
  if (!parsed) return null;

  const network = opts.network ?? "production";
  const reqProf = opts.requiredProfile?.trim().toUpperCase() || null;
  const cacheKey = `peppol-sml-v2:${network}:${parsed.normalized}`;
  if (opts.cache) {
    const hit = await opts.cache.get<PeppolSmlSmpResult>(cacheKey);
    if (hit && hit.available) {
      const { profileSupported, recommendedNextStep } = evaluatePeppolSendDecision({
        available: hit.available,
        registered: hit.registered,
        profiles: hit.profiles,
        requiredProfile: reqProf
      });
      return {
        ...hit,
        requiredProfile: reqProf,
        profileSupported,
        recommendedNextStep,
        cached: true
      };
    }
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const smlDnsName = await buildPeppolSmlDnsName(parsed.normalized, network);
  const countryHint = PEPPOL_ICD_CATALOG[parsed.icd]?.country ?? null;

  let smlStatus: "ok" | "nxdomain" | "error" = "error";
  let smpUrl: string | null = null;
  let registered = false;

  try {
    const dohResp = await fetchJson<DohJsonResponse>(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(smlDnsName)}&type=NAPTR`,
      {
        headers: { Accept: "application/dns-json" },
        timeoutMs: 4000,
        retries: 1,
        fetchImpl
      }
    );
    const doh = dohResp.data;
    if (doh?.Status === 0 && Array.isArray(doh.Answer)) {
      smlStatus = "ok";
      smpUrl = parseNaptrSmpUrl(doh.Answer.map((a: { data?: string }) => String(a.data ?? "")));
      registered = Boolean(smpUrl);
    } else if (doh?.Status === 3 || (doh?.Status === 0 && !doh.Answer)) {
      smlStatus = "nxdomain";
      registered = false;
    }
  } catch {
    smlStatus = "error";
  }

  let smpStatus: "ok" | "not_queried" | "error" = "not_queried";
  let supportedDocuments: PeppolDocumentSupport[] = [];

  if (smpUrl) {
    try {
      const smpEndpoint = `${smpUrl}/iso6523-actorid-upis%3A%3A${encodeURIComponent(parsed.normalized)}`;
      const res = await fetchImpl(smpEndpoint, {
        headers: { Accept: "application/xml, text/xml" },
        signal: AbortSignal.timeout(4500)
      });
      if (res.ok) {
        const xml = await res.text();
        supportedDocuments = parseSmpServiceGroupXml(xml);
        smpStatus = "ok";
      } else {
        smpStatus = "error";
      }
    } catch {
      smpStatus = "error";
    }
  }

  let dirStatus: "ok" | "not_found" | "error" = "error";
  let directoryMatch: PeppolSmlSmpResult["directoryMatch"] = null;
  try {
    const dirResp = await fetchJson<PeppolDirectoryResponse>(
      `https://directory.peppol.eu/search/1.0/json?participant=${encodeURIComponent(`iso6523-actorid-upis::${parsed.normalized}`)}`,
      { timeoutMs: 3500, retries: 0, fetchImpl }
    );
    const entity = dirResp.data?.matches?.[0]?.entities?.[0];
    if (entity) {
      dirStatus = "ok";
      directoryMatch = {
        name: sanitizeOptional(entity.name?.[0]?.name, 160),
        countryCode: sanitizeOptional(entity.countryCode, 8),
        website: sanitizeOptional(entity.websites?.[0], 200)
      };
    } else {
      dirStatus = "not_found";
    }
  } catch {
    dirStatus = "error";
  }

  const profiles = [...new Set(supportedDocuments.map((d) => d.profileTag))];
  let lookupStatus: PeppolSmlSmpResult["lookupStatus"];
  let available: boolean;
  if (smlStatus === "error") {
    lookupStatus = "sml_unavailable";
    available = false;
  } else if (smlStatus === "nxdomain") {
    lookupStatus = "verified_not_registered";
    available = true;
  } else if (registered && smpStatus === "error") {
    lookupStatus = "smp_unavailable";
    available = false;
  } else {
    lookupStatus = registered ? "verified_registered" : "verified_not_registered";
    available = true;
  }

  const { profileSupported, recommendedNextStep } = evaluatePeppolSendDecision({
    available,
    registered,
    profiles,
    requiredProfile: reqProf
  });

  const out: PeppolSmlSmpResult = {
    ok: true,
    available,
    lookupStatus,
    participantId: parsed.normalized,
    icd: parsed.icd,
    identifier: parsed.identifier,
    countryHint,
    network,
    smlDnsName,
    registered,
    smpUrl,
    supportedDocuments,
    profiles,
    requiredProfile: reqProf,
    profileSupported,
    recommendedNextStep,
    directoryMatch,
    sources_status: {
      sml_dns: smlStatus,
      smp_http: smpStatus,
      peppol_directory: dirStatus
    },
    cached: false
  };

  if (opts.cache && available) {
    await opts.cache.set(cacheKey, out, 3600);
  }
  return out;
}
