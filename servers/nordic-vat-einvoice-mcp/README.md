# EU & Nordic VAT, Finvoice/Peppol XML & Payment ID Validator MCP (`nordic-vat-einvoice-mcp`)

100% deterministic financial compliance, VAT rule, e-invoice XML, and banking reference validator for AI agents, ERP integrations, and accounting pipelines across **EU-27 + Norway**.

## Capabilities

- **Live EU VIES + Deterministic VAT Rule Engine (`$0.03`):**
  - Live VIES check across all 27 EU member states + format validation for Norway (`MVA`). When VIES is temporarily unavailable, `valid` is returned as `null` (`verificationStatus: "vies_unavailable"`).
  - Up-to-date VAT rates (including **Finland 25.5% standard / 13.5% reduced**, **Estonia 24%**).
  - Finnish **Construction Reverse Charge (AVL 8c §)** & **2026 Household Tax Deduction** (*kotitalousvähennys* 40%, €150 deductible, €2,100 cap — requires explicit `laborShareEur`).
- **Finvoice 3.0 & Peppol BIS 3.0 (EN 16931) XML Validator (`$0.06`):**
  - Enforces Finvoice `Version="3.x"` and Peppol UBL 2.1 `<InvoiceLine>`/`<CreditNoteLine>` summation vs net/VAT/gross totals + embedded IBAN.
  - Scope: `structural_and_arithmetic_subset` (complements, does not replace full XSD/Schematron validation).
- **IBAN & Nordic Payment Reference Validator (`$0.02`):**
  - **IBAN** (ISO 13616 MOD-97 + country length), **Finnish 7-3-1 reference**, **ISO 11649 RF**, **Norwegian KID** (MOD10/MOD11), and **Swedish OCR** (MOD10).

## Scope Disclaimer
Informational rule and structure check only; not binding tax or legal advice.
