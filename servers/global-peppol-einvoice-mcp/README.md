# Global Peppol PINT & EU/APAC E-Invoice Validator + Live SML/SMP Lookup MCP (`global-peppol-einvoice-mcp`)

Deterministic **Peppol SML/SMP dynamic discovery (DNS NAPTR + SMP XML)**, **Peppol BIS Billing 3.0 / PINT (MY, SG, AU, NZ, JP) / XRechnung (UBL & CII)** XML validator, and **2026–2027 B2B/B2G E-Invoicing Mandate Router** for AI agents, n8n/Make workflows, and ERP pipelines.

## Why use this Actor?

- **Live Peppol SML v1.3.0 DNS NAPTR + SMP XML Lookup:** Computes the official `SHA-256 + Base32` SML label, resolves the `NAPTR` record via DNS-over-HTTPS (`participant.sml.prod.tech.peppol.org`), fetches the participant's live `ServiceGroup` XML from their SMP, and lists every supported document profile (BIS 3.0, PINT MY/SG/AU-NZ/JP, CreditNote).
- **APAC + EU Coverage:** Covers Malaysia (*MyInvois / MY PINT*), Singapore (*InvoiceNow*), Australia & New Zealand (*A-NZ PINT / BIS 3.0*), Japan (*JP PINT*), UAE, Saudi Arabia (*ZATCA*), UK, Norway, and all **EU-27** countries (including Belgium, Poland *KSeF*, France, Germany *XRechnung/ZUGFeRD 2027*, Croatia, Greece, Italy).
- **Fair Pay-Per-Event Pricing:** Invalid participant IDs or upstream SML/SMP network outages are never billed (`$0.00`).

## Actions & Pricing

| Tool / Action | Description | Price (USD) |
| :--- | :--- | :--- |
| `check_peppol_coverage` *(MCP)* | Supported countries, ISO 6523 ICD codes, and participant ID format check | **$0.00** (Free) |
| `lookup_peppol_participant` | Live SML DNS NAPTR + SMP `ServiceGroup` XML + Peppol Directory | **$0.02** |
| `validate_global_einvoice` | Structural + arithmetic validation for Peppol BIS 3.0, PINT, XRechnung UBL & CII | **$0.04** |
| `get_einvoice_mandate_route` | 2026–2027 country mandate status, required format, and routing rules | **$0.02** |

## Attribution & Disclaimer

- Uses open Peppol SML/SMP DNS & ServiceGroup protocol and Peppol Directory (`directory.peppol.eu`).
- Informational pre-flight validation and routing only — not legal, tax, or certified Access Point clearance advice.
