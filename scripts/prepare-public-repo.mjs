import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const outDir = resolve(root, "dist-public-repo");

if (existsSync(outDir)) {
  rmSync(outDir, { recursive: true, force: true });
}
mkdirSync(outDir, { recursive: true });

const filesToCopy = [
  "package.json",
  "package-lock.json",
  "tsconfig.base.json",
  "vitest.config.ts",
  ".env.example",
  "LICENSE",
  "CHANGELOG.md"
];

for (const f of filesToCopy) {
  const src = resolve(root, f);
  if (existsSync(src)) cpSync(src, resolve(outDir, f));
}

const dirsToCopy = [
  "packages/mcp-kit",
  "servers/nordic-kyb-mcp",
  "servers/nordic-vat-einvoice-mcp",
  "servers/global-peppol-einvoice-mcp",
  "servers/eudr-compliance-mcp",
  "servers/crypto-risk-shield-mcp",
  "servers/heimostudio-web",
  "public-assets",
  "scripts",
  "templates/n8n",
  "templates/agensi",
  "examples"
];

const skipNames = new Set(["node_modules", "dist", "apify-bundle", "dist-public-repo", ".env"]);

for (const d of dirsToCopy) {
  const srcDir = resolve(root, d);
  if (!existsSync(srcDir)) continue;
  cpSync(srcDir, resolve(outDir, d), {
    recursive: true,
    filter: (srcPath) => {
      const parts = srcPath.split(/[\\/]/);
      return !parts.some((p) => skipNames.has(p));
    }
  });
}

// Copy benchmark docs (docs/peppol-60case-benchmark-*.md) if present
const docsSrcDir = resolve(root, "docs");
if (existsSync(docsSrcDir)) {
  const benchmarkDocs = readdirSync(docsSrcDir).filter(
    (name) => name.startsWith("peppol-60case-benchmark-") && name.endsWith(".md")
  );
  if (benchmarkDocs.length > 0) {
    const docsOutDir = resolve(outDir, "docs");
    mkdirSync(docsOutDir, { recursive: true });
    for (const docName of benchmarkDocs) {
      cpSync(resolve(docsSrcDir, docName), resolve(docsOutDir, docName));
    }
  }
}

// Public discovery files (llms.txt + .well-known/agent-card.json + glama.json)
cpSync(resolve(root, "public-assets/llms.txt"), resolve(outDir, "llms.txt"));
if (existsSync(resolve(root, "public-assets/glama.json"))) {
  cpSync(resolve(root, "public-assets/glama.json"), resolve(outDir, "glama.json"));
}
mkdirSync(resolve(outDir, ".well-known"), { recursive: true });
cpSync(resolve(root, "public-assets/agent-card.json"), resolve(outDir, ".well-known/agent-card.json"));

// Clean public README without internal workspace notes
writeFileSync(
  resolve(outDir, "README.md"),
  `# Nordic Verify — Pay-per-Call MCP Suite (Nordic KYB, Financials, VAT & E-Invoicing)

[![Listed on x402-list](https://x402-list.com/badge/heimo-studio-global-peppol-pint-sml-smp-mcp.svg)](https://x402-list.com/services/heimo-studio-global-peppol-pint-sml-smp-mcp?utm_source=badge&utm_medium=referral&utm_campaign=embed) [![x402-list Uptime](https://x402-list.com/badge/heimo-studio-global-peppol-pint-sml-smp-mcp.svg?data=uptime)](https://x402-list.com/services/heimo-studio-global-peppol-pint-sml-smp-mcp?utm_source=badge&utm_medium=referral&utm_campaign=embed)

Production-ready TypeScript monorepo of deterministic **Model Context Protocol (MCP)** servers for **Finland, Norway, Sweden, Denmark, Iceland, and EU-27**, distributed via **Apify Store** (Pay-Per-Event + Standby MCP) and **Cloudflare Workers** (\`x402\` USDC on Base).

> Website: [https://heimostudio.com](https://heimostudio.com) | Support: \`support@heimostudio.com\`

## Free Browser Checkers & Live Endpoints

| Product | Free Web Checker | Apify Store (fiat) | x402 Base Mainnet MCP Endpoint |
| :--- | :--- | :--- | :--- |
| **Global Peppol PINT & SML/SMP MCP** | [Try Peppol Checker](https://peppol.heimostudio.com/) | [apify.com/nordic-verify/global-peppol-einvoice-mcp](https://apify.com/nordic-verify/global-peppol-einvoice-mcp) | \`https://peppol.heimostudio.com/mcp\` |
| **EUDR Pre-Flight & TRACES GeoJSON MCP** | [Try EUDR Checker](https://eudr.heimostudio.com/) | [apify.com/nordic-verify/eudr-compliance-mcp](https://apify.com/nordic-verify/eudr-compliance-mcp) | \`https://eudr.heimostudio.com/mcp\` |
| **Nordic KYB, Financials & Onboarding Audit** | [Try FI Y-tunnus Preview](https://kyb.heimostudio.com/preview) | [apify.com/nordic-verify/nordic-kyb-mcp](https://apify.com/nordic-verify/nordic-kyb-mcp) | \`https://kyb.heimostudio.com/mcp\` |
| **EU & Nordic VAT, Finvoice/Peppol XML & Payment IDs** | — (API / MCP) | [apify.com/nordic-verify/nordic-vat-einvoice-mcp](https://apify.com/nordic-verify/nordic-vat-einvoice-mcp) | \`https://vat.heimostudio.com/mcp\` |
| **Crypto Risk, Funding & Liquidation Shield MCP** | [Risk Shield Docs](https://risk.heimostudio.com/) | — (x402 + B2B API Key) | \`https://risk.heimostudio.com/mcp\` |

> **Transparent Pricing:** Pay-Per-Event charges **$0.00** per event on invalid IDs, missing records, or upstream outages (Apify also charges a platform \`$0.00005\` \`apify-actor-start\` fee per Actor run). On **x402 (Base USDC)**, settlement is skipped when data is unavailable or validation fails.

## Quickstart Example: Peppol Recipient Check (No Auth Free Web / Paid MCP)

1. Try free in browser: [https://peppol.heimostudio.com/](https://peppol.heimostudio.com/)
2. Or import the ready n8n workflow: [\`templates/n8n/global-peppol-einvoice-verify.json\`](./templates/n8n/global-peppol-einvoice-verify.json)
3. Or use the 2-step x402 buyer reference client with budget cap: [\`examples/x402-peppol-two-step-buyer.mjs\`](./examples/x402-peppol-two-step-buyer.mjs)
4. Or call via HTTP (\`POST https://peppol.heimostudio.com/tools/lookup_peppol_participant\` — returns HTTP \`402\` x402 v2 challenge until paid \`$0.02\` USDC on Base):
   - *Description:* Check whether an invoice recipient can receive a specific Peppol invoice profile before sending. Returns registration status, profile support and the recommended next step. 0.02 USDC for a completed lookup, including a confirmed unregistered recipient.
\`\`\`json
{
  "participantId": "0151:51824753556",
  "requiredProfile": "PINT_ANZ",
  "network": "production"
}
\`\`\`
Shortened real test responses:
- **Verified (\`PROCEED\`):** \`{"ok":true,"order_id":"ord_...","lookupStatus":"verified_registered","registered":true,"profileSupported":true,"recommendedNextStep":"PROCEED"}\`
- **Confirmed unregistered (\`$0.02\` completed lookup):** \`{"ok":true,"order_id":"ord_...","lookupStatus":"verified_not_registered","registered":false,"profileSupported":false,"recommendedNextStep":"MANUAL_REVIEW_QUEUE"}\`
- **Source outage (\`$0.00\`, not settled):** \`{"ok":true,"available":false,"lookupStatus":"smp_unavailable","recommendedNextStep":"RETRY_LATER"}\`
- **Need a missing country/output?** Free structured demand intake: \`POST /tools/request_custom_tool\` (\`$0.00\`, structured JSON only).

## Flagship Pricing (\`nordic-kyb-mcp\`)

| MCP Tool / Action | Description | Price (USD) |
| :--- | :--- | :--- |
| \`check_nordic_coverage\` | Validate FI Y-tunnus / NO Org.nr / CPV format & coverage | **$0.00** (Free) |
| \`search_nordic_companies\` | Search FI (PRH YTJ v3) & NO (Brreg) by name, city, or NACE | **$0.05** |
| \`verify_nordic_company\` | Company status + register flags + EU VIES + Peppol + \`risk_flags\` | **$0.08** |
| \`get_nordic_financials\` | Official PRH XBRL (FI) & Brreg Regnskap v3 (NO) statements | **$0.12** |
| \`full_due_diligence\` | Combined KYB + Financials + deterministic \`PASS/REVIEW/HIGH_RISK\` verdict | **$0.15** |
| \`search_nordic_tenders\` | Active Nordic public tenders (FI, NO, SE, DK, IS) via EU TED v3 | **$0.05** |
| \`resolve_fi_company_batch\` | Resolve FI company names/cities/datasets to PRH Y-tunnus (0 false matches, dedup) | **$0.05** / resolved |

## Example Requests (Apify Batch vs. Direct MCP)

### 1. Apify Batch Actor (\`POST .../run-sync-get-dataset-items\`)
\`\`\`json
{
  "action": "verify_company",
  "country": "FI",
  "companyIds": ["0112038-9"]
}
\`\`\`

### 2. Direct Streamable HTTP MCP (\`POST /mcp\`)
\`\`\`json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "verify_nordic_company",
    "arguments": {
      "country": "FI",
      "companyId": "0112038-9"
    }
  }
}
\`\`\`

\`\`\`json
{
  "ok": true,
  "country": "FI",
  "businessId": "0112038-9",
  "name": "Nokia Oyj",
  "status": "ACTIVE",
  "registers": {
    "tradeRegister": true,
    "vatRegister": true,
    "prepaymentRegister": true,
    "employerRegister": true
  },
  "vat": {
    "vatNumber": "FI01120389",
    "viesValid": true,
    "viesConsultationId": "..."
  },
  "peppol": {
    "registered": true,
    "participantId": "0037:01120389"
  },
  "risk_flags": [],
  "attribution": "PRH Open Data (CC BY 4.0); EU VIES; Peppol Directory"
}
\`\`\`

## Ready-to-Import n8n Workflow Template

Import [\`templates/n8n/nordic-b2b-lead-verify.json\`](./templates/n8n/nordic-b2b-lead-verify.json) directly into any n8n instance (uses built-in nodes only, zero community nodes required). See [\`templates/n8n/README.md\`](./templates/n8n/README.md) for 2-minute setup instructions.

## Servers in This Monorepo

1. **[\`servers/nordic-kyb-mcp\`](./servers/nordic-kyb-mcp/README.md)** — PRH YTJ v3, PRH XBRL v3, Brreg Enhet & Regnskap v3, Peppol Directory, EU VIES, EU TED v3 (+ optional Hilma).
2. **[\`servers/nordic-vat-einvoice-mcp\`](./servers/nordic-vat-einvoice-mcp/README.md)** — Live EU VIES, EU-27/NO VAT rules (incl. FI 25.5%, AVL 8c construction reverse charge, 2026 household deduction), Finvoice 3.0 & Peppol BIS 3.0 XML validator, IBAN/FI/RF/KID/OCR checksums.
3. **[\`servers/global-peppol-einvoice-mcp\`](./servers/global-peppol-einvoice-mcp/README.md)** — Live Peppol SML/SMP participant & profile lookup (PINT MY/SG/AU/NZ/JP + BIS 3.0), UBL/CII/XRechnung validator, and 2026–2027 e-invoicing mandate router.
4. **[\`servers/eudr-compliance-mcp\`](./servers/eudr-compliance-mcp/README.md)** — EU Deforestation Regulation (2023/1115) CN/HS scope check, country risk tiers, RFC 7946 GeoJSON geometry validator, and pre-flight DDS assessment.
5. **[\`servers/heimostudio-web\`](./servers/heimostudio-web/src/index.ts)** — Public landing & discovery gateway (\`https://heimostudio.com\`, \`llms.txt\`, \`agent-card.json\`, \`glama.json\`).

## Quickstart (Local Verification & Benchmarks)

\`\`\`bash
npm install
npm run verify
node scripts/x402-bazaar-smoke.mjs
node scripts/peppol-60case-benchmark.mjs
node scripts/apify-health-monitor.mjs
\`\`\`

## Data Attribution & Disclaimer

- **Finnish company & XBRL data:** PRH Open Data (**CC BY 4.0**).
- **Norwegian company & financial data:** Brønnøysundregistrene (**NLOD 2.0**).
- **VAT & E-Invoicing:** European Commission **EU VIES** & **Peppol Directory**.
- **Public Procurement:** **EU TED API v3** (+ optional Finnish Hilma).
- **Disclaimer:** Informational registry aggregation only — not legal, tax, credit-rating, UBO, or statutory *tilaajavastuu* advice.

## License

MIT
`,
  "utf8"
);

writeFileSync(
  resolve(outDir, ".gitignore"),
  `node_modules/
dist/
apify-bundle/
.env
.env.*
!.env.example
*.log
`,
  "utf8"
);

console.log(`Prepared clean public repository at: ${outDir}`);
