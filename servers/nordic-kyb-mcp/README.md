# Nordic KYB, Compliance, Financials & Public Tender MCP (`nordic-kyb-mcp`)

Deterministic, official-registry B2B company search, KYB verification, official financial statements, Peppol e-invoicing readiness, EU VIES VAT validation, and Nordic public procurement search built for AI agents, n8n/Make workflows, and compliance pipelines.

Supports both **Apify Batch / Pay-Per-Event**, **Apify Standby MCP (`POST /mcp`)**, and **x402 Streamable HTTP** (`USDC` on Base).

## Why use this Actor?

- **100% Official Government & EU APIs** — zero fragile HTML scraping (`ESR >= 99.5%`):
  - **Finland:** PRH YTJ v3 (company search, trade, VAT, prepayment & employer registers) + PRH XBRL Open Data v3 (official financial statements)
  - **Norway:** Brønnøysundregistrene (`Enhetsregisteret` + `Regnskapsregisteret v3`)
  - **E-Invoicing & VAT:** Peppol Directory (`BIS Billing 3.0`) + live EU VIES REST
  - **Public Procurement:** EU TED API v3 covering **FI, NO, SE, DK, IS** (+ optional Finnish Hilma)
- **Deterministic Risk & Due Diligence Engine:** Automatically flags `BANKRUPTCY_OR_LIQUIDATION`, `NOT_IN_PREPAYMENT_REGISTER` (Finnish *ennakkoperintärekisteri*), `VIES_VAT_INVALID`, `NEGATIVE_EQUITY`, and computes `dd_verdict` (`PASS` / `REVIEW` / `HIGH_RISK`) + `dd_score` (`0..100`).
- **Fair Pay-Per-Event Pricing:** You are charged **only when data is successfully delivered** — invalid IDs, missing entities, or missing digital financial statements (`available: false`) are never billed.

## Data Attribution & Scope Limitations

- **Attribution:** Finnish company and iXBRL financial data from **PRH Open Data (CC BY 4.0)** — note that PRH open iXBRL financial statements exclude private traders (*toiminimi*) and IFRS/ESEF-only listed filings. Norwegian data from **Brønnøysundregistrene (NLOD)**. Public tenders from **EU TED v3** (+ optional Finnish Hilma when configured).
- **Scope:** Informational registry aggregation only. This tool is **not** a statutory Finnish *tilaajavastuu* certificate, credit rating/decision, beneficial owner (UBO) verification, or sanctions screening service. `dd_verdict` returns `INCOMPLETE_DATA` whenever financial statements, EU VIES, or Peppol Directory is unavailable.

---

## Actions & Pricing

| Action / MCP Tool | Description | Price (USD) |
| :--- | :--- | :--- |
| `check_nordic_coverage` *(MCP)* | Validate FI Y-tunnus / NO org.nr checksums & coverage before calling paid tools | **$0.00** (Free) |
| `search_companies` / `search_nordic_companies` | Search FI/NO companies by name, city, or NACE/TOL industry code | **$0.05** / search |
| `verify_company` / `verify_nordic_company` | Full KYB profile, tax/prepayment/VAT registers, VIES, Peppol & `risk_flags[]` (`FI`, `NO`) | **$0.08** / company |
| `get_financials` / `get_nordic_financials` | Official latest revenue, operating profit, net profit, assets, equity & `equityRatioPct` (`FI`, `NO`) | **$0.12** / company |
| `full_due_diligence` | One-call KYB + Financials + `dd_verdict` + `dd_score` (best value) | **$0.15** / company |
| `search_tenders` / `search_nordic_tenders` | Active Nordic public tenders from EU TED v3 (`FI`, `NO`, `SE`, `DK`, `IS`) | **$0.05** / search |

---

## Example Output (`verify_company` — Nokia Oyj)

```json
{
  "ok": true,
  "country": "FI",
  "companyId": "0112038-9",
  "vatId": "FI01120389",
  "name": "Nokia Oyj",
  "status": "ACTIVE",
  "registers": {
    "tradeRegister": true,
    "vatRegister": true,
    "prepaymentRegister": true,
    "employerRegister": true
  },
  "vies": { "status": "valid", "isValid": true },
  "risk_flags": []
}
```
