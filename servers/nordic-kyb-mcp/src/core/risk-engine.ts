import type { RiskFlag } from "./schemas.js";

export interface CompanyRiskInput {
  status: "ACTIVE" | "INACTIVE_OR_DISSOLVED" | "BANKRUPTCY_OR_LIQUIDATION" | "UNKNOWN";
  vatRegister: boolean | null;
  prepaymentRegister: boolean | null;
  viesStatus: "valid" | "invalid" | "unavailable" | "not_applicable_non_eu" | "skipped";
  peppolStatus: "found" | "not_found" | "unavailable" | "skipped";
}

export function evaluateCompanyRiskFlags(input: CompanyRiskInput): RiskFlag[] {
  const flags: RiskFlag[] = [];

  if (input.status === "BANKRUPTCY_OR_LIQUIDATION") {
    flags.push({
      code: "BANKRUPTCY_OR_LIQUIDATION",
      severity: "CRITICAL",
      message: "Company has an active bankruptcy, liquidation, or restructuring status."
    });
  } else if (input.status === "INACTIVE_OR_DISSOLVED") {
    flags.push({
      code: "COMPANY_DISSOLVED_OR_INACTIVE",
      severity: "CRITICAL",
      message: "Company is marked inactive or dissolved in the official trade register."
    });
  } else if (input.status === "UNKNOWN") {
    flags.push({
      code: "REGISTRY_STATUS_UNKNOWN",
      severity: "HIGH",
      message: "Company status could not be confirmed from official registry evidence."
    });
  }

  if (input.prepaymentRegister === false) {
    flags.push({
      code: "NOT_IN_PREPAYMENT_REGISTER",
      severity: "HIGH",
      message: "Company is not in the Finnish prepayment register (ennakkoperintarekisteri); payer must withhold tax on services."
    });
  }

  if (input.vatRegister === false) {
    flags.push({
      code: "NOT_VAT_REGISTERED",
      severity: "MEDIUM",
      message: "Company is not currently registered for VAT in the national registry."
    });
  }

  if (input.viesStatus === "invalid") {
    flags.push({
      code: "VIES_VAT_INVALID",
      severity: "HIGH",
      message: "EU VIES returned invalid for this VAT number."
    });
  }

  if (input.peppolStatus === "not_found") {
    flags.push({
      code: "NO_PEPPOL_EINVOICE_ROUTE",
      severity: "INFO",
      message: "No Peppol Directory participant found; verify domestic e-invoice operator before invoicing."
    });
  }

  return flags;
}

export function evaluateFinancialRiskFlags(metrics: {
  totalEquity: number | null;
  equityRatioPct: number | null;
  netProfit: number | null;
}): RiskFlag[] {
  const flags: RiskFlag[] = [];
  if (metrics.totalEquity !== null && metrics.totalEquity < 0) {
    flags.push({
      code: "NEGATIVE_EQUITY",
      severity: "HIGH",
      message: "Company reports negative total equity on the latest financial statement."
    });
  } else if (metrics.equityRatioPct !== null && metrics.equityRatioPct < 15) {
    flags.push({
      code: "LOW_EQUITY_RATIO",
      severity: "MEDIUM",
      message: `Equity ratio is low (${metrics.equityRatioPct}%).`
    });
  }

  if (metrics.netProfit !== null && metrics.netProfit < 0) {
    flags.push({
      code: "NET_LOSS_LATEST_PERIOD",
      severity: "INFO",
      message: "Company reported a net loss in the latest financial period."
    });
  }
  return flags;
}
