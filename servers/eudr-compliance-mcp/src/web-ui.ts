export const EUDR_FREE_TOOL_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Heimo Studio — Free EUDR GeoJSON &amp; Country Risk Pre-Flight Checker (EU 2023/1115)</title>
  <meta name="description" content="Validate GeoJSON plots against EU TRACES WGS84 rules (4-hectare rule, 6-decimal precision, self-intersection), (EU) 2025/2650 &amp; (EU) 2026/2102 CN scope, and (EU) 2025/1093 country risk." />
  <link rel="canonical" href="https://eudr.heimostudio.com/" />
  <meta property="og:type" content="website" />
  <meta property="og:title" content="Heimo Studio — Free EUDR GeoJSON &amp; Country Risk Pre-Flight Checker (EU 2023/1115)" />
  <meta property="og:description" content="Technical pre-flight check for EU TRACES WGS84 GeoJSON plots, Annex I CN scope (incl. (EU) 2026/2102), and (EU) 2025/1093 country risk." />
  <meta property="og:url" content="https://eudr.heimostudio.com/" />
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebApplication","name":"Heimo Studio EUDR TRACES GeoJSON & Risk Pre-Flight Checker","url":"https://eudr.heimostudio.com/","applicationCategory":"BusinessApplication","operatingSystem":"Web","offers":{"@type":"Offer","price":"0","priceCurrency":"USD"},"description":"Free technical pre-flight GeoJSON and Annex I CN scope checker for EUDR (not official EU TRACES DDS submission)."}</script>
  <style>
    :root { color-scheme: dark; --bg: #07130f; --card: #0f1f19; --border: #1e3a2f; --text: #f8fafc; --muted: #94a3b8; --accent: #34d399; --warn: #fbbf24; --err: #f87171; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
    main { max-width: 780px; margin: 2rem auto; padding: 0 1rem; }
    h1 { font-size: 1.65rem; margin-block-end: 0.5rem; }
    p.lead { color: var(--muted); margin-block-end: 1.5rem; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 1.25rem; margin-block-end: 1.5rem; }
    .field { display: flex; flex-direction: column; gap: 0.35rem; margin-block-end: 1.15rem; }
    label { font-weight: 600; font-size: 0.95rem; }
    .hint { color: var(--muted); font-size: 0.85rem; }
    input, textarea, button { font: inherit; font-size: max(1rem, 1em); min-height: 48px; padding: 0.65rem 0.85rem; border-radius: 8px; border: 1px solid #475569; background: #07100c; color: var(--text); box-sizing: border-box; }
    textarea { min-height: 150px; font-family: ui-monospace, monospace; font-size: 0.88rem; }
    input:user-invalid, textarea:user-invalid { border-color: var(--err); }
    input:focus-visible, textarea:focus-visible, button:focus-visible, a:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
    button[type="submit"] { background: #059669; border-color: var(--accent); font-weight: 700; cursor: pointer; width: 100%; }
    button[type="submit"]:disabled { opacity: 0.65; cursor: wait; }
    .status-pill { display: inline-block; padding: 0.2rem 0.6rem; border-radius: 999px; font-weight: 700; font-size: 0.85rem; margin-block-end: 0.5rem; }
    .GEOMETRY_VALID { background: #064e3b; color: var(--accent); }
    .NEEDS_DATA { background: #451a03; color: var(--warn); }
    .INVALID { background: #450a0a; color: var(--err); }
    .OUT_OF_SCOPE { background: #1e293b; color: #cbd5e1; }
    pre { overflow-x: auto; background: #020806; padding: 0.9rem; border-radius: 8px; border: 1px solid var(--border); font-size: 0.85rem; }
    .cta-grid { display: grid; gap: 0.75rem; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); margin-top: 1rem; }
    a.btn { display: inline-flex; align-items: center; justify-content: center; min-height: 48px; padding: 0.6rem 1rem; border-radius: 8px; border: 1px solid var(--accent); color: var(--text); text-decoration: none; font-weight: 600; background: #07100c; }
    .sr-err { color: var(--err); font-size: 0.9rem; margin-top: 0.25rem; }
    .hs-nav { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding: 14px 20px; border-bottom: 1px solid var(--border); background: rgba(7,19,15,0.92); }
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
    <h1>EUDR TRACES GeoJSON &amp; Risk Pre-Flight Checker</h1>
    <p class="lead">Free technical pre-flight check for EU Regulation 2023/1115 (amended by 2025/2650 &amp; 2026/2102) &amp; Country Benchmarking 2025/1093. Max 3 features in free browser preview.</p>

    <section class="card" aria-labelledby="eudr-form-heading">
      <h2 id="eudr-form-heading" style="margin-top:0;font-size:1.15rem;">Free Single-File Technical Check (15 checks/hour)</h2>
      <form id="eudr-form" action="/api/free-check" method="POST" novalidate>
        <div class="field">
          <label for="cnCode">HS / CN Tariff Code <span aria-hidden="true">*</span></label>
          <input id="cnCode" name="cnCode" type="text" required pattern="^\\d{4,10}$" value="151110" aria-describedby="cn-help cn-err" autocorrect="off" autocapitalize="none" spellcheck="false" />
          <span id="cn-help" class="hint">4–10 digits (e.g. 151110 palm oil, 0901 coffee, 1801 cocoa, 4407 wood). Chapter 49 excluded per (EU) 2025/2650.</span>
          <span id="cn-err" class="sr-err" aria-live="polite"></span>
        </div>

        <div class="field">
          <label for="countryCode">Production Country (ISO-2) <span aria-hidden="true">*</span></label>
          <input id="countryCode" name="countryCode" type="text" required pattern="^[A-Za-z]{2}$" value="MY" maxlength="2" aria-describedby="cc-help cc-err" autocorrect="off" autocapitalize="characters" spellcheck="false" />
          <span id="cc-help" class="hint">2-letter ISO code (e.g. MY, BR, ID, GH, FI, BY).</span>
          <span id="cc-err" class="sr-err" aria-live="polite"></span>
        </div>

        <div class="field">
          <label for="geojsonInput">GeoJSON Plot Geometry <span aria-hidden="true">*</span></label>
          <textarea id="geojsonInput" name="geojson" required aria-describedby="geo-help geo-err">{"type":"Feature","geometry":{"type":"Polygon","coordinates":[[[101.686855,3.139003],[101.690855,3.139003],[101.690855,3.142003],[101.686855,3.142003],[101.686855,3.139003]]]}}</textarea>
          <span id="geo-help" class="hint">WGS84 [lon, lat], &gt;= 6 decimals. Point geometry requires properties.Area (&lt;= 4 ha) unless commodity is cattle.</span>
          <span id="geo-err" class="sr-err" aria-live="polite"></span>
        </div>

        <button id="submit-btn" type="submit">Validate GeoJSON &amp; EUDR Scope</button>
      </form>
    </section>

    <section id="result-box" class="card" aria-live="polite" hidden>
      <div id="status-badge" class="status-pill"></div>
      <p id="result-summary" style="margin:0.25rem 0 0.75rem 0;"></p>
      <pre id="result-json"></pre>
    </section>

    <section class="card">
      <h2 style="margin-top:0;font-size:1.15rem;">Validate Up to 500 Plots Automatically ($0.04 / file)</h2>
      <p class="hint">Integrate batch EUDR pre-flight checks into n8n, Make, or AI agents. Technical pre-flight validation only — not official EU TRACES DDS submission or legal advice.</p>
      <div class="cta-grid">
        <a class="btn" href="https://apify.com/nordic-verify/eudr-compliance-mcp" rel="noopener">Apify Store ($0.04–$0.06)</a>
        <a class="btn" href="https://github.com/tonilindholm1-ui/nordic-kyb-mcp/blob/main/templates/n8n/eudr-preflight-check.json" rel="noopener">Import n8n Workflow</a>
        <a class="btn" href="/.well-known/mcp/server-card.json">MCP + x402 Base Card</a>
      </div>
    </section>
    <footer class="hs-foot">
      <span>&copy; 2026 Heimo Studio (Nordic Verify)</span>
      <span>Support: <a href="mailto:support@heimostudio.com">support@heimostudio.com</a></span>
    </footer>
  </main>

  <script>
    const form = document.getElementById("eudr-form");
    const cn = document.getElementById("cnCode");
    const cc = document.getElementById("countryCode");
    const geoEl = document.getElementById("geojsonInput");
    const btn = document.getElementById("submit-btn");
    const box = document.getElementById("result-box");
    const badge = document.getElementById("status-badge");
    const summary = document.getElementById("result-summary");
    const pre = document.getElementById("result-json");

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      let parsedGeo;
      try {
        parsedGeo = JSON.parse(geoEl.value);
      } catch {
        geoEl.setAttribute("aria-invalid", "true");
        document.getElementById("geo-err").textContent = "Invalid JSON syntax in GeoJSON field.";
        geoEl.focus();
        return;
      }
      document.getElementById("geo-err").textContent = "";
      geoEl.removeAttribute("aria-invalid");
      btn.disabled = true;
      btn.textContent = "Validating...";
      try {
        const res = await fetch("/api/free-check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            cnCode: cn.value.trim(),
            countryCode: cc.value.trim().toUpperCase(),
            geojson: parsedGeo
          })
        });
        const data = await res.json();
        box.hidden = false;
        const st = data.technicalStatus || (res.ok ? "GEOMETRY_VALID" : "INVALID");
        badge.className = "status-pill " + st;
        badge.textContent = "Technical Status: " + st;
        summary.textContent = res.ok
          ? "CN In Scope: " + data.cnScope?.inScope + " | Country Risk: " + data.countryRisk?.riskTier + " | Area: " + (data.geojsonValidation?.totalAreaHectares ?? 0) + " ha"
          : (data.error || "Validation failed");
        pre.textContent = JSON.stringify(data, null, 2);
      } catch (err) {
        box.hidden = false;
        badge.className = "status-pill INVALID";
        badge.textContent = "INVALID";
        summary.textContent = "Network error while querying checker.";
        pre.textContent = String(err);
      } finally {
        btn.disabled = false;
        btn.textContent = "Validate GeoJSON & EUDR Scope";
      }
    });
  </script>
</body>
</html>`;
