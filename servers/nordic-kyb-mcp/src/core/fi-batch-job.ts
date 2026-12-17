import {
  type CacheStore,
  type D1DatabaseLike,
  MemoryTtlCache,
  ToolError,
  type ToolErrorCode
} from "@jarvis-marketplace/mcp-kit";
import {
  type AllowedWriteField,
  FI_RESOLVED_COMPANY_PRICE_USD,
  type FiBatchDeps,
  type FiBatchResult,
  type FiInputRow,
  type FiResolvedRow,
  resolveFiCompanyBatch
} from "./fi-entity-resolver.js";
import { computeSourceDataHash } from "./fi-resolver-idempotency.js";
import type { ProviderContext } from "../providers/types.js";

export const MIN_PAID_BATCH_ROWS = 1;
export const MAX_PAID_BATCH_ROWS = 20;
export const FI_BATCH_PRICE_VERSION = "2026-12-17-fi-v1" as const;
export const FI_BATCH_UNIT_PRICE_USD = FI_RESOLVED_COMPANY_PRICE_USD;
export const DEFAULT_FI_BATCH_QUOTE_TTL_SECONDS = 900;

export type FiBatchRowContractStatus =
  | "resolved"
  | "not_found"
  | "chain_skipped"
  | "invalid_input"
  | "duplicate_entity"
  | "already_resolved"
  | "source_error"
  | "needs_review";

export interface FiBatchJobRow extends FiResolvedRow {
  rowStatus: FiBatchRowContractStatus;
  billable: boolean;
}

export interface CreateFiBatchQuoteInput {
  clientId: string;
  batchId?: string;
  rows?: FiInputRow[];
  csvText?: string;
  datasetId?: string;
  maxBatchBudgetUsd?: number;
  allowedWriteFields?: AllowedWriteField[];
  quoteTtlSeconds?: number;
  now?: () => Date;
}

export interface FiBatchQuoteDeps extends FiBatchDeps {
  d1?: D1DatabaseLike;
  cache?: CacheStore;
  idGenerator?: () => string;
}

export interface FiBatchQuoteSuccess {
  ok: true;
  jobId: string;
  priceVersion: typeof FI_BATCH_PRICE_VERSION;
  inputHash: string;
  rowCount: number;
  billableResolvedCount: number;
  unresolvedCount: number;
  quotedUsd: number;
  expiresAt: string;
  previewRows: FiBatchJobRow[];
}

export interface FiBatchBudgetExceededError {
  ok: false;
  error: {
    code: "BUDGET_EXCEEDED";
    quotedUsd: number;
    maxBatchBudgetUsd: number;
  };
}

export type CreateFiBatchQuoteResult = FiBatchQuoteSuccess | FiBatchBudgetExceededError;

export interface ExecuteFiBatchJobInput {
  clientId: string;
  jobId?: string;
  idempotencyKey?: string;
  priceVersion?: string;
  maxBatchBudgetUsd?: number;
  settlementRef?: string | null;
  inputHash?: string;
  rows?: FiInputRow[];
  csvText?: string;
  datasetId?: string;
  allowedWriteFields?: AllowedWriteField[];
  now?: () => Date;
}

export interface ExecuteFiBatchJobSuccess {
  ok: true;
  jobId: string;
  clientId: string;
  priceVersion: typeof FI_BATCH_PRICE_VERSION;
  inputHash: string;
  rowCount: number;
  billableResolvedCount: number;
  unresolvedCount: number;
  quotedUsd: number;
  chargedUsd: number;
  replayed: boolean;
  billable: boolean;
  settlementRef: string | null;
  summary: FiBatchResult["summary"];
  rows: FiBatchJobRow[];
}

export type ExecuteFiBatchJobResult = ExecuteFiBatchJobSuccess | FiBatchBudgetExceededError;

interface StoredFiBatchQuoteRecord {
  jobId: string;
  clientId: string;
  priceVersion: typeof FI_BATCH_PRICE_VERSION;
  inputHash: string;
  rowCount: number;
  billableResolvedCount: number;
  unresolvedCount: number;
  quotedUsd: number;
  status: "quoted" | "settled";
  createdAt: string;
  expiresAt: string;
  settledAt: string | null;
  settlementRef: string | null;
  idempotencyKey: string | null;
  preparedResult: FiBatchResult;
  preparedRows: FiBatchJobRow[];
  settledResult: ExecuteFiBatchJobSuccess | null;
}

function roundUsd(amount: number): number {
  return Math.round(amount * 100) / 100;
}

function generateJobId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `fibatch_${hex}`;
}

function quoteCacheKey(jobId: string): string {
  return `fi-batch-quote-v1:${jobId}`;
}

function idempotencyCacheKey(clientId: string, idempotencyKey: string): string {
  return `fi-batch-idemp-v1:${clientId}:${idempotencyKey}`;
}

function idempotencyD1Key(clientId: string, idempotencyKey: string): string {
  return `idemp:${clientId}:${idempotencyKey}`;
}

function mapRowContractStatus(row: FiResolvedRow): FiBatchRowContractStatus {
  if (row.resolutionStatus === "resolved") {
    return "resolved";
  }
  if (row.resolutionStatus === "resolved_duplicate_entity") {
    return "duplicate_entity";
  }
  if (row.resolutionStatus === "already_resolved") {
    return "already_resolved";
  }
  if (row.resolutionStatus === "source_error") {
    return "source_error";
  }
  if (row.resolutionStatus === "needs_review") {
    if (
      row.reason.includes("Chain/franchise") ||
      row.reason.includes("Shared domain") ||
      row.reason.includes("Chain or shared-domain")
    ) {
      return "chain_skipped";
    }
    return "needs_review";
  }
  if (row.resolutionStatus === "not_found") {
    if (
      row.reason.startsWith("Invalid Y-tunnus") ||
      row.reason === "Missing company name and Y-tunnus."
    ) {
      return "invalid_input";
    }
    return "not_found";
  }
  return "needs_review";
}

function toBatchJobRows(rows: FiResolvedRow[]): FiBatchJobRow[] {
  return rows.map((row) => ({
    ...row,
    rowStatus: mapRowContractStatus(row),
    billable: row.resolutionStatus === "resolved" && row.billingDecision === "charge"
  }));
}

function computeBatchInputHash(input: {
  clientId: string;
  rows?: FiInputRow[];
  csvText?: string;
  datasetId?: string;
  allowedWriteFields?: AllowedWriteField[];
}): string {
  return computeSourceDataHash({
    clientId: input.clientId.trim(),
    rows: input.rows ?? null,
    csvText: input.csvText ?? null,
    datasetId: input.datasetId ?? null,
    allowedWriteFields: input.allowedWriteFields ?? null
  });
}

function validateBudgetCap(maxBatchBudgetUsd: unknown): number | undefined {
  if (maxBatchBudgetUsd === undefined) return undefined;
  if (typeof maxBatchBudgetUsd !== "number" || !Number.isFinite(maxBatchBudgetUsd) || maxBatchBudgetUsd < 0) {
    throw new ToolError({
      code: "INVALID_INPUT",
      message: "maxBatchBudgetUsd must be a non-negative finite number.",
      recoveryHint: "Pass a numeric maxBatchBudgetUsd >= 0 or omit it."
    });
  }
  return roundUsd(maxBatchBudgetUsd);
}

function validateBoundedRowCount(rowCount: number): void {
  if (rowCount < MIN_PAID_BATCH_ROWS || rowCount > MAX_PAID_BATCH_ROWS) {
    throw new ToolError({
      code: "INVALID_INPUT",
      message: `Paid FI batch jobs support ${MIN_PAID_BATCH_ROWS}–${MAX_PAID_BATCH_ROWS} rows (received ${rowCount}).`,
      recoveryHint: `Submit between ${MIN_PAID_BATCH_ROWS} and ${MAX_PAID_BATCH_ROWS} rows per job.`
    });
  }
}

function resolveCacheStore(deps: FiBatchQuoteDeps): CacheStore {
  return deps.cache ?? deps.providerContext?.cache ?? new MemoryTtlCache({ maxEntries: 500 });
}

function resolveProviderContext(deps: FiBatchQuoteDeps): ProviderContext {
  if (deps.providerContext) {
    return deps.providerContext;
  }
  return {
    cache: resolveCacheStore(deps)
  };
}

async function saveQuoteRecord(
  record: StoredFiBatchQuoteRecord,
  ttlSeconds: number,
  deps: FiBatchQuoteDeps
): Promise<void> {
  const cache = resolveCacheStore(deps);
  await cache.set(quoteCacheKey(record.jobId), record, ttlSeconds);
  if (record.idempotencyKey) {
    await cache.set(idempotencyCacheKey(record.clientId, record.idempotencyKey), record.jobId, ttlSeconds);
  }

  if (deps.d1) {
    const payloadJson = JSON.stringify(record);
    await deps.d1
      .prepare(
        `INSERT OR REPLACE INTO fi_batch_quotes (quote_id, payload_json, service_id, status, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(
        record.jobId,
        payloadJson,
        "nordic-kyb-mcp",
        record.status,
        record.createdAt,
        record.expiresAt
      )
      .run();

    if (record.idempotencyKey) {
      await deps.d1
        .prepare(
          `INSERT OR REPLACE INTO fi_batch_quotes (quote_id, payload_json, service_id, status, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .bind(
          idempotencyD1Key(record.clientId, record.idempotencyKey),
          JSON.stringify({ jobId: record.jobId }),
          "nordic-kyb-mcp",
          record.status,
          record.createdAt,
          record.expiresAt
        )
        .run();
    }
  }
}

async function loadQuoteRecordByJobId(
  jobId: string,
  deps: FiBatchQuoteDeps
): Promise<StoredFiBatchQuoteRecord | null> {
  if (deps.d1) {
    try {
      const row = await deps.d1
        .prepare("SELECT payload_json FROM fi_batch_quotes WHERE quote_id = ? LIMIT 1")
        .bind(jobId)
        .first<{ payload_json: string }>();
      if (row?.payload_json) {
        return JSON.parse(row.payload_json) as StoredFiBatchQuoteRecord;
      }
    } catch {
      // Fall through to cache lookup (e.g. InMemoryD1Database or malformed JSON)
    }
  }

  const cache = resolveCacheStore(deps);
  return cache.get<StoredFiBatchQuoteRecord>(quoteCacheKey(jobId));
}

async function loadJobIdByIdempotencyKey(
  clientId: string,
  idempotencyKey: string,
  deps: FiBatchQuoteDeps
): Promise<string | null> {
  if (deps.d1) {
    try {
      const row = await deps.d1
        .prepare("SELECT payload_json FROM fi_batch_quotes WHERE quote_id = ? LIMIT 1")
        .bind(idempotencyD1Key(clientId, idempotencyKey))
        .first<{ payload_json: string }>();
      if (row?.payload_json) {
        const parsed = JSON.parse(row.payload_json) as { jobId?: string };
        if (parsed.jobId) return parsed.jobId;
      }
    } catch {
      // Fall through to cache
    }
  }

  const cache = resolveCacheStore(deps);
  return cache.get<string>(idempotencyCacheKey(clientId, idempotencyKey));
}

/**
 * Step 1 of the 2-step immutable quote -> pay -> deliver FI batch contract.
 * Validates 1–20 rows, resolves/prepares rows, computes exact billable USD at $0.05/resolved company,
 * enforces maxBatchBudgetUsd before charging, and persists the immutable quote.
 */
export async function createFiBatchQuote(
  input: CreateFiBatchQuoteInput,
  deps: FiBatchQuoteDeps = {}
): Promise<CreateFiBatchQuoteResult> {
  const clientId = input.clientId?.trim();
  if (!clientId) {
    throw new ToolError({
      code: "INVALID_INPUT",
      message: "clientId is required for strict tenant isolation.",
      recoveryHint: "Provide a non-empty clientId."
    });
  }

  const budgetCap = validateBudgetCap(input.maxBatchBudgetUsd);
  if (Array.isArray(input.rows)) {
    validateBoundedRowCount(input.rows.length);
  }

  const nowFn = input.now ?? (() => new Date());
  const createdAtDate = nowFn();
  const ttlSeconds =
    typeof input.quoteTtlSeconds === "number" && Number.isFinite(input.quoteTtlSeconds) && input.quoteTtlSeconds > 0
      ? Math.floor(input.quoteTtlSeconds)
      : DEFAULT_FI_BATCH_QUOTE_TTL_SECONDS;
  const expiresAtDate = new Date(createdAtDate.getTime() + ttlSeconds * 1000);

  const inputHash = computeBatchInputHash({
    clientId,
    rows: input.rows,
    csvText: input.csvText,
    datasetId: input.datasetId,
    allowedWriteFields: input.allowedWriteFields
  });

  const jobId = deps.idGenerator?.() ?? generateJobId();
  const providerContext = resolveProviderContext(deps);

  const preparedResult = await resolveFiCompanyBatch(
    {
      clientId,
      batchId: input.batchId ?? jobId,
      rows: input.rows,
      csvText: input.csvText,
      datasetId: input.datasetId,
      allowedWriteFields: input.allowedWriteFields,
      previewOnly: false,
      now: nowFn
    },
    {
      searchFn: deps.searchFn,
      datasetFetcher: deps.datasetFetcher,
      providerContext
    }
  );

  validateBoundedRowCount(preparedResult.summary.inputTotalRows);

  const preparedRows = toBatchJobRows(preparedResult.rows);
  const rowCount = preparedResult.summary.totalRows;
  const billableResolvedCount = preparedResult.summary.billableResolvedCount;
  const unresolvedCount = Math.max(0, rowCount - billableResolvedCount);
  const quotedUsd = roundUsd(billableResolvedCount * FI_BATCH_UNIT_PRICE_USD);

  if (budgetCap !== undefined && quotedUsd > budgetCap + 1e-9) {
    return {
      ok: false,
      error: {
        code: "BUDGET_EXCEEDED",
        quotedUsd,
        maxBatchBudgetUsd: budgetCap
      }
    };
  }

  const record: StoredFiBatchQuoteRecord = {
    jobId,
    clientId,
    priceVersion: FI_BATCH_PRICE_VERSION,
    inputHash,
    rowCount,
    billableResolvedCount,
    unresolvedCount,
    quotedUsd,
    status: "quoted",
    createdAt: createdAtDate.toISOString(),
    expiresAt: expiresAtDate.toISOString(),
    settledAt: null,
    settlementRef: null,
    idempotencyKey: null,
    preparedResult,
    preparedRows,
    settledResult: null
  };

  await saveQuoteRecord(record, ttlSeconds, deps);

  return {
    ok: true,
    jobId,
    priceVersion: FI_BATCH_PRICE_VERSION,
    inputHash,
    rowCount,
    billableResolvedCount,
    unresolvedCount,
    quotedUsd,
    expiresAt: record.expiresAt,
    previewRows: preparedRows
  };
}

/**
 * Step 2 of the 2-step immutable quote -> pay -> deliver FI batch contract.
 * Supports idempotent replay by jobId or (clientId + idempotencyKey), detects inputHash conflicts,
 * enforces priceVersion and maxBatchBudgetUsd, and delivers partial-error rows with zero charge on unresolved rows.
 */
export async function executeFiBatchJob(
  input: ExecuteFiBatchJobInput,
  deps: FiBatchQuoteDeps = {}
): Promise<ExecuteFiBatchJobResult> {
  const clientId = input.clientId?.trim();
  if (!clientId) {
    throw new ToolError({
      code: "INVALID_INPUT",
      message: "clientId is required for strict tenant isolation.",
      recoveryHint: "Provide a non-empty clientId."
    });
  }

  const budgetCap = validateBudgetCap(input.maxBatchBudgetUsd);
  const nowFn = input.now ?? (() => new Date());
  const idempotencyKey = input.idempotencyKey?.trim() || null;

  let targetJobId = input.jobId?.trim() || null;
  if (!targetJobId && idempotencyKey) {
    targetJobId = await loadJobIdByIdempotencyKey(clientId, idempotencyKey, deps);
  }

  const hasExplicitInputPayload =
    input.rows !== undefined || input.csvText !== undefined || input.datasetId !== undefined;
  const computedInputHash = hasExplicitInputPayload
    ? computeBatchInputHash({
        clientId,
        rows: input.rows,
        csvText: input.csvText,
        datasetId: input.datasetId,
        allowedWriteFields: input.allowedWriteFields
      })
    : input.inputHash?.trim() || null;

  let record: StoredFiBatchQuoteRecord | null = targetJobId
    ? await loadQuoteRecordByJobId(targetJobId, deps)
    : null;

  if (!record) {
    if (targetJobId && !hasExplicitInputPayload) {
      throw new ToolError({
        code: "INVALID_INPUT",
        message: `Batch quote "${targetJobId}" was not found.`,
        recoveryHint: "Call createFiBatchQuote first to create an immutable quote before executing."
      });
    }

    if (!hasExplicitInputPayload) {
      throw new ToolError({
        code: "INVALID_INPUT",
        message: "Provide jobId or batch rows/csvText/datasetId to executeFiBatchJob.",
        recoveryHint: "Pass jobId from createFiBatchQuote or provide rows with idempotencyKey."
      });
    }

    const quote = await createFiBatchQuote(
      {
        clientId,
        rows: input.rows,
        csvText: input.csvText,
        datasetId: input.datasetId,
        maxBatchBudgetUsd: budgetCap,
        allowedWriteFields: input.allowedWriteFields,
        now: nowFn
      },
      deps
    );
    if (!quote.ok) {
      return quote;
    }
    targetJobId = quote.jobId;
    record = await loadQuoteRecordByJobId(targetJobId, deps);
    if (!record) {
      throw new ToolError({
        code: "UPSTREAM_UNAVAILABLE",
        message: "Failed to load newly created batch quote.",
        recoveryHint: "Retry the batch job request.",
        retryable: true
      });
    }
  }

  if (record.clientId !== clientId) {
    throw new ToolError({
      code: "INVALID_INPUT",
      message: `jobId "${record.jobId}" belongs to a different clientId.`,
      recoveryHint: "Use a jobId created for this clientId."
    });
  }

  if (computedInputHash && record.inputHash !== computedInputHash) {
    throw new ToolError({
      code: "ORDER_ID_CONFLICT" as ToolErrorCode,
      message: `Input payload hash mismatch for jobId "${record.jobId}".`,
      recoveryHint: "Create a new quote with createFiBatchQuote for modified input rows.",
      httpStatus: 409
    });
  }

  if (record.status === "settled" && record.settledResult) {
    return {
      ...record.settledResult,
      replayed: true,
      billable: false
    };
  }

  if (input.priceVersion && input.priceVersion !== record.priceVersion) {
    throw new ToolError({
      code: "INVALID_INPUT",
      message: `Price version mismatch: quote uses "${record.priceVersion}", request passed "${input.priceVersion}".`,
      recoveryHint: "Re-quote with createFiBatchQuote using the current priceVersion."
    });
  }

  if (record.expiresAt && Date.parse(record.expiresAt) < nowFn().getTime()) {
    throw new ToolError({
      code: "INVALID_INPUT",
      message: `Batch quote "${record.jobId}" expired at ${record.expiresAt}.`,
      recoveryHint: "Call createFiBatchQuote to generate a fresh quote."
    });
  }

  if (budgetCap !== undefined && record.quotedUsd > budgetCap + 1e-9) {
    return {
      ok: false,
      error: {
        code: "BUDGET_EXCEEDED",
        quotedUsd: record.quotedUsd,
        maxBatchBudgetUsd: budgetCap
      }
    };
  }

  const settledAt = nowFn().toISOString();
  const settledResult: ExecuteFiBatchJobSuccess = {
    ok: true,
    jobId: record.jobId,
    clientId: record.clientId,
    priceVersion: record.priceVersion,
    inputHash: record.inputHash,
    rowCount: record.rowCount,
    billableResolvedCount: record.billableResolvedCount,
    unresolvedCount: record.unresolvedCount,
    quotedUsd: record.quotedUsd,
    chargedUsd: record.quotedUsd,
    replayed: false,
    billable: record.quotedUsd > 0,
    settlementRef: input.settlementRef ?? null,
    summary: record.preparedResult.summary,
    rows: record.preparedRows
  };

  const updatedRecord: StoredFiBatchQuoteRecord = {
    ...record,
    status: "settled",
    settledAt,
    settlementRef: input.settlementRef ?? null,
    idempotencyKey: idempotencyKey ?? record.idempotencyKey,
    settledResult
  };

  await saveQuoteRecord(updatedRecord, DEFAULT_FI_BATCH_QUOTE_TTL_SECONDS, deps);

  return settledResult;
}
