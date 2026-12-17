import type { KvNamespaceLike } from "./cache.js";

export type ReliabilityOutcomeClass =
  | "ok"
  | "upstream_outage"
  | "caller_invalid_input"
  | "internal_error";

export interface ReliabilityDimensionInput {
  serviceId: string;
  dimension: string;
  ok: boolean;
  outcomeClass?: ReliabilityOutcomeClass;
  latencyMs?: number;
  timestamp?: string;
}

export interface ReliabilityBucket {
  okCount: number;
  outageCount: number;
  invalidInputCount?: number;
  totalCount: number;
  uptimePct: number;
  avgLatencyMs: number;
  lastSeenAt: string;
}

export interface ReliabilityIndexSummary {
  serviceId: string;
  storage: "kv" | "memory";
  updatedAt: string | null;
  buckets: Record<string, ReliabilityBucket>;
}

export interface ReliabilityIndexStore {
  recordOutcome(input: ReliabilityDimensionInput): Promise<void>;
  getSummary(serviceId: string): Promise<ReliabilityIndexSummary>;
}

const KV_READ_RETRY_DELAY_MS = 25;

// In-process per-KV serialization queue so concurrent KvReliabilityIndexStore
// instances sharing the same KV namespace never lose updates.
const kvWriteQueues = new WeakMap<object, Promise<void>>();

function serializeKvWrite<T>(kv: object, fn: () => Promise<T>): Promise<T> {
  const prev = kvWriteQueues.get(kv) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  kvWriteQueues.set(
    kv,
    next.then(
      () => undefined,
      () => undefined
    )
  );
  return next;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function emptySummary(serviceId: string, storage: "kv" | "memory"): ReliabilityIndexSummary {
  return {
    serviceId,
    storage,
    updatedAt: null,
    buckets: {}
  };
}

function applyOutcome(
  summary: ReliabilityIndexSummary,
  input: ReliabilityDimensionInput
): ReliabilityIndexSummary {
  const ts = input.timestamp ?? new Date().toISOString();
  const prev = summary.buckets[input.dimension] ?? {
    okCount: 0,
    outageCount: 0,
    invalidInputCount: 0,
    totalCount: 0,
    uptimePct: 100,
    avgLatencyMs: 0,
    lastSeenAt: ts
  };
  const prevInvalidInputCount =
    typeof prev.invalidInputCount === "number" ? prev.invalidInputCount : 0;

  const isInvalidInput = input.outcomeClass === "caller_invalid_input";
  const isOk =
    !isInvalidInput &&
    (input.outcomeClass === "ok" || (input.outcomeClass === undefined && input.ok));
  const isOutage = !isInvalidInput && !isOk;

  const okCount = prev.okCount + (isOk ? 1 : 0);
  const outageCount = prev.outageCount + (isOutage ? 1 : 0);
  const invalidInputCount = prevInvalidInputCount + (isInvalidInput ? 1 : 0);
  const totalCount = prev.totalCount + 1;
  const effectiveCount = okCount + outageCount;
  const uptimePct =
    effectiveCount === 0
      ? 100
      : Math.round((okCount / effectiveCount) * 10000) / 100;
  const latency =
    typeof input.latencyMs === "number" &&
    Number.isFinite(input.latencyMs) &&
    input.latencyMs >= 0
      ? input.latencyMs
      : prev.avgLatencyMs;
  const avgLatencyMs =
    Math.round(((prev.avgLatencyMs * prev.totalCount + latency) / totalCount) * 100) / 100;

  return {
    ...summary,
    updatedAt: ts,
    buckets: {
      ...summary.buckets,
      [input.dimension]: {
        okCount,
        outageCount,
        invalidInputCount,
        totalCount,
        uptimePct,
        avgLatencyMs,
        lastSeenAt: ts
      }
    }
  };
}

export class MemoryReliabilityIndexStore implements ReliabilityIndexStore {
  private readonly store = new Map<string, ReliabilityIndexSummary>();

  async recordOutcome(input: ReliabilityDimensionInput): Promise<void> {
    const current = this.store.get(input.serviceId) ?? emptySummary(input.serviceId, "memory");
    this.store.set(input.serviceId, applyOutcome(current, input));
  }

  async getSummary(serviceId: string): Promise<ReliabilityIndexSummary> {
    return this.store.get(serviceId) ?? emptySummary(serviceId, "memory");
  }
}

export class KvReliabilityIndexStore implements ReliabilityIndexStore {
  constructor(private readonly kv: KvNamespaceLike) {}

  private key(serviceId: string): string {
    return `reliability:v1:${serviceId}`;
  }

  private async readSummaryWithRetry(serviceId: string): Promise<ReliabilityIndexSummary> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const parsed = (await this.kv.get(this.key(serviceId), "json")) as ReliabilityIndexSummary | null;
        if (parsed && typeof parsed === "object" && parsed.buckets) {
          return { ...parsed, storage: "kv" };
        }
        return emptySummary(serviceId, "kv");
      } catch (err) {
        lastError = err;
        if (attempt === 0) {
          await sleep(KV_READ_RETRY_DELAY_MS);
        }
      }
    }
    throw lastError;
  }

  async getSummary(serviceId: string): Promise<ReliabilityIndexSummary> {
    try {
      return await this.readSummaryWithRetry(serviceId);
    } catch {
      return emptySummary(serviceId, "kv");
    }
  }

  async recordOutcome(input: ReliabilityDimensionInput): Promise<void> {
    await serializeKvWrite(this.kv as unknown as object, async () => {
      try {
        const current = await this.readSummaryWithRetry(input.serviceId);
        const next = applyOutcome(current, input);
        await this.kv.put(this.key(input.serviceId), JSON.stringify(next));
      } catch (err) {
        // fail-open without clobbering existing KV history
        console.warn(`[reliability-index] failed to record outcome for ${input.serviceId}:`, err);
      }
    });
  }
}
