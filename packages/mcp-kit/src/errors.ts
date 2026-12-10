export type ToolErrorCode =
  | "INVALID_BUSINESS_ID"
  | "INVALID_INPUT"
  | "UNSUPPORTED_COUNTRY"
  | "ENTITY_NOT_FOUND"
  | "UPSTREAM_UNAVAILABLE"
  | "RATE_LIMITED"
  | "PAYMENT_REQUIRED";

export interface ToolErrorOptions {
  code: ToolErrorCode;
  message: string;
  recoveryHint: string;
  retryable?: boolean;
  httpStatus?: number;
  details?: Record<string, unknown>;
}

/**
 * Deterministic, agent-actionable error with an explicit recoveryHint
 * and zero internal stack traces in serialized output.
 */
export class ToolError extends Error {
  readonly code: ToolErrorCode;
  readonly recoveryHint: string;
  readonly retryable: boolean;
  readonly httpStatus: number;
  readonly details?: Record<string, unknown>;

  constructor(opts: ToolErrorOptions) {
    super(opts.message);
    this.name = "ToolError";
    this.code = opts.code;
    this.recoveryHint = opts.recoveryHint;
    this.retryable = opts.retryable ?? false;
    this.httpStatus = opts.httpStatus ?? defaultHttpStatus(opts.code);
    this.details = opts.details;
  }
}

function defaultHttpStatus(code: ToolErrorCode): number {
  switch (code) {
    case "INVALID_BUSINESS_ID":
    case "INVALID_INPUT":
    case "UNSUPPORTED_COUNTRY":
      return 400;
    case "PAYMENT_REQUIRED":
      return 402;
    case "ENTITY_NOT_FOUND":
      return 404;
    case "RATE_LIMITED":
      return 429;
    case "UPSTREAM_UNAVAILABLE":
      return 503;
  }
}

export interface FormattedMcpError {
  ok: false;
  error: {
    code: ToolErrorCode;
    message: string;
    recovery_hint: string;
    retryable: boolean;
    details?: Record<string, unknown>;
  };
}

export function formatMcpError(err: unknown): FormattedMcpError {
  if (err instanceof ToolError) {
    return {
      ok: false,
      error: {
        code: err.code,
        message: err.message,
        recovery_hint: err.recoveryHint,
        retryable: err.retryable,
        ...(err.details ? { details: err.details } : {})
      }
    };
  }
  const msg = err instanceof Error ? err.message : "Unexpected internal error";
  return {
    ok: false,
    error: {
      code: "UPSTREAM_UNAVAILABLE",
      message: msg,
      recovery_hint: "Retry once after a short delay or verify input parameters with check_nordic_coverage.",
      retryable: true
    }
  };
}
