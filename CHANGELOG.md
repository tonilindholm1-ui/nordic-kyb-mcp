# Changelog — AI Agent Marketplace (`domains/ai-business/agent-marketplace`)

## [Unreleased — 0.4.1 paikallinen] — 2026-12-08 (Codex Päivät 1–7: rekisterikorjaukset, FI-eräselvittäjä & tapahtumakirja — EI vielä julkaistu)
### Korjattu
- **Rekisteritarkkuus (`nordic-kyb-mcp` — 7/7 Codex-testi läpi):**
  - HTTP-tilakoodit tarkistetaan nyt ennen sisällön puuttumista (`404` -> `ENTITY_NOT_FOUND`, `>=400 || 0` -> `UPSTREAM_UNAVAILABLE`).
  - Lähderakenteen & nimen validointi (`UPSTREAM_INVALID_RESPONSE`), täsmällinen tunnustarkistus (`UPSTREAM_IDENTITY_MISMATCH`), ei koskaan `"ACTIVE"`-päättelyä puuttuvasta statuksesta (`"UNKNOWN"` -> `billable: false`, ei välimuistitallennusta), ja välimuistiavainten versiointi (`prh:ytj:v2:...`, `prh:search:v2:...`, `brreg:enhet:v2:...`).
- **Monitori (`scripts/apify-health-monitor.mjs`):**
  - Vajaa PayAI-sivutus (`total > items.length`) raportoidaan nyt rehellisesti tilana `UNKNOWN`, omat testit erotettu ulkopuolisesta myynnistä (`discoveredRoutes`, `externalPayers`, `settledPayments`, `repeatPurchases`, `ownTestRuns`), ja puuttuva tapahtumakirja raportoidaan tilana `UNKNOWN`.
### Lisätty
- **FI-yritysten eräselvittäjä (`fi-entity-resolver.ts`, `fi-resolver-idempotency.ts`):**
  - CSV/JSON/Apify `datasetId` -eräselvitys, `resolved-company` -hinnoitteludeduplikointi (`$0,05` max kerran per oikeushenkilö/erä), maksuttomat poikkeukset (`needs_review`, `not_found`, `source_error`, toistot), ketju-/franchising- ja jaetun verkkotunnuksen suojaportti, `previewOnly`-katto (oletus `5`, max `10`), `totalResults > hits.length` -> `needs_review`, sekä kuittivaatimus (`PAYMENT_RECEIPT_REQUIRED`) maksuhäiriösuojalla.
  - 333 sokkotapauksen benchmark (308 laskutettavaa, `0` väärää yhdistämistä) + maksuhäiriötestit (`tests/fi-resolver-benchmark.test.ts`).
  - Valmis poikkeus-n8n-malli (`templates/n8n/fi-company-resolver-exceptions.json`) ja `datasetId -> Nordic Verify -> CRM` -opas (`templates/n8n/examples/dataset-to-nordic-verify-crm.md`).
- **Yhtenäinen tapahtumakirja (`scripts/unified-event-ledger.mjs`):**
  - Tukee kaikkia 7 tapahtumatyyppiä ja 18 kenttää; `settled` ohittaa saman tilauksen `pending`-tapahtuman, `repeatPurchases` vaatii eri kalenteripäivät, ja `is_test`/`platform_payout`/`internal_transfer` jätetään myynnin ulkopuolelle.

## [0.4.0] — 2026-12-08 (x402 v2 CAIP-2, Bazaar Discovery, A2A Agent Card, OpenAPI 3.1 & `llms.txt`)
### Lisätty
- **Dual-Stack x402 v2 + v1 -ydin (`packages/mcp-kit/src/payments/x402.ts`):**
  - CAIP-2 -verkkotunnisteet (`eip155:8453` Base Mainnet, `eip155:84532` Base Sepolia), UTF-8-turvallinen Base64 `PAYMENT-REQUIRED` ja `PAYMENT-RESPONSE` -otsikkokoodaus sekä `CORS`-otsikkojen paljastus (`Access-Control-Expose-Headers`).
  - Virallinen `extensions.bazaar` (`info.input`, `info.output`, JSON Schema 2020-12) jokaisessa `HTTP 402` -vastauksessa.
  - Fasilitaattoriverifiointi ja -tilitys (`/verify` & `/settle`) tukevat automaattisesti sekä `x402Version: 2` (`eip155:8453` + `amount`) että taaksepäinyhteensopivasti `x402Version: 1` -maksuja.
- **Skaalautuva x402-yhdyskäytävä (`packages/mcp-kit/src/payments/x402-gateway.ts`) kytketty kaikkiin 4 Workeriin:**
  - Suorat maksulliset REST-päätepisteet `POST /tools/<toolName>` (15 maksullista reittiä + ilmaiset kattavuusreitit) `/mcp`:n rinnalle, samalla `billable === false` -> ei `/settle`-veloitusta -turvatakuulla.
  - Automaattiset koneelliset discovery-rajapinnat jokaisessa Workerissa: `GET /.well-known/x402`, `GET /.well-known/agent-card.json` (Google A2A + x402), `GET /openapi.json` (OpenAPI 3.1 + `x-x402`) ja `GET /llms.txt`.
- **Valvonta & savutestit:**
  - `scripts/x402-bazaar-smoke.mjs` verifioi kaikki 4 Workeria ja 15 maksullista Bazaar-reittiä livenä.
  - `scripts/apify-health-monitor.mjs` seuraa nyt myös `x402DiscoveryOk`-tilaa ja `payaiBazaarIndexedCount`-indeksointia.

## [0.3.1] — 2026-12-07 (Codex v0.3.0 -auditointikorjaukset, ilmaiset web-työkalut & nettotuloseuranta)
### Korjattu
- **Laskutusluotettavuus (`packages/mcp-kit/src/payments/billing.ts` + kaikki 4 palvelinta):**
  - Yhtenäinen `billable`-arviointi ja loogiset idempotency-avaimet (`buildLogicalIdempotencyKey`).
  - `nordic-kyb-mcp`: x402 `/settle` estetty aina kun `result.billable === false` (esim. `get_nordic_financials` palauttaa `available: false`).
  - `global-peppol-einvoice-mcp`: SMP 503 -virhe palauttaa `available: false`, `billable: false`, `lookupStatus: "smp_unavailable"` eikä välimuistita virhettä. Lisätty `requiredProfile`, `profileSupported` ja `recommendedNextStep` (`PROCEED` / `RETRY_LATER` / `MANUAL_REVIEW_QUEUE`).
  - `nordic-vat-einvoice-mcp`: `checkLiveVies: false` tai tyhjä `vatId` palauttaa `verificationStatus: "rules_only"` + `viesStatus: "skipped"` (ei koskaan `"verified"`). VIES-katkos palauttaa `billable: false`.
- **Lakisääteiset ja datatarkkuuskorjaukset:**
  - `eudr-compliance-mcp`: Poistettu CN-ryhmä `49` asetuksen `(EU) 2025/2650` mukaisesti; päivitetty `(EU) 2025/1093` maariskit (195 ISO-2 -koodin validointi, `GH` = `LOW`, virheellinen `ZZ` hylätään); `Point` ilman pinta-alaa muille kuin nautakarjalle palauttaa `NEEDS_DATA` (`valid: false`, `tracesReady: false`); `READY_FOR_TRACES` korvattu teknisellä statuksella `GEOMETRY_VALID` / `NEEDS_DATA` / `INVALID`.
  - `global-peppol-einvoice-mcp`: Koko EU-27 lisätty mandaattireitittimeen, tuntemattomat maat (esim. `US`) palauttavat `supported: false` / `region: "UNSUPPORTED"` ilman EU-varareittiä; puuttuva `<cbc:CustomizationID>` (`BT-24`) on nyt kova virhe.
- **Jakelu & n8n-templaatit:**
  - Korjattu `templates/n8n/nordic-b2b-lead-verify.json` (`action: "verify_company"`, `companyIds[]`), `global-peppol-einvoice-verify.json` (3-haarainen `Switch`) ja `eudr-preflight-check.json` (polygoni-GeoJSON).
  - Päivitetty `package-lock.json` sisältämään kaikki 5 työtilaa ja verifioitu puhdas `npm ci` + `npm run verify` eristetyssä kansiossa.
  - `scripts/prepare-public-repo.mjs`: Erotettu Apify Batch JSON- ja Direct MCP JSON-RPC -esimerkit selkeästi.
### Lisätty
- **Ilmaiset orgaaniset verkkotyökalut (15 pyyntöä / h / IP):**
  - `https://global-peppol-einvoice-mcp.tonilindholm1.workers.dev/` (`GET /` HTML + `POST /api/free-check`)
  - `https://eudr-compliance-mcp.tonilindholm1.workers.dev/` (`GET /` HTML + `POST /api/free-check`)
- **Nettotulo- ja Store-seuranta (`scripts/apify-health-monitor.mjs`):**
  - Base Mainnet USDC -saldon tarkistus (`eth_call` `0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d`), `api.apify.com/v2/store?username=nordic-verify` -listausseuranta, julkisen profiilisivun tarkistus (`profileListedCount`), `seoTitle`/`seoDescription`- ja `exampleRunInput`-tarkistus sekä `configuredPricingEvents=`-nimitys.
- **Peppol Apify Batch & Store SEO:**
  - `global-peppol-einvoice-mcp`: `requiredProfile`-parametri välitetty nyt myös Apify Batch `lookup_participant` -ajossa (`entry-apify.ts`, `.actor/input_schema.json`) ja julkaistu Apifyhin (`0.1.3`).
  - Kaikille 4 Apify Actorille asetettu `seoTitle` ja `seoDescription` Apify Consolessa.

## [0.3.0] — 2026-12-07 (Global MCP Portfolio: Peppol SML/SMP + EUDR + Base Mainnet x402)
### Lisätty
- **Tuote #3 (`servers/global-peppol-einvoice-mcp` v0.1.0, LIVE Apify + CF Base x402):**
  - Live Peppol SML v1.3.0 `SHA-256 + Base32` DNS `NAPTR` (Cloudflare DoH) -> live SMP `ServiceGroup` XML -parseri + Peppol Directory -rikastus (`0,02 $`).
  - Moniformaattinen XML-validaattori: Peppol BIS 3.0, Peppol PINT (MY, SG, AU/NZ, JP), XRechnung UBL & UN/CEFACT CII (`0,04 $`).
  - 2026–2027 EU/APAC/MEA-verkkolaskupakkoreititin (`0,02 $`) ja valmis n8n-mallipohja `templates/n8n/global-peppol-einvoice-verify.json`.
- **Tuote #4 (`servers/eudr-compliance-mcp` v0.1.0, LIVE Apify + CF Base x402):**
  - EUDR (EU 2023/1115) Annex I HS/CN-koodikattavuus (`0,02 $`), Komission asetuksen (EU) 2025/1093 maariskiluokitus (`LOW` 1 % / `STANDARD` 3 % / `HIGH` 9 %, `0,02 $`), EU TRACES WGS84 GeoJSON -validaattori (4 ha -sääntö, 6 desimaalia, itseään leikkaavat polygonit, nautakarjapoikkeus, `0,04 $`) ja yhdistetty `eudr_preflight_assessment` (`0,06 $`) + n8n-mallipohja `templates/n8n/eudr-preflight-check.json`.
- **Maksuputket & Seuranta:**
  - `x402.ts`: `decodePaymentPayload` purkaa base64-koodatun `X-PAYMENT`-otsikon live-PayAI Base Mainnet -fasiitaattorin (`https://facilitator.payai.network`) vaatimaan `paymentPayload`-muotoon.
  - Kaikki 4 Cloudflare Workeria julkaistu Base Mainnet `x402` -tilassa osoitteeseen `0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d`.
  - Kaikki 4 Apify Actoria julkaistu (`256 MB` oletus & Standby, 512×512 PNG-ikonit, Pay-Per-Event aktiivinen).
  - `scripts/apify-health-monitor.mjs` laajennettu valvomaan kaikkia 4 Actoria, 4 Workeria ja 5 rajapintaa.

## [0.2.1] — 2026-12-07 (Auditointikorjaukset)
### Korjattu
- **Maksuputket:**
  - `ApifyPlatformChargeClient`: pakollinen `idempotency-key` header, `requestId` Standby-pyynnöille, `ACTOR_RUN_ID`/`ACTOR_DEFAULT_*` -tuki, `chargeRes.charged` tarkistus ja ajon keskeytys budjetin ylittyessä.
  - `nordic-kyb-mcp`: ei enää veloitusta jos `get_nordic_financials` palauttaa `available: false`, eikä KV `INPUT` -virhe putoa maksulliseen oletushakuun.
  - `x402`: lisätty `/settle`-tilityskutsu ja nollaosoitteen (`0x000...`) esto.
- **Tuloslaatu & Laki/Verotus:**
  - `full_due_diligence`: ei koskaan `PASS 100/100` puuttuvalla datalla (`INCOMPLETE_DATA` + `missing_sources[]`).
  - `nordic-vat-einvoice-mcp`: Viron ALV `24 %`, vuoden 2026 kotitalousvähennys `40 % / 2 100 € / 150 €` (vaatii eksplisiittisen `laborShareEur`:n), VIES-katko palauttaa `valid: null`, Finvoice `Version="3.x"` pakotettu, Peppol UBL summaa vain `<InvoiceLine>`/`<CreditNoteLine>`-rivit.
  - GDPR: poistettu laskunumeroiden/nimien/IBANin lokitus Apify-ajolokista.
  - Lisätty PRH `CC BY 4.0` ja Brreg `NLOD` -lähdemaininnat, korjattu Hilma CPV/päivämääräsuodatus + TED-interleave, yhtenäistetty versiot (`0.2.0`) ja päivitetty `server.json` MCP Registry `remotes`-formaattiin.

## [0.2.0] — 2026-12-07
### Lisätty
- **Pilotti #1 (`nordic-kyb-mcp` v0.2.0):**
  - Nimihaku / toimialahaku `search_nordic_companies` (`0,05 $`, PRH YTJ + Brreg).
  - Yhdistelmätyökalu `full_due_diligence` (`0,15 $`, KYB + Financials + `dd_verdict` + `dd_score`).
  - Apify Standby MCP HTTP -tila (`handleStandbyHttpRequest` + `node:http` server).
  - Apify `.actor/output_schema.json` & `.actor/dataset_schema.json` (Store Quality Score).
- **Tuote #2 (`servers/nordic-vat-einvoice-mcp` v0.1.0):**
  - EU-27 + NO ALV-sääntömoottori + live EU VIES + Suomen AVL 8c § rakennus-ALV + kotitalousvähennys (`0,03 $`).
  - Finvoice 3.0 & Peppol BIS 3.0 (UBL 2.1) XML-rakenne- ja matematiikkavalidaattori (`0,06 $`).
  - IBAN (MOD-97), FI 7-3-1 viite, ISO 11649 RF, NO KID ja SE OCR -validaattori (`0,02 $`).
- **Julkaisu- & markkinointipaketti:**
  - `scripts/prepare-public-repo.mjs` (`dist-public-repo/`), `LICENSE` (MIT), `public-assets/llms.txt` & `agent-card.json`.
  - 1-komennon skriptit `scripts/launch-apify.ps1` ja `scripts/launch-cloudflare.ps1` (`-DryRun`-tuella).
  - `docs/07_LAUNCH_MARKETING_KIT.md` (Store SEO, hakemistot & julkaisuluonnokset).

## [0.1.0] — 2026-12-07
### Lisätty
- Lukittu `OPEN-01` (`nordic-kyb-mcp`), `OPEN-02` (Cloudflare Workers + Apify Standby PPE) ja NPM Workspaces -monorepo (`ADR-004`..`ADR-006`).
- Luotu jaettu alustakirjasto `packages/mcp-kit/`:
  - `MemoryTtlCache` + `CloudflareKvCache`
  - `fetchJson` / `fetchText` (timeout + retry) ja `TokenBucketRateLimiter`
  - `ToolError` + `formatMcpError`
  - `sanitizeText` (anti-prompt-injection)
  - `ConsoleJsonTelemetry` / `InMemoryTelemetry`
  - `x402` HTTP 402 -haaste & facilitator-verifiointi + `ApifyPlatformChargeClient` / `DryRunApifyChargeClient`
- Luotu 1. pilottituote `servers/nordic-kyb-mcp/`:
  - Suomen Y-tunnus & Norjan Org.nr Mod11 -validaattorit
  - Providerit: `prh-ytj`, `prh-xbrl` (Suomen SBR XBRL XML), `brreg` (Enhet + Regnskap v3), `peppol`, `vies`, `ted-eu` (+ valinnainen `hilma`)
  - Deterministinen `risk-engine` + `Promise.allSettled` graceful degradation
  - 4 MCP-työkalua (`check_nordic_coverage` 0 $, `verify_nordic_company` 0,08 $, `get_nordic_financials` 0,12 $, `search_nordic_tenders` 0,05 $)
  - Cloudflare Workers -sisääntulo (`entry-worker.ts`, `wrangler.toml`) + Apify Standby/PPE -paketti (`entry-apify.ts`, `.actor/`, `Dockerfile`) + `server.json`
- Lisätty kattavat yksikkö-, sopimus-, `x402`- ja Apify-testit sekä live-savutestit (`test:live`).
- Lisätty käyttäjän julkaisutyölista (`docs/06_USER_LAUNCH_CHECKLIST.md`) ja pilottispeksi (`docs/05_PILOT_01_NORDIC_KYB_SPEC.md`).
