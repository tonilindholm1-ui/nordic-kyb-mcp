const LANDING_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Heimo Studio — Deterministic Compliance &amp; Verification APIs for AI Agents</title>
  <meta name="description" content="Heimo Studio &amp; Nordic Verify: live Peppol SML/SMP lookup, Nordic KYB, EU VAT &amp; EUDR TRACES GeoJSON MCP servers with x402 Base USDC micropayments and Apify Store." />
  <style>
    :root { --bg: #0b101b; --card: #131b2e; --border: #24314d; --text: #eef2ff; --muted: #9aa7c7; --accent: #38bdf8; --ok: #34d399; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: radial-gradient(circle at top, #142038 0%, var(--bg) 60%); color: var(--text); line-height: 1.55; }
    .wrap { max-width: 1020px; margin: 0 auto; padding: 48px 20px 64px; }
    .badge { display: inline-block; padding: 4px 12px; border-radius: 999px; border: 1px solid var(--border); background: rgba(56,189,248,0.1); color: var(--accent); font-size: 13px; font-weight: 600; }
    h1 { font-size: clamp(28px, 4.5vw, 44px); line-height: 1.15; margin: 16px 0 12px; letter-spacing: -0.02em; }
    .lead { color: var(--muted); font-size: 18px; max-width: 720px; margin: 0 0 28px; }
    .strip { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 36px; }
    .btn { display: inline-block; padding: 10px 16px; border-radius: 10px; border: 1px solid var(--border); background: var(--card); color: var(--text); text-decoration: none; font-size: 14px; font-weight: 600; }
    .btn.primary { background: var(--accent); color: #06121f; border-color: var(--accent); }
    .btn:hover { opacity: 0.92; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 18px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 22px; display: flex; flex-direction: column; justify-content: space-between; }
    .card h2 { font-size: 19px; margin: 0 0 8px; }
    .card p { color: var(--muted); font-size: 14px; margin: 0 0 14px; }
    .meta { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: var(--ok); background: rgba(52,211,153,0.08); border: 1px solid rgba(52,211,153,0.22); padding: 8px 10px; border-radius: 8px; margin-bottom: 14px; word-break: break-all; }
    .links { display: flex; flex-wrap: wrap; gap: 10px; font-size: 13px; }
    .links a { color: var(--accent); text-decoration: none; font-weight: 600; }
    .links a:hover { text-decoration: underline; }
    footer { margin-top: 48px; padding-top: 20px; border-top: 1px solid var(--border); color: var(--muted); font-size: 14px; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; }
    footer a { color: var(--accent); text-decoration: none; }
  </style>
</head>
<body>
  <main class="wrap">
    <span class="badge">Heimo Studio &times; Nordic Verify &bull; x402 Base USDC &amp; MCP</span>
    <h1>Deterministic Compliance &amp; Verification APIs for AI Agents</h1>
    <p class="lead">
      Production-ready Model Context Protocol (MCP) and HTTP 402 (x402 v2) endpoints backed by live official registries.
      Zero charge ($0.00) on invalid inputs or upstream outages.
    </p>
    <div class="strip" style="margin-bottom: 18px;">
      <a href="https://x402-list.com/services/heimo-studio-global-peppol-pint-sml-smp-mcp?utm_source=badge&amp;utm_medium=referral&amp;utm_campaign=embed" target="_blank" rel="noopener noreferrer">
        <img src="https://x402-list.com/badge/heimo-studio-global-peppol-pint-sml-smp-mcp.svg" alt="Listed on x402-list" height="28" loading="lazy" />
      </a>
      <a href="https://x402-list.com/services/heimo-studio-global-peppol-pint-sml-smp-mcp?utm_source=badge&amp;utm_medium=referral&amp;utm_campaign=embed" target="_blank" rel="noopener noreferrer">
        <img src="https://x402-list.com/badge/heimo-studio-global-peppol-pint-sml-smp-mcp.svg?data=uptime" alt="x402-list Uptime" height="28" loading="lazy" />
      </a>
    </div>
    <div class="strip">
      <a class="btn primary" href="https://peppol.heimostudio.com/">Try Peppol Checker</a>
      <a class="btn" href="/llms.txt">llms.txt</a>
      <a class="btn" href="/.well-known/agent-card.json">agent-card.json</a>
      <a class="btn" href="https://github.com/tonilindholm1-ui/nordic-kyb-mcp">GitHub Source</a>
    </div>

    <section class="grid">
      <article class="card">
        <div>
          <h2>Global Peppol PINT &amp; SML/SMP</h2>
          <p>Live Peppol SML DNS NAPTR + SMP profile verification (EU &amp; APAC), PINT/BIS/XRechnung/CII XML validation, and 2026&ndash;2027 mandate routing.</p>
          <div class="meta">POST https://peppol.heimostudio.com/tools/lookup_peppol_participant &bull; $0.02 USDC</div>
        </div>
        <div class="links">
          <a href="https://peppol.heimostudio.com/">Free Checker</a>
          <a href="https://peppol.heimostudio.com/llms.txt">llms.txt</a>
          <a href="https://apify.com/nordic-verify/global-peppol-einvoice-mcp">Apify Store</a>
        </div>
      </article>

      <article class="card">
        <div>
          <h2>Nordic KYB, Financials &amp; Onboarding Audit</h2>
          <p>Official Finnish (PRH YTJ v3), Norwegian (Brreg), EU VIES, Peppol, EU TED public tenders, dynamic FI batch quoting via <code>/jobs/:jobId/pay</code>, and the composite $0.45 EU Supplier Onboarding Audit with IBAN MOD-97 &amp; signed receipt.</p>
          <div class="meta">POST https://kyb.heimostudio.com/tools/quote_fi_company_batch &rarr; POST /jobs/:jobId/pay &bull; $0.05&ndash;$0.45 USDC</div>
        </div>
        <div class="links">
          <a href="https://kyb.heimostudio.com/preview">Free FI Preview</a>
          <a href="https://kyb.heimostudio.com/llms.txt">llms.txt</a>
          <a href="https://apify.com/nordic-verify/nordic-kyb-mcp">Apify Store</a>
        </div>
      </article>

      <article class="card">
        <div>
          <h2>EU &amp; Nordic VAT + XML</h2>
          <p>Live EU VIES VAT validation, Nordic IBAN / Viitenumero / KID / Bankgiro checks, and Finvoice 3.0 / Peppol BIS 3.0 / XRechnung XML verification.</p>
          <div class="meta">POST https://vat.heimostudio.com/tools/validate_nordic_payment_ids &bull; $0.02&ndash;$0.06 USDC</div>
        </div>
        <div class="links">
          <a href="https://vat.heimostudio.com/">Overview &amp; Docs</a>
          <a href="https://vat.heimostudio.com/llms.txt">llms.txt</a>
          <a href="https://vat.heimostudio.com/openapi.json">OpenAPI</a>
          <a href="https://apify.com/nordic-verify/nordic-vat-einvoice-mcp">Apify Store</a>
        </div>
      </article>

      <article class="card">
        <div>
          <h2>EUDR Pre-Flight &amp; TRACES GeoJSON</h2>
          <p>EU Deforestation Regulation (2023/1115 &amp; (EU) 2026/2102) CN/HS scope check, country risk tier, and WGS84 GeoJSON validation for EU TRACES.</p>
          <div class="meta">POST https://eudr.heimostudio.com/tools/check_eudr_cn_scope &bull; $0.02&ndash;$0.06 USDC</div>
        </div>
        <div class="links">
          <a href="https://eudr.heimostudio.com/">Free Checker</a>
          <a href="https://eudr.heimostudio.com/llms.txt">llms.txt</a>
          <a href="https://apify.com/nordic-verify/eudr-compliance-mcp">Apify Store</a>
        </div>
      </article>

      <article class="card">
        <div>
          <h2>Crypto Risk &amp; Liquidation Shield</h2>
          <p>Live multi-exchange perpetual funding, open interest, <code>get_funding_arbitrage_scanner</code>, liquidation distance, 1% risk-cap &amp; -3% drawdown kill-switch across Hyperliquid, OKX, and Deribit.</p>
          <div class="meta">POST https://risk.heimostudio.com/tools/get_funding_arbitrage_scanner &bull; $0.01&ndash;$0.05 USDC</div>
        </div>
        <div class="links">
          <a href="https://risk.heimostudio.com/">Overview &amp; Docs</a>
          <a href="https://risk.heimostudio.com/llms.txt">llms.txt</a>
          <a href="https://risk.heimostudio.com/reliability/index">Reliability Index</a>
        </div>
      </article>
    </section>

    <footer>
      <div>&copy; 2026 Heimo Studio / Nordic Verify</div>
      <div>Support &amp; Enterprise: <a href="mailto:support@heimostudio.com">support@heimostudio.com</a></div>
    </footer>
  </main>
</body>
</html>`;

const LLMS_TXT = `# Heimo Studio — Nordic Verify MCP & x402 Suite

> Deterministic compliance, KYB, VAT, EUDR, and Peppol e-invoicing APIs for AI agents.
> Settled via Coinbase CDP x402 v2 (Base Mainnet USDC) and Apify Store (Pay-Per-Event).
> Website: https://heimostudio.com | Support: support@heimostudio.com

## Live Endpoints
- Global Peppol PINT & SML/SMP MCP: https://peppol.heimostudio.com/mcp (llms.txt: https://peppol.heimostudio.com/llms.txt)
- Nordic KYB, Financials & Tenders MCP: https://kyb.heimostudio.com/mcp (llms.txt: https://kyb.heimostudio.com/llms.txt)
- EU & Nordic VAT + XML MCP: https://vat.heimostudio.com/mcp (llms.txt: https://vat.heimostudio.com/llms.txt)
- EUDR Pre-Flight & TRACES GeoJSON MCP: https://eudr.heimostudio.com/mcp (llms.txt: https://eudr.heimostudio.com/llms.txt)
- Crypto Risk & Liquidation Shield MCP: https://risk.heimostudio.com/mcp (llms.txt: https://risk.heimostudio.com/llms.txt)
`;

const AGENT_CARD = {
  name: "Heimo Studio / Nordic Verify",
  description: "Deterministic B2B compliance, KYB (/jobs/:jobId/pay), Peppol SML/SMP, EU VAT, EUDR, and Crypto Risk (get_funding_arbitrage_scanner) MCP & x402 APIs.",
  url: "https://heimostudio.com",
  iconUrl: "https://heimostudio.com/icon.svg",
  version: "0.5.0",
  provider: { organization: "Heimo Studio", url: "https://heimostudio.com", email: "support@heimostudio.com" },
  featuredEndpoints: [
    "https://kyb.heimostudio.com/jobs/:jobId/pay",
    "https://risk.heimostudio.com/tools/get_funding_arbitrage_scanner"
  ],
  interfaces: {
    peppol: "https://peppol.heimostudio.com/.well-known/agent-card.json",
    kyb: "https://kyb.heimostudio.com/.well-known/agent-card.json",
    vat: "https://vat.heimostudio.com/.well-known/agent-card.json",
    eudr: "https://eudr.heimostudio.com/.well-known/agent-card.json",
    risk: "https://risk.heimostudio.com/.well-known/agent-card.json"
  }
};

function buildSvgIcon(glyph, accent = "#38bdf8") {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="Heimo Studio ${glyph}">
  <rect width="64" height="64" rx="14" fill="#0b101b" />
  <rect x="3" y="3" width="58" height="58" rx="11" fill="none" stroke="${accent}" stroke-width="2.5" />
  <text x="32" y="38" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="16" font-weight="700" fill="#eef2ff">${glyph}</text>
</svg>`;
}

const SVG_ICONS = {
  "/icon.svg": buildSvgIcon("HS", "#38bdf8"),
  "/icons/kyb.svg": buildSvgIcon("KYB", "#34d399"),
  "/icons/peppol.svg": buildSvgIcon("PEP", "#38bdf8"),
  "/icons/vat.svg": buildSvgIcon("VAT", "#60a5fa"),
  "/icons/eudr.svg": buildSvgIcon("EUDR", "#4ade80"),
  "/icons/risk.svg": buildSvgIcon("RISK", "#f59e0b")
};

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const svg = SVG_ICONS[url.pathname];
    if (svg) {
      return new Response(svg, {
        status: 200,
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=86400",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }
    if (url.pathname === "/health") {
      return Response.json({ status: "ok", service: "heimostudio-web" });
    }
    if (url.pathname === "/llms.txt") {
      return new Response(LLMS_TXT, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" } });
    }
    if (url.pathname === "/.well-known/agent-card.json") {
      return Response.json(AGENT_CARD, { headers: { "Cache-Control": "public, max-age=300" } });
    }
    if (url.pathname === "/robots.txt") {
      return new Response("User-agent: *\nAllow: /\nSitemap: https://heimostudio.com/sitemap.xml\n", {
        headers: { "Content-Type": "text/plain; charset=utf-8" }
      });
    }
    if (url.pathname === "/sitemap.xml") {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>https://heimostudio.com/</loc></url>\n  <url><loc>https://heimostudio.com/llms.txt</loc></url>\n</urlset>\n`;
      return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(LANDING_HTML, {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" }
      });
    }
    return new Response("Not Found", { status: 404 });
  }
};
