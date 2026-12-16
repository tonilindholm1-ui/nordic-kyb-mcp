export const PEPPOL_FREE_TOOL_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Heimo Studio — Free Peppol Recipient &amp; Profile Pre-Flight Checker (EU + APAC)</title>
  <meta name="description" content="Verify live Peppol SML DNS NAPTR &amp; SMP ServiceGroup registration and invoice profile support (BIS Billing 3.0, MY PINT, SG PINT, A-NZ PINT) before sending e-invoices." />
  <link rel="canonical" href="https://peppol.heimostudio.com/" />
  <meta property="og:type" content="website" />
  <meta property="og:title" content="Heimo Studio — Free Peppol Recipient &amp; Profile Pre-Flight Checker (EU + APAC)" />
  <meta property="og:description" content="Live Peppol SML DNS NAPTR & SMP ServiceGroup lookup for BIS Billing 3.0 and APAC PINT profiles." />
  <meta property="og:url" content="https://peppol.heimostudio.com/" />
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebApplication","name":"Heimo Studio Peppol Recipient & Profile Pre-Flight Checker","url":"https://peppol.heimostudio.com/","applicationCategory":"BusinessApplication","operatingSystem":"Web","offers":{"@type":"Offer","price":"0","priceCurrency":"USD"},"description":"Free live Peppol SML/SMP recipient and invoice profile checker (EU + APAC PINT)."}</script>
  <style>
    :root { color-scheme: dark; --bg: #0b1120; --card: #111827; --border: #334155; --text: #f8fafc; --muted: #94a3b8; --accent: #38bdf8; --ok: #34d399; --warn: #fbbf24; --err: #f87171; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
    main { max-width: 760px; margin: 2rem auto; padding: 0 1rem; }
    h1 { font-size: 1.65rem; margin-block-end: 0.5rem; }
    p.lead { color: var(--muted); margin-block-end: 1.5rem; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 1.25rem; margin-block-end: 1.5rem; }
    .field { display: flex; flex-direction: column; gap: 0.35rem; margin-block-end: 1.15rem; }
    label { font-weight: 600; font-size: 0.95rem; }
    .hint { color: var(--muted); font-size: 0.85rem; }
    input, select, button { font: inherit; font-size: max(1rem, 1em); min-height: 48px; padding: 0.65rem 0.85rem; border-radius: 8px; border: 1px solid #64748b; background: #0f172a; color: var(--text); box-sizing: border-box; }
    input:user-invalid { border-color: var(--err); }
    input:focus-visible, select:focus-visible, button:focus-visible, a:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
    button[type="submit"] { background: #0284c7; border-color: #38bdf8; font-weight: 700; cursor: pointer; width: 100%; }
    button[type="submit"]:disabled { opacity: 0.65; cursor: wait; }
    .status-pill { display: inline-block; padding: 0.2rem 0.6rem; border-radius: 999px; font-weight: 700; font-size: 0.85rem; margin-block-end: 0.5rem; }
    .PROCEED { background: #064e3b; color: var(--ok); }
    .RETRY_LATER { background: #451a03; color: var(--warn); }
    .MANUAL_REVIEW_QUEUE { background: #450a0a; color: var(--err); }
    pre { overflow-x: auto; background: #020617; padding: 0.9rem; border-radius: 8px; border: 1px solid var(--border); font-size: 0.85rem; }
    .cta-grid { display: grid; gap: 0.75rem; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); margin-top: 1rem; }
    a.btn { display: inline-flex; align-items: center; justify-content: center; min-height: 48px; padding: 0.6rem 1rem; border-radius: 8px; border: 1px solid var(--accent); color: var(--text); text-decoration: none; font-weight: 600; background: #0f172a; }
    .sr-err { color: var(--err); font-size: 0.9rem; margin-top: 0.25rem; }
    .hs-nav { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding: 14px 20px; border-bottom: 1px solid var(--border); background: rgba(11,17,32,0.92); }
    .hs-nav a { color: var(--muted); text-decoration: none; font-size: 13px; font-weight: 600; }
    .hs-nav a.brand { color: var(--text); font-size: 15px; font-weight: 700; }
    .hs-nav .hs-links { display: flex; flex-wrap: wrap; gap: 14px; }
    .hs-nav a:hover { color: var(--accent); }
    .hs-foot { margin-top: 2rem; padding-top: 1rem; border-top: 1px solid var(--border); color: var(--muted); font-size: 13px; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
    .hs-foot a { color: var(--accent); text-decoration: none; }
  </style>
</head>
<body>
  <header class="hs-nav">
    <a class="brand" href="https://heimostudio.com/">Heimo Studio</a>
    <nav class="hs-links">
      <a href="https://peppol.heimostudio.com/">Peppol</a>
      <a href="https://kyb.heimostudio.com/preview">KYB</a>
      <a href="https://vat.heimostudio.com/">VAT &amp; XML</a>
      <a href="https://eudr.heimostudio.com/">EUDR</a>
    </nav>
  </header>
  <main>
    <h1>Peppol Recipient &amp; Profile Pre-Flight Checker</h1>
    <p class="lead">Check live Peppol SML DNS NAPTR &amp; SMP ServiceGroup records before sending an e-invoice (EU-27, Norway, Malaysia MY PINT, Singapore InvoiceNow, Australia/NZ, Japan).</p>

    <section class="card" aria-labelledby="form-heading">
      <h2 id="form-heading" style="margin-top:0;font-size:1.15rem;">Free Single-Recipient Lookup (15 checks/hour)</h2>
      <form id="peppol-form" action="/api/free-check" method="POST" novalidate>
        <div class="field">
          <label for="participantId">Peppol Participant ID (&lt;ICD&gt;:&lt;ID&gt;) <span aria-hidden="true">*</span></label>
          <input id="participantId" name="participantId" type="text" required pattern="^\\d{4}:[a-zA-Z0-9._-]+$" value="0151:51824753556" aria-describedby="pid-help pid-err" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="next" />
          <span id="pid-help" class="hint">Examples: 0151:51824753556 (AU ABN), 0192:923609016 (NO), 0230:... (MY), 0037:... (FI)</span>
          <span id="pid-err" class="sr-err" aria-live="polite"></span>
        </div>

        <div class="field">
          <label for="requiredProfile">Required Invoice Profile</label>
          <select id="requiredProfile" name="requiredProfile">
            <option value="BIS_BILLING_3_0">Peppol BIS Billing 3.0 (EU / NO)</option>
            <option value="PINT_ANZ" selected>Peppol PINT A-NZ (Australia / NZ)</option>
            <option value="PINT_MY">Peppol PINT MY (Malaysia MyInvois)</option>
            <option value="PINT_SG">Peppol PINT SG (Singapore InvoiceNow)</option>
            <option value="PINT_JP">Peppol PINT JP (Japan)</option>
            <option value="">Any supported Peppol profile</option>
          </select>
        </div>

        <button id="submit-btn" type="submit">Check Live Peppol SMP</button>
      </form>
    </section>

    <section id="result-box" class="card" aria-live="polite" hidden>
      <div id="next-step-badge" class="status-pill"></div>
      <p id="result-summary" style="margin:0.25rem 0 0.75rem 0;"></p>
      <pre id="result-json"></pre>
    </section>

    <section class="card">
      <h2 style="margin-top:0;font-size:1.15rem;">Automate Before Every Invoice ($0.02 / verified check)</h2>
      <p class="hint">Route ambiguous or SMP-outage cases to retry/manual review automatically — billed <strong>$0.00</strong> on SML/SMP outages or invalid IDs.</p>
      <div class="cta-grid">
        <a class="btn" href="https://apify.com/nordic-verify/global-peppol-einvoice-mcp" rel="noopener">Apify Store ($0.02 / check)</a>
        <a class="btn" href="https://github.com/tonilindholm1-ui/nordic-kyb-mcp/blob/main/templates/n8n/global-peppol-einvoice-verify.json" rel="noopener">Import n8n Workflow</a>
        <a class="btn" href="/.well-known/mcp/server-card.json">MCP + x402 Base Card</a>
      </div>
    </section>
    <footer class="hs-foot">
      <span>&copy; 2026 Heimo Studio (Nordic Verify)</span>
      <span>Support: <a href="mailto:support@heimostudio.com">support@heimostudio.com</a></span>
    </footer>
  </main>

  <script>
    const form = document.getElementById("peppol-form");
    const pid = document.getElementById("participantId");
    const pidErr = document.getElementById("pid-err");
    const btn = document.getElementById("submit-btn");
    const box = document.getElementById("result-box");
    const badge = document.getElementById("next-step-badge");
    const summary = document.getElementById("result-summary");
    const pre = document.getElementById("result-json");

    pid.addEventListener("input", () => {
      pid.setCustomValidity("");
      pid.removeAttribute("aria-invalid");
      pidErr.textContent = "";
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const val = pid.value.trim();
      if (!/^\\d{4}:[a-zA-Z0-9._-]+$/.test(val)) {
        pid.setCustomValidity("Use <4-digit-ICD>:<identifier>, e.g. 0151:51824753556");
        pid.setAttribute("aria-invalid", "true");
        pidErr.textContent = "Invalid format. Expected <4-digit-ICD>:<identifier> (e.g. 0151:51824753556).";
        pid.focus();
        return;
      }
      btn.disabled = true;
      btn.textContent = "Querying live SML DNS & SMP...";
      try {
        const res = await fetch("/api/free-check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            participantId: val,
            requiredProfile: document.getElementById("requiredProfile").value || undefined
          })
        });
        const data = await res.json();
        box.hidden = false;
        const step = data.recommendedNextStep || (res.ok ? "PROCEED" : "MANUAL_REVIEW_QUEUE");
        badge.className = "status-pill " + step;
        badge.textContent = "Next Step: " + step;
        summary.textContent = res.ok
          ? "Status: " + data.lookupStatus + " | Registered: " + data.registered + " | Profiles: " + (data.profiles || []).join(", ")
          : (data.error || "Check failed");
        pre.textContent = JSON.stringify(data, null, 2);
      } catch (err) {
        box.hidden = false;
        badge.className = "status-pill RETRY_LATER";
        badge.textContent = "RETRY_LATER";
        summary.textContent = "Network error while querying checker.";
        pre.textContent = String(err);
      } finally {
        btn.disabled = false;
        btn.textContent = "Check Live Peppol SMP";
      }
    });
  </script>
</body>
</html>`;
