---
name: eu-nordic-supplier-preflight
description: "Heimo Studio — EU & Nordic Supplier Pre-Flight (Peppol + KYB + VAT + EUDR). Deterministic supplier, e-invoice, VAT, and EUDR verification via x402 (Base Mainnet USDC) or Apify Store with $0.00 charge on outages."
version: "1.0.0"
author: "Heimo Studio"
homepage: "https://heimostudio.com"
support: "support@heimostudio.com"
---

# Heimo Studio — EU & Nordic Supplier Pre-Flight (Peppol + KYB + VAT + EUDR)

Deterministic, authority-backed pre-flight verification for European and Nordic supplier onboarding, accounts payable, e-invoicing, and EUDR supply-chain compliance.

## Payment & Discovery Channels

Every endpoint supports **two** pay-per-call rails with **Zero-Charge-on-Outage** buyer protection:
1. **x402 v2 Micropayments (Base Mainnet USDC, `eip155:8453`)**:
   - Discovery routes on every service: `/.well-known/x402`, `/.well-known/agent-card.json`, `/openapi.json`, `/llms.txt`, `/mcp` (Streamable HTTP JSON-RPC 2.0), and `POST /tools/<tool_name>`.
   - Settlement (`/settle`) is **never** invoked when input validation fails or an upstream registry returns `available: false` (`$0.00` charged).
2. **Apify Store (Fiat Card, Pay-Per-Event + Standby MCP)**:
   - `https://api.apify.com/v2/acts/nordic-verify~<actor>/run-sync-get-dataset-items`

| Step | Service | x402 Endpoint | Apify Actor | Key Tools & Price |
| :--- | :--- | :--- | :--- | :--- |
| **1** | Peppol SML/SMP & e-Invoice | `https://peppol.heimostudio.com` | `nordic-verify~global-peppol-einvoice-mcp` | `lookup_peppol_participant` ($0.02), `validate_global_einvoice` ($0.04) |
| **2** | Nordic KYB & Financials | `https://kyb.heimostudio.com` | `nordic-verify~nordic-kyb-mcp` | `verify_nordic_company` ($0.08), `get_nordic_financials` ($0.12), `full_due_diligence` ($0.15) |
| **3** | EU VAT & Payment IDs | `https://vat.heimostudio.com` | `nordic-verify~nordic-vat-einvoice-mcp` | `validate_eu_vat_and_rules` ($0.03), `validate_einvoice_xml` ($0.06), `validate_nordic_payment_ids` ($0.02) |
| **4** | EUDR & TRACES GeoJSON | `https://eudr.heimostudio.com` | `nordic-verify~eudr-compliance-mcp` | `check_eudr_cn_scope` ($0.02), `get_eudr_country_risk` ($0.02), `validate_eudr_geojson` ($0.04), `eudr_preflight_assessment` ($0.06) |

---

## 4-Step Pre-Flight Workflow

### Step 1: Peppol SML/SMP & Mandate Check (`peppol.heimostudio.com`)
Verify that the supplier is live in Peppol SML/SMP and supports `BIS_BILLING_3_0` before issuing or expecting e-invoices.

**x402 Call:**
```bash
curl -sS -X POST https://peppol.heimostudio.com/tools/lookup_peppol_participant \
  -H "Content-Type: application/json" \
  -d '{
    "participantId": "0192:923609016",
    "requiredProfile": "BIS_BILLING_3_0",
    "network": "production"
  }'
```
*(Initial call returns HTTP `402 Payment Required` with `PAYMENT-REQUIRED` header for Base Mainnet `eip155:8453` USDC; retry with `PAYMENT-SIGNATURE`.)*

**Apify Store Call:**
```bash
curl -sS -X POST "https://api.apify.com/v2/acts/nordic-verify~global-peppol-einvoice-mcp/run-sync-get-dataset-items" \
  -H "Authorization: Bearer $APIFY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "lookup_participant",
    "participantId": "0192:923609016",
    "requiredProfile": "BIS_BILLING_3_0",
    "network": "production"
  }'
```

**Decision Rule:** Proceed only if `recommendedNextStep === "PROCEED"` and `registered === true`. If `available === false` or `recommendedNextStep === "RETRY_LATER"`, pause and retry later (`$0.00` charged).

---

### Step 2: Nordic KYB & Legal Standing (`kyb.heimostudio.com`)
Confirm active legal registration, bankruptcy/liquidation flags, and official registry status (Norway Brreg / Finland PRH YTJ).

**x402 Call:**
```bash
curl -sS -X POST https://kyb.heimostudio.com/tools/verify_nordic_company \
  -H "Content-Type: application/json" \
  -d '{
    "country": "NO",
    "companyIds": ["923609016"],
    "includePeppol": false,
    "includeVies": false
  }'
```

**Apify Store Call:**
```bash
curl -sS -X POST "https://api.apify.com/v2/acts/nordic-verify~nordic-kyb-mcp/run-sync-get-dataset-items" \
  -H "Authorization: Bearer $APIFY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "verify_company",
    "country": "NO",
    "companyIds": ["923609016"],
    "includePeppol": false,
    "includeVies": false
  }'
```

**Decision Rule:** Reject or escalate to compliance review if `bankruptcy`, `inLiquidation`, or `forcedDissolution` is `true`.

---

### Step 3: EU VAT & Payment ID Validation (`vat.heimostudio.com`)
Validate the supplier's EU VAT number against live EU VIES and national VAT rules, or verify Nordic bank/reference IDs before releasing payouts.

**x402 Call:**
```bash
curl -sS -X POST https://vat.heimostudio.com/tools/validate_eu_vat_and_rules \
  -H "Content-Type: application/json" \
  -d '{
    "vatNumber": "FI26174164"
  }'
```

**Apify Store Call:**
```bash
curl -sS -X POST "https://api.apify.com/v2/acts/nordic-verify~nordic-vat-einvoice-mcp/run-sync-get-dataset-items" \
  -H "Authorization: Bearer $APIFY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "validate_eu_vat_and_rules",
    "vatNumber": "FI26174164"
  }'
```

---

### Step 4: EUDR Supply-Chain & TRACES GeoJSON Pre-Flight (`eudr.heimostudio.com`)
For physical goods suppliers (wood, paper, rubber, soy, beef, cocoa, coffee, palm oil), verify HS/CN scope under EU 2023/1115, country risk under (EU) 2025/1093, and TRACES WGS84 GeoJSON polygon validity.

**x402 Call:**
```bash
curl -sS -X POST https://eudr.heimostudio.com/tools/eudr_preflight_assessment \
  -H "Content-Type: application/json" \
  -d '{
    "cnCode": "4407",
    "countryCode": "FI",
    "geojson": {
      "type": "Polygon",
      "coordinates": [[[24.93, 60.16], [24.94, 60.16], [24.94, 60.17], [24.93, 60.17], [24.93, 60.16]]]
    }
  }'
```

**Apify Store Call:**
```bash
curl -sS -X POST "https://api.apify.com/v2/acts/nordic-verify~eudr-compliance-mcp/run-sync-get-dataset-items" \
  -H "Authorization: Bearer $APIFY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "eudr_preflight_assessment",
    "cnCode": "4407",
    "countryCode": "FI"
  }'
```

---

## Zero-Charge-on-Outage Guarantee

If any authority upstream (Peppol SML/SMP, Brreg, PRH YTJ, EU VIES) is unreachable (`available: false`) or if the caller submits an invalid input payload, Heimo Studio **does not settle** the x402 payment (`$0.00` USDC) and **does not bill** an Apify Pay-Per-Event charge. Always inspect `available` and `recommendedNextStep` before retrying.
