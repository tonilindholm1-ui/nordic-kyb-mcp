/**
 * Unified Event Ledger (Section 9 — Moottorit 1 & 4)
 *
 * Separates order, supplier_purchase, charge, delivery, refund,
 * platform_payout, and internal_transfer events with strict deduplication
 * and test/payout/telemetry isolation.
 */

export const EVENT_TYPES = Object.freeze([
  "order",
  "supplier_purchase",
  "charge",
  "delivery",
  "refund",
  "platform_payout",
  "internal_transfer"
]);

export const EXTENDED_EVENT_TYPES = Object.freeze([
  ...EVENT_TYPES,
  "unmatched_inflow"
]);

export const EVENT_TYPE_SET = new Set(EXTENDED_EVENT_TYPES);

export const REQUIRED_EVENT_FIELDS = Object.freeze([
  "order_id",
  "channel",
  "event_type",
  "timestamp",
  "product_version",
  "agent_id",
  "job_id",
  "client_pseudonym",
  "payment_status",
  "amount",
  "currency",
  "eur_value",
  "fx_source",
  "receipt_ref",
  "chain_network",
  "tx_hash",
  "log_index",
  "is_test"
]);

const SETTLED_STATUSES = new Set(["settled", "paid", "completed", "confirmed"]);
const PRE_SETTLEMENT_STATUSES = new Set([
  "pending",
  "authorized",
  "pre_settlement",
  "telemetry",
  "unsettled",
  "initiated"
]);

/**
 * Validates that an event has all required Section 9 fields and valid types.
 * @param {Record<string, unknown>} event
 */
export function validateLedgerEvent(event) {
  if (!event || typeof event !== "object") {
    throw new TypeError("Ledger event must be a non-null object");
  }

  for (const field of REQUIRED_EVENT_FIELDS) {
    if (!(field in event) || event[field] === undefined) {
      throw new TypeError(`Ledger event missing required field: ${field}`);
    }
  }

  if (!EVENT_TYPE_SET.has(event.event_type)) {
    throw new TypeError(`Invalid event_type: ${String(event.event_type)}`);
  }

  if (typeof event.order_id !== "string" || event.order_id.trim() === "") {
    throw new TypeError("Ledger event order_id must be a non-empty string");
  }

  if (typeof event.is_test !== "boolean") {
    throw new TypeError("Ledger event is_test must be a boolean");
  }

  if (typeof event.amount !== "number" || !Number.isFinite(event.amount)) {
    throw new TypeError("Ledger event amount must be a finite number");
  }

  if (typeof event.eur_value !== "number" || !Number.isFinite(event.eur_value)) {
    throw new TypeError("Ledger event eur_value must be a finite number");
  }

  return event;
}

/**
 * Deduplicates events by (order_id, event_type) and on-chain (chain_network, tx_hash, log_index).
 * Preserves first-seen event order.
 * @param {Array<Record<string, unknown>>} events
 */
export function deduplicateEvents(events) {
  const { deduplicated } = deduplicateEventsWithStats(events);
  return deduplicated;
}

/**
 * Deduplicates events and returns both the unique list and duplicate count.
 * @param {Array<Record<string, unknown>>} events
 */
export function deduplicateEventsWithStats(events) {
  if (!Array.isArray(events)) {
    throw new TypeError("events must be an array");
  }

  const seenOrderEventIndex = new Map();
  const seenOnChain = new Set();
  const deduplicated = [];
  let duplicatesRemoved = 0;

  for (const raw of events) {
    const ev = validateLedgerEvent(raw);
    const orderEventKey = `${ev.order_id}::${ev.event_type}`;
    const hasChainKey =
      typeof ev.chain_network === "string" &&
      ev.chain_network.trim() !== "" &&
      typeof ev.tx_hash === "string" &&
      ev.tx_hash.trim() !== "" &&
      ev.log_index !== null &&
      ev.log_index !== undefined &&
      String(ev.log_index).trim() !== "";

    const chainKey = hasChainKey
      ? `${ev.chain_network.toLowerCase()}::${ev.tx_hash.toLowerCase()}::${String(ev.log_index)}`
      : null;

    if (chainKey && seenOnChain.has(chainKey)) {
      duplicatesRemoved += 1;
      continue;
    }

    if (seenOrderEventIndex.has(orderEventKey)) {
      const existingIdx = seenOrderEventIndex.get(orderEventKey);
      const existingEv = deduplicated[existingIdx];
      const existingSettled = SETTLED_STATUSES.has(String(existingEv.payment_status ?? "").toLowerCase());
      const newSettled = SETTLED_STATUSES.has(String(ev.payment_status ?? "").toLowerCase());

      // Settled status takes precedence over earlier non-settled telemetry for the same (order_id, event_type)
      if (!existingSettled && newSettled) {
        deduplicated[existingIdx] = ev;
        if (chainKey) {
          seenOnChain.add(chainKey);
        }
      }
      duplicatesRemoved += 1;
      continue;
    }

    seenOrderEventIndex.set(orderEventKey, deduplicated.length);
    if (chainKey) {
      seenOnChain.add(chainKey);
    }
    deduplicated.push(ev);
  }

  return { deduplicated, duplicatesRemoved };
}

function toUsdValue(ev) {
  const currency = String(ev.currency ?? "").toUpperCase();
  if (currency === "USD" || currency === "USDC") {
    return ev.amount;
  }
  if (typeof ev.usd_value === "number" && Number.isFinite(ev.usd_value)) {
    return ev.usd_value;
  }
  return ev.eur_value;
}

function roundMoney(value) {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/**
 * Computes an honest financial & commercial summary from ledger events.
 * - Excludes `is_test: true`, `platform_payout`, and `internal_transfer` from external sales.
 * - Prevents pre-settlement telemetry (`order`/`delivery` or unsettled `charge`) from being
 *   double-counted with settled `charge` events.
 * @param {Array<Record<string, unknown>>} events
 */
export function computeLedgerSummary(events = []) {
  const { deduplicated, duplicatesRemoved } = deduplicateEventsWithStats(events);

  const testOrderIds = new Set();
  let testEventCount = 0;

  const settledChargeOrderIds = new Set();
  const payerOrderCounts = new Map();
  const payerPurchaseDays = new Map();

  let grossExternalSalesEur = 0;
  let grossExternalSalesUsd = 0;
  let refundsEur = 0;
  let refundsUsd = 0;
  let supplierCostsEur = 0;
  let supplierCostsUsd = 0;
  let platformPayoutsEur = 0;
  let platformPayoutsUsd = 0;
  let internalTransfersEur = 0;
  let internalTransfersUsd = 0;
  let unmatchedInflowEur = 0;
  let unmatchedInflowUsd = 0;
  let unmatchedInflowCount = 0;
  let settledPayments = 0;
  let preSettlementTelemetryCount = 0;

  // First pass: identify all live settled charges and test events
  const liveEvents = [];
  for (const ev of deduplicated) {
    if (ev.is_test === true) {
      testEventCount += 1;
      testOrderIds.add(ev.order_id);
      continue;
    }
    liveEvents.push(ev);

    const status = String(ev.payment_status ?? "").toLowerCase();
    if (ev.event_type === "charge" && SETTLED_STATUSES.has(status)) {
      settledChargeOrderIds.add(ev.order_id);
    }
  }

  // Second pass: aggregate metrics without double-counting pre-settlement telemetry
  for (const ev of liveEvents) {
    const status = String(ev.payment_status ?? "").toLowerCase();
    const usd = toUsdValue(ev);

    switch (ev.event_type) {
      case "charge": {
        if (SETTLED_STATUSES.has(status)) {
          grossExternalSalesEur += ev.eur_value;
          grossExternalSalesUsd += usd;
          settledPayments += 1;

          const payer = typeof ev.client_pseudonym === "string" && ev.client_pseudonym.trim() !== ""
            ? ev.client_pseudonym.trim()
            : null;
          if (payer) {
            if (!payerOrderCounts.has(payer)) {
              payerOrderCounts.set(payer, new Set());
              payerPurchaseDays.set(payer, new Set());
            }
            payerOrderCounts.get(payer).add(ev.order_id);
            const day = typeof ev.timestamp === "string" && ev.timestamp.length >= 10
              ? ev.timestamp.slice(0, 10)
              : null;
            if (day) {
              payerPurchaseDays.get(payer).add(day);
            }
          }
        } else {
          preSettlementTelemetryCount += 1;
        }
        break;
      }
      case "order":
      case "delivery": {
        // Pre-settlement telemetry or delivery confirmation is never added on top of settled charge.
        if (!settledChargeOrderIds.has(ev.order_id) || PRE_SETTLEMENT_STATUSES.has(status)) {
          preSettlementTelemetryCount += 1;
        }
        break;
      }
      case "refund": {
        refundsEur += ev.eur_value;
        refundsUsd += usd;
        break;
      }
      case "supplier_purchase": {
        supplierCostsEur += ev.eur_value;
        supplierCostsUsd += usd;
        break;
      }
      case "platform_payout": {
        // Excluded from external sales
        platformPayoutsEur += ev.eur_value;
        platformPayoutsUsd += usd;
        break;
      }
      case "internal_transfer": {
        // Excluded from external sales
        internalTransfersEur += ev.eur_value;
        internalTransfersUsd += usd;
        break;
      }
      case "unmatched_inflow": {
        // Excluded from grossExternalSalesUsd until reconciled to a matched order
        unmatchedInflowEur += ev.eur_value;
        unmatchedInflowUsd += usd;
        unmatchedInflowCount += 1;
        break;
      }
      default:
        break;
    }
  }

  let repeatPurchases = 0;
  for (const [payer, orders] of payerOrderCounts.entries()) {
    const days = payerPurchaseDays.get(payer);
    if (orders.size >= 2 && days && days.size >= 2) {
      repeatPurchases += 1;
    }
  }

  return {
    totalEventsProcessed: events.length,
    uniqueEventsCount: deduplicated.length,
    duplicatesRemoved,
    ownTestRuns: testOrderIds.size,
    testEventCount,
    externalPayers: payerOrderCounts.size,
    settledPayments,
    repeatPurchases,
    preSettlementTelemetryCount,
    grossExternalSalesEur: roundMoney(grossExternalSalesEur),
    grossExternalSalesUsd: roundMoney(grossExternalSalesUsd),
    refundsEur: roundMoney(refundsEur),
    refundsUsd: roundMoney(refundsUsd),
    netExternalSalesEur: roundMoney(grossExternalSalesEur - refundsEur),
    netExternalSalesUsd: roundMoney(grossExternalSalesUsd - refundsUsd),
    supplierCostsEur: roundMoney(supplierCostsEur),
    supplierCostsUsd: roundMoney(supplierCostsUsd),
    platformPayoutsEur: roundMoney(platformPayoutsEur),
    platformPayoutsUsd: roundMoney(platformPayoutsUsd),
    internalTransfersEur: roundMoney(internalTransfersEur),
    internalTransfersUsd: roundMoney(internalTransfersUsd),
    unmatchedInflowCount,
    unmatchedInflowEur: roundMoney(unmatchedInflowEur),
    unmatchedInflowUsd: roundMoney(unmatchedInflowUsd)
  };
}
