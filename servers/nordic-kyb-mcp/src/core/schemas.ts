import { z } from "zod";

export const CompanyCountrySchema = z.enum(["FI", "NO"]);
export const NordicCountrySchema = z.enum(["FI", "NO", "SE", "DK", "IS"]);

export const RiskFlagSchema = z.object({
  code: z.string(),
  severity: z.enum(["CRITICAL", "HIGH", "MEDIUM", "INFO"]),
  message: z.string()
});
export type RiskFlag = z.infer<typeof RiskFlagSchema>;

export const CheckCoverageInputSchema = z.object({
  country: NordicCountrySchema.describe("ISO-2 Nordic country code: FI, NO, SE, DK, or IS."),
  companyId: z.string().optional().describe("Optional business ID to validate format/checksum."),
  cpvPrefix: z.string().optional().describe("Optional CPV procurement code prefix (2-8 digits).")
});

export const VerifyCompanyInputSchema = z.object({
  country: CompanyCountrySchema.describe("Company registry country: FI (Finland) or NO (Norway)."),
  companyId: z.string().min(6).describe("Finnish Y-tunnus (0112038-9) or Norwegian org.nr (923609016)."),
  includeVies: z.boolean().optional().default(true).describe("Check live EU VIES VAT validity (FI only)."),
  includePeppol: z.boolean().optional().default(true).describe("Check Peppol e-invoicing directory."),
  parentOrderId: z.string().optional().describe("Optional opaque parent order reference from prior step."),
  offerId: z.string().optional().describe("Optional opaque offer_id from prior next_action.")
});

export const VerifyCompanyOutputSchema = z.object({
  ok: z.literal(true),
  country: CompanyCountrySchema,
  companyId: z.string(),
  vatId: z.string(),
  name: z.string(),
  legalForm: z.string().nullable(),
  status: z.enum(["ACTIVE", "INACTIVE_OR_DISSOLVED", "BANKRUPTCY_OR_LIQUIDATION", "UNKNOWN"]),
  registrationDate: z.string().nullable(),
  industry: z.object({
    code: z.string().nullable(),
    description: z.string().nullable()
  }),
  address: z.object({
    street: z.string().nullable(),
    postalCode: z.string().nullable(),
    city: z.string().nullable(),
    country: z.string()
  }),
  registers: z.object({
    tradeRegister: z.boolean().nullable(),
    vatRegister: z.boolean().nullable(),
    prepaymentRegister: z.boolean().nullable(),
    employerRegister: z.boolean().nullable()
  }),
  vies: z.object({
    status: z.enum(["valid", "invalid", "unavailable", "not_applicable_non_eu", "skipped"]),
    isValid: z.boolean().nullable(),
    name: z.string().nullable()
  }),
  peppol: z.object({
    status: z.enum(["found", "not_found", "unavailable", "skipped"]),
    registered: z.boolean().nullable(),
    participantIds: z.array(z.string()),
    supportsBisBilling3: z.boolean(),
    profiles: z.array(z.string()).optional(),
    profileSupported: z.boolean().nullable().optional(),
    source: z.enum(["sml_smp", "peppol_directory", "none"]).optional(),
    observedAt: z.string().optional()
  }),
  risk_flags: z.array(RiskFlagSchema),
  sources_status: z.record(z.string()),
  attribution: z.string(),
  cached: z.boolean()
});
export type VerifyCompanyOutput = z.infer<typeof VerifyCompanyOutputSchema>;

export const GetFinancialsInputSchema = z.object({
  country: CompanyCountrySchema.describe("Country: FI (PRH XBRL v3) or NO (Brreg Regnskap)."),
  companyId: z.string().min(6).describe("Finnish Y-tunnus (0100843-4) or Norwegian org.nr (923609016).")
});

export const GetFinancialsOutputSchema = z.object({
  ok: z.literal(true),
  country: CompanyCountrySchema,
  companyId: z.string(),
  companyName: z.string().nullable(),
  available: z.boolean(),
  note: z.string().nullable(),
  currency: z.string().nullable(),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  metrics: z.object({
    revenue: z.number().nullable(),
    operatingProfit: z.number().nullable(),
    profitBeforeTax: z.number().nullable(),
    netProfit: z.number().nullable(),
    totalAssets: z.number().nullable(),
    totalEquity: z.number().nullable(),
    totalLiabilities: z.number().nullable(),
    equityRatioPct: z.number().nullable()
  }),
  risk_flags: z.array(RiskFlagSchema),
  source: z.string(),
  attribution: z.string(),
  cached: z.boolean()
});
export type GetFinancialsOutput = z.infer<typeof GetFinancialsOutputSchema>;

export const EuSupplierOnboardingAuditInputSchema = z.object({
  country: CompanyCountrySchema.describe("Country: FI (Finland) or NO (Norway)."),
  companyId: z.string().min(6).describe("Finnish Y-tunnus (0112038-9) or Norwegian org.nr (923609016)."),
  iban: z.string().min(10).max(34).optional().describe("Optional supplier IBAN for MOD-97 checksum & country match verification."),
  requiredPeppolProfile: z.string().optional().describe("Optional Peppol profile label (e.g. BIS_BILLING_3_0)."),
  includeFinancials: z.boolean().optional().default(true).describe("Include latest PRH XBRL / Brreg Regnskap financials (default true).")
});

export const SearchTendersInputSchema = z.object({
  countries: z
    .array(NordicCountrySchema)
    .min(1)
    .max(5)
    .optional()
    .default(["FI", "NO"])
    .describe("Nordic countries to search: FI, NO, SE, DK, IS."),
  keyword: z.string().max(120).optional().describe("Optional keyword filter (title/buyer)."),
  cpvPrefix: z.string().optional().describe("Optional CPV code prefix, e.g. '45' or '72'."),
  publishedAfter: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("ISO date YYYY-MM-DD (default: last 30 days)."),
  limit: z.number().int().min(1).max(25).optional().default(10).describe("Max notices (1-25).")
});

export const TenderItemSchema = z.object({
  source: z.enum(["EU_TED", "FI_HILMA"]),
  noticeId: z.string(),
  country: z.string(),
  publicationDate: z.string().nullable(),
  deadlineDate: z.string().nullable(),
  title: z.string(),
  buyerName: z.string(),
  cpvCodes: z.array(z.string()),
  estimatedValue: z.number().nullable(),
  url: z.string()
});
export type TenderItem = z.infer<typeof TenderItemSchema>;

export const SearchTendersOutputSchema = z.object({
  ok: z.literal(true),
  totalReturned: z.number().int(),
  notices: z.array(TenderItemSchema),
  sources_status: z.record(z.string()),
  cached: z.boolean()
});
export type SearchTendersOutput = z.infer<typeof SearchTendersOutputSchema>;

export const SearchCompaniesInputSchema = z.object({
  country: CompanyCountrySchema.describe("Country to search: FI (Finland PRH) or NO (Norway Brreg)."),
  name: z.string().min(2).max(120).optional().describe("Company name query (e.g. 'Reaktor' or 'Equinor')."),
  location: z.string().max(80).optional().describe("City / municipality filter (e.g. 'Helsinki', 'Stavanger')."),
  businessLine: z.string().max(16).optional().describe("NACE/TOL industry code prefix (e.g. '62100' or '43.210')."),
  limit: z.number().int().min(1).max(25).optional().default(10).describe("Max results (1-25).")
});

export const FullDueDiligenceInputSchema = z.object({
  country: CompanyCountrySchema.describe("Company registry country: FI or NO."),
  companyId: z.string().min(6).describe("Finnish Y-tunnus (0112038-9) or Norwegian org.nr (923609016).")
});

export const PreviewFiCompanyBatchInputSchema = z.object({
  clientId: z.string().min(1).max(120).optional().default("preview-client").describe("Optional caller/tenant identifier."),
  rows: z.array(z.record(z.unknown())).min(1).max(5).optional().describe("Array of 1-5 input company rows to preview ($0.00)."),
  csvText: z.string().max(20_000).optional().describe("Optional CSV text with header row (1-5 rows; name, city, domain, businessId/ytunnus)."),
  previewLimit: z.number().int().min(1).max(5).optional().default(5).describe("Max preview rows to return (1-5)."),
  allowedWriteFields: z
    .array(z.enum(["officialName", "businessId", "registryStatus", "sourceRef", "checkedAt"]))
    .optional()
    .describe("Optional whitelist of CRM write fields.")
});

export const QuoteFiCompanyBatchInputSchema = z.object({
  clientId: z.string().min(1).max(120).describe("Tenant/client identifier."),
  batchId: z.string().max(120).optional().describe("Optional batch identifier."),
  rows: z.array(z.record(z.unknown())).min(1).max(20).optional().describe("Array of 1-20 input company rows to quote ($0.00)."),
  csvText: z.string().max(200_000).optional().describe("Optional CSV text (1-20 rows)."),
  maxBatchBudgetUsd: z.number().min(0).max(500).optional().describe("Optional hard USD budget cap."),
  allowedWriteFields: z
    .array(z.enum(["officialName", "businessId", "registryStatus", "sourceRef", "checkedAt"]))
    .optional()
});

export const ResolveFiCompanyBatchInputSchema = z.object({
  clientId: z.string().min(1).max(120).describe("Tenant/client identifier for strict isolation."),
  batchId: z.string().max(120).optional().describe("Optional batch identifier for per-entity deduplication."),
  jobId: z.string().min(4).max(120).optional().describe("Immutable quote jobId from quote_fi_company_batch for 1-20 row batches."),
  priceVersion: z.string().max(64).optional().describe("Expected priceVersion from quote_fi_company_batch."),
  idempotencyKey: z.string().min(1).max(160).optional().describe("Optional idempotency key to prevent duplicate billing on retries."),
  rows: z.array(z.record(z.unknown())).max(20).optional().describe("Array of 1 company row (fixed $0.05 x402) or 1-20 rows with quote jobId / B2B / Apify."),
  csvText: z.string().max(200_000).optional().describe("Optional CSV text (header + data rows)."),
  maxBatchBudgetUsd: z.number().min(0).max(500).optional().describe("Optional hard USD budget cap for this batch."),
  previewOnly: z.boolean().optional().default(false).describe("Preview mode ($0.00 charged; for multi-row free previews use preview_fi_company_batch)."),
  previewLimit: z.number().int().min(1).max(5).optional().default(1).describe("Max rows in previewOnly mode (1-5)."),
  allowedWriteFields: z
    .array(z.enum(["officialName", "businessId", "registryStatus", "sourceRef", "checkedAt"]))
    .optional()
    .describe("Optional whitelist of CRM write fields.")
});
