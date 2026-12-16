import type { KvNamespaceLike } from "./cache.js";

export interface ReliabilityDimensionInput {
  serviceId: string;
  dimension: string;
  ok: boolean;
  latencyMs?: number;
  timestamp?: string;
}

export interface ReliabilityBucket {
  okCount: number;
  outageCount: number;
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
    totalCount: 0,
    uptimePct: 100,
    avgLatencyMs: 0,
    lastSeenAt: ts
  };
  const okCount = prev.okCount + (input.ok ? 1 : 0);
  const outageCount = prev.outageCount + (input.ok ? 0 : 1);
  const totalCount = prev.totalCount + 1;
  const uptimePct = Math.round((okCount / totalCount) * 10000) / 100;
  const latency = typeof input.latencyMs === "number" && Number.isFinite(input.latencyMs) && input.latencyMs >= 0
    ? input.latencyMs
    : prev.avgLatencyMs;
  const avgLatencyMs = Math.round(((prev.avgLatencyMs * prev.totalCount + latency) / totalCount) * 100) / 100;

  return {
    ...summary,
    updatedAt: ts,
    buckets: {
      ...summary.buckets,
      [input.dimension]: {
        okCount,
        outageCount,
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

  async getSummary(serviceId: string): Promise<ReliabilityIndexSummary> {
    try {
      const parsed = (await this.kv.get(this.key(serviceId), "json")) as ReliabilityIndexSummary | null;
      if (parsed && typeof parsed === "object" && parsed.buckets) {
        return { ...parsed, storage: "kv" };
      }
    } catch {
      // fail-open
    }
    return emptySummary(serviceId, "kv");
  }

  async recordOutcome(input: ReliabilityDimensionInput): Promise<void> {
    try {
      const current = await this.getSummary(input.serviceId);
      const next = applyOutcome(current, input);
      await this.kv.put(this.key(input.serviceId), JSON.stringify(next));
    } catch {
      // fail-open on KV errors
    }
  }
}
