import {
  createMcpX402WorkerHandler,
  type FactoryWorkerEnv,
  formatMcpError,
  toGatewayToolSpecs,
  ToolError
} from "@jarvis-marketplace/mcp-kit";
import {
  auditPortfolioRiskShield,
  computeExtremeFundingAlerts,
  computeFundingAndOiSnapshot,
  computeFundingArbitrageScanner,
  computePerpMarketPulse,
  evaluatePositionLiquidationRisk,
  ExtremeFundingAlertsInputSchema,
  FundingArbScannerInputSchema,
  FundingSnapshotInputSchema,
  PerpMarketPulseInputSchema,
  PortfolioAuditInputSchema,
  PositionRiskInputSchema
} from "./core/risk-shield.js";
import {
  CRYPTO_RISK_CANONICAL_TOOLS,
  CRYPTO_RISK_SERVICE_META,
  CRYPTO_RISK_SERVICE_VERSION
} from "./core/tool-specs.js";
import {
  fetchMultiExchangePerpFeeds,
  normalizeSymbol,
  SUPPORTED_CRYPTO_SYMBOLS
} from "./providers/exchanges.js";

export const SERVICE_VERSION = CRYPTO_RISK_SERVICE_VERSION;
export const POLICY_VERSION = "2026-12-17";

export interface CryptoRiskWorkerEnv extends FactoryWorkerEnv {
  BUILD_SHA?: string;
  POLICY_VERSION?: string;
}

const LANDING_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Heimo Studio — Crypto Risk &amp; Liquidation Shield API (x402 + MCP)</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0b101b; color: #eef2ff; padding: 48px 20px; }
    .wrap { max-width: 820px; margin: 0 auto; }
    .badge { display: inline-block; padding: 4px 12px; border-radius: 999px; border: 1px solid #24314d; background: rgba(56,189,248,0.1); color: #38bdf8; font-size: 13px; font-weight: 600; }
    h1 { font-size: 34px; margin: 16px 0 10px; }
    p { color: #9aa7c7; line-height: 1.6; }
    .card { background: #131b2e; border: 1px solid #24314d; border-radius: 14px; padding: 18px; margin: 14px 0; }
    code { color: #34d399; font-family: ui-monospace, monospace; font-size: 13px; }
    a { color: #38bdf8; text-decoration: none; font-weight: 600; }
  </style>
</head>
<body>
  <main class="wrap">
    <span class="badge">Heimo Studio &bull; risk.heimostudio.com &bull; x402 Base USDC &amp; MCP</span>
    <h1>Crypto Risk, Funding &amp; Liquidation Shield API</h1>
    <p>Deterministic multi-exchange perpetual funding, open interest, liquidation distance, and -3.0% daily drawdown shield for AI trading agents. Backed by live Hyperliquid, OKX, and Deribit feeds ($0.00 on total exchange outage).</p>
    <div class="card"><code>POST https://risk.heimostudio.com/tools/get_perp_market_pulse</code> &mdash; <strong>$0.003 USDC</strong></div>
    <div class="card"><code>POST https://risk.heimostudio.com/tools/get_extreme_funding_alerts</code> &mdash; <strong>$0.004 USDC</strong></div>
    <div class="card"><code>POST https://risk.heimostudio.com/tools/get_funding_and_oi_snapshot</code> &mdash; <strong>$0.01 USDC</strong></div>
    <div class="card"><code>POST https://risk.heimostudio.com/tools/get_funding_arbitrage_scanner</code> &mdash; <strong>$0.02 USDC</strong></div>
    <div class="card"><code>POST https://risk.heimostudio.com/tools/evaluate_position_liquidation_risk</code> &mdash; <strong>$0.02 USDC</strong></div>
    <div class="card"><code>POST https://risk.heimostudio.com/tools/portfolio_risk_shield_audit</code> &mdash; <strong>$0.05 USDC</strong></div>
    <p><a href="https://heimostudio.com">Heimo Studio Home</a> &bull; <a href="/llms.txt">llms.txt</a> &bull; <a href="/.well-known/x402">.well-known/x402</a> &bull; <a href="/reliability/index">Reliability Index</a></p>
  </main>
</body>
</html>`;

export const handleWorkerRequest = createMcpX402WorkerHandler<CryptoRiskWorkerEnv>({
  meta: CRYPTO_RISK_SERVICE_META,
  tools: toGatewayToolSpecs(CRYPTO_RISK_CANONICAL_TOOLS),
  landingHtml: LANDING_HTML,
  executeTool: async ({ toolName, args, cache, env, fetchImpl }) => {
    try {
      if (toolName === "check_risk_coverage") {
        const sym = typeof args.symbol === "string" && args.symbol.trim()
          ? normalizeSymbol(args.symbol)
          : null;
        return {
          ok: true,
          billable: false,
          payload: {
            ok: true,
            symbol: sym,
            supportedSymbols: SUPPORTED_CRYPTO_SYMBOLS,
            exchanges: ["hyperliquid", "okx", "deribit"],
            defaultMaxAccountRiskPct: 1.0,
            defaultDailyDrawdownKillSwitchPct: -3.0,
            policyVersion: env?.POLICY_VERSION || POLICY_VERSION,
            buildSha: env?.BUILD_SHA || null,
            pricingUsd: {
              check_risk_coverage: 0,
              get_perp_market_pulse: 0.003,
              get_extreme_funding_alerts: 0.004,
              get_funding_and_oi_snapshot: 0.01,
              evaluate_position_liquidation_risk: 0.02,
              portfolio_risk_shield_audit: 0.05,
              get_funding_arbitrage_scanner: 0.02
            },
            next_recommended_paid_call: {
              tool: "get_perp_market_pulse",
              url: "https://risk.heimostudio.com/tools/get_perp_market_pulse",
              price_usd: 0.003,
              why: "Sub-cent multi-asset funding, OI, crowding bias, and top arbitrage pair in one lightweight call.",
              example_input: { symbols: ["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"] }
            }
          }
        };
      }

      if (toolName === "get_funding_and_oi_snapshot") {
        const parsed = FundingSnapshotInputSchema.safeParse(args ?? {});
        if (!parsed.success) {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: "Provide a valid symbol (e.g. BTC, ETH, SOL).",
            recoveryHint: "Pass { symbol: 'BTC' }."
          });
        }
        const { symbol, feeds, cached, observedAt } = await fetchMultiExchangePerpFeeds(parsed.data.symbol, {
          cache,
          fetchImpl
        });
        const payload = computeFundingAndOiSnapshot(symbol, feeds, cached, observedAt);
        return { ok: true, billable: true, payload };
      }

      if (toolName === "evaluate_position_liquidation_risk") {
        const parsed = PositionRiskInputSchema.safeParse(args ?? {});
        if (!parsed.success) {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: `Invalid parameters: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
            recoveryHint: "Provide symbol, side (LONG/SHORT), accountEquityUsd, positionNotionalUsd, leverage."
          });
        }
        const { symbol, feeds, cached, observedAt } = await fetchMultiExchangePerpFeeds(parsed.data.symbol, {
          cache,
          fetchImpl
        });
        const snapshot = computeFundingAndOiSnapshot(symbol, feeds, cached, observedAt);
        const payload = evaluatePositionLiquidationRisk(parsed.data, snapshot);
        return { ok: true, billable: true, payload };
      }

      if (toolName === "portfolio_risk_shield_audit") {
        const parsed = PortfolioAuditInputSchema.safeParse(args ?? {});
        if (!parsed.success) {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: `Invalid parameters: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
            recoveryHint: "Provide accountEquityUsd and 1..12 positions."
          });
        }
        const uniqueSymbols = [...new Set(parsed.data.positions.map((p) => normalizeSymbol(p.symbol)))];
        const feedEntries = await Promise.all(
          uniqueSymbols.map(async (sym) => {
            const { symbol, feeds, cached, observedAt } = await fetchMultiExchangePerpFeeds(sym, { cache, fetchImpl });
            return [symbol, computeFundingAndOiSnapshot(symbol, feeds, cached, observedAt)] as const;
          })
        );
        const snapshots = new Map(feedEntries);
        const payload = await auditPortfolioRiskShield(parsed.data, snapshots);
        return { ok: true, billable: true, payload };
      }

      if (toolName === "get_funding_arbitrage_scanner") {
        const parsed = FundingArbScannerInputSchema.safeParse(args ?? {});
        if (!parsed.success) {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: `Invalid parameters: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
            recoveryHint: "Provide 2..10 valid symbols and optional minSpreadBps >= 0."
          });
        }
        const uniqueSymbols = [...new Set(parsed.data.symbols.map((s) => normalizeSymbol(s)))];
        const settled = await Promise.all(
          uniqueSymbols.map(async (sym) => {
            try {
              return await fetchMultiExchangePerpFeeds(sym, { cache, fetchImpl });
            } catch {
              return null;
            }
          })
        );
        const entries = settled.filter((e): e is NonNullable<typeof e> => e !== null);
        const multiFeedEntries = entries.filter((e) => e.feeds.length >= 2);
        if (multiFeedEntries.length === 0) {
          throw new ToolError({
            code: "UPSTREAM_UNAVAILABLE",
            message: "No scanned symbols had >= 2 live exchange feeds available for funding arbitrage.",
            recoveryHint: "Retry shortly when at least two exchanges (Hyperliquid, OKX, Deribit) are reachable.",
            retryable: true
          });
        }
        const payload = computeFundingArbitrageScanner(entries, parsed.data.minSpreadBps);
        return { ok: true, billable: true, payload };
      }

      if (toolName === "get_perp_market_pulse") {
        const parsed = PerpMarketPulseInputSchema.safeParse(args ?? {});
        if (!parsed.success) {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: `Invalid parameters: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
            recoveryHint: "Provide 1..10 valid ticker symbols (e.g. ['BTC','ETH','SOL'])."
          });
        }
        const uniqueSymbols = [...new Set(parsed.data.symbols.map((s) => normalizeSymbol(s)))];
        const settled = await Promise.all(
          uniqueSymbols.map(async (sym) => {
            try {
              return await fetchMultiExchangePerpFeeds(sym, { cache, fetchImpl });
            } catch {
              return null;
            }
          })
        );
        const entries = settled.filter((e): e is NonNullable<typeof e> => e !== null && e.feeds.length > 0);
        if (entries.length === 0) {
          throw new ToolError({
            code: "UPSTREAM_UNAVAILABLE",
            message: "All upstream exchange feeds failed for requested market pulse symbols.",
            recoveryHint: "Retry shortly; $0.00 charged on total exchange outage.",
            retryable: true
          });
        }
        const payload = computePerpMarketPulse(entries);
        return { ok: true, billable: true, payload };
      }

      if (toolName === "get_extreme_funding_alerts") {
        const parsed = ExtremeFundingAlertsInputSchema.safeParse(args ?? {});
        if (!parsed.success) {
          throw new ToolError({
            code: "INVALID_INPUT",
            message: `Invalid parameters: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
            recoveryHint: "Provide 1..10 valid ticker symbols and optional minAbsFunding8hPct / minSpreadBps."
          });
        }
        const uniqueSymbols = [...new Set(parsed.data.symbols.map((s) => normalizeSymbol(s)))];
        const settled = await Promise.all(
          uniqueSymbols.map(async (sym) => {
            try {
              return await fetchMultiExchangePerpFeeds(sym, { cache, fetchImpl });
            } catch {
              return null;
            }
          })
        );
        const entries = settled.filter((e): e is NonNullable<typeof e> => e !== null && e.feeds.length > 0);
        if (entries.length === 0) {
          throw new ToolError({
            code: "UPSTREAM_UNAVAILABLE",
            message: "All upstream exchange feeds failed for extreme funding alert scan.",
            recoveryHint: "Retry shortly; $0.00 charged on total exchange outage.",
            retryable: true
          });
        }
        const payload = computeExtremeFundingAlerts(entries, {
          minAbsFunding8hPct: parsed.data.minAbsFunding8hPct,
          minSpreadBps: parsed.data.minSpreadBps
        });
        return { ok: true, billable: true, payload };
      }

      throw new ToolError({
        code: "INVALID_INPUT",
        message: `Unknown tool: ${toolName}`,
        recoveryHint: "Call tools/list to inspect available tools."
      });
    } catch (err) {
      return {
        ok: false,
        billable: false,
        payload: formatMcpError(err) as unknown as Record<string, unknown>
      };
    }
  }
});

export default {
  fetch: handleWorkerRequest
};
