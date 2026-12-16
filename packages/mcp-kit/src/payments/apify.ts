export interface ApifyChargeOptions {
  idempotencyKey?: string;
  requestId?: string;
}

export interface ApifyChargeResult {
  charged: boolean;
  status: number;
  eventName: string;
  count: number;
  chargedCount?: number;
  budgetExceeded?: boolean;
  idempotencyKey: string;
  error?: string;
}

export interface ApifyChargeSummary {
  attemptedCount: number;
  chargedCount: number;
  chargedUsd: number;
  budgetExceeded: boolean;
  maxTotalChargeUsd?: number;
}

export interface ApifyChargeClientOptions {
  maxTotalChargeUsd?: number;
  eventPricesUsd?: Record<string, number>;
}

export interface ApifyChargeClient {
  charge(eventName: string, count?: number, opts?: ApifyChargeOptions): Promise<ApifyChargeResult>;
  getChargeSummary?(): ApifyChargeSummary;
}

function resolveDefaultMaxTotalChargeUsd(explicit?: number): number | undefined {
  if (typeof explicit === "number" && Number.isFinite(explicit) && explicit >= 0) {
    return explicit;
  }
  if (typeof process !== "undefined" && process.env) {
    const raw = process.env.ACTOR_MAX_TOTAL_CHARGE_USD ?? process.env.APIFY_MAX_TOTAL_CHARGE_USD;
    if (raw !== undefined && raw.trim() !== "") {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return parsed;
      }
    }
  }
  return undefined;
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function computeRemainingChargeUnits(
  maxTotalChargeUsd: number | undefined,
  chargedUsd: number,
  eventPrice: number,
  requestedCount: number
): { effectiveCount: number; exceeded: boolean } {
  if (requestedCount <= 0) {
    return { effectiveCount: 0, exceeded: false };
  }
  if (maxTotalChargeUsd === undefined || eventPrice <= 0) {
    return { effectiveCount: requestedCount, exceeded: false };
  }
  const remainingUnits = Math.floor((maxTotalChargeUsd - chargedUsd + 1e-9) / eventPrice);
  if (remainingUnits <= 0) {
    return { effectiveCount: 0, exceeded: true };
  }
  if (requestedCount > remainingUnits) {
    return { effectiveCount: remainingUnits, exceeded: true };
  }
  return { effectiveCount: requestedCount, exceeded: false };
}

/**
 * Local / dry-run implementation used during development and tests.
 */
export class DryRunApifyChargeClient implements ApifyChargeClient {
  readonly charges: Array<{
    eventName: string;
    count: number;
    idempotencyKey: string;
    requestId?: string;
  }> = [];
  failNext = false;

  private readonly maxTotalChargeUsd: number | undefined;
  private readonly eventPricesUsd: Record<string, number>;
  private attemptedCount = 0;
  private chargedCount = 0;
  private chargedUsd = 0;
  private budgetExceeded = false;

  constructor(opts: ApifyChargeClientOptions = {}) {
    this.maxTotalChargeUsd = resolveDefaultMaxTotalChargeUsd(opts.maxTotalChargeUsd);
    this.eventPricesUsd = opts.eventPricesUsd ?? {};
  }

  getChargeSummary(): ApifyChargeSummary {
    return {
      attemptedCount: this.attemptedCount,
      chargedCount: this.chargedCount,
      chargedUsd: this.chargedUsd,
      budgetExceeded: this.budgetExceeded,
      maxTotalChargeUsd: this.maxTotalChargeUsd
    };
  }

  async charge(
    eventName: string,
    count = 1,
    opts: ApifyChargeOptions = {}
  ): Promise<ApifyChargeResult> {
    const idempotencyKey = opts.idempotencyKey ?? generateIdempotencyKey();
    this.attemptedCount += count;

    if (this.failNext) {
      this.failNext = false;
      this.budgetExceeded = true;
      return {
        charged: false,
        chargedCount: 0,
        budgetExceeded: true,
        status: 402,
        eventName,
        count,
        idempotencyKey,
        error: "Simulated charge failure (budget exceeded)"
      };
    }

    const eventPrice = this.eventPricesUsd[eventName] ?? 0;
    const { effectiveCount, exceeded } = computeRemainingChargeUnits(
      this.maxTotalChargeUsd,
      this.chargedUsd,
      eventPrice,
      count
    );

    if (exceeded && effectiveCount <= 0) {
      this.budgetExceeded = true;
      return {
        charged: false,
        chargedCount: 0,
        budgetExceeded: true,
        status: 402,
        eventName,
        count,
        idempotencyKey,
        error: `Apify run maxTotalChargeUsd ($${this.maxTotalChargeUsd?.toFixed(2)}) budget exceeded`
      };
    }

    if (exceeded) {
      this.budgetExceeded = true;
    }

    this.chargedCount += effectiveCount;
    this.chargedUsd = Math.round((this.chargedUsd + effectiveCount * eventPrice) * 1e6) / 1e6;
    this.charges.push({
      eventName,
      count: effectiveCount,
      idempotencyKey,
      ...(opts.requestId ? { requestId: opts.requestId } : {})
    });
    return {
      charged: true,
      chargedCount: effectiveCount,
      ...(exceeded ? { budgetExceeded: true } : {}),
      status: 200,
      eventName,
      count: effectiveCount,
      idempotencyKey
    };
  }
}

/**
 * Apify platform Pay-Per-Event client using the official Apify Actor charging
 * endpoint with mandatory `idempotency-key` header and optional Standby `requestId`.
 */
export class ApifyPlatformChargeClient implements ApifyChargeClient {
  private readonly token: string | undefined;
  private readonly actorRunId: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly maxTotalChargeUsd: number | undefined;
  private readonly eventPricesUsd: Record<string, number>;
  private attemptedCount = 0;
  private chargedCount = 0;
  private chargedUsd = 0;
  private budgetExceeded = false;

  constructor(
    opts: ApifyChargeClientOptions & { token?: string; actorRunId?: string; fetchImpl?: typeof fetch } = {}
  ) {
    this.token = opts.token;
    this.actorRunId = opts.actorRunId;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.maxTotalChargeUsd = resolveDefaultMaxTotalChargeUsd(opts.maxTotalChargeUsd);
    this.eventPricesUsd = opts.eventPricesUsd ?? {};
  }

  getChargeSummary(): ApifyChargeSummary {
    return {
      attemptedCount: this.attemptedCount,
      chargedCount: this.chargedCount,
      chargedUsd: this.chargedUsd,
      budgetExceeded: this.budgetExceeded,
      maxTotalChargeUsd: this.maxTotalChargeUsd
    };
  }

  async charge(
    eventName: string,
    count = 1,
    opts: ApifyChargeOptions = {}
  ): Promise<ApifyChargeResult> {
    const idempotencyKey = opts.idempotencyKey ?? generateIdempotencyKey();
    this.attemptedCount += count;

    if (!this.token || !this.actorRunId) {
      return {
        charged: false,
        chargedCount: 0,
        status: 0,
        eventName,
        count,
        idempotencyKey,
        error: "Missing APIFY_TOKEN or ACTOR_RUN_ID"
      };
    }

    const eventPrice = this.eventPricesUsd[eventName] ?? 0;
    const { effectiveCount, exceeded } = computeRemainingChargeUnits(
      this.maxTotalChargeUsd,
      this.chargedUsd,
      eventPrice,
      count
    );

    if (exceeded && effectiveCount <= 0) {
      this.budgetExceeded = true;
      return {
        charged: false,
        chargedCount: 0,
        budgetExceeded: true,
        status: 402,
        eventName,
        count,
        idempotencyKey,
        error: `Apify run maxTotalChargeUsd ($${this.maxTotalChargeUsd?.toFixed(2)}) budget exceeded`
      };
    }

    const url = `https://api.apify.com/v2/actor-runs/${encodeURIComponent(this.actorRunId)}/charge`;
    try {
      const res = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.token}`,
          "idempotency-key": idempotencyKey
        },
        body: JSON.stringify({
          eventName,
          count: effectiveCount,
          ...(opts.requestId ? { requestId: opts.requestId } : {})
        })
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        if (res.status === 402 || res.status === 403) {
          this.budgetExceeded = true;
        }
        return {
          charged: false,
          chargedCount: 0,
          ...(this.budgetExceeded ? { budgetExceeded: true } : {}),
          status: res.status,
          eventName,
          count: effectiveCount,
          idempotencyKey,
          error: text || `Apify charge HTTP ${res.status}`
        };
      }

      let actualChargedCount = effectiveCount;
      let responseBudgetExceeded = exceeded;
      try {
        const text = await res.text();
        if (text) {
          const parsed = JSON.parse(text) as {
            chargedCount?: number;
            budgetExceeded?: boolean;
            data?: { chargedCount?: number; budgetExceeded?: boolean };
          };
          const bodyCount = parsed?.chargedCount ?? parsed?.data?.chargedCount;
          if (typeof bodyCount === "number" && Number.isFinite(bodyCount)) {
            actualChargedCount = Math.max(0, Math.floor(bodyCount));
          }
          if (parsed?.budgetExceeded || parsed?.data?.budgetExceeded) {
            responseBudgetExceeded = true;
          }
        }
      } catch {
        // Empty or non-JSON body on HTTP 200/201 -> retain effectiveCount
      }

      if (actualChargedCount === 0) {
        this.budgetExceeded = true;
        return {
          charged: false,
          chargedCount: 0,
          budgetExceeded: true,
          status: res.status,
          eventName,
          count: effectiveCount,
          idempotencyKey,
          error: "Apify charge returned chargedCount=0 (budget exceeded)"
        };
      }

      if (responseBudgetExceeded || actualChargedCount < count) {
        this.budgetExceeded = true;
      }
      this.chargedCount += actualChargedCount;
      this.chargedUsd = Math.round((this.chargedUsd + actualChargedCount * eventPrice) * 1e6) / 1e6;

      return {
        charged: true,
        chargedCount: actualChargedCount,
        ...(responseBudgetExceeded || actualChargedCount < count ? { budgetExceeded: true } : {}),
        status: res.status,
        eventName,
        count: actualChargedCount,
        idempotencyKey
      };
    } catch (err) {
      return {
        charged: false,
        chargedCount: 0,
        status: 0,
        eventName,
        count: effectiveCount,
        idempotencyKey,
        error: err instanceof Error ? err.message : "Network error during charge"
      };
    }
  }
}
