import type { CacheStore } from "@jarvis-marketplace/mcp-kit";

export interface ProviderContext {
  cache: CacheStore;
  fetchImpl?: typeof fetch;
  hilmaApiKey?: string;
}

export interface NormalizedCompanyProfile {
  country: "FI" | "NO";
  companyId: string;
  vatId: string;
  name: string;
  legalForm: string | null;
  status: "ACTIVE" | "INACTIVE_OR_DISSOLVED" | "BANKRUPTCY_OR_LIQUIDATION" | "UNKNOWN";
  registrationDate: string | null;
  industry: {
    code: string | null;
    description: string | null;
  };
  address: {
    street: string | null;
    postalCode: string | null;
    city: string | null;
    country: string;
  };
  registers: {
    tradeRegister: boolean | null;
    vatRegister: boolean | null;
    prepaymentRegister: boolean | null;
    employerRegister: boolean | null;
  };
}

export interface NormalizedFinancials {
  companyName: string | null;
  available: boolean;
  completeness?: "complete" | "partial" | "empty";
  missingMetrics?: string[];
  note: string | null;
  currency: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  metrics: {
    revenue: number | null;
    operatingProfit: number | null;
    profitBeforeTax: number | null;
    netProfit: number | null;
    totalAssets: number | null;
    totalEquity: number | null;
    totalLiabilities: number | null;
    equityRatioPct: number | null;
  };
  source: string;
}

const REQUIRED_CORE_FINANCIAL_METRICS = [
  "revenue",
  "operatingProfit",
  "netProfit",
  "totalAssets",
  "totalEquity"
] as const;

const BASE_FINANCIAL_METRICS = [
  "revenue",
  "operatingProfit",
  "profitBeforeTax",
  "netProfit",
  "totalAssets",
  "totalEquity",
  "totalLiabilities"
] as const;

export function evaluateFinancialCompleteness(metrics: NormalizedFinancials["metrics"]): {
  available: boolean;
  completeness: "complete" | "partial" | "empty";
  missingMetrics: string[];
  note: string | null;
} {
  const missingMetrics: string[] = [];
  for (const k of REQUIRED_CORE_FINANCIAL_METRICS) {
    const val = metrics[k];
    if (val === null || !Number.isFinite(val)) {
      missingMetrics.push(k);
    }
  }

  let parsedCount = 0;
  for (const k of BASE_FINANCIAL_METRICS) {
    const val = metrics[k];
    if (val !== null && Number.isFinite(val)) {
      parsedCount++;
    }
  }

  const available = missingMetrics.length === 0;
  const completeness: "complete" | "partial" | "empty" =
    parsedCount === 0 ? "empty" : missingMetrics.length === 0 ? "complete" : "partial";

  const note = available
    ? null
    : completeness === "empty"
      ? `Financial statement filing contained 0 numeric metrics (missing required metrics: ${missingMetrics.join(", ")}).`
      : `Financial statement filing is partial; missing required metrics: ${missingMetrics.join(", ")}.`;

  return { available, completeness, missingMetrics, note };
}
