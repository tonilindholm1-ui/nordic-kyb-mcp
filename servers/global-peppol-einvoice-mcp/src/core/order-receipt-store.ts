import { CloudflareKvCache, type CacheStore } from "@jarvis-marketplace/mcp-kit";

export interface SettledOrderReceipt {
  status?: "settled";
  orderId: string;
  fingerprint: string;
  payerScope?: string;
  paymentNonceHash?: string;
  txHash?: string;
  settledAt: string;
  payload: Record<string, unknown>;
}

export interface PendingOrderRecord {
  status: "pending" | "settling";
  orderId: string;
  fingerprint: string;
  payerScope?: string;
  paymentNonceHash?: string;
  reservationId: string;
  preparedPayload?: Record<string, unknown>;
  createdAt: string;
  expiresAt: string;
}

export interface SettlementUnknownOrderRecord {
  status: "settlement_unknown";
  orderId: string;
  fingerprint: string;
  payerScope?: string;
  paymentNonceHash?: string;
  reservationId: string;
  updatedAt: string;
}

export interface AbortedOrderRecord {
  status: "aborted";
  orderId: string;
  fingerprint: string;
  reservationId: string;
  abortedAt: string;
}

type OrderStoreRecord =
  | SettledOrderReceipt
  | PendingOrderRecord
  | SettlementUnknownOrderRecord
  | AbortedOrderRecord;

type PendingResolution =
  | { status: "settled"; receipt: SettledOrderReceipt }
  | { status: "settlement_unknown"; existing: SettlementUnknownOrderRecord }
  | { status: "aborted" };

interface PendingOrderHandle {
  fingerprint: string;
  payerScope?: string;
  paymentNonceHash?: string;
  reservationId: string;
  promise: Promise<PendingResolution>;
  resolve: (outcome: PendingResolution) => void;
}

export type OrderReservationResult =
  | { status: "conflict" }
  | { status: "settled"; receipt: SettledOrderReceipt }
  | { status: "in_progress" }
  | {
      status: "reserved";
      reservationId: string;
      markSettling: (preparedPayload: Record<string, unknown>) => Promise<void>;
      commit: (payload: Record<string, unknown>, txHash?: string) => Promise<void>;
      markUnknown: () => Promise<void>;
      abort: () => Promise<void>;
    };

export type OrderReservationResultV2 =
  | OrderReservationResult
  | { status: "payer_mismatch" }
  | { status: "settlement_unknown"; existing: SettlementUnknownOrderRecord };

const SHARED_IN_FLIGHT = new WeakMap<object, Map<string, PendingOrderHandle>>();

function getBackingStoreKey(cache: CacheStore): object {
  const withBacking = cache as CacheStore & { backingStore?: object };
  return withBacking.backingStore ?? cache;
}

function getSharedInFlightMap(cache: CacheStore): Map<string, PendingOrderHandle> {
  const keyStore = getBackingStoreKey(cache);
  let map = SHARED_IN_FLIGHT.get(keyStore);
  if (!map) {
    map = new Map<string, PendingOrderHandle>();
    SHARED_IN_FLIGHT.set(keyStore, map);
  }
  return map;
}

function matchesPayerScope(
  existing: { payerScope?: string; paymentNonceHash?: string },
  payerScope?: string,
  paymentNonceHash?: string
): boolean {
  if (!payerScope && !existing.payerScope) return true;
  if (payerScope && existing.payerScope && existing.payerScope === payerScope) return true;
  if (paymentNonceHash && existing.paymentNonceHash && existing.paymentNonceHash === paymentNonceHash) {
    return true;
  }
  return !existing.payerScope;
}

function isSettledRecord(rec: OrderStoreRecord | null): rec is SettledOrderReceipt {
  if (!rec) return false;
  if (rec.status === "pending" || rec.status === "settling" || rec.status === "settlement_unknown" || rec.status === "aborted") {
    return false;
  }
  return "settledAt" in rec && "payload" in rec;
}

function isUnknownRecord(rec: OrderStoreRecord | null): rec is SettlementUnknownOrderRecord {
  return Boolean(rec && rec.status === "settlement_unknown");
}

function isActivePendingRecord(rec: OrderStoreRecord | null, nowMs = Date.now()): rec is PendingOrderRecord {
  if (!rec || (rec.status !== "pending" && rec.status !== "settling")) return false;
  const expiresMs = Date.parse(rec.expiresAt);
  return Number.isFinite(expiresMs) && expiresMs > nowMs;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Prevents double-charging on retries or concurrent requests for the same opaque orderId.
 * Uses CacheStore (Cloudflare KV when bound, MemoryTtlCache in tests/fallback) plus a
 * WeakMap-shared single-flight reservation table across all instances bound to the same CacheStore.
 */
export class PeppolOrderReceiptStore {
  private readonly cache: CacheStore;
  private readonly inFlight: Map<string, PendingOrderHandle>;
  private readonly ttlSeconds: number;
  private readonly pendingLockTtlSeconds: number;

  constructor(cache: CacheStore, ttlSeconds = 86_400, pendingLockTtlSeconds = 60) {
    this.cache = cache;
    this.inFlight = getSharedInFlightMap(cache);
    this.ttlSeconds = ttlSeconds;
    this.pendingLockTtlSeconds = pendingLockTtlSeconds;
  }

  private key(orderId: string): string {
    return `peppol-order-receipt-v1:${orderId}`;
  }

  async getReceipt(orderId: string): Promise<SettledOrderReceipt | null> {
    const rec = await this.cache.get<OrderStoreRecord>(this.key(orderId));
    return isSettledRecord(rec) ? rec : null;
  }

  async checkReplay(
    orderId: string,
    fingerprint: string
  ): Promise<{ hit: true; receipt: SettledOrderReceipt } | { hit: false; conflict: boolean }> {
    const existing = await this.getReceipt(orderId);
    if (!existing) return { hit: false, conflict: false };
    if (existing.fingerprint !== fingerprint) {
      return { hit: false, conflict: true };
    }
    return { hit: true, receipt: existing };
  }

  async reserveOrder(orderId: string, fingerprint: string): Promise<OrderReservationResult> {
    const res = await this.reserveOrderV2(orderId, fingerprint);
    if (res.status === "payer_mismatch") return { status: "conflict" };
    if (res.status === "settlement_unknown") return { status: "in_progress" };
    return res;
  }

  async reserveOrderV2(
    orderId: string,
    fingerprint: string,
    opts: { payerScope?: string; paymentNonceHash?: string } = {}
  ): Promise<OrderReservationResultV2> {
    const existingInFlight = this.inFlight.get(orderId);
    if (existingInFlight) {
      if (existingInFlight.fingerprint !== fingerprint) {
        return { status: "conflict" };
      }
      if (!matchesPayerScope(existingInFlight, opts.payerScope, opts.paymentNonceHash)) {
        return { status: "payer_mismatch" };
      }
      const outcome = await existingInFlight.promise;
      if (outcome.status === "settled") {
        return { status: "settled", receipt: outcome.receipt };
      }
      if (outcome.status === "settlement_unknown") {
        return { status: "settlement_unknown", existing: outcome.existing };
      }
      // Prior holder aborted; fall through to attempt a fresh reservation.
      return this.reserveOrderV2(orderId, fingerprint, opts);
    }

    // Create and register the in-flight handle synchronously BEFORE any await
    // so concurrent callers on the same backing store observe it immediately.
    const reservationId = `res_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    let resolveHandle!: (outcome: PendingResolution) => void;
    const promise = new Promise<PendingResolution>((resolve) => {
      resolveHandle = resolve;
    });
    const handle: PendingOrderHandle = {
      fingerprint,
      payerScope: opts.payerScope,
      paymentNonceHash: opts.paymentNonceHash,
      reservationId,
      promise,
      resolve: resolveHandle
    };
    this.inFlight.set(orderId, handle);

    const releaseHandle = (outcome: PendingResolution) => {
      if (this.inFlight.get(orderId) === handle) {
        this.inFlight.delete(orderId);
      }
      handle.resolve(outcome);
    };

    try {
      const key = this.key(orderId);
      const existing = await this.cache.get<OrderStoreRecord>(key);

      if (isSettledRecord(existing)) {
        releaseHandle({ status: "settled", receipt: existing });
        if (existing.fingerprint !== fingerprint) {
          return { status: "conflict" };
        }
        if (!matchesPayerScope(existing, opts.payerScope, opts.paymentNonceHash)) {
          return { status: "payer_mismatch" };
        }
        return { status: "settled", receipt: existing };
      }

      if (isUnknownRecord(existing)) {
        releaseHandle({ status: "settlement_unknown", existing });
        if (existing.fingerprint !== fingerprint) {
          return { status: "conflict" };
        }
        if (!matchesPayerScope(existing, opts.payerScope, opts.paymentNonceHash)) {
          return { status: "payer_mismatch" };
        }
        return { status: "settlement_unknown", existing };
      }

      if (isActivePendingRecord(existing)) {
        if (existing.fingerprint !== fingerprint) {
          releaseHandle({ status: "aborted" });
          return { status: "conflict" };
        }
        if (!matchesPayerScope(existing, opts.payerScope, opts.paymentNonceHash)) {
          releaseHandle({ status: "aborted" });
          return { status: "payer_mismatch" };
        }
        // Another instance bound to a separate CacheStore wrapper holds the pending lock;
        // poll briefly with short backoff for settlement completion.
        const backoffsMs = [15, 30, 50, 80, 120];
        for (const delay of backoffsMs) {
          await sleep(delay);
          const polled = await this.cache.get<OrderStoreRecord>(key);
          if (isSettledRecord(polled)) {
            releaseHandle({ status: "settled", receipt: polled });
            return polled.fingerprint === fingerprint
              ? { status: "settled", receipt: polled }
              : { status: "conflict" };
          }
          if (isUnknownRecord(polled)) {
            releaseHandle({ status: "settlement_unknown", existing: polled });
            return { status: "settlement_unknown", existing: polled };
          }
          if (!isActivePendingRecord(polled)) {
            break;
          }
        }
        const latest = await this.cache.get<OrderStoreRecord>(key);
        if (isActivePendingRecord(latest)) {
          releaseHandle({ status: "aborted" });
          return { status: "in_progress" };
        }
      }

      const now = Date.now();
      const pendingRecord: PendingOrderRecord = {
        status: "pending",
        orderId,
        fingerprint,
        payerScope: opts.payerScope,
        paymentNonceHash: opts.paymentNonceHash,
        reservationId,
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + this.pendingLockTtlSeconds * 1000).toISOString()
      };
      await this.cache.set(key, pendingRecord, this.pendingLockTtlSeconds);

      let finalized = false;
      return {
        status: "reserved",
        reservationId,
        markSettling: async (preparedPayload: Record<string, unknown>) => {
          if (finalized) return;
          const settlingRecord: PendingOrderRecord = {
            ...pendingRecord,
            status: "settling",
            preparedPayload
          };
          await this.cache.set(key, settlingRecord, this.pendingLockTtlSeconds);
        },
        commit: async (payload: Record<string, unknown>, txHash?: string) => {
          if (finalized) return;
          finalized = true;
          const receipt: SettledOrderReceipt = {
            status: "settled",
            orderId,
            fingerprint,
            payerScope: opts.payerScope,
            paymentNonceHash: opts.paymentNonceHash,
            txHash,
            settledAt: new Date().toISOString(),
            payload
          };
          await this.cache.set(key, receipt, this.ttlSeconds);
          releaseHandle({ status: "settled", receipt });
        },
        markUnknown: async () => {
          if (finalized) return;
          finalized = true;
          const unknownRecord: SettlementUnknownOrderRecord = {
            status: "settlement_unknown",
            orderId,
            fingerprint,
            payerScope: opts.payerScope,
            paymentNonceHash: opts.paymentNonceHash,
            reservationId,
            updatedAt: new Date().toISOString()
          };
          await this.cache.set(key, unknownRecord, this.ttlSeconds);
          releaseHandle({ status: "settlement_unknown", existing: unknownRecord });
        },
        abort: async () => {
          if (finalized) return;
          finalized = true;
          const abortedRecord: AbortedOrderRecord = {
            status: "aborted",
            orderId,
            fingerprint,
            reservationId,
            abortedAt: new Date().toISOString()
          };
          await this.cache.set(key, abortedRecord, 60);
          releaseHandle({ status: "aborted" });
        }
      };
    } catch (err) {
      releaseHandle({ status: "aborted" });
      throw err;
    }
  }

  async confirmSettled(
    orderId: string,
    fingerprint: string,
    payload: Record<string, unknown>,
    txHash?: string
  ): Promise<void> {
    const receipt: SettledOrderReceipt = {
      status: "settled",
      orderId,
      fingerprint,
      txHash,
      settledAt: new Date().toISOString(),
      payload
    };
    await this.cache.set(this.key(orderId), receipt, this.ttlSeconds);
  }
}

export function buildOrderFingerprint(args: {
  participantId: string;
  requiredProfile?: string;
  network: string;
  goal?: string;
}): string {
  return JSON.stringify([
    args.participantId.trim().toLowerCase(),
    (args.requiredProfile ?? "").trim().toUpperCase(),
    args.network,
    args.goal ?? ""
  ]);
}
