export const CDP_FACILITATOR_URL = "https://api.cdp.coinbase.com/platform/v2/x402";

export interface CdpCredentials {
  apiKeyId: string;
  apiKeySecret: string;
}

export function isCdpFacilitatorUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "api.cdp.coinbase.com" || host.endsWith(".cdp.coinbase.com");
  } catch {
    return false;
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function encodeJsonBase64Url(obj: unknown): string {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  let normalized = b64.trim().replace(/-/g, "+").replace(/_/g, "/");
  while (normalized.length % 4 !== 0) normalized += "=";
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function randomNonceHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export async function createCdpJwt(opts: {
  apiKeyId: string;
  apiKeySecret: string;
  requestMethod: string;
  requestHost: string;
  requestPath: string;
  expiresInSeconds?: number;
  nowSeconds?: number;
}): Promise<string> {
  const apiKeyId = opts.apiKeyId?.trim();
  if (!apiKeyId) {
    throw new Error("CDP apiKeyId is required");
  }
  const secret = opts.apiKeySecret?.trim().replace(/\\n/g, "\n");
  if (!secret) {
    throw new Error("CDP apiKeySecret is required");
  }

  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  const exp = now + (opts.expiresInSeconds ?? 120);
  const nonce = randomNonceHex(16);
  const claims = {
    sub: apiKeyId,
    iss: "cdp",
    iat: now,
    nbf: now,
    exp,
    uris: [`${opts.requestMethod.toUpperCase()} ${opts.requestHost}${opts.requestPath}`]
  };

  let alg: "ES256" | "EdDSA";
  let cryptoKey: CryptoKey;
  let signAlgorithm: AlgorithmIdentifier | EcdsaParams;

  if (secret.includes("-----BEGIN EC PRIVATE KEY-----")) {
    throw new Error(
      "SEC1 EC PRIVATE KEY PEM is not directly supported in WebCrypto; create an Ed25519 key (CDP Portal default) or convert to PKCS#8 PEM."
    );
  } else if (secret.includes("-----BEGIN PRIVATE KEY-----")) {
    const body = secret
      .replace(/-----BEGIN PRIVATE KEY-----/g, "")
      .replace(/-----END PRIVATE KEY-----/g, "")
      .replace(/\s+/g, "");
    const derBytes = decodeBase64ToBytes(body);
    cryptoKey = await crypto.subtle.importKey(
      "pkcs8",
      toArrayBuffer(derBytes),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"]
    );
    alg = "ES256";
    signAlgorithm = { name: "ECDSA", hash: "SHA-256" };
  } else {
    const raw = decodeBase64ToBytes(secret);
    if (raw.length !== 64 && raw.length !== 32) {
      throw new Error(`Invalid CDP Ed25519 key length: expected 32 or 64 bytes, got ${raw.length}`);
    }
    const seed = raw.slice(0, 32);
    const pkcs8 = new Uint8Array([
      0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06,
      0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
      ...seed
    ]);
    cryptoKey = await crypto.subtle.importKey(
      "pkcs8",
      toArrayBuffer(pkcs8),
      { name: "Ed25519" },
      false,
      ["sign"]
    );
    alg = "EdDSA";
    signAlgorithm = { name: "Ed25519" };
  }

  const header = { alg, kid: apiKeyId, typ: "JWT", nonce };
  const signingInput = `${encodeJsonBase64Url(header)}.${encodeJsonBase64Url(claims)}`;
  const sigBuf = await crypto.subtle.sign(
    signAlgorithm,
    cryptoKey,
    toArrayBuffer(new TextEncoder().encode(signingInput))
  );

  return `${signingInput}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;
}

export async function buildCdpAuthHeaders(opts: {
  credentials: CdpCredentials;
  facilitatorUrl?: string;
  method: "GET" | "POST";
  operationPath: "/verify" | "/settle" | "/supported";
}): Promise<Record<string, string>> {
  const parsed = new URL(opts.facilitatorUrl ?? CDP_FACILITATOR_URL);
  const basePath = parsed.pathname.replace(/\/+$/, "");
  const fullPath = `${basePath}${opts.operationPath}`;
  const jwt = await createCdpJwt({
    apiKeyId: opts.credentials.apiKeyId,
    apiKeySecret: opts.credentials.apiKeySecret,
    requestMethod: opts.method,
    requestHost: parsed.host,
    requestPath: fullPath
  });
  return {
    Authorization: `Bearer ${jwt}`,
    "Correlation-Context": "sdkLanguage=typescript,source=nordic-verify-x402,sourceVersion=1.0.0"
  };
}
