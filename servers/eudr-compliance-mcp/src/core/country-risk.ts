export type EudrRiskTier = "LOW" | "STANDARD" | "HIGH";

export const EUDR_BENCHMARK_VERIFIED_DATE = "2026-12-08" as const;
export const EUDR_BENCHMARK_SOURCE_URL =
  "https://green-forum.ec.europa.eu/countries-and-partnerships/country-classification-list_en" as const;

/**
 * Commission Implementing Regulation (EU) 2025/1093 Country Risk Benchmarking.
 * Verified against the official EU Green Forum country classification list (194 countries total):
 * - High-risk: 4 countries
 * - Standard-risk: 50 countries (incl. BR and IL)
 * - Low-risk: 140 countries (explicitly listed only; unknown/unlisted codes NEVER fall through to LOW)
 */
export const HIGH_RISK_COUNTRIES = new Set(["BY", "KP", "MM", "RU"]);

export const STANDARD_RISK_COUNTRIES = new Set([
  "AO", "AR", "BZ", "BJ", "BO", "BW", "BR", "BF", "KH", "CM",
  "TD", "CO", "CI", "CD", "EC", "SV", "GQ", "ER", "ET", "GM",
  "GT", "GN", "GW", "HT", "HN", "ID", "IL", "LR", "MW", "MY",
  "MR", "MX", "MZ", "NA", "NI", "NE", "NG", "PK", "PA", "PY",
  "PE", "SN", "SL", "SO", "SD", "TZ", "UG", "VE", "ZM", "ZW"
]);

export const LOW_RISK_COUNTRIES = new Set([
  "AF", "AL", "DZ", "AD", "AG", "AM", "AU", "AT", "AZ", "BS",
  "BH", "BD", "BB", "BE", "BT", "BA", "BN", "BG", "BI", "CV",
  "CA", "CF", "CL", "CN", "KM", "CG", "CR", "HR", "CU", "CY",
  "CZ", "DK", "DJ", "DM", "DO", "EG", "EE", "SZ", "FJ", "FI",
  "FR", "GA", "GE", "DE", "GH", "GR", "GD", "GY", "HU", "IS",
  "IN", "IR", "IQ", "IE", "IT", "JM", "JP", "JO", "KZ", "KE",
  "KI", "KW", "KG", "LA", "LV", "LB", "LS", "LY", "LI", "LT",
  "LU", "MG", "MV", "ML", "MT", "MH", "MU", "FM", "MC", "MN",
  "ME", "MA", "NR", "NP", "NL", "NZ", "MK", "NO", "OM", "PW",
  "PS", "PG", "PH", "PL", "PT", "QA", "KR", "MD", "RO", "RW",
  "KN", "LC", "VC", "WS", "SM", "ST", "SA", "RS", "SC", "SG",
  "SK", "SI", "SB", "ZA", "SS", "ES", "LK", "SR", "SE", "CH",
  "SY", "TJ", "TH", "TL", "TG", "TO", "TT", "TN", "TR", "TM",
  "TV", "UA", "AE", "GB", "US", "UY", "UZ", "VU", "VN", "YE"
]);

export interface CountryRiskResult {
  ok: true;
  countryCode: string;
  riskTier: EudrRiskTier;
  regulationRef: string;
  benchmarkListVerifiedAt: string;
  sourceUrl: string;
  authorityCheckRatePct: number;
  simplifiedDueDiligenceEligible: boolean;
  requiredArticles: string[];
  applicationDates: {
    mediumAndLargeOperators: "2026-12-30";
    microAndSmallEnterprises: "2027-06-30";
    microAndSmallEutrTimberOperators: "2026-12-30";
  };
  notes: string;
}

export function getEudrCountryRisk(rawCountry: string): CountryRiskResult | null {
  const code = rawCountry.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) {
    return null;
  }

  if (HIGH_RISK_COUNTRIES.has(code)) {
    return {
      ok: true,
      countryCode: code,
      riskTier: "HIGH",
      regulationRef: "Commission Implementing Regulation (EU) 2025/1093 (Art. 29)",
      benchmarkListVerifiedAt: EUDR_BENCHMARK_VERIFIED_DATE,
      sourceUrl: EUDR_BENCHMARK_SOURCE_URL,
      authorityCheckRatePct: 9,
      simplifiedDueDiligenceEligible: false,
      requiredArticles: ["Art. 9 (Geolocation & Info)", "Art. 10 (Full Risk Assessment)", "Art. 11 (Risk Mitigation)"],
      applicationDates: {
        mediumAndLargeOperators: "2026-12-30",
        microAndSmallEnterprises: "2027-06-30",
        microAndSmallEutrTimberOperators: "2026-12-30"
      },
      notes: "High-risk designation: subject to 9% minimum authority checks and mandatory full Articles 9, 10, and 11 due diligence."
    };
  }

  if (STANDARD_RISK_COUNTRIES.has(code)) {
    return {
      ok: true,
      countryCode: code,
      riskTier: "STANDARD",
      regulationRef: "Commission Implementing Regulation (EU) 2025/1093 (Art. 29 default tier)",
      benchmarkListVerifiedAt: EUDR_BENCHMARK_VERIFIED_DATE,
      sourceUrl: EUDR_BENCHMARK_SOURCE_URL,
      authorityCheckRatePct: 3,
      simplifiedDueDiligenceEligible: false,
      requiredArticles: ["Art. 9 (Geolocation & Info)", "Art. 10 (Full Risk Assessment)", "Art. 11 (Risk Mitigation)"],
      applicationDates: {
        mediumAndLargeOperators: "2026-12-30",
        microAndSmallEnterprises: "2027-06-30",
        microAndSmallEutrTimberOperators: "2026-12-30"
      },
      notes: "Standard-risk designation (not listed as Low or High risk in Annex): full Articles 9, 10, and 11 due diligence required."
    };
  }

  if (LOW_RISK_COUNTRIES.has(code)) {
    return {
      ok: true,
      countryCode: code,
      riskTier: "LOW",
      regulationRef: "Commission Implementing Regulation (EU) 2025/1093 (Art. 29)",
      benchmarkListVerifiedAt: EUDR_BENCHMARK_VERIFIED_DATE,
      sourceUrl: EUDR_BENCHMARK_SOURCE_URL,
      authorityCheckRatePct: 1,
      simplifiedDueDiligenceEligible: true,
      requiredArticles: ["Art. 9 (Geolocation & Supply Chain Info)", "Art. 13 (Simplified DD — Art. 10 & 11 exempt unless circumvention risk)"],
      applicationDates: {
        mediumAndLargeOperators: "2026-12-30",
        microAndSmallEnterprises: "2027-06-30",
        microAndSmallEutrTimberOperators: "2026-12-30"
      },
      notes: "Low-risk designation: eligible for simplified due diligence (Art. 13), but DDS submission and exact plot geolocation remain mandatory."
    };
  }

  return null;
}
