import type { CacheStore } from "@jarvis-marketplace/mcp-kit";

export interface SettledOrderReceipt {
  status?: "settled";
  orderId: string;
  fingerprint: string;
  txHash?: string;
  settledAt: string;
  payload: Record<string, unknown>;
}

export interface PendingOrderRecord {
  status: "pending";
  orderId: string;
  fingerprint: string;
  reservationId: string;
  createdAt: string;
  expiresAt: string;
}

export interface AbortedOrderRecord {
  status: "aborted";
  orderId: string;
  fingerprint: string;
  reservationId: string;
  abortedAt: string;
}

type OrderStoreRecord = SettledOrderReceipt | PendingOrderRecord | AbortedOrderRecord;

type PendingResolution =
  | { status: "settled"; receipt: SettledOrderReceipt }
  | { status: "aborted" };

interface PendingOrderHandle {
  fingerprint: string;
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
      commit: (payload: Record<string, unknown>, txHash?: string) => Promise<void>;
      abort: () => Promise<void>;
    };

const SHARED_IN_FLIGHT = new WeakMap<CacheStore, Map<string, PendingOrderHandle>>();

function getSharedInFlightMap(cache: CacheStore): Map<string, PendingOrderHandle> {
  let map = SHARED_IN_FLIGHT.get(cache);
  if (!map) {
    map = new Map<string, PendingOrderHandle>();
    SHARED_IN_FLIGHT.set(cache, map);
  }
  return map;
}

function isSettledRecord(rec: OrderStoreRecord | null): rec is SettledOrderReceipt {
  if (!rec) return false;
  if (rec.status === "pending" || rec.status === "aborted") return false;
  return "settledAt" in rec && "payload" in rec;
}

function isActivePendingRecord(rec: OrderStoreRecord | null, nowMs = Date.now()): rec is PendingOrderRecord {
  if (!rec || rec.status !== "pending") return false;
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
    const existingInFlight = this.inFlight.get(orderId);
    if (existingInFlight) {
      if (existingInFlight.fingerprint !== fingerprint) {
        return { status: "conflict" };
      }
      const outcome = await existingInFlight.promise;
      if (outcome.status === "settled") {
        return { status: "settled", receipt: outcome.receipt };
      }
      // Prior holder aborted; fall through to attempt a fresh reservation.
      return this.reserveOrder(orderId, fingerprint);
    }

    // Create and register the in-flight handle synchronously BEFORE any await
    // so concurrent callers on the same CacheStore observe it immediately.
    const reservationId = `res_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    let resolveHandle!: (outcome: PendingResolution) => void;
    const promise = new Promise<PendingResolution>((resolve) => {
      resolveHandle = resolve;
    });
    const handle: PendingOrderHandle = {
      fingerprint,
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
        return { status: "settled", receipt: existing };
      }

      if (isActivePendingRecord(existing)) {
        if (existing.fingerprint !== fingerprint) {
          releaseHandle({ status: "aborted" });
          return { status: "conflict" };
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
        reservationId,
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + this.pendingLockTtlSeconds * 1000).toISOString()
      };
      await this.cache.set(key, pendingRecord, this.pendingLockTtlSeconds);

      let finalized = false;
      return {
        status: "reserved",
        reservationId,
        commit: async (payload: Record<string, unknown>, txHash?: string) => {
          if (finalized) return;
          finalized = true;
          const receipt: SettledOrderReceipt = {
            status: "settled",
            orderId,
            fingerprint,
            txHash,
            settledAt: new Date().toISOString(),
            payload
          };
          await this.cache.set(key, receipt, this.ttlSeconds);
          releaseHandle({ status: "settled", receipt });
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
