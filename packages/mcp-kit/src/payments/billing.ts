export interface BillingDecision {
  billable: boolean;
  reason: string;
  idempotencyKey?: string;
}

export function buildLogicalIdempotencyKey(parts: Array<string | number | undefined | null>): string {
  return parts
    .map((p) => String(p ?? "").trim())
    .filter((p) => p.length > 0)
    .join(":")
    .slice(0, 128);
}

export function evaluateToolBillable(opts: {
  ok: boolean;
  priceUsd: number;
  payload: Record<string, unknown>;
  idempotencyParts?: Array<string | number | undefined | null>;
}): BillingDecision {
  const idempotencyKey = opts.idempotencyParts
    ? buildLogicalIdempotencyKey(opts.idempotencyParts)
    : undefined;

  if (!opts.ok) {
    return { billable: false, reason: "tool_error", idempotencyKey };
  }
  if (opts.priceUsd <= 0) {
    return { billable: false, reason: "free_tool", idempotencyKey };
  }
  if (opts.payload.available === false) {
    return { billable: false, reason: "data_unavailable", idempotencyKey };
  }
  return { billable: true, reason: "verified_delivery", idempotencyKey };
}
