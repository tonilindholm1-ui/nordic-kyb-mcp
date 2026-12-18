import type {
  FunnelEventRecord,
  FunnelEventType,
  SettlementMetricRecord,
  SettlementMetricsStore,
  SettlementRoute,
  ServiceMetricsSummary
} from "./metrics-store.js";
import {
  computeConversionPct,
  createEmptyFunnelSummary,
  createEmptyMetricsSummary,
  METRICS_RECENT_LIMIT
} from "./metrics-store.js";
import type {
  ReliabilityBucket,
  ReliabilityDimensionInput,
  ReliabilityIndexStore,
  ReliabilityIndexSummary
} from "./reliability-index.js";

export interface D1Meta {
  changed_db?: boolean;
  changes?: number;
  duration?: number;
  last_row_id?: number;
  rows_read?: number;
  rows_written?: number;
}

export interface D1Result<T = unknown> {
  results: T[];
  success: boolean;
  meta: D1Meta;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result<unknown>>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<D1Result<T>[]>;
  exec?(query: string): Promise<unknown>;
}

export const COMMERCE_D1_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS orders (
  order_key TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  tool_version TEXT NOT NULL,
  payer_scope TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  price_version TEXT NOT NULL,
  price_usd REAL NOT NULL,
  status TEXT NOT NULL,
  reservation_id TEXT,
  prepared_payload_json TEXT,
  tx_hash TEXT,
  payment_nonce_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_order_id ON orders(order_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);

CREATE TABLE IF NOT EXISTS settlement_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  route TEXT NOT NULL,
  amount_usd REAL NOT NULL,
  tx_hash TEXT,
  order_id TEXT,
  network TEXT NOT NULL,
  cache_hit INTEGER NOT NULL DEFAULT 0,
  timestamp TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_settlement_events_service ON settlement_events(service_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS reliability_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id TEXT NOT NULL,
  dimension TEXT NOT NULL,
  ok INTEGER NOT NULL,
  latency_ms REAL,
  timestamp TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reliability_events_service ON reliability_events(service_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS b2b_usage (
  key_id TEXT NOT NULL,
  month TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (key_id, month)
);

CREATE TABLE IF NOT EXISTS demand_requests (
  request_id TEXT PRIMARY KEY,
  service_id TEXT,
  goal TEXT,
  country TEXT,
  desired_output_type TEXT,
  price_band_usd TEXT,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fi_batch_quotes (
  quote_id TEXT PRIMARY KEY,
  service_id TEXT,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS funnel_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  route TEXT NOT NULL,
  event_type TEXT NOT NULL,
  facilitator TEXT,
  timestamp TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_funnel_events_service ON funnel_events(service_id, timestamp DESC);
`;

interface OrderRow {
  order_key: string;
  order_id: string;
  service_id: string;
  tool_name: string;
  tool_version: string;
  payer_scope: string;
  input_hash: string;
  price_version: string;
  price_usd: number;
  status: string;
  reservation_id: string | null;
  prepared_payload_json: string | null;
  tx_hash: string | null;
  payment_nonce_hash: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
}

interface SettlementEventRow {
  id: number;
  service_id: string;
  tool: string;
  route: string;
  amount_usd: number;
  tx_hash: string | null;
  order_id: string | null;
  network: string;
  cache_hit: number;
  timestamp: string;
}

interface ReliabilityEventRow {
  id: number;
  service_id: string;
  dimension: string;
  ok: number;
  latency_ms: number | null;
  timestamp: string;
}

interface FunnelEventRow {
  id: number;
  service_id: string;
  tool: string;
  route: string;
  event_type: string;
  facilitator: string | null;
  timestamp: string;
}

interface B2BUsageRow {
  key_id: string;
  month: string;
  count: number;
  updated_at: string;
}

/**
 * Lightweight deterministic in-memory D1DatabaseLike implementation for Vitest
 * and local Node.js tests without Wrangler/miniflare.
 */
export class InMemoryD1Database implements D1DatabaseLike {
  private readonly orders = new Map<string, OrderRow>();
  private readonly settlementEvents: SettlementEventRow[] = [];
  private readonly reliabilityEvents: ReliabilityEventRow[] = [];
  private readonly funnelEvents: FunnelEventRow[] = [];
  private readonly b2bUsage = new Map<string, B2BUsageRow>();
  private readonly demandRequests = new Map<string, Record<string, unknown>>();
  private readonly fiBatchQuotes = new Map<string, Record<string, unknown>>();
  private nextSettlementId = 1;
  private nextReliabilityId = 1;
  private nextFunnelId = 1;

  async exec(_query: string): Promise<unknown> {
    return { count: 0, duration: 0 };
  }

  prepare(query: string): D1PreparedStatementLike {
    return new InMemoryD1PreparedStatement(this, query, []);
  }

  async batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<D1Result<T>[]> {
    const results: D1Result<T>[] = [];
    for (const stmt of statements) {
      results.push((await stmt.all<T>()) as D1Result<T>);
    }
    return results;
  }

  executeSql(query: string, params: unknown[]): { results: unknown[]; changes: number } {
    const sql = query.replace(/\s+/g, " ").trim();

    // --- ORDERS ---
    if (/^SELECT \* FROM orders WHERE order_key = \?$/i.test(sql)) {
      const row = this.orders.get(String(params[0]));
      return { results: row ? [{ ...row }] : [], changes: 0 };
    }

    if (/^INSERT INTO orders\b/i.test(sql)) {
      const row: OrderRow = {
        order_key: String(params[0]),
        order_id: String(params[1]),
        service_id: String(params[2]),
        tool_name: String(params[3]),
        tool_version: String(params[4]),
        payer_scope: String(params[5]),
        input_hash: String(params[6]),
        price_version: String(params[7]),
        price_usd: Number(params[8]),
        status: String(params[9]),
        reservation_id: params[10] != null ? String(params[10]) : null,
        prepared_payload_json: params[11] != null ? String(params[11]) : null,
        tx_hash: params[12] != null ? String(params[12]) : null,
        payment_nonce_hash: params[13] != null ? String(params[13]) : null,
        created_at: String(params[14]),
        updated_at: String(params[15]),
        expires_at: String(params[16])
      };
      this.orders.set(row.order_key, row);
      return { results: [], changes: 1 };
    }

    if (/^UPDATE orders SET status = 'settling'/i.test(sql)) {
      const preparedJson = params[0] != null ? String(params[0]) : null;
      const updatedAt = String(params[1]);
      const orderKey = String(params[2]);
      const reservationId = params[3] != null ? String(params[3]) : null;
      const existing = this.orders.get(orderKey);
      if (!existing || (reservationId && existing.reservation_id !== reservationId)) {
        return { results: [], changes: 0 };
      }
      this.orders.set(orderKey, {
        ...existing,
        status: "settling",
        prepared_payload_json: preparedJson,
        updated_at: updatedAt
      });
      return { results: [], changes: 1 };
    }

    if (/^UPDATE orders SET status = 'settled'/i.test(sql)) {
      const preparedJson = params[0] != null ? String(params[0]) : null;
      const txHash = params[1] != null ? String(params[1]) : null;
      const updatedAt = String(params[2]);
      const expiresAt = String(params[3]);
      const orderKey = String(params[4]);
      const existing = this.orders.get(orderKey);
      if (!existing) return { results: [], changes: 0 };
      this.orders.set(orderKey, {
        ...existing,
        status: "settled",
        prepared_payload_json: preparedJson,
        tx_hash: txHash,
        updated_at: updatedAt,
        expires_at: expiresAt
      });
      return { results: [], changes: 1 };
    }

    if (/^UPDATE orders SET status = 'settlement_unknown'/i.test(sql)) {
      const updatedAt = String(params[0]);
      const orderKey = String(params[1]);
      const existing = this.orders.get(orderKey);
      if (!existing) return { results: [], changes: 0 };
      this.orders.set(orderKey, {
        ...existing,
        status: "settlement_unknown",
        updated_at: updatedAt
      });
      return { results: [], changes: 1 };
    }

    if (/^UPDATE orders SET status = 'aborted'/i.test(sql)) {
      const updatedAt = String(params[0]);
      const orderKey = String(params[1]);
      const existing = this.orders.get(orderKey);
      if (!existing) return { results: [], changes: 0 };
      this.orders.set(orderKey, {
        ...existing,
        status: "aborted",
        updated_at: updatedAt
      });
      return { results: [], changes: 1 };
    }

    // --- SETTLEMENT_EVENTS ---
    if (/^INSERT INTO settlement_events\b/i.test(sql)) {
      this.settlementEvents.push({
        id: this.nextSettlementId++,
        service_id: String(params[0]),
        tool: String(params[1]),
        route: String(params[2]),
        amount_usd: Number(params[3]),
        tx_hash: params[4] != null ? String(params[4]) : null,
        order_id: params[5] != null ? String(params[5]) : null,
        network: String(params[6]),
        cache_hit: Number(params[7]) ? 1 : 0,
        timestamp: String(params[8])
      });
      return { results: [], changes: 1 };
    }

    if (/^SELECT .* FROM settlement_events WHERE service_id = \?/i.test(sql)) {
      const serviceId = String(params[0]);
      const rows = this.settlementEvents
        .filter((r) => r.service_id === serviceId)
        .sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : b.id - a.id));
      return { results: rows.map((r) => ({ ...r })), changes: 0 };
    }

    // --- RELIABILITY_EVENTS ---
    if (/^INSERT INTO reliability_events\b/i.test(sql)) {
      this.reliabilityEvents.push({
        id: this.nextReliabilityId++,
        service_id: String(params[0]),
        dimension: String(params[1]),
        ok: Number(params[2]) ? 1 : 0,
        latency_ms: params[3] != null ? Number(params[3]) : null,
        timestamp: String(params[4])
      });
      return { results: [], changes: 1 };
    }

    if (/^SELECT .* FROM reliability_events WHERE service_id = \?/i.test(sql)) {
      const serviceId = String(params[0]);
      const rows = this.reliabilityEvents.filter((r) => r.service_id === serviceId);
      return { results: rows.map((r) => ({ ...r })), changes: 0 };
    }

    // --- B2B_USAGE ---
    if (/^INSERT OR IGNORE INTO b2b_usage\b/i.test(sql)) {
      const keyId = String(params[0]);
      const month = String(params[1]);
      const updatedAt = String(params[2]);
      const composite = `${keyId}:${month}`;
      if (!this.b2bUsage.has(composite)) {
        this.b2bUsage.set(composite, { key_id: keyId, month, count: 0, updated_at: updatedAt });
        return { results: [], changes: 1 };
      }
      return { results: [], changes: 0 };
    }

    if (/^UPDATE b2b_usage SET count = count \+ 1\b/i.test(sql)) {
      const updatedAt = String(params[0]);
      const keyId = String(params[1]);
      const month = String(params[2]);
      const limit = Number(params[3]);
      const composite = `${keyId}:${month}`;
      const existing = this.b2bUsage.get(composite);
      if (!existing || existing.count >= limit) {
        return { results: [], changes: 0 };
      }
      this.b2bUsage.set(composite, {
        ...existing,
        count: existing.count + 1,
        updated_at: updatedAt
      });
      return { results: [], changes: 1 };
    }

    if (/^SELECT count FROM b2b_usage WHERE key_id = \? AND month = \?$/i.test(sql)) {
      const keyId = String(params[0]);
      const month = String(params[1]);
      const existing = this.b2bUsage.get(`${keyId}:${month}`);
      return { results: existing ? [{ count: existing.count }] : [], changes: 0 };
    }

    // --- DEMAND_REQUESTS & FI_BATCH_QUOTES ---
    if (/^INSERT OR REPLACE INTO demand_requests\b/i.test(sql)) {
      this.demandRequests.set(String(params[0]), { request_id: String(params[0]), payload_json: String(params[1]) });
      return { results: [], changes: 1 };
    }

    if (/^INSERT OR REPLACE INTO fi_batch_quotes\b/i.test(sql)) {
      this.fiBatchQuotes.set(String(params[0]), { quote_id: String(params[0]), payload_json: String(params[1]) });
      return { results: [], changes: 1 };
    }

    // --- FUNNEL_EVENTS ---
    if (/^CREATE TABLE IF NOT EXISTS funnel_events\b/i.test(sql) || /^CREATE INDEX IF NOT EXISTS idx_funnel_events_service\b/i.test(sql)) {
      return { results: [], changes: 0 };
    }

    if (/^INSERT INTO funnel_events\b/i.test(sql)) {
      this.funnelEvents.push({
        id: this.nextFunnelId++,
        service_id: String(params[0]),
        tool: String(params[1]),
        route: String(params[2]),
        event_type: String(params[3]),
        facilitator: params[4] != null ? String(params[4]) : null,
        timestamp: String(params[5])
      });
      return { results: [], changes: 1 };
    }

    if (/^SELECT .* FROM funnel_events WHERE service_id = \?/i.test(sql)) {
      const serviceId = String(params[0]);
      const rows = this.funnelEvents
        .filter((r) => r.service_id === serviceId)
        .sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : b.id - a.id));
      return { results: rows.map((r) => ({ ...r })), changes: 0 };
    }

    throw new Error(`InMemoryD1Database: unsupported SQL statement: ${sql}`);
  }
}

class InMemoryD1PreparedStatement implements D1PreparedStatementLike {
  constructor(
    private readonly db: InMemoryD1Database,
    private readonly query: string,
    private readonly params: unknown[]
  ) {}

  bind(...values: unknown[]): D1PreparedStatementLike {
    return new InMemoryD1PreparedStatement(this.db, this.query, values);
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const { results } = this.db.executeSql(this.query, this.params);
    if (results.length === 0) return null;
    const row = results[0] as Record<string, unknown>;
    if (colName !== undefined) {
      return (colName in row ? row[colName] : null) as T | null;
    }
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const { results, changes } = this.db.executeSql(this.query, this.params);
    return {
      results: results as T[],
      success: true,
      meta: { changes }
    };
  }

  async run(): Promise<D1Result<unknown>> {
    const { results, changes } = this.db.executeSql(this.query, this.params);
    return {
      results,
      success: true,
      meta: { changes }
    };
  }
}

// ============================================================================
// D1OrderReceiptStore
// ============================================================================

export type D1OrderStatus =
  | "pending"
  | "settling"
  | "settled"
  | "settlement_unknown"
  | "aborted";

export interface D1OrderRecord {
  orderKey: string;
  orderId: string;
  serviceId: string;
  toolName: string;
  toolVersion: string;
  payerScope: string;
  inputHash: string;
  priceVersion: string;
  priceUsd: number;
  status: D1OrderStatus;
  reservationId?: string;
  preparedPayload?: Record<string, unknown>;
  txHash?: string;
  paymentNonceHash?: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export interface D1ReserveOrderInput {
  orderId: string;
  serviceId: string;
  toolName: string;
  toolVersion: string;
  payerScope: string;
  inputHash: string;
  priceVersion: string;
  priceUsd: number;
  paymentNonceHash?: string;
  ttlSeconds?: number;
  pendingLockTtlSeconds?: number;
}

export type D1OrderReservationResult =
  | { status: "conflict"; existing: D1OrderRecord }
  | { status: "payer_mismatch"; existing: D1OrderRecord }
  | { status: "settled"; receipt: D1OrderRecord }
  | { status: "settlement_unknown"; existing: D1OrderRecord }
  | { status: "in_progress"; existing: D1OrderRecord }
  | {
      status: "reserved";
      reservationId: string;
      markSettling: (preparedPayload: Record<string, unknown>) => Promise<void>;
      commit: (payload: Record<string, unknown>, txHash?: string) => Promise<void>;
      markUnknown: () => Promise<void>;
      abort: () => Promise<void>;
    };

type D1PendingResolution =
  | { status: "settled"; receipt: D1OrderRecord }
  | { status: "settlement_unknown"; existing: D1OrderRecord }
  | { status: "aborted" };

interface D1PendingHandle {
  inputHash: string;
  payerScope: string;
  paymentNonceHash?: string;
  reservationId: string;
  promise: Promise<D1PendingResolution>;
  resolve: (outcome: D1PendingResolution) => void;
}

const D1_SHARED_IN_FLIGHT = new WeakMap<D1DatabaseLike, Map<string, D1PendingHandle>>();

function getD1InFlightMap(db: D1DatabaseLike): Map<string, D1PendingHandle> {
  let map = D1_SHARED_IN_FLIGHT.get(db);
  if (!map) {
    map = new Map<string, D1PendingHandle>();
    D1_SHARED_IN_FLIGHT.set(db, map);
  }
  return map;
}

function rowToD1OrderRecord(row: OrderRow): D1OrderRecord {
  let preparedPayload: Record<string, unknown> | undefined;
  if (row.prepared_payload_json) {
    try {
      const parsed: unknown = JSON.parse(row.prepared_payload_json);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        preparedPayload = parsed as Record<string, unknown>;
      }
    } catch {
      preparedPayload = undefined;
    }
  }
  return {
    orderKey: row.order_key,
    orderId: row.order_id,
    serviceId: row.service_id,
    toolName: row.tool_name,
    toolVersion: row.tool_version,
    payerScope: row.payer_scope,
    inputHash: row.input_hash,
    priceVersion: row.price_version,
    priceUsd: row.price_usd,
    status: row.status as D1OrderStatus,
    reservationId: row.reservation_id ?? undefined,
    preparedPayload,
    txHash: row.tx_hash ?? undefined,
    paymentNonceHash: row.payment_nonce_hash ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at
  };
}

function matchesPayerOrNonce(
  existing: { payerScope: string; paymentNonceHash?: string },
  payerScope: string,
  paymentNonceHash?: string
): boolean {
  if (existing.payerScope === payerScope) return true;
  if (paymentNonceHash && existing.paymentNonceHash && existing.paymentNonceHash === paymentNonceHash) {
    return true;
  }
  return false;
}

export class D1OrderReceiptStore {
  private readonly db: D1DatabaseLike;
  private readonly inFlight: Map<string, D1PendingHandle>;
  private readonly defaultTtlSeconds: number;
  private readonly defaultPendingTtlSeconds: number;

  constructor(db: D1DatabaseLike, ttlSeconds = 86_400, pendingLockTtlSeconds = 60) {
    this.db = db;
    this.inFlight = getD1InFlightMap(db);
    this.defaultTtlSeconds = ttlSeconds;
    this.defaultPendingTtlSeconds = pendingLockTtlSeconds;
  }

  private orderKey(serviceId: string, orderId: string): string {
    return `${serviceId}:${orderId}`;
  }

  async getOrder(serviceId: string, orderId: string): Promise<D1OrderRecord | null> {
    const row = await this.db
      .prepare("SELECT * FROM orders WHERE order_key = ?")
      .bind(this.orderKey(serviceId, orderId))
      .first<OrderRow>();
    return row ? rowToD1OrderRecord(row) : null;
  }

  async reserveOrder(input: D1ReserveOrderInput): Promise<D1OrderReservationResult> {
    const key = this.orderKey(input.serviceId, input.orderId);
    const existingInFlight = this.inFlight.get(key);
    if (existingInFlight) {
      if (existingInFlight.inputHash !== input.inputHash) {
        const rec = await this.getOrder(input.serviceId, input.orderId);
        return {
          status: "conflict",
          existing: rec ?? {
            orderKey: key,
            orderId: input.orderId,
            serviceId: input.serviceId,
            toolName: input.toolName,
            toolVersion: input.toolVersion,
            payerScope: existingInFlight.payerScope,
            inputHash: existingInFlight.inputHash,
            priceVersion: input.priceVersion,
            priceUsd: input.priceUsd,
            status: "pending",
            reservationId: existingInFlight.reservationId,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 60_000).toISOString()
          }
        };
      }
      if (!matchesPayerOrNonce(existingInFlight, input.payerScope, input.paymentNonceHash)) {
        const rec = await this.getOrder(input.serviceId, input.orderId);
        return {
          status: "payer_mismatch",
          existing: rec ?? {
            orderKey: key,
            orderId: input.orderId,
            serviceId: input.serviceId,
            toolName: input.toolName,
            toolVersion: input.toolVersion,
            payerScope: existingInFlight.payerScope,
            inputHash: existingInFlight.inputHash,
            priceVersion: input.priceVersion,
            priceUsd: input.priceUsd,
            status: "pending",
            reservationId: existingInFlight.reservationId,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 60_000).toISOString()
          }
        };
      }
      const outcome = await existingInFlight.promise;
      if (outcome.status === "settled") {
        return { status: "settled", receipt: outcome.receipt };
      }
      if (outcome.status === "settlement_unknown") {
        return { status: "settlement_unknown", existing: outcome.existing };
      }
      return this.reserveOrder(input);
    }

    const reservationId = `res_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    let resolveHandle!: (outcome: D1PendingResolution) => void;
    const promise = new Promise<D1PendingResolution>((resolve) => {
      resolveHandle = resolve;
    });
    const handle: D1PendingHandle = {
      inputHash: input.inputHash,
      payerScope: input.payerScope,
      paymentNonceHash: input.paymentNonceHash,
      reservationId,
      promise,
      resolve: resolveHandle
    };
    this.inFlight.set(key, handle);

    const releaseHandle = (outcome: D1PendingResolution) => {
      if (this.inFlight.get(key) === handle) {
        this.inFlight.delete(key);
      }
      handle.resolve(outcome);
    };

    try {
      const existing = await this.getOrder(input.serviceId, input.orderId);
      if (existing) {
        if (existing.status === "settled") {
          releaseHandle({ status: "settled", receipt: existing });
          if (existing.inputHash !== input.inputHash) {
            return { status: "conflict", existing };
          }
          if (!matchesPayerOrNonce(existing, input.payerScope, input.paymentNonceHash)) {
            return { status: "payer_mismatch", existing };
          }
          return { status: "settled", receipt: existing };
        }

        if (existing.status === "settlement_unknown") {
          releaseHandle({ status: "settlement_unknown", existing });
          if (existing.inputHash !== input.inputHash) {
            return { status: "conflict", existing };
          }
          if (!matchesPayerOrNonce(existing, input.payerScope, input.paymentNonceHash)) {
            return { status: "payer_mismatch", existing };
          }
          return { status: "settlement_unknown", existing };
        }

        if (existing.status === "pending" || existing.status === "settling") {
          const expiresMs = Date.parse(existing.expiresAt);
          if (Number.isFinite(expiresMs) && expiresMs > Date.now()) {
            releaseHandle({ status: "aborted" });
            if (existing.inputHash !== input.inputHash) {
              return { status: "conflict", existing };
            }
            if (!matchesPayerOrNonce(existing, input.payerScope, input.paymentNonceHash)) {
              return { status: "payer_mismatch", existing };
            }
            return { status: "in_progress", existing };
          }
        }
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const pendingTtl = input.pendingLockTtlSeconds ?? this.defaultPendingTtlSeconds;
      const ttlSeconds = input.ttlSeconds ?? this.defaultTtlSeconds;
      const pendingExpiresIso = new Date(nowMs + pendingTtl * 1000).toISOString();

      await this.db
        .prepare(
          `INSERT INTO orders (
            order_key, order_id, service_id, tool_name, tool_version, payer_scope,
            input_hash, price_version, price_usd, status, reservation_id,
            prepared_payload_json, tx_hash, payment_nonce_hash, created_at, updated_at, expires_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(order_key) DO UPDATE SET
            tool_name = excluded.tool_name,
            tool_version = excluded.tool_version,
            payer_scope = excluded.payer_scope,
            input_hash = excluded.input_hash,
            price_version = excluded.price_version,
            price_usd = excluded.price_usd,
            status = excluded.status,
            reservation_id = excluded.reservation_id,
            prepared_payload_json = excluded.prepared_payload_json,
            tx_hash = excluded.tx_hash,
            payment_nonce_hash = excluded.payment_nonce_hash,
            updated_at = excluded.updated_at,
            expires_at = excluded.expires_at`
        )
        .bind(
          key,
          input.orderId,
          input.serviceId,
          input.toolName,
          input.toolVersion,
          input.payerScope,
          input.inputHash,
          input.priceVersion,
          input.priceUsd,
          "pending",
          reservationId,
          null,
          null,
          input.paymentNonceHash ?? null,
          nowIso,
          nowIso,
          pendingExpiresIso
        )
        .run();

      let finalized = false;

      return {
        status: "reserved",
        reservationId,
        markSettling: async (preparedPayload: Record<string, unknown>) => {
          const updatedAt = new Date().toISOString();
          await this.db
            .prepare(
              "UPDATE orders SET status = 'settling', prepared_payload_json = ?, updated_at = ? WHERE order_key = ? AND reservation_id = ?"
            )
            .bind(JSON.stringify(preparedPayload), updatedAt, key, reservationId)
            .run();
        },
        commit: async (payload: Record<string, unknown>, txHash?: string) => {
          if (finalized) return;
          finalized = true;
          const settledAt = new Date().toISOString();
          const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
          await this.db
            .prepare(
              "UPDATE orders SET status = 'settled', prepared_payload_json = ?, tx_hash = ?, updated_at = ?, expires_at = ? WHERE order_key = ?"
            )
            .bind(JSON.stringify(payload), txHash ?? null, settledAt, expiresAt, key)
            .run();

          const receipt: D1OrderRecord = {
            orderKey: key,
            orderId: input.orderId,
            serviceId: input.serviceId,
            toolName: input.toolName,
            toolVersion: input.toolVersion,
            payerScope: input.payerScope,
            inputHash: input.inputHash,
            priceVersion: input.priceVersion,
            priceUsd: input.priceUsd,
            status: "settled",
            reservationId,
            preparedPayload: payload,
            txHash,
            paymentNonceHash: input.paymentNonceHash,
            createdAt: nowIso,
            updatedAt: settledAt,
            expiresAt
          };
          releaseHandle({ status: "settled", receipt });
        },
        markUnknown: async () => {
          if (finalized) return;
          finalized = true;
          const updatedAt = new Date().toISOString();
          await this.db
            .prepare("UPDATE orders SET status = 'settlement_unknown', updated_at = ? WHERE order_key = ?")
            .bind(updatedAt, key)
            .run();
          const unknownRecord: D1OrderRecord = {
            orderKey: key,
            orderId: input.orderId,
            serviceId: input.serviceId,
            toolName: input.toolName,
            toolVersion: input.toolVersion,
            payerScope: input.payerScope,
            inputHash: input.inputHash,
            priceVersion: input.priceVersion,
            priceUsd: input.priceUsd,
            status: "settlement_unknown",
            reservationId,
            paymentNonceHash: input.paymentNonceHash,
            createdAt: nowIso,
            updatedAt,
            expiresAt: pendingExpiresIso
          };
          releaseHandle({ status: "settlement_unknown", existing: unknownRecord });
        },
        abort: async () => {
          if (finalized) return;
          finalized = true;
          const updatedAt = new Date().toISOString();
          await this.db
            .prepare("UPDATE orders SET status = 'aborted', updated_at = ? WHERE order_key = ?")
            .bind(updatedAt, key)
            .run();
          releaseHandle({ status: "aborted" });
        }
      };
    } catch (err) {
      releaseHandle({ status: "aborted" });
      throw err;
    }
  }
}

// ============================================================================
// D1SettlementMetricsStore
// ============================================================================

export class D1SettlementMetricsStore implements SettlementMetricsStore {
  private readonly db: D1DatabaseLike;
  private readonly serviceId: string;
  private readonly maxRecent: number;
  private funnelTableReady = false;

  constructor(
    db: D1DatabaseLike,
    serviceId: string,
    options: { maxRecent?: number } = {}
  ) {
    this.db = db;
    this.serviceId = serviceId;
    this.maxRecent = options.maxRecent ?? METRICS_RECENT_LIMIT;
  }

  private async ensureFunnelTable(): Promise<void> {
    if (this.funnelTableReady) return;
    await this.db
      .prepare(
        `CREATE TABLE IF NOT EXISTS funnel_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          service_id TEXT NOT NULL,
          tool TEXT NOT NULL,
          route TEXT NOT NULL,
          event_type TEXT NOT NULL,
          facilitator TEXT,
          timestamp TEXT NOT NULL
        )`
      )
      .run();
    await this.db
      .prepare(
        "CREATE INDEX IF NOT EXISTS idx_funnel_events_service ON funnel_events(service_id, timestamp DESC)"
      )
      .run();
    this.funnelTableReady = true;
  }

  async recordSettlement(record: SettlementMetricRecord): Promise<void> {
    try {
      await this.db
        .prepare(
          `INSERT INTO settlement_events (
            service_id, tool, route, amount_usd, tx_hash, order_id, network, cache_hit, timestamp
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          this.serviceId,
          record.tool,
          record.route,
          Number.isFinite(record.amountUsd) ? record.amountUsd : 0,
          record.txHash ?? null,
          record.orderId ?? null,
          record.network,
          record.cacheHit ? 1 : 0,
          record.timestamp
        )
        .run();
    } catch {
      // Fail-open: metrics recording must never break request handling
    }
  }

  async recordFunnelEvent(record: FunnelEventRecord): Promise<void> {
    try {
      await this.ensureFunnelTable();
      await this.db
        .prepare(
          `INSERT INTO funnel_events (
            service_id, tool, route, event_type, facilitator, timestamp
          ) VALUES (?, ?, ?, ?, ?, ?)`
        )
        .bind(
          this.serviceId,
          record.tool,
          record.route,
          record.eventType,
          record.facilitator ?? null,
          record.timestamp
        )
        .run();
    } catch {
      // Fail-open: funnel recording must never break request handling
    }
  }

  private async getFunnelSummary(): Promise<ReturnType<typeof createEmptyFunnelSummary>> {
    const funnel = createEmptyFunnelSummary();
    try {
      await this.ensureFunnelTable();
      const res = await this.db
        .prepare(
          "SELECT id, service_id, tool, route, event_type, facilitator, timestamp FROM funnel_events WHERE service_id = ? ORDER BY timestamp DESC"
        )
        .bind(this.serviceId)
        .all<FunnelEventRow>();

      for (const row of res.results ?? []) {
        const eventType = row.event_type as FunnelEventType;
        const toolStats = funnel.byTool[row.tool] ?? {
          challenges402: 0,
          freeCalls: 0,
          paidSettled: 0,
          conversionPct: null
        };
        if (eventType === "challenge_402") {
          funnel.challenges402 += 1;
          toolStats.challenges402 += 1;
        } else if (eventType === "free_call") {
          funnel.freeCalls += 1;
          toolStats.freeCalls += 1;
        } else if (eventType === "verify_failed") {
          funnel.verifyFailed += 1;
        } else if (eventType === "settle_failed") {
          funnel.settleFailed += 1;
        } else if (eventType === "paid_settled") {
          toolStats.paidSettled += 1;
          const fac = row.facilitator ?? "cdp";
          funnel.paidByFacilitator[fac] = (funnel.paidByFacilitator[fac] ?? 0) + 1;
        }
        toolStats.conversionPct = computeConversionPct(toolStats.challenges402, toolStats.paidSettled);
        funnel.byTool[row.tool] = toolStats;
      }
      return funnel;
    } catch {
      return funnel;
    }
  }

  async getSummary(): Promise<ServiceMetricsSummary> {
    try {
      const res = await this.db
        .prepare(
          "SELECT id, service_id, tool, route, amount_usd, tx_hash, order_id, network, cache_hit, timestamp FROM settlement_events WHERE service_id = ? ORDER BY timestamp DESC"
        )
        .bind(this.serviceId)
        .all<SettlementEventRow>();

      const summary = createEmptyMetricsSummary(this.serviceId);
      const rows = res.results ?? [];
      const funnel = await this.getFunnelSummary();
      summary.funnel = funnel;
      if (rows.length === 0) return summary;

      summary.updatedAt = rows[0]!.timestamp;

      for (const row of rows) {
        const amount = Number.isFinite(row.amount_usd) ? row.amount_usd : 0;
        const route: SettlementRoute = row.route === "mcp" ? "mcp" : "rest";
        summary.totalSettledCount += 1;
        summary.totalSettledUsd = Math.round((summary.totalSettledUsd + amount) * 1_000_000) / 1_000_000;

        const prevTool = summary.byTool[row.tool] ?? { settledCount: 0, settledUsd: 0 };
        summary.byTool[row.tool] = {
          settledCount: prevTool.settledCount + 1,
          settledUsd: Math.round((prevTool.settledUsd + amount) * 1_000_000) / 1_000_000,
          lastSettledAt:
            !prevTool.lastSettledAt || row.timestamp > prevTool.lastSettledAt
              ? row.timestamp
              : prevTool.lastSettledAt
        };

        summary.byRoute[route].settledCount += 1;
        summary.byRoute[route].settledUsd =
          Math.round((summary.byRoute[route].settledUsd + amount) * 1_000_000) / 1_000_000;

        if (summary.recent.length < this.maxRecent) {
          summary.recent.push({
            timestamp: row.timestamp,
            tool: row.tool,
            route,
            amountUsd: amount,
            ...(row.tx_hash ? { txHash: row.tx_hash } : {}),
            ...(row.order_id ? { orderId: row.order_id } : {}),
            network: row.network,
            cacheHit: Boolean(row.cache_hit)
          });
        }
      }

      return summary;
    } catch {
      return createEmptyMetricsSummary(this.serviceId);
    }
  }
}

// ============================================================================
// D1ReliabilityIndexStore
// ============================================================================

export class D1ReliabilityIndexStore implements ReliabilityIndexStore {
  constructor(private readonly db: D1DatabaseLike) {}

  async recordOutcome(input: ReliabilityDimensionInput): Promise<void> {
    try {
      const ts = input.timestamp ?? new Date().toISOString();
      const latency =
        typeof input.latencyMs === "number" && Number.isFinite(input.latencyMs) && input.latencyMs >= 0
          ? input.latencyMs
          : null;
      await this.db
        .prepare(
          "INSERT INTO reliability_events (service_id, dimension, ok, latency_ms, timestamp) VALUES (?, ?, ?, ?, ?)"
        )
        .bind(input.serviceId, input.dimension, input.ok ? 1 : 0, latency, ts)
        .run();
    } catch {
      // fail-open
    }
  }

  async getSummary(serviceId: string): Promise<ReliabilityIndexSummary> {
    try {
      const res = await this.db
        .prepare(
          "SELECT id, service_id, dimension, ok, latency_ms, timestamp FROM reliability_events WHERE service_id = ?"
        )
        .bind(serviceId)
        .all<ReliabilityEventRow>();

      const rows = res.results ?? [];
      const buckets: Record<string, ReliabilityBucket> = {};
      const latencySums: Record<string, number> = {};
      let updatedAt: string | null = null;

      for (const row of rows) {
        if (!updatedAt || row.timestamp > updatedAt) {
          updatedAt = row.timestamp;
        }
        const prev = buckets[row.dimension] ?? {
          okCount: 0,
          outageCount: 0,
          totalCount: 0,
          uptimePct: 100,
          avgLatencyMs: 0,
          lastSeenAt: row.timestamp
        };
        const okCount = prev.okCount + (row.ok ? 1 : 0);
        const outageCount = prev.outageCount + (row.ok ? 0 : 1);
        const totalCount = prev.totalCount + 1;
        const latencySum =
          (latencySums[row.dimension] ?? 0) +
          (typeof row.latency_ms === "number" && Number.isFinite(row.latency_ms) && row.latency_ms >= 0
            ? row.latency_ms
            : 0);
        latencySums[row.dimension] = latencySum;

        buckets[row.dimension] = {
          okCount,
          outageCount,
          totalCount,
          uptimePct: Math.round((okCount / totalCount) * 10000) / 100,
          avgLatencyMs: Math.round((latencySum / totalCount) * 100) / 100,
          lastSeenAt: row.timestamp > prev.lastSeenAt ? row.timestamp : prev.lastSeenAt
        };
      }

      return {
        serviceId,
        storage: "kv",
        updatedAt,
        buckets
      };
    } catch {
      return {
        serviceId,
        storage: "kv",
        updatedAt: null,
        buckets: {}
      };
    }
  }
}
