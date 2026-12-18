import type { KvNamespaceLike } from "./cache.js";

export type SettlementRoute = "rest" | "mcp";

export type FunnelEventType =
  | "challenge_402"
  | "free_call"
  | "verify_failed"
  | "settle_failed"
  | "paid_settled";

export interface FunnelEventRecord {
  timestamp: string;
  tool: string;
  route: SettlementRoute;
  eventType: FunnelEventType;
  facilitator?: string;
}

export interface ToolFunnelStats {
  challenges402: number;
  freeCalls: number;
  paidSettled: number;
  conversionPct: number | null;
}

export interface ServiceFunnelSummary {
  challenges402: number;
  freeCalls: number;
  verifyFailed: number;
  settleFailed: number;
  paidByFacilitator: Record<string, number>;
  byTool: Record<string, ToolFunnelStats>;
}

export interface SettlementMetricRecord {
  timestamp: string;
  tool: string;
  route: SettlementRoute;
  amountUsd: number;
  txHash?: string;
  orderId?: string;
  network: string;
  cacheHit?: boolean;
  facilitator?: string;
}

export interface ToolSettlementStats {
  settledCount: number;
  settledUsd: number;
  lastSettledAt?: string;
}

export interface ServiceMetricsSummary {
  serviceId: string;
  version: number;
  updatedAt: string;
  totalSettledCount: number;
  totalSettledUsd: number;
  byTool: Record<string, ToolSettlementStats>;
  byRoute: Record<SettlementRoute, { settledCount: number; settledUsd: number }>;
  recent: SettlementMetricRecord[];
  funnel?: ServiceFunnelSummary;
}

export interface SettlementMetricsStore {
  recordSettlement(record: SettlementMetricRecord): Promise<void>;
  recordFunnelEvent?(record: FunnelEventRecord): Promise<void>;
  getSummary(): Promise<ServiceMetricsSummary>;
}

export const METRICS_RECENT_LIMIT = 25;
const KV_READ_RETRY_DELAY_MS = 25;

// In-process per-KV serialization queue so concurrent KvSettlementMetricsStore
// instances sharing the same KV namespace never clobber each other's updates.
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

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function metricsKvKey(serviceId: string): string {
  return `metrics:v1:${serviceId}:summary`;
}

export function createEmptyFunnelSummary(): ServiceFunnelSummary {
  return {
    challenges402: 0,
    freeCalls: 0,
    verifyFailed: 0,
    settleFailed: 0,
    paidByFacilitator: {},
    byTool: {}
  };
}

function normalizeFunnelSummary(raw: unknown): ServiceFunnelSummary {
  const empty = createEmptyFunnelSummary();
  if (!raw || typeof raw !== "object") return empty;
  const obj = raw as Partial<ServiceFunnelSummary>;
  return {
    challenges402: typeof obj.challenges402 === "number" ? obj.challenges402 : 0,
    freeCalls: typeof obj.freeCalls === "number" ? obj.freeCalls : 0,
    verifyFailed: typeof obj.verifyFailed === "number" ? obj.verifyFailed : 0,
    settleFailed: typeof obj.settleFailed === "number" ? obj.settleFailed : 0,
    paidByFacilitator:
      obj.paidByFacilitator && typeof obj.paidByFacilitator === "object"
        ? { ...obj.paidByFacilitator }
        : {},
    byTool: obj.byTool && typeof obj.byTool === "object" ? { ...obj.byTool } : {}
  };
}

export function createEmptyMetricsSummary(serviceId: string): ServiceMetricsSummary {
  return {
    serviceId,
    version: 1,
    updatedAt: new Date(0).toISOString(),
    totalSettledCount: 0,
    totalSettledUsd: 0,
    byTool: {},
    byRoute: {
      rest: { settledCount: 0, settledUsd: 0 },
      mcp: { settledCount: 0, settledUsd: 0 }
    },
    recent: [],
    funnel: createEmptyFunnelSummary()
  };
}

function normalizeSummary(
  raw: unknown,
  serviceId: string
): ServiceMetricsSummary {
  if (!raw || typeof raw !== "object") {
    return createEmptyMetricsSummary(serviceId);
  }
  const obj = raw as Partial<ServiceMetricsSummary>;
  const empty = createEmptyMetricsSummary(serviceId);
  return {
    serviceId: typeof obj.serviceId === "string" ? obj.serviceId : serviceId,
    version: typeof obj.version === "number" ? obj.version : 1,
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : empty.updatedAt,
    totalSettledCount:
      typeof obj.totalSettledCount === "number" ? obj.totalSettledCount : 0,
    totalSettledUsd:
      typeof obj.totalSettledUsd === "number" ? obj.totalSettledUsd : 0,
    byTool: obj.byTool && typeof obj.byTool === "object" ? { ...obj.byTool } : {},
    byRoute: {
      rest: obj.byRoute?.rest
        ? { ...obj.byRoute.rest }
        : { settledCount: 0, settledUsd: 0 },
      mcp: obj.byRoute?.mcp
        ? { ...obj.byRoute.mcp }
        : { settledCount: 0, settledUsd: 0 }
    },
    recent: Array.isArray(obj.recent) ? [...obj.recent] : [],
    funnel: normalizeFunnelSummary(obj.funnel)
  };
}

export function computeConversionPct(challenges402: number, paidSettled: number): number | null {
  return challenges402 > 0 ? Math.round((paidSettled / challenges402) * 1000) / 10 : null;
}

export function applyFunnelEvent(
  summary: ServiceMetricsSummary,
  record: FunnelEventRecord
): ServiceMetricsSummary {
  const prevFunnel = normalizeFunnelSummary(summary.funnel);
  const prevTool: ToolFunnelStats = prevFunnel.byTool[record.tool] ?? {
    challenges402: 0,
    freeCalls: 0,
    paidSettled: 0,
    conversionPct: null
  };

  let challenges402 = prevFunnel.challenges402;
  let freeCalls = prevFunnel.freeCalls;
  let verifyFailed = prevFunnel.verifyFailed;
  let settleFailed = prevFunnel.settleFailed;
  const paidByFacilitator = { ...prevFunnel.paidByFacilitator };

  let toolChallenges = prevTool.challenges402;
  let toolFree = prevTool.freeCalls;
  let toolPaid = prevTool.paidSettled;

  if (record.eventType === "challenge_402") {
    challenges402 += 1;
    toolChallenges += 1;
  } else if (record.eventType === "free_call") {
    freeCalls += 1;
    toolFree += 1;
  } else if (record.eventType === "verify_failed") {
    verifyFailed += 1;
  } else if (record.eventType === "settle_failed") {
    settleFailed += 1;
  } else if (record.eventType === "paid_settled") {
    toolPaid += 1;
    const fac = record.facilitator ?? "cdp";
    paidByFacilitator[fac] = (paidByFacilitator[fac] ?? 0) + 1;
  }

  return {
    ...summary,
    updatedAt: record.timestamp,
    funnel: {
      challenges402,
      freeCalls,
      verifyFailed,
      settleFailed,
      paidByFacilitator,
      byTool: {
        ...prevFunnel.byTool,
        [record.tool]: {
          challenges402: toolChallenges,
          freeCalls: toolFree,
          paidSettled: toolPaid,
          conversionPct: computeConversionPct(toolChallenges, toolPaid)
        }
      }
    }
  };
}

export function applySettlementRecord(
  summary: ServiceMetricsSummary,
  record: SettlementMetricRecord,
  maxRecent = METRICS_RECENT_LIMIT
): ServiceMetricsSummary {
  const amount = Number.isFinite(record.amountUsd) ? record.amountUsd : 0;
  const prevTool = summary.byTool[record.tool] ?? {
    settledCount: 0,
    settledUsd: 0
  };
  const prevRoute = summary.byRoute[record.route] ?? {
    settledCount: 0,
    settledUsd: 0
  };

  return {
    ...summary,
    updatedAt: record.timestamp,
    totalSettledCount: summary.totalSettledCount + 1,
    totalSettledUsd: roundUsd(summary.totalSettledUsd + amount),
    byTool: {
      ...summary.byTool,
      [record.tool]: {
        settledCount: prevTool.settledCount + 1,
        settledUsd: roundUsd(prevTool.settledUsd + amount),
        lastSettledAt: record.timestamp
      }
    },
    byRoute: {
      ...summary.byRoute,
      [record.route]: {
        settledCount: prevRoute.settledCount + 1,
        settledUsd: roundUsd(prevRoute.settledUsd + amount)
      }
    },
    recent: [record, ...summary.recent].slice(0, maxRecent)
  };
}

export class MemorySettlementMetricsStore implements SettlementMetricsStore {
  private summary: ServiceMetricsSummary;
  private readonly maxRecent: number;

  constructor(serviceId: string, options: { maxRecent?: number } = {}) {
    this.summary = createEmptyMetricsSummary(serviceId);
    this.maxRecent = options.maxRecent ?? METRICS_RECENT_LIMIT;
  }

  async recordSettlement(record: SettlementMetricRecord): Promise<void> {
    this.summary = applySettlementRecord(this.summary, record, this.maxRecent);
  }

  async recordFunnelEvent(record: FunnelEventRecord): Promise<void> {
    this.summary = applyFunnelEvent(this.summary, record);
  }

  async getSummary(): Promise<ServiceMetricsSummary> {
    const funnel = normalizeFunnelSummary(this.summary.funnel);
    return {
      ...this.summary,
      byTool: { ...this.summary.byTool },
      byRoute: {
        rest: { ...this.summary.byRoute.rest },
        mcp: { ...this.summary.byRoute.mcp }
      },
      recent: [...this.summary.recent],
      funnel
    };
  }
}

export class KvSettlementMetricsStore implements SettlementMetricsStore {
  private readonly kv: KvNamespaceLike;
  private readonly serviceId: string;
  private readonly key: string;
  private readonly maxRecent: number;

  constructor(
    kv: KvNamespaceLike,
    serviceId: string,
    options: { maxRecent?: number } = {}
  ) {
    this.kv = kv;
    this.serviceId = serviceId;
    this.key = metricsKvKey(serviceId);
    this.maxRecent = options.maxRecent ?? METRICS_RECENT_LIMIT;
  }

  private async readSummaryWithRetry(): Promise<ServiceMetricsSummary> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await this.kv.get(this.key, "json");
        return normalizeSummary(raw, this.serviceId);
      } catch (err) {
        lastError = err;
        if (attempt === 0) {
          await sleep(KV_READ_RETRY_DELAY_MS);
        }
      }
    }
    throw lastError;
  }

  async getSummary(): Promise<ServiceMetricsSummary> {
    try {
      return await this.readSummaryWithRetry();
    } catch {
      return createEmptyMetricsSummary(this.serviceId);
    }
  }

  async recordSettlement(record: SettlementMetricRecord): Promise<void> {
    await serializeKvWrite(this.kv as unknown as object, async () => {
      try {
        const current = await this.readSummaryWithRetry();
        const next = applySettlementRecord(current, record, this.maxRecent);
        await this.kv.put(this.key, JSON.stringify(next));
      } catch (err) {
        // Fail-open: never overwrite existing KV history if kv.get/put fails
        console.warn(`[metrics-store] failed to record settlement for ${this.serviceId}:`, err);
      }
    });
  }

  async recordFunnelEvent(record: FunnelEventRecord): Promise<void> {
    await serializeKvWrite(this.kv as unknown as object, async () => {
      try {
        const current = await this.readSummaryWithRetry();
        const next = applyFunnelEvent(current, record);
        await this.kv.put(this.key, JSON.stringify(next));
      } catch (err) {
        console.warn(`[metrics-store] failed to record funnel event for ${this.serviceId}:`, err);
      }
    });
  }
}
