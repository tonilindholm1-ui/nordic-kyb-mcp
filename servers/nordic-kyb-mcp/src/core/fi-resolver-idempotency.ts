import { ToolError } from "@jarvis-marketplace/mcp-kit";
import type { FiBatchResult } from "./fi-entity-resolver.js";

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  const rotr = (v: number, n: number) => (v >>> n) | (v << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, "0"))
    .join("");
}

export type FiIdempotencyErrorCode =
  | "INVALID_INPUT"
  | "SOURCE_DATA_CHANGED"
  | "BUDGET_EXHAUSTED"
  | "PAYMENT_RECEIPT_REQUIRED";

export class FiIdempotencyError extends Error {
  readonly code: FiIdempotencyErrorCode;

  constructor(code: FiIdempotencyErrorCode, message: string) {
    super(message);
    this.name = "FiIdempotencyError";
    this.code = code;
  }
}

export type IdempotencyOrderStatus = "in_flight" | "settled" | "failed";

export interface IdempotentOrderRecord {
  clientId: string;
  idempotencyKey: string;
  sourceDataHash: string;
  status: IdempotencyOrderStatus;
  chargedAmountUsd: number;
  settlementRef: string | null;
  result: FiBatchResult | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClientBudgetState {
  clientId: string;
  limitUsd: number;
  spentUsd: number;
  reservedUsd: number;
  remainingUsd: number;
}

export interface ExecuteIdempotentOrderInput {
  clientId: string;
  idempotencyKey: string;
  sourceDataHash: string;
  reservedAmountUsd?: number;
  execute: () => Promise<{
    result: FiBatchResult;
    settlementRef?: string | null;
  }>;
  afterSettlement?: (record: IdempotentOrderRecord) => Promise<void> | void;
}

export interface ExecuteIdempotentOrderOutput {
  record: IdempotentOrderRecord;
  fromCache: boolean;
  joinedInFlight: boolean;
}

/**
 * Storage contract for atomic order, budget, and idempotency state.
 * Designed for in-memory testing and drop-in Durable Object / SQL implementations.
 */
export interface FiResolverIdempotencyStore {
  setClientBudget(clientId: string, limitUsd: number): Promise<ClientBudgetState>;
  getClientBudget(clientId: string): Promise<ClientBudgetState | null>;
  getOrder(clientId: string, idempotencyKey: string): Promise<IdempotentOrderRecord | null>;
  executeOrder(input: ExecuteIdempotentOrderInput): Promise<ExecuteIdempotentOrderOutput>;
}

/**
 * Computes a deterministic SHA-256 hash of input payload for source-change detection.
 */
export function computeSourceDataHash(payload: unknown): string {
  const serialized = JSON.stringify(payload) ?? "";
  return sha256Hex(serialized);
}

function roundUsd(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/**
 * Atomic in-memory implementation of FiResolverIdempotencyStore with strict clientId isolation,
 * concurrent in-flight request coalescing, post-settlement caching, and budget enforcement.
 */
export class InMemoryFiResolverIdempotencyStore implements FiResolverIdempotencyStore {
  private readonly orders = new Map<string, IdempotentOrderRecord>();
  private readonly inFlight = new Map<string, Promise<IdempotentOrderRecord>>();
  private readonly budgets = new Map<string, { limitUsd: number; spentUsd: number; reservedUsd: number }>();

  private orderKey(clientId: string, idempotencyKey: string): string {
    if (!clientId.trim() || !idempotencyKey.trim()) {
      throw new ToolError({
        code: "INVALID_INPUT",
        message: "Both clientId and idempotencyKey are required.",
        recoveryHint: "Provide non-empty clientId and idempotencyKey."
      });
    }
    return JSON.stringify([clientId.trim(), idempotencyKey.trim()]);
  }

  async setClientBudget(clientId: string, limitUsd: number): Promise<ClientBudgetState> {
    const cid = clientId.trim();
    if (!cid) {
      throw new ToolError({
        code: "INVALID_INPUT",
        message: "clientId is required.",
        recoveryHint: "Provide a non-empty clientId."
      });
    }
    const existing = this.budgets.get(cid);
    const state = {
      limitUsd: roundUsd(Math.max(0, limitUsd)),
      spentUsd: existing?.spentUsd ?? 0,
      reservedUsd: existing?.reservedUsd ?? 0
    };
    this.budgets.set(cid, state);
    return this.toBudgetState(cid, state);
  }

  async getClientBudget(clientId: string): Promise<ClientBudgetState | null> {
    const cid = clientId.trim();
    const state = this.budgets.get(cid);
    return state ? this.toBudgetState(cid, state) : null;
  }

  async getOrder(clientId: string, idempotencyKey: string): Promise<IdempotentOrderRecord | null> {
    const key = this.orderKey(clientId, idempotencyKey);
    const rec = this.orders.get(key);
    if (!rec || rec.clientId !== clientId.trim()) {
      return null;
    }
    return rec;
  }

  /**
   * Two-phase idempotency guard for external settlement protocols (e.g. x402):
   * - Never caches a paid result until `commit(result, settlementRef)` is called after settlement.
   * - If `abort()` is called (e.g. HTTP 402 settlement failure), the key stays unlocked for retry.
   */
  async preparePendingOrder(
    rawClientId: string,
    rawIdempotencyKey: string,
    sourceDataHash: string
  ): Promise<
    | { status: "settled"; record: IdempotentOrderRecord; joinedInFlight: boolean }
    | {
        status: "proceed";
        commit: (result: FiBatchResult, settlementRef: string | null) => Promise<IdempotentOrderRecord>;
        abort: () => Promise<void>;
      }
  > {
    const clientId = rawClientId.trim();
    const idempotencyKey = rawIdempotencyKey.trim();
    const key = this.orderKey(clientId, idempotencyKey);

    const existing = this.orders.get(key);
    if (existing && existing.status === "settled") {
      if (existing.sourceDataHash !== sourceDataHash) {
        throw new FiIdempotencyError(
          "SOURCE_DATA_CHANGED",
          `Source data changed for idempotencyKey "${idempotencyKey}". Use a new idempotencyKey.`
        );
      }
      return { status: "settled", record: existing, joinedInFlight: false };
    }

    const pending = this.inFlight.get(key);
    if (pending) {
      if (existing && existing.sourceDataHash !== sourceDataHash) {
        throw new FiIdempotencyError(
          "SOURCE_DATA_CHANGED",
          `Concurrent request has different source data for idempotencyKey "${idempotencyKey}".`
        );
      }
      const outcome = await pending;
      if (outcome.status === "settled") {
        return { status: "settled", record: outcome, joinedInFlight: true };
      }
    }

    const nowIso = new Date().toISOString();
    const inFlightRecord: IdempotentOrderRecord = {
      clientId,
      idempotencyKey,
      sourceDataHash,
      status: "in_flight",
      chargedAmountUsd: 0,
      settlementRef: null,
      result: null,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    this.orders.set(key, inFlightRecord);

    let resolvePending!: (rec: IdempotentOrderRecord) => void;
    const pendingPromise = new Promise<IdempotentOrderRecord>((res) => {
      resolvePending = res;
    });
    this.inFlight.set(key, pendingPromise);

    return {
      status: "proceed",
      commit: async (result: FiBatchResult, settlementRef: string | null): Promise<IdempotentOrderRecord> => {
        const actualCharge = roundUsd(Math.max(0, result.summary.totalChargedUsd));
        const normalizedReceipt = typeof settlementRef === "string" ? settlementRef.trim() : "";
        if (actualCharge > 0 && !normalizedReceipt) {
          const failedRecord: IdempotentOrderRecord = {
            ...inFlightRecord,
            status: "failed",
            updatedAt: new Date().toISOString()
          };
          this.orders.set(key, failedRecord);
          this.inFlight.delete(key);
          resolvePending(failedRecord);
          throw new FiIdempotencyError(
            "PAYMENT_RECEIPT_REQUIRED",
            `Paid order ($${actualCharge.toFixed(2)}) requires a non-empty payment receipt (settlementRef / txHash).`
          );
        }
        const settledRecord: IdempotentOrderRecord = {
          ...inFlightRecord,
          status: "settled",
          chargedAmountUsd: actualCharge,
          settlementRef: actualCharge > 0 ? normalizedReceipt : normalizedReceipt || null,
          result,
          updatedAt: new Date().toISOString()
        };
        this.orders.set(key, settledRecord);
        this.inFlight.delete(key);
        resolvePending(settledRecord);
        return settledRecord;
      },
      abort: async (): Promise<void> => {
        const failedRecord: IdempotentOrderRecord = {
          ...inFlightRecord,
          status: "failed",
          updatedAt: new Date().toISOString()
        };
        this.orders.set(key, failedRecord);
        this.inFlight.delete(key);
        resolvePending(failedRecord);
      }
    };
  }

  async executeOrder(input: ExecuteIdempotentOrderInput): Promise<ExecuteIdempotentOrderOutput> {
    const clientId = input.clientId.trim();
    const idempotencyKey = input.idempotencyKey.trim();
    const key = this.orderKey(clientId, idempotencyKey);

    // 1. Check for existing settled order (strictly scoped to clientId).
    const existing = this.orders.get(key);
    if (existing && existing.status === "settled") {
      if (existing.sourceDataHash !== input.sourceDataHash) {
        throw new FiIdempotencyError(
          "SOURCE_DATA_CHANGED",
          `Source data changed for idempotencyKey "${idempotencyKey}". Use a new idempotencyKey.`
        );
      }
      return {
        record: existing,
        fromCache: true,
        joinedInFlight: false
      };
    }

    // 2. Coalesce concurrent identical in-flight requests for the same (clientId, idempotencyKey).
    const pending = this.inFlight.get(key);
    if (pending) {
      if (existing && existing.sourceDataHash !== input.sourceDataHash) {
        throw new FiIdempotencyError(
          "SOURCE_DATA_CHANGED",
          `Concurrent request has different source data for idempotencyKey "${idempotencyKey}".`
        );
      }
      const settled = await pending;
      return {
        record: settled,
        fromCache: true,
        joinedInFlight: true
      };
    }

    // 3. Enforce client budget before starting execution if a budget is configured.
    const reserved = roundUsd(Math.max(0, input.reservedAmountUsd ?? 0));
    const budget = this.budgets.get(clientId);
    if (budget) {
      const available = roundUsd(budget.limitUsd - budget.spentUsd - budget.reservedUsd);
      if (reserved > 0 && available < reserved) {
        throw new FiIdempotencyError(
          "BUDGET_EXHAUSTED",
          `Client "${clientId}" budget exhausted (available $${available.toFixed(2)}, required $${reserved.toFixed(2)}).`
        );
      }
      budget.reservedUsd = roundUsd(budget.reservedUsd + reserved);
    }

    const nowIso = new Date().toISOString();
    const inFlightRecord: IdempotentOrderRecord = {
      clientId,
      idempotencyKey,
      sourceDataHash: input.sourceDataHash,
      status: "in_flight",
      chargedAmountUsd: 0,
      settlementRef: null,
      result: null,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    this.orders.set(key, inFlightRecord);

    const runPromise = (async (): Promise<IdempotentOrderRecord> => {
      let settledRecord: IdempotentOrderRecord | null = null;
      try {
        const { result, settlementRef } = await input.execute();
        const actualCharge = roundUsd(Math.max(0, result.summary.totalChargedUsd));
        const normalizedReceipt = typeof settlementRef === "string" ? settlementRef.trim() : "";

        if (actualCharge > 0 && !normalizedReceipt) {
          throw new FiIdempotencyError(
            "PAYMENT_RECEIPT_REQUIRED",
            `Paid order ($${actualCharge.toFixed(2)}) requires a non-empty payment receipt (settlementRef / txHash).`
          );
        }

        if (budget) {
          // Release reservation and verify actual charge fits remaining budget.
          budget.reservedUsd = roundUsd(Math.max(0, budget.reservedUsd - reserved));
          const available = roundUsd(budget.limitUsd - budget.spentUsd - budget.reservedUsd);
          if (actualCharge > available + 1e-9) {
            throw new FiIdempotencyError(
              "BUDGET_EXHAUSTED",
              `Client "${clientId}" budget exhausted for actual charge $${actualCharge.toFixed(2)} (available $${available.toFixed(2)}).`
            );
          }
          budget.spentUsd = roundUsd(budget.spentUsd + actualCharge);
        }

        settledRecord = {
          ...inFlightRecord,
          status: "settled",
          chargedAmountUsd: actualCharge,
          settlementRef: actualCharge > 0 ? normalizedReceipt : normalizedReceipt || null,
          result,
          updatedAt: new Date().toISOString()
        };
        this.orders.set(key, settledRecord);
      } catch (err) {
        if (budget) {
          budget.reservedUsd = roundUsd(Math.max(0, budget.reservedUsd - reserved));
        }
        const failedRecord: IdempotentOrderRecord = {
          ...inFlightRecord,
          status: "failed",
          updatedAt: new Date().toISOString()
        };
        this.orders.set(key, failedRecord);
        this.inFlight.delete(key);
        throw err;
      }

      try {
        if (input.afterSettlement) {
          await input.afterSettlement(settledRecord);
        }
        return settledRecord;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, runPromise);
    const settled = await runPromise;
    return {
      record: settled,
      fromCache: false,
      joinedInFlight: false
    };
  }

  private toBudgetState(
    clientId: string,
    state: { limitUsd: number; spentUsd: number; reservedUsd: number }
  ): ClientBudgetState {
    return {
      clientId,
      limitUsd: state.limitUsd,
      spentUsd: state.spentUsd,
      reservedUsd: state.reservedUsd,
      remainingUsd: roundUsd(Math.max(0, state.limitUsd - state.spentUsd - state.reservedUsd))
    };
  }
}
