#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

export const EXPECTED_PAY_TO = "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d";
export const EXPECTED_NETWORK = "eip155:8453";
export const EXPECTED_ASSET = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
export const HARD_CAP_USD = 1.90;
export const WALLET_PATH = "C:\\Users\\tonil\\.jarvis\\wallets\\base-agent-wallet.json";
export const VIEM_FALLBACK_URL = "file:///C:/Users/tonil/.jarvis/agent-wallet/node_modules/viem/_esm/index.js";
export const VIEM_ACCOUNTS_FALLBACK_URL = "file:///C:/Users/tonil/.jarvis/agent-wallet/node_modules/viem/_esm/accounts/index.js";

const VALID_UBL_2_1_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"',
  ' xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"',
  ' xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">',
  "  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID>",
  "  <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>",
  "  <cbc:ID>BAZAAR-V2-001</cbc:ID>",
  "  <cbc:IssueDate>2026-12-17</cbc:IssueDate>",
  "  <cbc:DueDate>2027-01-16</cbc:DueDate>",
  "  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>",
  "  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>",
  "  <cbc:BuyerReference>PO-2026-001</cbc:BuyerReference>",
  "  <cac:AccountingSupplierParty>",
  "    <cac:Party>",
  '      <cbc:EndpointID schemeID="0216">003726183071</cbc:EndpointID>',
  "      <cac:PartyName><cbc:Name>Heimo Studio Oy</cbc:Name></cac:PartyName>",
  "      <cac:PostalAddress>",
  "        <cbc:CityName>Helsinki</cbc:CityName>",
  "        <cbc:PostalZone>00100</cbc:PostalZone>",
  "        <cac:Country><cbc:IdentificationCode>FI</cbc:IdentificationCode></cac:Country>",
  "      </cac:PostalAddress>",
  "      <cac:PartyTaxScheme>",
  "        <cbc:CompanyID>FI26183071</cbc:CompanyID>",
  "        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>",
  "      </cac:PartyTaxScheme>",
  "      <cac:PartyLegalEntity><cbc:RegistrationName>Heimo Studio Oy</cbc:RegistrationName></cac:PartyLegalEntity>",
  "    </cac:Party>",
  "  </cac:AccountingSupplierParty>",
  "  <cac:AccountingCustomerParty>",
  "    <cac:Party>",
  '      <cbc:EndpointID schemeID="0216">003701120389</cbc:EndpointID>',
  "      <cac:PartyName><cbc:Name>Reaktor Group Oy</cbc:Name></cac:PartyName>",
  "      <cac:PostalAddress>",
  "        <cbc:CityName>Helsinki</cbc:CityName>",
  "        <cbc:PostalZone>00100</cbc:PostalZone>",
  "        <cac:Country><cbc:IdentificationCode>FI</cbc:IdentificationCode></cac:Country>",
  "      </cac:PostalAddress>",
  "      <cac:PartyTaxScheme>",
  "        <cbc:CompanyID>FI01120389</cbc:CompanyID>",
  "        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>",
  "      </cac:PartyTaxScheme>",
  "      <cac:PartyLegalEntity><cbc:RegistrationName>Reaktor Group Oy</cbc:RegistrationName></cac:PartyLegalEntity>",
  "    </cac:Party>",
  "  </cac:AccountingCustomerParty>",
  "  <cac:PaymentMeans>",
  "    <cbc:PaymentMeansCode>30</cbc:PaymentMeansCode>",
  "    <cac:PayeeFinancialAccount><cbc:ID>FI2112345600000785</cbc:ID></cac:PayeeFinancialAccount>",
  "  </cac:PaymentMeans>",
  "  <cac:TaxTotal>",
  '    <cbc:TaxAmount currencyID="EUR">25.50</cbc:TaxAmount>',
  "    <cac:TaxSubtotal>",
  '      <cbc:TaxableAmount currencyID="EUR">100.00</cbc:TaxableAmount>',
  '      <cbc:TaxAmount currencyID="EUR">25.50</cbc:TaxAmount>',
  "      <cac:TaxCategory>",
  "        <cbc:ID>S</cbc:ID>",
  "        <cbc:Percent>25.5</cbc:Percent>",
  "        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>",
  "      </cac:TaxCategory>",
  "    </cac:TaxSubtotal>",
  "  </cac:TaxTotal>",
  "  <cac:LegalMonetaryTotal>",
  '    <cbc:LineExtensionAmount currencyID="EUR">100.00</cbc:LineExtensionAmount>',
  '    <cbc:TaxExclusiveAmount currencyID="EUR">100.00</cbc:TaxExclusiveAmount>',
  '    <cbc:TaxInclusiveAmount currencyID="EUR">125.50</cbc:TaxInclusiveAmount>',
  '    <cbc:PayableAmount currencyID="EUR">125.50</cbc:PayableAmount>',
  "  </cac:LegalMonetaryTotal>",
  "  <cac:InvoiceLine>",
  "    <cbc:ID>1</cbc:ID>",
  '    <cbc:InvoicedQuantity unitCode="EA">1</cbc:InvoicedQuantity>',
  '    <cbc:LineExtensionAmount currencyID="EUR">100.00</cbc:LineExtensionAmount>',
  "    <cac:Item>",
  "      <cbc:Name>Compliance Verification API</cbc:Name>",
  "      <cac:ClassifiedTaxCategory>",
  "        <cbc:ID>S</cbc:ID>",
  "        <cbc:Percent>25.5</cbc:Percent>",
  "        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>",
  "      </cac:ClassifiedTaxCategory>",
  "    </cac:Item>",
  "    <cac:Price>",
  '      <cbc:PriceAmount currencyID="EUR">100.00</cbc:PriceAmount>',
  "    </cac:Price>",
  "  </cac:InvoiceLine>",
  "</Invoice>"
].join("\n");

export const ALL_21_CDP_ROUTES = [
  // KYB (7 routes = $0.95)
  {
    server: "nordic-kyb-mcp",
    tool: "search_nordic_companies",
    url: "https://kyb.heimostudio.com/tools/search_nordic_companies",
    expectedUsd: 0.05,
    expectedAtomic: "50000",
    body: { country: "FI", name: "Reaktor", limit: 3 }
  },
  {
    server: "nordic-kyb-mcp",
    tool: "verify_nordic_company",
    url: "https://kyb.heimostudio.com/tools/verify_nordic_company",
    expectedUsd: 0.08,
    expectedAtomic: "80000",
    body: { country: "NO", companyId: "923609016" }
  },
  {
    server: "nordic-kyb-mcp",
    tool: "get_nordic_financials",
    url: "https://kyb.heimostudio.com/tools/get_nordic_financials",
    expectedUsd: 0.12,
    expectedAtomic: "120000",
    body: { country: "NO", companyId: "923609016" }
  },
  {
    server: "nordic-kyb-mcp",
    tool: "full_due_diligence",
    url: "https://kyb.heimostudio.com/tools/full_due_diligence",
    expectedUsd: 0.15,
    expectedAtomic: "150000",
    body: { country: "NO", companyId: "923609016" }
  },
  {
    server: "nordic-kyb-mcp",
    tool: "search_nordic_tenders",
    url: "https://kyb.heimostudio.com/tools/search_nordic_tenders",
    expectedUsd: 0.05,
    expectedAtomic: "50000",
    body: { countries: ["FI"], limit: 1 }
  },
  {
    server: "nordic-kyb-mcp",
    tool: "resolve_fi_company_batch",
    url: "https://kyb.heimostudio.com/tools/resolve_fi_company_batch",
    expectedUsd: 0.05,
    expectedAtomic: "50000",
    body: { clientId: "bazaar-activation-v2", rows: [{ rowId: "r1", name: "Reaktor Group Oy", city: "Helsinki" }] }
  },
  {
    server: "nordic-kyb-mcp",
    tool: "eu_supplier_onboarding_audit",
    url: "https://kyb.heimostudio.com/tools/eu_supplier_onboarding_audit",
    expectedUsd: 0.45,
    expectedAtomic: "450000",
    body: { country: "NO", companyId: "923609016", includeFinancials: false }
  },

  // Peppol (3 routes = $0.08)
  {
    server: "global-peppol-einvoice-mcp",
    tool: "lookup_peppol_participant",
    url: "https://peppol.heimostudio.com/tools/lookup_peppol_participant",
    expectedUsd: 0.02,
    expectedAtomic: "20000",
    body: { participantId: "0151:51824753556", requiredProfile: "PINT_ANZ", network: "production" }
  },
  {
    server: "global-peppol-einvoice-mcp",
    tool: "validate_global_einvoice",
    url: "https://peppol.heimostudio.com/tools/validate_global_einvoice",
    expectedUsd: 0.04,
    expectedAtomic: "40000",
    body: { xmlPayload: VALID_UBL_2_1_XML, expectedProfile: "BIS_3_0" }
  },
  {
    server: "global-peppol-einvoice-mcp",
    tool: "get_einvoice_mandate_route",
    url: "https://peppol.heimostudio.com/tools/get_einvoice_mandate_route",
    expectedUsd: 0.02,
    expectedAtomic: "20000",
    body: { country: "FI" }
  },

  // VAT (3 routes = $0.11)
  {
    server: "nordic-vat-einvoice-mcp",
    tool: "validate_eu_vat_and_rules",
    url: "https://vat.heimostudio.com/tools/validate_eu_vat_and_rules",
    expectedUsd: 0.03,
    expectedAtomic: "30000",
    body: { vatId: "FI01120389", sellerCountry: "FI", buyerCountry: "FI", netAmountEur: 1000 }
  },
  {
    server: "nordic-vat-einvoice-mcp",
    tool: "validate_einvoice_xml",
    url: "https://vat.heimostudio.com/tools/validate_einvoice_xml",
    expectedUsd: 0.06,
    expectedAtomic: "60000",
    body: { xml: VALID_UBL_2_1_XML }
  },
  {
    server: "nordic-vat-einvoice-mcp",
    tool: "validate_nordic_payment_ids",
    url: "https://vat.heimostudio.com/tools/validate_nordic_payment_ids",
    expectedUsd: 0.02,
    expectedAtomic: "20000",
    body: { iban: "FI2112345600000785", reference: "1234561", referenceType: "FI_VIITE", convertFiToRf: true }
  },

  // EUDR (4 routes = $0.14)
  {
    server: "eudr-compliance-mcp",
    tool: "check_eudr_cn_scope",
    url: "https://eudr.heimostudio.com/tools/check_eudr_cn_scope",
    expectedUsd: 0.02,
    expectedAtomic: "20000",
    body: { cnCode: "440711" }
  },
  {
    server: "eudr-compliance-mcp",
    tool: "get_eudr_country_risk",
    url: "https://eudr.heimostudio.com/tools/get_eudr_country_risk",
    expectedUsd: 0.02,
    expectedAtomic: "20000",
    body: { countryCode: "FI" }
  },
  {
    server: "eudr-compliance-mcp",
    tool: "validate_eudr_geojson",
    url: "https://eudr.heimostudio.com/tools/validate_eudr_geojson",
    expectedUsd: 0.04,
    expectedAtomic: "40000",
    body: {
      geojson: { type: "Point", coordinates: [24.938401, 60.169901] },
      commodity: "wood",
      declaredAreaHectares: 1.5
    }
  },
  {
    server: "eudr-compliance-mcp",
    tool: "eudr_preflight_assessment",
    url: "https://eudr.heimostudio.com/tools/eudr_preflight_assessment",
    expectedUsd: 0.06,
    expectedAtomic: "60000",
    body: {
      cnCode: "4407",
      countryCode: "FI",
      enterpriseSize: "MEDIUM_OR_LARGE",
      geojson: { type: "Point", coordinates: [24.938401, 60.169901] },
      declaredAreaHectares: 1.5
    }
  },

  // Risk (4 routes = $0.10)
  {
    server: "crypto-risk-shield-mcp",
    tool: "get_funding_and_oi_snapshot",
    url: "https://risk.heimostudio.com/tools/get_funding_and_oi_snapshot",
    expectedUsd: 0.01,
    expectedAtomic: "10000",
    body: { symbol: "BTC" }
  },
  {
    server: "crypto-risk-shield-mcp",
    tool: "evaluate_position_liquidation_risk",
    url: "https://risk.heimostudio.com/tools/evaluate_position_liquidation_risk",
    expectedUsd: 0.02,
    expectedAtomic: "20000",
    body: { symbol: "BTC", side: "LONG", positionNotionalUsd: 5000, leverage: 5, accountEquityUsd: 10000 }
  },
  {
    server: "crypto-risk-shield-mcp",
    tool: "portfolio_risk_shield_audit",
    url: "https://risk.heimostudio.com/tools/portfolio_risk_shield_audit",
    expectedUsd: 0.05,
    expectedAtomic: "50000",
    body: {
      accountEquityUsd: 10000,
      dailyDrawdownPct: -0.5,
      positions: [{ symbol: "BTC", side: "LONG", notionalUsd: 5000, leverage: 5 }]
    }
  },
  {
    server: "crypto-risk-shield-mcp",
    tool: "get_funding_arbitrage_scanner",
    url: "https://risk.heimostudio.com/tools/get_funding_arbitrage_scanner",
    expectedUsd: 0.02,
    expectedAtomic: "20000",
    body: { symbols: ["BTC", "ETH", "SOL"], minSpreadBps: 0 }
  },
  {
    server: "crypto-risk-shield-mcp",
    tool: "get_perp_market_pulse",
    url: "https://risk.heimostudio.com/tools/get_perp_market_pulse",
    expectedUsd: 0.003,
    expectedAtomic: "3000",
    body: { symbols: ["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"] }
  },
  {
    server: "crypto-risk-shield-mcp",
    tool: "get_extreme_funding_alerts",
    url: "https://risk.heimostudio.com/tools/get_extreme_funding_alerts",
    expectedUsd: 0.004,
    expectedAtomic: "4000",
    body: { symbols: ["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"], minAbsFunding8hPct: 0.01, minSpreadBps: 0.5 }
  }
];

const PAYAI_ROUTE_TOOLS = new Set([
  // all 6 risk ($0.107)
  "get_perp_market_pulse",
  "get_extreme_funding_alerts",
  "get_funding_and_oi_snapshot",
  "evaluate_position_liquidation_risk",
  "portfolio_risk_shield_audit",
  "get_funding_arbitrage_scanner",
  // all 3 peppol ($0.08)
  "lookup_peppol_participant",
  "validate_global_einvoice",
  "get_einvoice_mandate_route",
  // kyb 4 ($0.23)
  "search_nordic_companies",
  "verify_nordic_company",
  "search_nordic_tenders",
  "resolve_fi_company_batch",
  // vat 1 ($0.03)
  "validate_eu_vat_and_rules",
  // eudr 1 ($0.02)
  "check_eudr_cn_scope"
]);

export const PAYAI_13_ROUTES = ALL_21_CDP_ROUTES.filter((r) => PAYAI_ROUTE_TOOLS.has(r.tool));

function parseCliArgs(argv) {
  let mode = "dry-run";
  let target = "cdp";
  let onlyTools = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--mode" && argv[i + 1]) {
      mode = argv[++i];
    } else if (arg.startsWith("--mode=")) {
      mode = arg.slice("--mode=".length);
    } else if (arg === "--target" && argv[i + 1]) {
      target = argv[++i];
    } else if (arg.startsWith("--target=")) {
      target = arg.slice("--target=".length);
    } else if (arg === "--only" && argv[i + 1]) {
      onlyTools = new Set(
        argv[++i]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      );
    } else if (arg.startsWith("--only=")) {
      onlyTools = new Set(
        arg
          .slice("--only=".length)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      );
    } else if (arg === "--execute") {
      mode = "execute";
    }
  }

  if (mode !== "dry-run" && mode !== "execute") {
    throw new Error(`Invalid --mode "${mode}". Expected "dry-run" or "execute".`);
  }
  if (target !== "cdp" && target !== "payai" && target !== "both") {
    throw new Error(`Invalid --target "${target}". Expected "cdp", "payai", or "both".`);
  }
  if (onlyTools && onlyTools.size === 0) {
    onlyTools = null;
  }
  return { mode, target, onlyTools };
}

function decodeBase64Json(b64) {
  const clean = String(b64 ?? "").trim().replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(Buffer.from(clean, "base64").toString("utf8"));
}

function encodeBase64Json(obj) {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
}

function isBareOkPlaceholder(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  const keys = Object.keys(obj);
  return keys.length === 1 && keys[0] === "ok" && obj.ok === true;
}

function redactSecrets(text) {
  return String(text ?? "")
    .replace(/0x[a-fA-F0-9]{64}/g, "[REDACTED_HEX_64]")
    .replace(/[a-fA-F0-9]{64}/g, "[REDACTED_HEX_64]")
    .replace(/(sk-[a-zA-Z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._-]+)/g, "[REDACTED_TOKEN]");
}

async function importViem() {
  try {
    const viem = await import("viem");
    const accounts = await import("viem/accounts");
    return {
      privateKeyToAccount: accounts.privateKeyToAccount ?? viem.privateKeyToAccount
    };
  } catch {
    const viem = await import(VIEM_FALLBACK_URL);
    let privateKeyToAccount = viem.privateKeyToAccount;
    if (!privateKeyToAccount) {
      const accounts = await import(VIEM_ACCOUNTS_FALLBACK_URL);
      privateKeyToAccount = accounts.privateKeyToAccount;
    }
    if (!privateKeyToAccount) {
      throw new Error("Unable to resolve privateKeyToAccount from viem.");
    }
    return { privateKeyToAccount };
  }
}

async function runPreFlightAudit(routes, facilitatorTarget) {
  const iconCache = new Map();
  const audited = [];

  for (const route of routes) {
    const headers = { "Content-Type": "application/json" };
    if (facilitatorTarget === "payai") {
      headers["X-X402-Facilitator"] = "payai";
    }

    const res = await fetch(route.url, {
      method: "POST",
      headers,
      body: JSON.stringify(route.body)
    });

    if (res.status !== 402) {
      throw new Error(`[PREFLIGHT FAIL] ${route.url} (${facilitatorTarget}) expected HTTP 402, got ${res.status}`);
    }

    const prHeader = res.headers.get("payment-required");
    if (!prHeader) {
      throw new Error(`[PREFLIGHT FAIL] ${route.url} missing PAYMENT-REQUIRED header`);
    }

    const reqV2 = decodeBase64Json(prHeader);
    const resource = reqV2?.resource;
    if (!resource || typeof resource.serviceName !== "string" || !resource.serviceName.trim()) {
      throw new Error(`[PREFLIGHT FAIL] ${route.url} missing resource.serviceName`);
    }
    if (typeof resource.iconUrl !== "string" || !resource.iconUrl.startsWith("https://")) {
      throw new Error(`[PREFLIGHT FAIL] ${route.url} missing valid resource.iconUrl`);
    }

    if (!iconCache.has(resource.iconUrl)) {
      const iconRes = await fetch(resource.iconUrl);
      if (iconRes.status !== 200) {
        throw new Error(`[PREFLIGHT FAIL] ${route.url} iconUrl ${resource.iconUrl} returned HTTP ${iconRes.status}`);
      }
      iconCache.set(resource.iconUrl, iconRes.status);
    }

    const bazaar = reqV2?.extensions?.bazaar;
    const example = bazaar?.info?.output?.example;
    if (!example || typeof example !== "object" || isBareOkPlaceholder(example)) {
      throw new Error(`[PREFLIGHT FAIL] ${route.url} extensions.bazaar.info.output.example is missing or bare { ok: true }`);
    }

    const exampleProps = bazaar?.schema?.properties?.output?.properties?.example?.properties;
    if (!exampleProps || typeof exampleProps !== "object" || Object.keys(exampleProps).length === 0) {
      throw new Error(
        `[PREFLIGHT FAIL] ${route.url} extensions.bazaar.schema.properties.output.properties.example.properties has 0 keys`
      );
    }

    const accepts = Array.isArray(reqV2.accepts) ? reqV2.accepts : [];
    const accept = accepts.find((a) => a.network === EXPECTED_NETWORK);
    if (!accept) {
      throw new Error(`[PREFLIGHT FAIL] ${route.url} missing ${EXPECTED_NETWORK} in accepts`);
    }

    if (String(accept.payTo ?? "").toLowerCase() !== EXPECTED_PAY_TO.toLowerCase()) {
      throw new Error(`[PREFLIGHT FAIL] ${route.url} payTo ${accept.payTo} !== ${EXPECTED_PAY_TO}`);
    }
    if (String(accept.asset ?? "").toLowerCase() !== EXPECTED_ASSET.toLowerCase()) {
      throw new Error(`[PREFLIGHT FAIL] ${route.url} asset ${accept.asset} !== ${EXPECTED_ASSET}`);
    }
    const amount = String(accept.amount ?? accept.maxAmountRequired ?? "");
    if (amount !== route.expectedAtomic) {
      throw new Error(`[PREFLIGHT FAIL] ${route.url} amount ${amount} !== ${route.expectedAtomic}`);
    }

    audited.push({ route, reqV2, accept, amount });
    console.log(
      `[PREFLIGHT OK] [${facilitatorTarget}] ${route.tool} -> $${route.expectedUsd.toFixed(2)} | service="${resource.serviceName}" | icon=200 | schemaKeys=${Object.keys(exampleProps).length}`
    );
  }

  return audited;
}

async function signAndExecutePass(auditedItems, facilitatorTarget, account, spentRef) {
  const passResults = [];

  for (let i = 0; i < auditedItems.length; i++) {
    const { route, reqV2, accept, amount } = auditedItems[i];
    if (spentRef.usd + route.expectedUsd > HARD_CAP_USD + 1e-9) {
      throw new Error(`Hard cap $${HARD_CAP_USD.toFixed(2)} reached before ${route.tool}`);
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const validAfter = BigInt(nowSec - 60);
    const validBefore = BigInt(nowSec + 600);
    const nonce = `0x${randomBytes(32).toString("hex")}`;
    const amountAtomic = BigInt(amount);

    const signature = await account.signTypedData({
      domain: {
        name: accept.extra?.name ?? "USD Coin",
        version: accept.extra?.version ?? "2",
        chainId: 8453,
        verifyingContract: EXPECTED_ASSET
      },
      types: {
        TransferWithAuthorization: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce", type: "bytes32" }
        ]
      },
      primaryType: "TransferWithAuthorization",
      message: {
        from: account.address,
        to: accept.payTo,
        value: amountAtomic,
        validAfter,
        validBefore,
        nonce
      }
    });

    const paymentPayload = {
      x402Version: 2,
      resource: reqV2.resource,
      extensions: reqV2.extensions,
      accepted: accept,
      payload: {
        signature,
        authorization: {
          from: account.address,
          to: accept.payTo,
          value: amountAtomic.toString(),
          validAfter: validAfter.toString(),
          validBefore: validBefore.toString(),
          nonce
        }
      }
    };

    const headers = {
      "Content-Type": "application/json",
      "PAYMENT-SIGNATURE": encodeBase64Json(paymentPayload)
    };
    if (facilitatorTarget === "payai") {
      headers["X-X402-Facilitator"] = "payai";
    }

    const paidRes = await fetch(route.url, {
      method: "POST",
      headers,
      body: JSON.stringify(route.body)
    });

    const prRespHeader = paidRes.headers.get("payment-response");
    const extRespHeader = paidRes.headers.get("extension-responses");
    const paymentResponse = prRespHeader ? decodeBase64Json(prRespHeader) : null;
    const extensionResponses = extRespHeader ? decodeBase64Json(extRespHeader) : null;
    const rawBodyText = await paidRes.text();
    let parsedBody = null;
    try {
      parsedBody = JSON.parse(rawBodyText);
    } catch {
      parsedBody = { raw: redactSecrets(rawBodyText).slice(0, 300) };
    }

    const txHash = paymentResponse?.transaction ?? paymentResponse?.txHash ?? null;
    const ok = paidRes.status === 200 && parsedBody?.ok === true;

    const entry = {
      facilitator: facilitatorTarget,
      server: route.server,
      tool: route.tool,
      url: route.url,
      status: paidRes.status,
      ok,
      billable: parsedBody?.billable ?? null,
      usd: route.expectedUsd,
      txHash,
      paymentResponse,
      extensionResponses
    };
    passResults.push(entry);

    if (!ok) {
      const errDetail = redactSecrets(JSON.stringify(parsedBody)).slice(0, 300);
      console.error(`[PAID FAIL] [${facilitatorTarget}] ${route.tool} status=${paidRes.status} body=${errDetail}`);
      if (i === 0 && (paidRes.status === 402 || paidRes.status === 500)) {
        throw new Error(
          `[${facilitatorTarget}] Aborting immediately on first route settlement failure (${paidRes.status}) to protect budget.`
        );
      }
      continue;
    }

    if (txHash) {
      spentRef.usd = Number((spentRef.usd + route.expectedUsd).toFixed(3));
    }
    console.log(
      `[PAID OK] [${facilitatorTarget}] ${route.tool} ($${route.expectedUsd.toFixed(3)}, cumulative $${spentRef.usd.toFixed(3)}, tx=${txHash ?? "n/a"})`
    );
  }

  return passResults;
}

async function main() {
  const { mode, target, onlyTools } = parseCliArgs(process.argv.slice(2));

  const cdpTotal = Number(ALL_21_CDP_ROUTES.reduce((s, r) => s + r.expectedUsd, 0).toFixed(3));
  const payaiTotal = Number(PAYAI_13_ROUTES.reduce((s, r) => s + r.expectedUsd, 0).toFixed(3));
  if (cdpTotal !== 1.387) throw new Error(`Expected ALL_CDP_ROUTES=$1.387, got $${cdpTotal}`);
  if (payaiTotal !== 0.467) throw new Error(`Expected PAYAI_ROUTES=$0.467, got $${payaiTotal}`);

  const rawPasses = [];
  if (target === "cdp" || target === "both") rawPasses.push({ facilitator: "cdp", routes: ALL_21_CDP_ROUTES });
  if (target === "payai" || target === "both") rawPasses.push({ facilitator: "payai", routes: PAYAI_13_ROUTES });

  const passes = rawPasses
    .map((p) => {
      const routes = onlyTools ? p.routes.filter((r) => onlyTools.has(r.tool)) : p.routes;
      const totalUsd = Number(routes.reduce((s, r) => s + r.expectedUsd, 0).toFixed(3));
      return { facilitator: p.facilitator, routes, totalUsd };
    })
    .filter((p) => p.routes.length > 0);

  const plannedTotalUsd = Number(passes.reduce((s, p) => s + p.totalUsd, 0).toFixed(3));
  if (plannedTotalUsd > HARD_CAP_USD) {
    throw new Error(`Planned spend $${plannedTotalUsd.toFixed(2)} exceeds HARD_CAP_USD $${HARD_CAP_USD.toFixed(2)}`);
  }

  console.log(
    `[activate-bazaar-v2] mode=${mode} target=${target} plannedTotalUsd=$${plannedTotalUsd.toFixed(2)} hardCapUsd=$${HARD_CAP_USD.toFixed(2)}`
  );

  // Mandatory Pre-Flight Extra-Audit BEFORE any signing
  const auditedPasses = [];
  for (const pass of passes) {
    const items = await runPreFlightAudit(pass.routes, pass.facilitator);
    auditedPasses.push({ facilitator: pass.facilitator, items });
  }

  if (mode === "dry-run") {
    const totalChecked = auditedPasses.reduce((s, p) => s + p.items.length, 0);
    console.log(
      `[activate-bazaar-v2] DRY-RUN PASSED: ${totalChecked} route checks verified ($${plannedTotalUsd.toFixed(2)} USDC). No signing performed.`
    );
    return;
  }

  const walletJson = JSON.parse(readFileSync(WALLET_PATH, "utf8"));
  const privateKey = walletJson.privateKey ?? walletJson.private_key;
  if (!privateKey || typeof privateKey !== "string") {
    throw new Error(`Wallet file ${WALLET_PATH} missing privateKey.`);
  }

  const { privateKeyToAccount } = await importViem();
  const account = privateKeyToAccount(privateKey.startsWith("0x") ? privateKey : `0x${privateKey}`);
  console.log(`[activate-bazaar-v2] Loaded signer ${account.address}`);

  const spentRef = { usd: 0 };
  const results = [];
  let abortedError = null;

  for (const pass of auditedPasses) {
    try {
      const passEntries = await runPreFlightSafeExecute(pass.items, pass.facilitator, account, spentRef);
      results.push(...passEntries);
    } catch (err) {
      abortedError = redactSecrets(err instanceof Error ? err.message : String(err));
      break;
    }
  }

  const logsDir = resolve(root, "logs");
  mkdirSync(logsDir, { recursive: true });
  const logPayload = {
    generatedAt: new Date().toISOString(),
    mode,
    target,
    signer: account.address,
    payTo: EXPECTED_PAY_TO,
    network: EXPECTED_NETWORK,
    asset: EXPECTED_ASSET,
    spentUsd: spentRef.usd,
    hardCapUsd: HARD_CAP_USD,
    abortedError,
    totalAttempts: results.length,
    succeeded: results.filter((r) => r.ok).length,
    results
  };
  const logFileName = onlyTools ? "bazaar-activation-v2-retry-latest.json" : "bazaar-activation-v2-latest.json";
  const outPath = resolve(logsDir, logFileName);
  writeFileSync(outPath, JSON.stringify(logPayload, null, 2) + "\n", "utf8");
  console.log(`[activate-bazaar-v2] Wrote ${outPath} (succeeded=${logPayload.succeeded}/${logPayload.totalAttempts}, spent=$${spentRef.usd.toFixed(2)})`);

  if (abortedError) {
    throw new Error(abortedError);
  }
}

async function runPreFlightSafeExecute(items, facilitator, account, spentRef) {
  return signAndExecutePass(items, facilitator, account, spentRef);
}

main().catch((err) => {
  console.error(`[activate-bazaar-v2] ERROR: ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
  process.exit(1);
});
