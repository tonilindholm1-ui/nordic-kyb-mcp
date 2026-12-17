# Heimo Studio / Nordic Verify — Kokonaistilanne ja Auditointiopas (v0.5.0)

[![MCP Registry](https://img.shields.io/badge/MCP%20Registry-v0.5.0-blue)](https://registry.modelcontextprotocol.io/)
[![Glama MCP](https://glama.ai/mcp/servers/tonilindholm1-ui/nordic-kyb-mcp/badges/score.svg)](https://glama.ai/mcp/servers/tonilindholm1-ui/nordic-kyb-mcp)
[![x402-list](https://x402-list.com/badge/heimo-studio-global-peppol-pint-sml-smp-mcp.svg)](https://x402-list.com/)
[![x402-list Uptime](https://x402-list.com/badge/heimo-studio-global-peppol-pint-sml-smp-mcp.svg?data=uptime)](https://x402-list.com/)

> **Tarkoitus:** Riippumattoman kolmannen osapuolen auditointiin tarkoitettu tekninen ja kaupallinen kokonaiskuvaus: mitä on rakennettu, missä kaikki koodi sijaitsee, mitkä rajapinnat ovat livenä, mitkä testit on ajettu ja mitä seuraavaksi kannattaa optimoida.  
> **Osa-alue:** Jarvis HQ → Porras 2 (`domains/ai-business/agent-marketplace`)  
> **Sateenvarjobrändi & kotisivu:** [https://heimostudio.com](https://heimostudio.com) (`support@heimostudio.com`)  
> **Julkinen GitHub-peili:** [https://github.com/tonilindholm1-ui/nordic-kyb-mcp](https://github.com/tonilindholm1-ui/nordic-kyb-mcp) (`main`, commit `fb5cde1`)  
> **Paikallinen työtila / haara:** `C:\jarvis-hq` → `ai_agent_marketplace` (`13054ad`)  

---

## 1. Projektin ydin ja arkkitehtuuri

**Heimo Studio / Nordic Verify** tuottaa deterministisiä, viranomaislähteisiin pohjautuvia **Model Context Protocol (MCP)**- ja **HTTP 402 (`x402 v2`)** -tarkistuspalveluja tekoälyagenteille ja automaatioille kahdella jakelutiellä:

1. **x402-mikromaksut (Base Mainnet USDC, `eip155:8453`) Cloudflare Workersissa:**
   - **Välittäjä (Facilitator):** **Coinbase Developer Platform (CDP) x402 Facilitator** (`https://api.cdp.coinbase.com/platform/v2/x402`, ilmainen 1 000 Base-tilitystä/kk).
   - **Toteutus ilman riippuvuuskuormaa:** Puhdas WebCrypto **Ed25519 (`EdDSA`) / ECDSA P-256 (`ES256`)** JWT-todennus tiedostossa `packages/mcp-kit/src/payments/cdp-auth.ts` (ei raskasta `@coinbase/cdp-sdk`:ta Worker-bundlessa). Jos `CDP_API_KEY_ID` / `CDP_API_KEY_SECRET` puuttuvat, reititys putoaa automaattisesti PayAI-välittäjään (`https://facilitator.payai.network`).
   - **Vastaanottolompakko:** `0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d` (Base Mainnet USDC).
   - **Kovakoodattu ostajaturva:** Jos syöte on virheellinen tai viranomaisrajapinta ei vastaa (`available: false`), **tilitystä (`/settle`) ei kutsuta lainkaan** (`$0.00` veloitus).
2. **Apify Store (fiat-korttimaksu, Pay-Per-Event + Standby MCP):**
   - 4 julkista Actoria tilillä `https://apify.com/nordic-verify`. Sama `$0.00` ostajaturva virheellisissä syötteissä.
3. **Sähköposti & Domain-infra (`heimostudio.com`):**
   - Rekisteröity Cloudflare Registrarissa.
   - **Vastaanotto (`$0/kk`):** Cloudflare Email Routing ohjaa osoitteet `toni.lindholm@heimostudio.com`, `jarvis@heimostudio.com`, `support@heimostudio.com` ja `billing@heimostudio.com` suoraan Gmailiin.
   - **Lähetys (`$0/kk`):** Resend SMTP (`smtp.resend.com`, DKIM/SPF varmennettu) mahdollistaa lähetyksen Gmailista `toni.lindholm@heimostudio.com`-nimissä.

---

## 2. Live-palvelut, päätepisteet ja hinnasto

Kaikki 5 MCP/x402-palvelua (`v0.5.0`) vastaavat sekä **`*.heimostudio.com`**-osoitteilla että **`*.tonilindholm1.workers.dev`**-osoitteilla (`workers_dev = true`, nolla käyttökatkoa):

| Palvelu | Live-osoite & ilmainen työkalu | Työkalut & hinnat (Base USDC / Apify) | Viralliset tietolähteet |
| :--- | :--- | :--- | :--- |
| **Heimo Studio Web** (`servers/heimostudio-web`) | [heimostudio.com](https://heimostudio.com) | Pääsivu, `/llms.txt`, `/.well-known/agent-card.json`, `/health`, `/icons/*.svg` | Kaikki 5 palvelua |
| **Global Peppol PINT & SML/SMP MCP** (`servers/global-peppol-einvoice-mcp`, `v0.5.0`) | [peppol.heimostudio.com](https://peppol.heimostudio.com) *(ilmainen web-tarkistin)* | `check_peppol_coverage` (**$0.00**), `lookup_peppol_participant` (**$0.02**), `validate_global_einvoice` (**$0.04**), `get_einvoice_mandate_route` (**$0.02**), `request_custom_tool` (**$0.00** + `/status/:id`) | Live Peppol SML DNS NAPTR + SMP XML, Peppol Directory |
| **Nordic KYB, Financials & Tenders MCP** (`servers/nordic-kyb-mcp`, `v0.5.0`) | [kyb.heimostudio.com/preview](https://kyb.heimostudio.com/preview) *(ilmainen FI-esikatselu)* | `check_nordic_coverage` (**$0.00**), `search_nordic_companies` (**$0.05**), `verify_nordic_company` (**$0.08**), `get_nordic_financials` (**$0.12**), `full_due_diligence` (**$0.15**), `search_nordic_tenders` (**$0.05**), `preview_fi_company_batch` (**$0.00**), `quote_fi_company_batch` (**$0.00** + `POST /jobs/:jobId/pay`), `resolve_fi_company_batch` (**$0.05**/osuma), `eu_supplier_onboarding_audit` (**$0.45**) | FI PRH YTJ v3, PRH XBRL, NO Brreg Enhet & Regnskap v3, EU VIES, Peppol, EU TED v3 |
| **EU & Nordic VAT, E-Invoice XML & Payment IDs** (`servers/nordic-vat-einvoice-mcp`, `v0.5.0`) | [vat.heimostudio.com/llms.txt](https://vat.heimostudio.com/llms.txt) | `check_validator_coverage` (**$0.00**), `validate_eu_vat_and_rules` (**$0.03**), `validate_einvoice_xml` (**$0.06**), `validate_nordic_payment_ids` (**$0.02**) | Live EU VIES, kansalliset ALV-säännöt, Finvoice 3.0 / Peppol BIS 3.0 / XRechnung |
| **EUDR Pre-Flight & TRACES GeoJSON MCP** (`servers/eudr-compliance-mcp`, `v0.5.0`) | [eudr.heimostudio.com](https://eudr.heimostudio.com) *(ilmainen web-tarkistin)* | `check_eudr_coverage` (**$0.00**), `check_eudr_cn_scope` (**$0.02**), `get_eudr_country_risk` (**$0.02**), `validate_eudr_geojson` (**$0.04**), `eudr_preflight_assessment` (**$0.06**) | EU 2023/1115 Liite I (HS/CN), (EU) 2025/1093 maariski, EU TRACES WGS84 GeoJSON |
| **Crypto Risk, Funding & Liquidation Shield MCP** (`servers/crypto-risk-shield-mcp`, `v0.5.0`) | [risk.heimostudio.com](https://risk.heimostudio.com) *(x402 Base USDC)* | `check_risk_coverage` (**$0.00**), `get_funding_and_oi_snapshot` (**$0.01**), `evaluate_position_liquidation_risk` (**$0.02**), `portfolio_risk_shield_audit` (**$0.05**), `get_funding_arbitrage_scanner` (**$0.02**) | Hyperliquid, OKX, Deribit (reaaliaikainen funding, OI, likvidaatio & arbitraasi) |

Jokainen x402-palvelu tarjoaa koneellisen hakukerroksen osoitteissa:
`/.well-known/x402`, `/.well-known/agent-card.json`, `/openapi.json`, `/llms.txt`, `/mcp` (Streamable HTTP JSON-RPC 2.0) ja `POST /tools/<työkalu>`.

---

## 3. Mistä kaikki koodi, testit, mallit ja lokit löytyvät

Kaikki lähdekoodi sijaitsee hakemistossa `domains/ai-business/agent-marketplace/` (ja julkisesti peilattuna [GitHubissa](https://github.com/tonilindholm1-ui/nordic-kyb-mcp)):

- **`packages/mcp-kit/`** — Jaettu runko kaikille MCP-palvelimille:
  - `src/payments/cdp-auth.ts`: Puhdas WebCrypto Ed25519 (`EdDSA`) & ES256 JWT-allekirjoitin (`uris`-claim, `nonce`, `kid`).
  - `src/payments/x402.ts`: x402 v2 (`CAIP-2`, `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE`) + v1-tuki, `resolveX402ConfigFromEnv`, `createFacilitatorVerifier`, `createFacilitatorSettler`.
  - `src/payments/x402-gateway.ts`: `/.well-known/x402`, `/.well-known/agent-card.json`, `/openapi.json`, `/llms.txt` ja `POST /tools/*`-portti `extensions.bazaar`-skeemoineen.
  - `src/payments/apify.ts`: Apify Pay-Per-Event -laskutus idempotenssiavaimella.
  - `tests/mcp-kit.test.ts` & `tests/ledger-and-monitor.test.ts`: Yksikkötestit.
- **`servers/`** — 6 itsenäistä palvelinta (5 maksullista MCP/x402-palvelinta + `heimostudio-web`):
  - `heimostudio-web/` (`worker.js`, `wrangler.toml`)
  - `global-peppol-einvoice-mcp/` (`server.json` `v0.5.0`, `src/entry-worker.ts`, `src/entry-apify.ts`, `src/mcp/server.ts`, `src/core/sml-smp.ts`, `src/core/demand-capture.ts`, `tests/`)
  - `nordic-kyb-mcp/` (`server.json` `v0.5.0`, `src/entry-worker.ts` sis. `POST /jobs/:jobId/pay`, `src/core/fi-entity-resolver.ts`, `tests/`)
  - `nordic-vat-einvoice-mcp/` (`server.json` `v0.5.0`, `src/entry-worker.ts`, `src/core/`, `tests/`)
  - `eudr-compliance-mcp/` (`server.json` `v0.5.0`, `src/entry-worker.ts`, `src/core/`, `tests/`)
  - `crypto-risk-shield-mcp/` (`server.json` `v0.5.0`, `src/entry-worker.ts`, `src/core/risk-shield.ts` sis. `get_funding_arbitrage_scanner`, `tests/`)
- **Hakemisto- ja julkaisukonfiguraatio:**
  - `glama.json`: Glama-ylläpitäjätunniste (`tonilindholm1-ui`).
  - `.github/workflows/publish-mcp-registry.yml`: Automaattinen GitHub OIDC -julkaisu viralliseen MCP Registryyn kaikille 5 `servers/*/server.json`-manifestille.
- **`scripts/`** — Julkaisu-, valvonta- ja testiskriptit:
  - `apify-health-monitor.mjs`: Tarkistaa 4 Workeria, 5 viranomaisrajapintaa, Apify Storen (`includeUnrunnableActors=true`), PayAI Bazaarin, Coinbase Bazaarin, `x402-list.com`in ja Base USDC -saldon.
  - `activate-bazaar-v2.mjs`: 21 CDP-reitin (`$1.38`) ja 13 PayAI-reitin (`$0.46`) pre-flight-auditointi + EIP-3009-aktivointi (`--mode dry-run` / `--mode execute --target cdp|payai|both`).
  - `eval-autonomous-buyer.mjs`: 18 tehtävän (`T1`–`T18`) synteettinen ostaja- ja suojatesti (sis. `get_funding_arbitrage_scanner` ja dynaaminen `POST /jobs/:jobId/pay`).
  - `setup-cdp-secrets.ps1` & `verify-cdp-auth.mjs`: Validoi CDP API -avaimen ja syöttää salaisuudet Cloudflare Workerseihin.
  - `peppol-60case-benchmark.mjs`: 60 tapauksen lukittu Peppol-kilpailukoe.
  - `unified-event-ledger.mjs`: 18-kenttäinen tapahtumakirjanpito (`is_test` erottelee omat ajot ulkoisista ostajista).
  - `prepare-public-repo.mjs`: Rakentaa puhtaan julkisen GitHub-repositorion (`dist-public-repo/`, ei salaisuuksia tai `.env`-tiedostoja).
- **`examples/` & `templates/n8n/`**:
  - `examples/x402-peppol-two-step-buyer.mjs`: 3-haarainen x402-ostajaesimerkki (`auto_within_cap`, `human_approval`, `skip_followup`).
  - `templates/n8n/`: Valmiit n8n-työnkulut (`global-peppol-einvoice-verify.json`, `peppol-norway-onboarding-3branch.json`, `nordic-b2b-lead-verify.json`, `eudr-preflight-check.json`).
- **`docs/` & `logs/`**:
  - `docs/peppol-60case-benchmark-2026-12-09.md`, `docs/sales-experiment-14-30d-template.md`, `logs/apify-monitor-latest.md`, `logs/unified-event-ledger.json`.

---

## 4. Varmennetut testit ja mittaukset (9.12.2026 — auditointikorjausten jälkeen)

- **Yksikkö- ja integraatiotestit (`npm.cmd run verify`):** **`13/13`** testitiedostoa, **`103/103`** testiä läpi (mukana aito WebCrypto Ed25519 & ECDSA P-256 JWT -allekirjoituksen kryptografinen verifiointi, 4 Workerin CORS `OPTIONS 204` -esitarkistus, KYB XBRL -täydellisyys & yhtenäinen `$0.00`-laskutus, Peppol `/mcp`-kuittilukko & `BR-CO-16`, RO ALV 21 % + historialliset siirtymät, EUDR `(EU) 2026/2102` + GeoJSON-indeksisuojaus, Apify-budjettiraja & 500 rivin eräraja sekä n8n 3-haaraisen mallin suoritus).
- **Live x402 -savutesti (`node scripts/x402-bazaar-smoke.mjs`):** **`8/8 OK`** (`4 × *.heimostudio.com` + `4 × *.workers.dev`, kaikki 16 nimettyä työkalua × 2 domainia = **32** vahvistettua HTTP `402` -haastetta + **8/8** `OPTIONS 204` CORS-tarkistusta).
- **Pääsivun tarkistus:** `https://heimostudio.com/`, `https://www.heimostudio.com/`, `/llms.txt`, `/health` → kaikki HTTP **`200`**.
- **60 tapauksen lukittu Peppol-kilpailukoe (post-audit: `docs/peppol-60case-benchmark-2026-12-09-post-audit.md`, historiallinen kuitti säilytetty tiedostossa `docs/peppol-60case-benchmark-2026-12-09.md`):**
  - Läpäisy: **`60/60`** (Live `LIVE_PEPPOL_SML_SMP` `30/30`, `LIVE_BRREG` `10/10`, syntaksivirheet `10/10`, simuloitu katkos `SIMULATED_503` `10/10`).
  - Väärät lähetysluvat (`falseSendApprovals`): **`0`**.
  - Tuplaveloitukset uudelleenyrityksessä (`retryDoubleCharges`, mitattu kuiteista): **`0`** (`settlerInvocations=1`, `retryReplayVerified=true`).
  - Live-verkkolatenssi `p95`: **`431 ms`** (erotettu paikallisesta/simuloidusta `p95`: **`157 ms`**; kaikki 60: **`390 ms`**).
- **Viranomaisrajapinnat (`apify-monitor-latest.md`, sisältötarkastettu):** **`5/5 OK`** (`PRH_YTJ_V3`, `BRREG_ENHET`, `EU_VIES`, `EU_TED_V3`, `PEPPOL_SML_NAPTR`).
- **Automaattinen seuranta:** 6 tunnin cron-monitori (`apify-health-monitor.mjs`) käynnissä.

---

## 5. Jakelukanavien tila ja rehelliset myyntiluvut

Omat aktivointi- ja testiajot pidetään tiukasti erillään todellisista ulkoisista asiakkaista (`is_test: true`):

| Kanava | Tila 9.12.2026 | Huomio |
| :--- | :--- | :--- |
| **Coinbase CDP Bazaar / Agentic Market** | **`4/16` indeksoitu** | Kaikki 4 pääreittiä aktivoitu ja tilitetty on-chain `*.heimostudio.com`-osoitteilla (`200 OK`, `txHash`). |
| **PayAI Bazaar** | **`16/16` indeksoitu** | `lookup_peppol_participant` sijalla **`#1`** viidessä keskeisessä Peppol-haussa. |
| **`x402-list.com`** | **Lähetetty jonoon** | Kaikki 4 `*.heimostudio.com`-palvelua lähetetty ilmaiseen tarkastusjonoon 9.12.2026 (`pending manual review`). |
| **Apify Store** | **Profiilissa `4/4`, haussa `0/4`** | Kategoriat (`13/8/10/9`) ja hinnoittelu valmiina, mutta `isVerified=false` (odottaa kehittäjätilin KYC-vahvistusta). |
| **n8n Creator Portal** | **Arvioitavana (`#24606`)** | Ensimmäinen malli `UNDER REVIEW`; päivitetty 3-haarainen malli odottaa paikallisesti. |

- **Vahvistetut ulkoiset maksajat (`externalPayers`):** **`0`**
- **Toistuvat ulkoiset ostot (`repeatPurchases`):** **`0`**
- **Omat testiajot (`ownTestRuns`):** **`32`** (`26` ledger-testiä + `6` Apify-aktivointiajoa)
- **Vastaanottolompakon Base Mainnet -saldo:** **`1.150000 USDC`**

---

## 6. Komennot (Windows PowerShell)

```powershell
cd domains\ai-business\agent-marketplace
npm.cmd run verify                                      # typecheck + build + 72/72 testiä
node scripts\x402-bazaar-smoke.mjs                      # live 8/8 x402 & discovery -savutesti
node scripts\apify-health-monitor.mjs                   # päivitä logs/apify-monitor-latest.md
node scripts\peppol-60case-benchmark.mjs                # aja 60 tapauksen Peppol-kilpailukoe
node scripts\prepare-public-repo.mjs                    # generoi puhdas julkinen repo (dist-public-repo/)
powershell -ExecutionPolicy Bypass -File .\scripts\launch-cloudflare.ps1 -Target all
```

---

## 7. Avoimet tarkastus- ja optimointikysymykset kolmannelle osapuolelle

Pyydämme riippumatonta tarkastajaa arvioimaan erityisesti seuraavat 5 kohtaa:

1. **Coinbase Bazaar / Agentic Market -kattavuus:** Tällä hetkellä 4/16 pääreittiä (`*.heimostudio.com`) on aktivoitu CDP:n kautta. Kannattaako loput `12/16` reittiä aktivoida heti (~`$0.60` oma siirto) vai keskittyä muutamaan lippulaivareittiin ja niiden `extensions.bazaar` -hakukuvauksiin ja esimerkkiarvoihin?
2. **Hinnoittelu ja `$0.00`-ilmaiskerros:** Ovatko nykyiset hinnat (`$0.02–$0.15 USDC`) optimaaliset x402-ekosysteemin markkinadataan nähden (esim. Tanod `$0.002`, StableEnrich `$0.01–$0.28`), ja milloin ostaja-agentit konvertoituvat ilmaisesta web-/coverage-kutsusta maksulliseen kutsuun?
3. **Tuoteportfolio vs. kysyntä:** Kannattaako 14 päivän mittausikkunan aikana pysyä nykyisissä B2B/compliance-palveluissa (Peppol, KYB, VAT, EUDR) vai rakentaa rinnalle x402-yleisagenttien useammin ostama matalan kynnyksen työkalu?
4. **Tekninen & tietoturva-auditointi:** Löytyykö tiedostoista `cdp-auth.ts`, `x402.ts`, `x402-gateway.ts` tai `heimostudio-web/worker.js` parannettavaa (esim. Cloudflare KV -välimuistin käyttöönotto kaikissa 4 Workerissa, `EXTENSION-RESPONSES`-käsittely, latenssi tai idempotenssi)?
5. **Jakelu & brändisuppilo:** Miten `https://heimostudio.com`, julkinen GitHub-repo, `x402-list.com` ja Apify (KYC:n valmistuttua) saadaan tukemaan toisiaan niin, että ensimmäiset toistuvat ulkoiset maksajat (`externalPayers >= 5`, `repeatPurchases >= 2`) saavutetaan mahdollisimman nopeasti?
