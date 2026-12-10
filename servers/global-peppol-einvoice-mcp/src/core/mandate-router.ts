export interface CountryMandateInfo {
  supported: boolean;
  countryCode: string;
  countryName: string;
  region: "EU" | "APAC" | "MEA" | "NORDIC_NON_EU" | "UK" | "UNSUPPORTED";
  b2gMandate: string;
  b2bMandateStatus2026_2027: string;
  peppolAdopted: boolean;
  recommendedFormat: string | null;
  defaultIcd: string | null;
  notes: string;
}

const RAW_MANDATES: Record<string, Omit<CountryMandateInfo, "supported">> = {
  MY: {
    countryCode: "MY",
    countryName: "Malaysia",
    region: "APAC",
    b2gMandate: "Active (LHDN MyInvois + Peppol)",
    b2bMandateStatus2026_2027: "Mandatory phased rollout 2024–2026 (LHDN MyInvois Clearance + MY PINT)",
    peppolAdopted: true,
    recommendedFormat: "PEPPOL_PINT_MY",
    defaultIcd: "0230",
    notes: "MDEC is Peppol Authority; use MY PINT for interoperability alongside LHDN MyInvois."
  },
  SG: {
    countryCode: "SG",
    countryName: "Singapore",
    region: "APAC",
    b2gMandate: "Active (InvoiceNow / IMDA)",
    b2bMandateStatus2026_2027: "IRAS InvoiceNow GST phased mandate 2025–2026",
    peppolAdopted: true,
    recommendedFormat: "PEPPOL_PINT_SG",
    defaultIcd: "0195",
    notes: "Singapore UEN (0195) on Peppol PINT SG / BIS 3.0."
  },
  AU: {
    countryCode: "AU",
    countryName: "Australia",
    region: "APAC",
    b2gMandate: "Active (Commonwealth agencies)",
    b2bMandateStatus2026_2027: "Strong B2B adoption via ATO Peppol Authority",
    peppolAdopted: true,
    recommendedFormat: "PEPPOL_PINT_ANZ",
    defaultIcd: "0151",
    notes: "Australian Business Number (0151); transitioning from A-NZ BIS 3.0 to A-NZ PINT."
  },
  NZ: {
    countryCode: "NZ",
    countryName: "New Zealand",
    region: "APAC",
    b2gMandate: "Active (MBIE NZBN Peppol)",
    b2bMandateStatus2026_2027: "Mandatory B2G e-invoicing readiness & growing B2B",
    peppolAdopted: true,
    recommendedFormat: "PEPPOL_PINT_ANZ",
    defaultIcd: "0088",
    notes: "Uses NZBN (0088 GS1 GLN) and A-NZ Peppol PINT / BIS 3.0."
  },
  JP: {
    countryCode: "JP",
    countryName: "Japan",
    region: "APAC",
    b2gMandate: "Voluntary / Qualified Invoice System",
    b2bMandateStatus2026_2027: "JP PINT active alongside Qualified Invoice System",
    peppolAdopted: true,
    recommendedFormat: "PEPPOL_PINT_JP",
    defaultIcd: "0188",
    notes: "Corporate Number (0188) and JP PINT."
  },
  BE: {
    countryCode: "BE",
    countryName: "Belgium",
    region: "EU",
    b2gMandate: "Mandatory (Mercurius / Peppol)",
    b2bMandateStatus2026_2027: "Mandatory domestic B2B e-invoicing via Peppol from 1 Jan 2026",
    peppolAdopted: true,
    recommendedFormat: "PEPPOL_BIS_3_0",
    defaultIcd: "0208",
    notes: "Requires KBO/BCE (0208) or BE VAT (9925) on Peppol BIS Billing 3.0."
  },
  DE: {
    countryCode: "DE",
    countryName: "Germany",
    region: "EU",
    b2gMandate: "Mandatory (XRechnung + Leitweg-ID 0204)",
    b2bMandateStatus2026_2027: "B2B receiving mandatory since 2025; B2B sending mandatory from 1 Jan 2027 (>€800k)",
    peppolAdopted: true,
    recommendedFormat: "XRECHNUNG_UBL",
    defaultIcd: "0204",
    notes: "EN 16931 required (XRechnung UBL/CII or ZUGFeRD >= 2.1); B2G requires BuyerReference/Leitweg-ID."
  },
  PL: {
    countryCode: "PL",
    countryName: "Poland",
    region: "EU",
    b2gMandate: "Mandatory (KSeF)",
    b2bMandateStatus2026_2027: "Mandatory national KSeF B2B clearance active from Feb/Apr 2026",
    peppolAdopted: true,
    recommendedFormat: "KSEF_FA_VAT_OR_PEPPOL_BIS_3_0",
    defaultIcd: "9945",
    notes: "Domestic Polish B2B requires KSeF FA(2)/FA(3) XML clearance; cross-border EU uses Peppol BIS 3.0."
  },
  FR: {
    countryCode: "FR",
    countryName: "France",
    region: "EU",
    b2gMandate: "Mandatory (Chorus Pro)",
    b2bMandateStatus2026_2027: "Mandatory B2B receiving & large-enterprise sending from 1 Sep 2026",
    peppolAdopted: true,
    recommendedFormat: "PEPPOL_BIS_3_0_OR_FACTUR_X",
    defaultIcd: "0002",
    notes: "Supports UBL 2.1, UN/CEFACT CII, and Factur-X via PDP / PPF."
  },
  FI: {
    countryCode: "FI",
    countryName: "Finland",
    region: "EU",
    b2gMandate: "Mandatory (EN 16931)",
    b2bMandateStatus2026_2027: "Buyer right to demand EN 16931 e-invoice (Finvoice 3.0 / TEAPPSXML 3.0 / Peppol)",
    peppolAdopted: true,
    recommendedFormat: "PEPPOL_BIS_3_0",
    defaultIcd: "0037",
    notes: "Finnish domestic network uses OVT (0037/0216); international routes use Peppol BIS 3.0."
  },
  NO: {
    countryCode: "NO",
    countryName: "Norway",
    region: "NORDIC_NON_EU",
    b2gMandate: "Mandatory (EHF / Peppol BIS 3.0)",
    b2bMandateStatus2026_2027: "De-facto standard via ELMA Peppol registry (0192)",
    peppolAdopted: true,
    recommendedFormat: "PEPPOL_BIS_3_0",
    defaultIcd: "0192",
    notes: "Norwegian Org.nr (0192) resolved via ELMA SMP."
  },
  SE: {
    countryCode: "SE",
    countryName: "Sweden",
    region: "EU",
    b2gMandate: "Mandatory (Peppol BIS 3.0)",
    b2bMandateStatus2026_2027: "Widely adopted Peppol BIS 3.0 (SFTI)",
    peppolAdopted: true,
    recommendedFormat: "PEPPOL_BIS_3_0",
    defaultIcd: "0007",
    notes: "Swedish Organisationsnummer (0007) via Peppol."
  },
  DK: {
    countryCode: "DK",
    countryName: "Denmark",
    region: "EU",
    b2gMandate: "Mandatory (NemHandel / OIOUBL / Peppol)",
    b2bMandateStatus2026_2027: "Danish Bookkeeping Act requires digital e-invoicing readiness",
    peppolAdopted: true,
    recommendedFormat: "PEPPOL_BIS_3_0",
    defaultIcd: "0184",
    notes: "Danish CVR (0184) via NemHandel eDelivery / Peppol."
  },
  IT: {
    countryCode: "IT",
    countryName: "Italy",
    region: "EU",
    b2gMandate: "Mandatory (SdI FatturaPA)",
    b2bMandateStatus2026_2027: "Mandatory domestic B2B via Sistema di Interscambio (SdI)",
    peppolAdopted: true,
    recommendedFormat: "FATTURAPA_OR_PEPPOL_BIS_3_0",
    defaultIcd: "0211",
    notes: "Domestic B2B requires FatturaPA XML through SdI; cross-border B2B accepts Peppol BIS 3.0."
  },
  GB: {
    countryCode: "GB",
    countryName: "United Kingdom",
    region: "UK",
    b2gMandate: "NHS & central gov Peppol",
    b2bMandateStatus2026_2027: "HMRC e-invoicing consultation; Peppol BIS 3.0 / PINT recommended",
    peppolAdopted: true,
    recommendedFormat: "PEPPOL_BIS_3_0",
    defaultIcd: "0088",
    notes: "Peppol widely used across NHS and UK enterprise supply chains."
  },
  AE: {
    countryCode: "AE",
    countryName: "United Arab Emirates",
    region: "MEA",
    b2gMandate: "Phased Peppol 5-corner DCTCE rollout",
    b2bMandateStatus2026_2027: "MoF UAE PINT / DCTCE rollout 2026–2027",
    peppolAdopted: true,
    recommendedFormat: "PEPPOL_PINT_AE",
    defaultIcd: "0235",
    notes: "UAE adopting Peppol PINT 5-corner model."
  },
  SA: {
    countryCode: "SA",
    countryName: "Saudi Arabia",
    region: "MEA",
    b2gMandate: "Mandatory (ZATCA Fatoora Phase 2)",
    b2bMandateStatus2026_2027: "Mandatory real-time UBL 2.1 clearance/reporting with cryptographic stamp",
    peppolAdopted: false,
    recommendedFormat: "ZATCA_UBL_2_1",
    defaultIcd: null,
    notes: "Requires ZATCA UBL 2.1 + QR TLV + CSID cryptographic signature."
  },
  AT: { countryCode: "AT", countryName: "Austria", region: "EU", b2gMandate: "Mandatory (ebInterface / Peppol)", b2bMandateStatus2026_2027: "EU EN 16931 B2G mandatory; ViDA B2B ready", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: "9914", notes: "Austrian federal B2G requires ebInterface or Peppol BIS 3.0." },
  BG: { countryCode: "BG", countryName: "Bulgaria", region: "EU", b2gMandate: "EU Directive 2014/55/EU (EN 16931)", b2bMandateStatus2026_2027: "EU ViDA B2B roadmap", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: null, notes: "EN 16931 Peppol BIS 3.0." },
  CY: { countryCode: "CY", countryName: "Cyprus", region: "EU", b2gMandate: "EU Directive 2014/55/EU (EN 16931)", b2bMandateStatus2026_2027: "EU ViDA B2B roadmap", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: null, notes: "EN 16931 Peppol BIS 3.0." },
  CZ: { countryCode: "CZ", countryName: "Czechia", region: "EU", b2gMandate: "EU Directive 2014/55/EU (ISDOC / Peppol)", b2bMandateStatus2026_2027: "EU ViDA B2B roadmap", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: null, notes: "Supports ISDOC and Peppol BIS 3.0." },
  EE: { countryCode: "EE", countryName: "Estonia", region: "EU", b2gMandate: "Mandatory (EN 16931)", b2bMandateStatus2026_2027: "Accounting Act B2B e-invoice buyer right (2025+)", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: "0191", notes: "Estonian Business Register code (0191) & Peppol BIS 3.0." },
  ES: { countryCode: "ES", countryName: "Spain", region: "EU", b2gMandate: "Mandatory (FACe / Facturae)", b2bMandateStatus2026_2027: "Ley Crea y Crece B2B e-invoicing rollout (2026-2027)", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: "9920", notes: "Facturae / UBL EN 16931." },
  GR: { countryCode: "GR", countryName: "Greece", region: "EU", b2gMandate: "Mandatory (myDATA + Peppol)", b2bMandateStatus2026_2027: "Mandatory B2B myDATA / Peppol phased rollout 2026", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: null, notes: "Requires myDATA reporting alongside Peppol BIS 3.0." },
  HR: { countryCode: "HR", countryName: "Croatia", region: "EU", b2gMandate: "Mandatory (eRačun)", b2bMandateStatus2026_2027: "Fiscalization 2.0 mandatory domestic B2B e-invoicing from 2026", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: "9934", notes: "Croatian OIB & EN 16931 UBL." },
  HU: { countryCode: "HU", countryName: "Hungary", region: "EU", b2gMandate: "EU Directive 2014/55/EU", b2bMandateStatus2026_2027: "NAV Online Számla real-time reporting active", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: null, notes: "NAV RTIR XML v3.0 + Peppol BIS 3.0." },
  IE: { countryCode: "IE", countryName: "Ireland", region: "EU", b2gMandate: "Mandatory (Peppol BIS 3.0)", b2bMandateStatus2026_2027: "Revenue VAT Modernisation roadmap", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: null, notes: "Peppol BIS 3.0." },
  LT: { countryCode: "LT", countryName: "Lithuania", region: "EU", b2gMandate: "Mandatory (SABIS / Peppol)", b2bMandateStatus2026_2027: "EU ViDA B2B roadmap", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: null, notes: "SABIS & Peppol BIS 3.0." },
  LU: { countryCode: "LU", countryName: "Luxembourg", region: "EU", b2gMandate: "Mandatory (Peppol)", b2bMandateStatus2026_2027: "EU ViDA B2B roadmap", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: null, notes: "Peppol BIS 3.0." },
  LV: { countryCode: "LV", countryName: "Latvia", region: "EU", b2gMandate: "Mandatory (EN 16931 from 2025)", b2bMandateStatus2026_2027: "Mandatory B2B e-invoicing from 2026/2028", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: null, notes: "Peppol BIS 3.0." },
  MT: { countryCode: "MT", countryName: "Malta", region: "EU", b2gMandate: "EU Directive 2014/55/EU", b2bMandateStatus2026_2027: "EU ViDA B2B roadmap", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: null, notes: "Peppol BIS 3.0." },
  NL: { countryCode: "NL", countryName: "Netherlands", region: "EU", b2gMandate: "Mandatory (Simplerinvoicing / Peppol)", b2bMandateStatus2026_2027: "High Peppol BIS 3.0 / NLCIUS adoption", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: "0106", notes: "KvK (0106) or OIN (0190) on Peppol BIS 3.0." },
  PT: { countryCode: "PT", countryName: "Portugal", region: "EU", b2gMandate: "Mandatory (CIUS-PT / Peppol)", b2bMandateStatus2026_2027: "QES / ATCUD requirements", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: null, notes: "CIUS-PT / EN 16931." },
  RO: { countryCode: "RO", countryName: "Romania", region: "EU", b2gMandate: "Mandatory (RO e-Factura)", b2bMandateStatus2026_2027: "Mandatory domestic B2B clearance via RO e-Factura", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: null, notes: "CIUS-RO (UBL 2.1) clearance." },
  SI: { countryCode: "SI", countryName: "Slovenia", region: "EU", b2gMandate: "Mandatory (UJP eRačun)", b2bMandateStatus2026_2027: "Planned mandatory B2B e-invoicing", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: null, notes: "e-SLOG 2.0 & Peppol BIS 3.0." },
  SK: { countryCode: "SK", countryName: "Slovakia", region: "EU", b2gMandate: "Mandatory (IS EFA)", b2bMandateStatus2026_2027: "EU ViDA B2B roadmap", peppolAdopted: true, recommendedFormat: "PEPPOL_BIS_3_0", defaultIcd: null, notes: "EN 16931 Peppol BIS 3.0." }
};

export const GLOBAL_EINVOICE_MANDATES: Record<string, CountryMandateInfo> = Object.fromEntries(
  Object.entries(RAW_MANDATES).map(([k, v]) => [k, { supported: true, ...v }])
);

export function getCountryMandateRoute(rawCountry: string): CountryMandateInfo {
  const code = rawCountry.trim().toUpperCase();
  const direct = GLOBAL_EINVOICE_MANDATES[code];
  if (direct) return direct;

  return {
    supported: false,
    countryCode: code,
    countryName: code,
    region: "UNSUPPORTED",
    b2gMandate: "Not covered in mandate router",
    b2bMandateStatus2026_2027: "Not covered (check local tax authority or Peppol Directory)",
    peppolAdopted: false,
    recommendedFormat: null,
    defaultIcd: null,
    notes: `Country "${code}" is outside the verified EU-27, Nordic, UK, APAC, and MEA mandate catalog.`
  };
}
