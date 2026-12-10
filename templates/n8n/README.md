# n8n Workflow Templates (Built-in Nodes Only)

All 3 templates use **standard built-in n8n nodes** and n8n's **Header Auth credential** (`Authorization: Bearer <APIFY_TOKEN>`):

1. [`nordic-b2b-lead-verify.json`](./nordic-b2b-lead-verify.json) — Verify FI/NO companies (`verify_company` + `companyIds[]`) before CRM onboarding.
2. [`global-peppol-einvoice-verify.json`](./global-peppol-einvoice-verify.json) — Pre-flight Peppol SML/SMP recipient & profile check (`PROCEED` / `RETRY_LATER` / `MANUAL_REVIEW_QUEUE`) before invoicing.
3. [`eudr-preflight-check.json`](./eudr-preflight-check.json) — EUDR (EU) 2023/1115 & (EU) 2025/1093 CN scope, country risk & TRACES GeoJSON pre-flight check.

## Setup (2 minutes)

1. In n8n, create a **Header Auth** credential: Name = `Authorization`, Value = `Bearer <your-apify-token>`.
2. Import any JSON file (**Workflows -> Import from File**) and select your Header Auth credential in the HTTP Request node.
3. Click **Test workflow**.
