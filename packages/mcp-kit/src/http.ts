import { ToolError } from "./errors.js";

export const DEFAULT_USER_AGENT =
  "JarvisHQ-NordicKYB-MCP/0.1 (+https://github.com/tonilindholm1-ui/nordic-kyb-mcp)";

export interface FetchOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  retries?: number;
  fetchImpl?: typeof fetch;
  userAgent?: string;
}

export interface HttpResponse<T> {
  status: number;
  data: T;
}

async function fetchWithTimeout(
  url: string,
  opts: FetchOptions,
  accept: string
): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? 4000;
  const fetchFn = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, {
      method: opts.method ?? "GET",
      signal: controller.signal,
      body: opts.body,
      headers: {
        "User-Agent": opts.userAgent ?? DEFAULT_USER_AGENT,
        Accept: accept,
        ...(opts.headers ?? {})
      }
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRaw(
  url: string,
  opts: FetchOptions,
  accept: string
): Promise<{ status: number; text: string }> {
  const maxRetries = opts.retries ?? 1;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetchWithTimeout(url, opts, accept);
      if (res.status >= 500 && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
        continue;
      }
      const text = await res.text();
      return { status: res.status, text };
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
        continue;
      }
    }
  }

  throw new ToolError({
    code: "UPSTREAM_UNAVAILABLE",
    message: `Upstream request failed for ${new URL(url).hostname}: ${
      lastError instanceof Error ? lastError.message : "network error"
    }`,
    recoveryHint: "Upstream registry is temporarily unreachable or timed out. Retry shortly.",
    retryable: true
  });
}

export async function fetchJson<T>(
  url: string,
  opts: FetchOptions = {}
): Promise<HttpResponse<T>> {
  const { status, text } = await fetchRaw(url, opts, "application/json");
  if (status === 429) {
    throw new ToolError({
      code: "RATE_LIMITED",
      message: `Rate limit exceeded on ${new URL(url).hostname}`,
      recoveryHint: "Slow down request cadence and retry after 1-2 seconds.",
      retryable: true
    });
  }
  let parsed: T;
  try {
    parsed = (text ? JSON.parse(text) : null) as T;
  } catch {
    throw new ToolError({
      code: "UPSTREAM_UNAVAILABLE",
      message: `Invalid JSON response (HTTP ${status}) from ${new URL(url).hostname}`,
      recoveryHint: "Upstream returned non-JSON payload. Retry later.",
      retryable: true
    });
  }
  return { status, data: parsed };
}

export async function fetchText(
  url: string,
  opts: FetchOptions = {}
): Promise<HttpResponse<string>> {
  const { status, text } = await fetchRaw(url, opts, "application/xml, text/xml, text/plain");
  if (status === 429) {
    throw new ToolError({
      code: "RATE_LIMITED",
      message: `Rate limit exceeded on ${new URL(url).hostname}`,
      recoveryHint: "Slow down request cadence and retry after 1-2 seconds.",
      retryable: true
    });
  }
  return { status, data: text };
}

/**
 * Simple sliding-interval limiter to respect strict upstream quotas (e.g. Peppol 2 req/s).
 */
export class TokenBucketRateLimiter {
  private readonly minIntervalMs: number;
  private nextAvailableMs = 0;

  constructor(requestsPerSecond: number) {
    this.minIntervalMs = Math.ceil(1000 / Math.max(0.1, requestsPerSecond));
  }

  async waitTurn(): Promise<void> {
    const now = Date.now();
    const scheduled = Math.max(now, this.nextAvailableMs);
    this.nextAvailableMs = scheduled + this.minIntervalMs;
    const delay = scheduled - now;
    if (delay > 0) {
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}
