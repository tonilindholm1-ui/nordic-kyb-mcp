export const KYB_FREE_TOOL_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Heimo Studio — Nordic KYB &amp; Finnish Y-tunnus Preview (PRH YTJ)</title>
  <meta name="description" content="Resolve up to 5 Finnish companies (name, city -> official PRH Y-tunnus) free in browser with zero false matches and chain/franchise safety." />
  <link rel="canonical" href="https://kyb.heimostudio.com/preview" />
  <meta property="og:type" content="website" />
  <meta property="og:title" content="Heimo Studio — Nordic KYB &amp; Finnish Y-tunnus Preview (PRH YTJ)" />
  <meta property="og:description" content="Resolve up to 5 Finnish companies (name, city -> official PRH Y-tunnus) free in browser with zero false matches and chain/franchise safety." />
  <meta property="og:url" content="https://kyb.heimostudio.com/preview" />
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebApplication","name":"Heimo Studio Nordic KYB Finnish Y-tunnus Batch Preview","url":"https://kyb.heimostudio.com/preview","applicationCategory":"BusinessApplication","operatingSystem":"Web","offers":{"@type":"Offer","price":"0","priceCurrency":"USD"},"description":"Free 5-row Finnish PRH YTJ company resolver preview with chain/franchise protection."}</script>
  <style>
    :root { color-scheme: dark; --bg: #07111a; --card: #0e1c2a; --border: #1e3a52; --text: #f8fafc; --muted: #94a3b8; --accent: #38bdf8; --ok: #34d399; --warn: #fbbf24; --err: #f87171; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
    main { max-width: 820px; margin: 2rem auto; padding: 0 1rem; }
    h1 { font-size: 1.65rem; margin-block-end: 0.4rem; }
    p.lead { color: var(--muted); margin-block-end: 1.4rem; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 1.25rem; margin-block-end: 1.4rem; }
    .field { display: flex; flex-direction: column; gap: 0.35rem; margin-block-end: 1rem; }
    label { font-weight: 600; font-size: 0.95rem; }
    .hint { color: var(--muted); font-size: 0.85rem; }
    textarea, button { font: inherit; font-size: max(1rem, 1em); padding: 0.65rem 0.85rem; border-radius: 8px; border: 1px solid #475569; background: #071018; color: var(--text); box-sizing: border-box; }
    textarea { min-height: 130px; font-family: ui-monospace, monospace; font-size: 0.9rem; }
    button[type="submit"] { background: #0284c7; border-color: var(--accent); font-weight: 700; cursor: pointer; width: 100%; min-height: 48px; }
    button[type="submit"]:disabled { opacity: 0.65; cursor: wait; }
    table { width: 100%; border-collapse: collapse; margin-top: 0.75rem; font-size: 0.9rem; }
    th, td { text-align: left; padding: 0.55rem; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; }
    .pill { display: inline-block; padding: 0.15rem 0.55rem; border-radius: 999px; font-size: 0.8rem; font-weight: 700; }
    .resolved { background: #064e3b; color: var(--ok); }
    .needs_review { background: #451a03; color: var(--warn); }
    .not_found, .source_error { background: #450a0a; color: var(--err); }
    .cta-grid { display: grid; gap: 0.75rem; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); margin-top: 1rem; }
    a.btn { display: inline-flex; align-items: center; justify-content: center; min-height: 48px; padding: 0.6rem 1rem; border-radius: 8px; border: 1px solid var(--accent); color: var(--text); text-decoration: none; font-weight: 600; background: #071018; text-align: center; }
    .sr-err { color: var(--err); font-size: 0.9rem; margin-top: 0.35rem; }
    .hs-nav { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding: 14px 20px; border-bottom: 1px solid var(--border); background: rgba(7,17,26,0.92); }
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
    <h1>Heimo Studio — Nordic KYB &amp; Finnish Y-tunnus Preview</h1>
    <p class="lead">Free 5-row PRH YTJ resolver preview (15 checks/hour). Zero false matches, automatic chain/franchise safety (<code>K-Market</code> etc. &rarr; <code>needs_review</code>), and per-entity deduplication.</p>

    <section class="card" aria-labelledby="kyb-form-heading">
      <h2 id="kyb-form-heading" style="margin-top:0;font-size:1.15rem;">Resolve up to 5 Finnish companies (Name, City)</h2>
      <form id="kyb-form" action="/api/free-preview" method="POST" novalidate>
        <div class="field">
          <label for="companyLines">Companies (one per line: <code>Company Name, City</code>)</label>
          <textarea id="companyLines" name="lines" required>Reaktor Group Oy, Helsinki
Konecranes Oyj, Hyvinkää
K-Market Kallio, Helsinki</textarea>
          <span class="hint">Max 5 lines in free preview. Chains/shared domains without an unambiguous legal entity are flagged <code>needs_review</code> instead of guessing.</span>
          <span id="form-err" class="sr-err" aria-live="polite"></span>
        </div>
        <button id="submit-btn" type="submit">Run Free 5-Row PRH Preview ($0.00)</button>
      </form>
    </section>

    <section id="result-box" class="card" aria-live="polite" hidden>
      <h2 style="margin-top:0;font-size:1.1rem;">Preview Results</h2>
      <p id="result-summary" class="hint"></p>
      <div style="overflow-x:auto;">
        <table>
          <thead>
            <tr><th>Row</th><th>Official Name</th><th>Y-tunnus</th><th>Status</th><th>Note</th></tr>
          </thead>
          <tbody id="result-tbody"></tbody>
        </table>
      </div>
    </section>

    <section class="card">
      <h2 style="margin-top:0;font-size:1.15rem;">Resolve up to 500 Rows Automatically ($0.05 / resolved company)</h2>
      <p class="hint">Turn Google Maps datasets or CRM leads into verified PRH Y-tunnus records. Free exceptions ($0.00) for chains, ambiguous rows, not found, and duplicates.</p>
      <div class="cta-grid">
        <a class="btn" href="https://apify.com/nordic-verify/nordic-kyb-mcp" rel="noopener">Run 500 Rows on Apify ($0.05)</a>
        <a class="btn" href="https://github.com/tonilindholm1-ui/nordic-kyb-mcp/blob/main/templates/n8n/fi-company-resolver-exceptions.json" rel="noopener">Download Free n8n Workflow</a>
        <a class="btn" href="/.well-known/x402">Connect AI Agent (x402 Base USDC)</a>
      </div>
    </section>
    <footer class="hs-foot">
      <span>&copy; 2026 Heimo Studio (Nordic Verify)</span>
      <span>Support: <a href="mailto:support@heimostudio.com">support@heimostudio.com</a></span>
    </footer>
  </main>

  <script>
    const form = document.getElementById('kyb-form');
    const errEl = document.getElementById('form-err');
    const btn = document.getElementById('submit-btn');
    const box = document.getElementById('result-box');
    const tbody = document.getElementById('result-tbody');
    const summaryEl = document.getElementById('result-summary');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.textContent = '';
      const raw = document.getElementById('companyLines').value || '';
      const lines = raw.split(/\\r?\\n/).map(l => l.trim()).filter(Boolean).slice(0, 5);
      if (lines.length === 0) {
        errEl.textContent = 'Enter at least one company line.';
        return;
      }
      const rows = lines.map((line, idx) => {
        const parts = line.split(',');
        return {
          rowId: 'row-' + (idx + 1),
          name: (parts[0] || '').trim(),
          city: (parts[1] || '').trim() || undefined
        };
      });
      btn.disabled = true;
      btn.textContent = 'Resolving against PRH YTJ...';
      try {
        const res = await fetch('/api/free-preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rows })
        });
        const data = await res.json();
        if (!res.ok) {
          errEl.textContent = data.error || 'Preview failed';
          return;
        }
        tbody.innerHTML = '';
        for (const r of (data.rows || [])) {
          const tr = document.createElement('tr');
          tr.innerHTML =
            '<td>' + (r.rowId || '') + '</td>' +
            '<td>' + (r.officialName || '&mdash;') + '</td>' +
            '<td><code>' + (r.businessId || '&mdash;') + '</code></td>' +
            '<td><span class="pill ' + (r.resolutionStatus || '') + '">' + (r.resolutionStatus || '') + '</span></td>' +
            '<td>' + (r.reason || '') + '</td>';
          tbody.appendChild(tr);
        }
        const s = data.summary || {};
        summaryEl.textContent = 'Processed ' + (s.processedRows ?? 0) + ' rows | Resolved: ' + (s.resolvedCount ?? 0) + ' | Needs review: ' + (s.needsReviewCount ?? 0) + ' | Charged: $0.00 (previewOnly)';
        box.hidden = false;
      } catch (err) {
        errEl.textContent = err && err.message ? err.message : 'Network error';
      } finally {
        btn.disabled = false;
        btn.textContent = 'Run Free 5-Row PRH Preview ($0.00)';
      }
    });
  </script>
</body>
</html>`;
