import {
  buildCdpAuthHeaders,
  CDP_FACILITATOR_URL,
  isCdpFacilitatorUrl,
  type CdpCredentials
} from "./cdp-auth.js";

export type X402Network = "base" | "base-sepolia";
export type X402Caip2Network = "eip155:8453" | "eip155:84532";
export type X402FacilitatorProvider = "coinbase-cdp" | "payai" | "custom";

export const ZERO_EVM_ADDRESS = "0x0000000000000000000000000000000000000000";
export const PAYAI_FACILITATOR_URL = "https://facilitator.payai.network";

export const X402_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-PAYMENT, PAYMENT-SIGNATURE, X-Offer-Id, X-Parent-Order-Id, X-X402-Facilitator, X-Order-Id",
  "Access-Control-Expose-Headers":
    "PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-REQUIRED, X-PAYMENT-RESPONSE, EXTENSION-RESPONSES"
};

export interface X402Config {
  enabled: boolean;
  network: X402Network;
  recipientAddress: string;
  facilitatorUrl: string;
  facilitatorProvider?: X402FacilitatorProvider;
  cdpCredentials?: CdpCredentials;
}

export interface X402EnvLike {
  X402_ENABLED?: string;
  X402_NETWORK?: "base" | "base-sepolia";
  X402_RECIPIENT_ADDRESS?: string;
  X402_FACILITATOR_URL?: string;
  X402_CDP_FACILITATOR_URL?: string;
  CDP_API_KEY_ID?: string;
  CDP_API_KEY_SECRET?: string;
}

export function resolveX402ConfigFromEnv(env: X402EnvLike): X402Config {
  const cdpKeyId = env.CDP_API_KEY_ID?.trim();
  const cdpKeySecret = env.CDP_API_KEY_SECRET?.trim();
  const hasCdpCredentials = Boolean(cdpKeyId && cdpKeySecret);

  const facilitatorUrl = hasCdpCredentials
    ? env.X402_CDP_FACILITATOR_URL?.trim() || CDP_FACILITATOR_URL
    : env.X402_FACILITATOR_URL?.trim() || PAYAI_FACILITATOR_URL;

  const facilitatorProvider: X402FacilitatorProvider = hasCdpCredentials
    ? "coinbase-cdp"
    : facilitatorUrl.includes("payai.network")
      ? "payai"
      : isCdpFacilitatorUrl(facilitatorUrl)
        ? "coinbase-cdp"
        : "custom";

  return {
    enabled: env.X402_ENABLED === "true",
    network: env.X402_NETWORK === "base" ? "base" : "base-sepolia",
    recipientAddress: env.X402_RECIPIENT_ADDRESS ?? ZERO_EVM_ADDRESS,
    facilitatorUrl,
    facilitatorProvider,
    ...(hasCdpCredentials
      ? { cdpCredentials: { apiKeyId: cdpKeyId!, apiKeySecret: cdpKeySecret! } }
      : {})
  };
}

/**
 * Strictly whitelists per-request facilitator overrides.
 * Only `X-X402-Facilitator: payai` switches to PAYAI_FACILITATOR_URL;
 * any other value (including arbitrary URLs) is ignored.
 */
export function resolveRequestFacilitatorConfig(
  baseConfig: X402Config,
  requestHeaders: Headers
): X402Config {
  if (requestHeaders.get("x-x402-facilitator")?.trim().toLowerCase() === "payai") {
    return {
      ...baseConfig,
      facilitatorUrl: PAYAI_FACILITATOR_URL,
      facilitatorProvider: "payai",
      cdpCredentials: undefined
    };
  }
  return baseConfig;
}

export interface X402PaymentRequirement {
  scheme: "exact";
  network: X402Network;
  maxAmountRequired: string;
  resource: string;
  description: string;
  mimeType: "application/json";
  payTo: string;
  maxTimeoutSeconds: number;
  asset: string;
  extra: { name: string; version: string };
}

export interface X402PaymentRequirementV2 {
  scheme: "exact";
  network: X402Caip2Network;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: { name: "USD Coin"; version: "2" };
}

export interface X402BazaarExtension {
  iconUrl?: string;
  info: {
    input: {
      type: "http";
      method: "POST";
      bodyType: "json";
      body: Record<string, unknown>;
    };
    output: {
      type: "json";
      example: Record<string, unknown>;
      schema?: Record<string, unknown>;
    };
  };
  schema: Record<string, unknown>;
}

export interface X402ChallengeOptions {
  resourceUrl?: string;
  description?: string;
  serviceName?: string;
  iconUrl?: string;
  tags?: string[];
  mimeType?: "application/json";
  bazaar?: X402BazaarExtension;
  reason?: string;
}

export interface X402VerifyResult {
  valid: boolean;
  txHash?: string;
  reason?: string;
}

export interface X402SettleResult {
  settled: boolean;
  state?: "settled" | "failed" | "unknown";
  txHash?: string;
  reason?: string;
  extensionResponses?: Record<string, unknown>;
}

export type X402Verifier = (
  paymentHeader: string,
  requirement: X402PaymentRequirement
) => Promise<X402VerifyResult>;

export type X402Settler = (
  paymentHeader: string,
  requirement: X402PaymentRequirement
) => Promise<X402SettleResult>;

const USDC_CONTRACT: Record<X402Network, string> = {
  base: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  "base-sepolia": "0x036CbD53842c5426634e7929541eC2318f3dCF7e"
};

export function toCaip2Network(network: X402Network): X402Caip2Network {
  return network === "base" ? "eip155:8453" : "eip155:84532";
}

export function isValidRecipientAddress(address: string | undefined): boolean {
  if (!address) return false;
  const trimmed = address.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(trimmed)) return false;
  return trimmed.toLowerCase() !== ZERO_EVM_ADDRESS;
}

/**
 * Converts USD decimal (e.g. 0.08) to 6-decimal USDC atomic units ("80000").
 */
export function usdToUsdcAtomic(usd: number): string {
  return String(Math.round(usd * 1_000_000));
}

/**
 * UTF-8 safe base64 encoder compatible with both Cloudflare Workers and Node.js.
 */
export function encodeBase64Json(obj: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/**
 * UTF-8 safe base64 JSON decoder compatible with both Cloudflare Workers and Node.js.
 */
export function decodeBase64Json(encoded: string): Record<string, unknown> | null {
  try {
    let b64 = encoded.trim().replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4 !== 0) b64 += "=";
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const jsonText = new TextDecoder().decode(bytes);
    const parsed: unknown = JSON.parse(jsonText);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export function buildX402Requirement(opts: {
  config: X402Config;
  priceUsd: number;
  resource: string;
  description: string;
}): X402PaymentRequirement {
  return {
    scheme: "exact",
    network: opts.config.network,
    maxAmountRequired: usdToUsdcAtomic(opts.priceUsd),
    resource: opts.resource,
    description: opts.description,
    mimeType: "application/json",
    payTo: opts.config.recipientAddress,
    maxTimeoutSeconds: 60,
    asset: USDC_CONTRACT[opts.config.network],
    extra: { name: "USD Coin", version: "2" }
  };
}

export function buildX402RequirementV2(opts: {
  config: X402Config;
  priceUsd: number;
  maxTimeoutSeconds?: number;
}): X402PaymentRequirementV2 {
  return {
    scheme: "exact",
    network: toCaip2Network(opts.config.network),
    amount: usdToUsdcAtomic(opts.priceUsd),
    asset: USDC_CONTRACT[opts.config.network],
    payTo: opts.config.recipientAddress,
    maxTimeoutSeconds: opts.maxTimeoutSeconds ?? 60,
    extra: { name: "USD Coin", version: "2" }
  };
}

export function toV2Requirement(req: X402PaymentRequirement): X402PaymentRequirementV2 {
  return {
    scheme: req.scheme,
    network: toCaip2Network(req.network),
    amount: req.maxAmountRequired,
    asset: req.asset,
    payTo: req.payTo,
    maxTimeoutSeconds: req.maxTimeoutSeconds,
    extra: { name: "USD Coin", version: "2" }
  };
}

function buildBazaarOutput(
  exampleOutput: Record<string, unknown>,
  outputSchema?: Record<string, unknown>
): {
  infoOutput: X402BazaarExtension["info"]["output"];
  schemaOutput: Record<string, unknown>;
} {
  return {
    infoOutput: {
      type: "json",
      example: exampleOutput,
      ...(outputSchema ? { schema: outputSchema } : {})
    },
    schemaOutput: {
      type: "object",
      required: ["type"],
      properties: {
        type: { type: "string", const: "json" },
        example: outputSchema ?? { type: "object" }
      }
    }
  };
}

export function buildBazaarExtension(opts: {
  inputSchema: Record<string, unknown>;
  exampleInput: Record<string, unknown>;
  exampleOutput?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  iconUrl?: string;
}): X402BazaarExtension {
  const exampleOutput = opts.exampleOutput ?? { ok: true };
  const { infoOutput, schemaOutput } = buildBazaarOutput(exampleOutput, opts.outputSchema);
  return {
    ...(opts.iconUrl ? { iconUrl: opts.iconUrl } : {}),
    info: {
      input: {
        type: "http",
        method: "POST",
        bodyType: "json",
        body: opts.exampleInput
      },
      output: infoOutput
    },
    schema: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      required: ["input"],
      properties: {
        input: {
          type: "object",
          required: ["type", "method", "bodyType", "body"],
          properties: {
            type: { type: "string", const: "http" },
            method: { type: "string", const: "POST" },
            bodyType: { type: "string", const: "json" },
            body: opts.inputSchema
          },
          additionalProperties: false
        },
        output: schemaOutput
      }
    }
  };
}

export function buildMcpBazaarExtension(opts: {
  toolName: string;
  inputSchema: Record<string, unknown>;
  exampleInput: Record<string, unknown>;
  exampleOutput?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  iconUrl?: string;
}): X402BazaarExtension {
  const exampleOutput = opts.exampleOutput ?? { ok: true };
  const { infoOutput, schemaOutput } = buildBazaarOutput(exampleOutput, opts.outputSchema);
  return {
    ...(opts.iconUrl ? { iconUrl: opts.iconUrl } : {}),
    info: {
      input: {
        type: "http",
        method: "POST",
        bodyType: "json",
        body: {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: opts.toolName,
            arguments: opts.exampleInput
          }
        }
      },
      output: infoOutput
    },
    schema: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      required: ["input"],
      properties: {
        input: {
          type: "object",
          required: ["type", "method", "bodyType", "body"],
          properties: {
            type: { type: "string", const: "http" },
            method: { type: "string", const: "POST" },
            bodyType: { type: "string", const: "json" },
            body: {
              type: "object",
              required: ["jsonrpc", "method", "params"],
              properties: {
                jsonrpc: { type: "string", const: "2.0" },
                id: { type: ["string", "number", "null"] },
                method: { type: "string", const: "tools/call" },
                params: {
                  type: "object",
                  required: ["name", "arguments"],
                  properties: {
                    name: { type: "string", const: opts.toolName },
                    arguments: opts.inputSchema
                  }
                }
              }
            }
          },
          additionalProperties: false
        },
        output: schemaOutput
      }
    }
  };
}

export function create402Response(
  requirement: X402PaymentRequirement,
  reason?: string,
  opts: X402ChallengeOptions = {}
): Response {
  const v2Requirement = toV2Requirement(requirement);
  const errorMessage = opts.reason ?? reason ?? "Payment required to execute paid MCP tool";
  const resourceObj: Record<string, unknown> = {
    url: opts.resourceUrl ?? requirement.resource,
    description: opts.description ?? requirement.description,
    mimeType: opts.mimeType ?? requirement.mimeType
  };
  if (opts.serviceName) resourceObj.serviceName = opts.serviceName;
  if (opts.iconUrl) resourceObj.iconUrl = opts.iconUrl;
  if (opts.tags && opts.tags.length > 0) resourceObj.tags = opts.tags;

  const v2Payload: Record<string, unknown> = {
    x402Version: 2,
    error: errorMessage,
    resource: resourceObj,
    accepts: [v2Requirement]
  };
  if (opts.bazaar) {
    v2Payload.extensions = { bazaar: opts.bazaar };
  }

  const legacyV1Payload = {
    x402Version: 1,
    error: errorMessage,
    accepts: [requirement]
  };

  return new Response(
    JSON.stringify({
      ...v2Payload,
      legacyV1Accepts: [requirement]
    }),
    {
      status: 402,
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-REQUIRED": encodeBase64Json(v2Payload),
        "X-PAYMENT-REQUIRED": JSON.stringify(legacyV1Payload),
        ...X402_CORS_HEADERS
      }
    }
  );
}

export function buildPaymentResponseHeaders(opts: {
  settled: boolean;
  txHash?: string | null;
  network: X402Network;
  extensionResponses?: Record<string, unknown>;
}): Record<string, string> {
  const v2Response = {
    success: opts.settled,
    transaction: opts.txHash ?? null,
    network: toCaip2Network(opts.network)
  };
  const headers: Record<string, string> = {
    "PAYMENT-RESPONSE": encodeBase64Json(v2Response),
    "X-PAYMENT-RESPONSE": JSON.stringify({
      settled: opts.settled,
      txHash: opts.txHash ?? null,
      network: opts.network
    })
  };
  if (opts.extensionResponses && Object.keys(opts.extensionResponses).length > 0) {
    headers["EXTENSION-RESPONSES"] = encodeBase64Json(opts.extensionResponses);
  }
  return headers;
}

export function extractX402Header(headers: Headers): string | null {
  return headers.get("payment-signature") ?? headers.get("x-payment") ?? null;
}

export function decodePaymentPayload(paymentHeader: string): Record<string, unknown> | null {
  const trimmed = paymentHeader.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  }
  return decodeBase64Json(trimmed);
}

async function sha256HexLocal(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function extractPayerFromPaymentHeader(paymentHeader: string): Promise<string> {
  const decoded = decodePaymentPayload(paymentHeader);
  if (decoded) {
    const payload =
      decoded.payload && typeof decoded.payload === "object" && !Array.isArray(decoded.payload)
        ? (decoded.payload as Record<string, unknown>)
        : null;
    const authorization =
      payload?.authorization &&
      typeof payload.authorization === "object" &&
      !Array.isArray(payload.authorization)
        ? (payload.authorization as Record<string, unknown>)
        : null;

    const candidate =
      authorization?.from ?? payload?.from ?? decoded.payer ?? decoded.from ?? null;
    if (typeof candidate === "string" && candidate.trim() !== "") {
      return candidate.trim().toLowerCase();
    }
  }
  const digest = await sha256HexLocal(paymentHeader);
  return `token:${digest.slice(0, 16)}`;
}

export async function extractPaymentNonceHash(paymentHeader: string): Promise<string> {
  const decoded = decodePaymentPayload(paymentHeader);
  if (decoded) {
    const payload =
      decoded.payload && typeof decoded.payload === "object" && !Array.isArray(decoded.payload)
        ? (decoded.payload as Record<string, unknown>)
        : null;
    const authorization =
      payload?.authorization &&
      typeof payload.authorization === "object" &&
      !Array.isArray(payload.authorization)
        ? (payload.authorization as Record<string, unknown>)
        : null;

    const nonce = authorization?.nonce;
    if (typeof nonce === "string" && nonce.trim() !== "") {
      return sha256HexLocal(nonce.trim());
    }
    if (typeof nonce === "number" && Number.isFinite(nonce)) {
      return sha256HexLocal(String(nonce));
    }
  }
  return sha256HexLocal(paymentHeader);
}

export type X402FacilitatorTarget =
  | string
  | Pick<X402Config, "facilitatorUrl" | "cdpCredentials">;

function resolveFacilitatorTarget(target: X402FacilitatorTarget): {
  facilitatorUrl: string;
  cdpCredentials?: CdpCredentials;
} {
  if (typeof target === "string") {
    return { facilitatorUrl: target };
  }
  return {
    facilitatorUrl: target.facilitatorUrl,
    cdpCredentials: target.cdpCredentials
  };
}

function sanitizeHttpErrorSnippet(text: string): string {
  return text.replace(/[\r\n\t]+/g, " ").trim().slice(0, 160);
}

/**
 * Facilitator-backed verifier calling POST /verify on the configured facilitator.
 * Supports both x402 v2 (CAIP-2) and v1 payloads seamlessly, as well as Coinbase CDP JWT auth.
 */
export function createFacilitatorVerifier(
  facilitatorOrConfig: X402FacilitatorTarget,
  fetchImpl: typeof fetch = fetch
): X402Verifier {
  const { facilitatorUrl, cdpCredentials } = resolveFacilitatorTarget(facilitatorOrConfig);
  return async (paymentHeader, requirement) => {
    const paymentPayload = decodePaymentPayload(paymentHeader);
    if (!paymentPayload) {
      return {
        valid: false,
        reason: "Invalid PAYMENT-SIGNATURE / X-PAYMENT header: expected base64-encoded JSON paymentPayload"
      };
    }
    const version = paymentPayload.x402Version === 2 ? 2 : 1;
    const paymentRequirements = version === 2 ? toV2Requirement(requirement) : requirement;

    try {
      const base = facilitatorUrl.replace(/\/+$/, "");
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (cdpCredentials && isCdpFacilitatorUrl(base)) {
        const authHeaders = await buildCdpAuthHeaders({
          credentials: cdpCredentials,
          facilitatorUrl: base,
          method: "POST",
          operationPath: "/verify"
        });
        Object.assign(headers, authHeaders);
      }
      const res = await fetchImpl(`${base}/verify`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          x402Version: version,
          paymentPayload,
          paymentRequirements
        })
      });
      if (!res.ok) {
        const snippet = sanitizeHttpErrorSnippet(await res.text().catch(() => ""));
        return {
          valid: false,
          reason: snippet
            ? `Facilitator verify HTTP ${res.status}: ${snippet}`
            : `Facilitator verify HTTP ${res.status}`
        };
      }
      const data = (await res.json()) as { isValid?: boolean; txHash?: string; invalidReason?: string };
      return {
        valid: Boolean(data.isValid),
        txHash: data.txHash,
        reason: data.invalidReason
      };
    } catch (err) {
      return {
        valid: false,
        reason: err instanceof Error ? err.message : "Facilitator verification error"
      };
    }
  };
}

/**
 * Facilitator-backed settler calling POST /settle to finalize on-chain USDC settlement.
 * Supports both x402 v2 (CAIP-2) and v1 payloads seamlessly, as well as Coinbase CDP JWT auth.
 */
export function createFacilitatorSettler(
  facilitatorOrConfig: X402FacilitatorTarget,
  fetchImpl: typeof fetch = fetch
): X402Settler {
  const { facilitatorUrl, cdpCredentials } = resolveFacilitatorTarget(facilitatorOrConfig);
  return async (paymentHeader, requirement) => {
    const paymentPayload = decodePaymentPayload(paymentHeader);
    if (!paymentPayload) {
      return {
        settled: false,
        state: "failed",
        reason: "Invalid PAYMENT-SIGNATURE / X-PAYMENT header: expected base64-encoded JSON paymentPayload"
      };
    }
    const version = paymentPayload.x402Version === 2 ? 2 : 1;
    const paymentRequirements = version === 2 ? toV2Requirement(requirement) : requirement;

    try {
      const base = facilitatorUrl.replace(/\/+$/, "");
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (cdpCredentials && isCdpFacilitatorUrl(base)) {
        const authHeaders = await buildCdpAuthHeaders({
          credentials: cdpCredentials,
          facilitatorUrl: base,
          method: "POST",
          operationPath: "/settle"
        });
        Object.assign(headers, authHeaders);
      }
      const res = await fetchImpl(`${base}/settle`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          x402Version: version,
          paymentPayload,
          paymentRequirements
        })
      });
      if (!res.ok) {
        const snippet = sanitizeHttpErrorSnippet(await res.text().catch(() => ""));
        const state = res.status >= 500 ? "unknown" : "failed";
        return {
          settled: false,
          state,
          reason: snippet
            ? `Facilitator settle HTTP ${res.status}: ${snippet}`
            : `Facilitator settle HTTP ${res.status}`
        };
      }
      let data: {
        success?: boolean;
        transaction?: string;
        txHash?: string;
        errorReason?: string;
        extensions?: Record<string, unknown>;
      };
      try {
        data = (await res.json()) as typeof data;
      } catch {
        return {
          settled: false,
          state: "unknown",
          reason: "Facilitator settle returned malformed JSON"
        };
      }
      const extHeader = res.headers.get("extension-responses");
      const decodedExt = extHeader ? decodeBase64Json(extHeader) ?? undefined : undefined;
      const settled = Boolean(data?.success);
      return {
        settled,
        state: settled ? "settled" : "failed",
        txHash: data.transaction ?? data.txHash,
        reason: data.errorReason,
        extensionResponses: data.extensions ?? decodedExt
      };
    } catch (err) {
      return {
        settled: false,
        state: "unknown",
        reason: err instanceof Error ? err.message : "Facilitator settlement error"
      };
    }
  };
}
