export type PaymentChannel = "free" | "x402" | "apify_ppe" | "b2b_api_key" | "disabled_dev";

export type TelemetryEventType =
  | "tool_execution"
  | "challenge_402"
  | "payment_settled"
  | "payment_failed"
  | "offer_sent"
  | "demand_recorded"
  | "refund";

export interface TelemetryEvent {
  timestamp: string;
  tool: string;
  durationMs: number;
  cacheHit: boolean;
  success: boolean;
  errorCode?: string;
  paymentChannel: PaymentChannel;
  amountUsd: number;
  txHash?: string;
  eventType?: TelemetryEventType;
  orderId?: string;
  parentOrderId?: string;
  offerId?: string;
  toolVersion?: string;
  deliveryStatus?: "delivered" | "failed" | "withheld" | "replayed";
  network?: string;
  asset?: string;
  logIndex?: number;
  payerPseudonym?: string;
}

export interface TelemetrySink {
  record(event: TelemetryEvent): void;
}

/**
 * Structured JSON logger for Execution Success Rate (ESR), latency, and
 * accounting-ready payment logs.
 */
export class ConsoleJsonTelemetry implements TelemetrySink {
  private readonly sink: (line: string) => void;

  constructor(sink: (line: string) => void = (line) => console.log(line)) {
    this.sink = sink;
  }

  record(event: TelemetryEvent): void {
    this.sink(JSON.stringify({ type: "mcp_telemetry", ...event }));
  }
}

export class InMemoryTelemetry implements TelemetrySink {
  readonly events: TelemetryEvent[] = [];

  record(event: TelemetryEvent): void {
    this.events.push(event);
  }
}
