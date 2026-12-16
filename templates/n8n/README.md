# n8n Workflow Templates (Built-in Nodes Only)

All templates use **standard built-in n8n nodes** (no community nodes) and n8n's **Header Auth credential** (`Authorization: Bearer <APIFY_TOKEN>`):

1. [`peppol-norway-onboarding-3branch.json`](./peppol-norway-onboarding-3branch.json) — **Creator v2 End-to-End Supplier Onboarding**: Dual trigger (Webhook `POST /supplier-onboarding` + Manual Trigger), per-supplier Budget Guard (`maxTotalUsd`), live Peppol SML/SMP lookup, optional EU VAT check, and 6-branch decision routing to Brreg KYB, Google Sheets, and Slack alerts.
2. [`nordic-b2b-lead-verify.json`](./nordic-b2b-lead-verify.json) — Verify FI/NO companies (`verify_company` + `companyIds[]`) before CRM onboarding.
3. [`global-peppol-einvoice-verify.json`](./global-peppol-einvoice-verify.json) — Pre-flight Peppol SML/SMP recipient & profile check (`PROCEED` / `RETRY_LATER` / `MANUAL_REVIEW_QUEUE`) before invoicing.
4. [`eudr-preflight-check.json`](./eudr-preflight-check.json) — EUDR (EU) 2023/1115 & (EU) 2025/1093 CN scope, country risk & TRACES GeoJSON pre-flight check.

## Setup (2 minutes)

1. In n8n, create a **Header Auth** credential: Name = `Authorization`, Value = `Bearer <your-apify-token>`.
2. Import any JSON file (**Workflows -> Import from File**) and select your Header Auth credential in the HTTP Request nodes.
3. For the v2 onboarding workflow, connect **Google Sheets** and **Slack** OAuth2 credentials on the output nodes (or disable unused output branches).
4. Click **Test workflow** or send a `POST` request to `/webhook/supplier-onboarding`.

---

## Copy-Paste n8n Creator Portal Listing (`peppol-norway-onboarding-3branch.json`)

### Title
EU & Nordic Supplier Onboarding: Live Peppol SML/SMP + Optional VAT + Brreg KYB (Budget-Guarded 6-Branch)

### Summary
Automate EU and Nordic supplier pre-flight verification before creating ERP master data or sending e-invoices. This workflow accepts either a Webhook (`POST /supplier-onboarding`) or Manual Trigger, enforces a strict per-supplier spend cap (`maxTotalUsd`), checks live Peppol SML/SMP registration (`BIS_BILLING_3_0`), optionally validates EU VAT via VIES, and routes every supplier into one of six deterministic outcomes:

- **Auto-Verified (`AUTO_VERIFY_REGISTRY`)**: Runs Norwegian Brreg KYB (`bankruptcy`, `inLiquidation`, `forcedDissolution`), appends to Google Sheets, and notifies `#finance-onboarding` in Slack.
- **Human Approval (`HUMAN_APPROVAL_REQUIRED`)**: Formats a 3-sentence approval prompt with exact follow-up cost (`$0.08`) to `#ap-approvals` before running KYB.
- **Peppol-Only Ready (`READY_WITH_PEPPOL_ONLY`)**: Appends non-0192 or Peppol-only suppliers to Google Sheets.
- **Manual Review (`MANUAL_REVIEW`)**: Escalates missing profiles or unregistered recipients to `#compliance-alerts`.
- **Retry Later (`RETRY_LATER`)**: Tags transient registry/SML outages for 5-minute retry with **$0.00** outage charge.
- **Error (`ERROR`)**: Alerts `#ops-alerts` on malformed payloads or upstream HTTP errors.

Try a free live Peppol check at https://peppol.heimostudio.com/.

### Setup
1. **Credentials**: Create an **HTTP Header Auth** credential (`Authorization: Bearer <APIFY_TOKEN>`) and attach it to the Apify HTTP Request nodes (`Lookup Peppol SML/SMP (Apify)`, `Optional EU VAT/Payment Check (Apify)`, `Branch 1 - Auto Verify Brreg (Apify)`).
2. **Destinations**: Attach your **Google Sheets** and **Slack** credentials on the branch output nodes and replace `YOUR_GOOGLE_SHEET_ID` with your target spreadsheet ID.
3. **Budget Guard**: Adjust `maxTotalUsd` (default `0.12`), `autoApproveRegistryCheck`, and `wantVatCheck` in `Supplier Input` or pass them in the Webhook JSON body.
4. **Test**: Click **Execute Workflow** to run the sample Norwegian supplier (`0192:923609016`), or activate the workflow and POST JSON to `/supplier-onboarding`.
