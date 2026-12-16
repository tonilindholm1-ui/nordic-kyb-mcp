import type { KvNamespaceLike } from "./cache.js";

export type SettlementRoute = "rest" | "mcp";

export interface SettlementMetricRecord {
  timestamp: string;
  tool: string;
  route: SettlementRoute;
  amountUsd: number;
  txHash?: string;
  orderId?: string;
  network: string;
  cacheHit?: boolean;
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
}

export interface SettlementMetricsStore {
  recordSettlement(record: SettlementMetricRecord): Promise<void>;
  getSummary(): Promise<ServiceMetricsSummary>;
}

export const METRICS_RECENT_LIMIT = 25;

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function metricsKvKey(serviceId: string): string {
  return `metrics:v1:${serviceId}:summary`;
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
    recent: []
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
    recent: Array.isArray(obj.recent) ? [...obj.recent] : []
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

  async getSummary(): Promise<ServiceMetricsSummary> {
    return {
      ...this.summary,
      byTool: { ...this.summary.byTool },
      byRoute: {
        rest: { ...this.summary.byRoute.rest },
        mcp: { ...this.summary.byRoute.mcp }
      },
      recent: [...this.summary.recent]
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

  async getSummary(): Promise<ServiceMetricsSummary> {
    try {
      const raw = await this.kv.get(this.key, "json");
      return normalizeSummary(raw, this.serviceId);
    } catch {
      return createEmptyMetricsSummary(this.serviceId);
    }
  }

  async recordSettlement(record: SettlementMetricRecord): Promise<void> {
    try {
      const current = await this.getSummary();
      const next = applySettlementRecord(current, record, this.maxRecent);
      await this.kv.put(this.key, JSON.stringify(next));
    } catch {
      // Fail-open: KV write/read errors must never break request handling
    }
  }
}
