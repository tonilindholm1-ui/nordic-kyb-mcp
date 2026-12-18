import { ToolError } from "@jarvis-marketplace/mcp-kit";
import { z } from "zod";
import type { ExchangePerpFeed } from "../providers/exchanges.js";

export const FundingSnapshotInputSchema = z.object({
  symbol: z.string().min(2).max(20).describe("Crypto base ticker symbol (e.g. BTC, ETH, SOL, ARB, SUI).")
});

export const FundingArbScannerInputSchema = z.object({
  symbols: z
    .array(z.string().min(2).max(20))
    .min(2)
    .max(10)
    .optional()
    .default(["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"]),
  minSpreadBps: z.number().min(0).max(10000).optional().default(0)
});

export const PerpMarketPulseInputSchema = z.object({
  symbols: z
    .array(z.string().min(2).max(20))
    .min(1)
    .max(10)
    .optional()
    .default(["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"])
});

export const ExtremeFundingAlertsInputSchema = z.object({
  symbols: z
    .array(z.string().min(2).max(20))
    .min(1)
    .max(10)
    .optional()
    .default(["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"]),
  minAbsFunding8hPct: z.number().min(0).max(10).optional().default(0.01),
  minSpreadBps: z.number().min(0).max(10000).optional().default(0.5)
});

export const PositionRiskInputSchema = z.object({
  symbol: z.string().min(2).max(20).describe("Crypto perpetual symbol (e.g. BTC, ETH, SOL)."),
  side: z.enum(["LONG", "SHORT"]).describe("Position direction: LONG or SHORT."),
  accountEquityUsd: z.number().positive().describe("Total trading account equity in USD."),
  positionNotionalUsd: z.number().positive().describe("Proposed or open position notional size in USD."),
  leverage: z.number().min(1).max(100).describe("Effective position leverage (e.g. 3, 5, 10)."),
  entryPriceUsd: z.number().positive().optional().describe("Optional entry price USD (defaults to live median mark price)."),
  stopLossPriceUsd: z.number().positive().optional().describe("Optional stop-loss price USD for exact 1% risk-cap check."),
  maxAccountRiskPct: z.number().positive().max(25).optional().default(1.0).describe("Max allowed account risk % per trade (default 1.0%).")
});

export const PortfolioAuditInputSchema = z.object({
  accountEquityUsd: z.number().positive().describe("Total crypto portfolio equity in USD."),
  dailyDrawdownPct: z.number().min(-100).max(100).optional().default(0).describe("Current realized + unrealized daily PnL % (e.g. -2.1 or -3.2)."),
  maxDailyDrawdownPct: z.number().negative().min(-50).optional().default(-3.0).describe("Hard daily drawdown kill-switch threshold % (default -3.0%)."),
  positions: z
    .array(
      z.object({
        symbol: z.string().min(2).max(20).describe("Crypto ticker (e.g. BTC, ETH, SOL)."),
        side: z.enum(["LONG", "SHORT"]).describe("Position direction: LONG or SHORT."),
        notionalUsd: z.number().positive().describe("Position notional value in USD."),
        leverage: z.number().min(1).max(100).describe("Position leverage.")
      })
    )
    .min(1)
    .max(12)
    .describe("Array of 1 to 12 open or proposed perpetual positions.")
});

export type CrowdingRegime =
  | "EXTREME_LONG"
  | "ELEVATED_LONG"
  | "NEUTRAL"
  | "ELEVATED_SHORT"
  | "EXTREME_SHORT";

export function median(nums: number[]): number {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

export function classifyCrowdingRegime(avg8hPct: number): CrowdingRegime {
  if (avg8hPct >= 0.05) return "EXTREME_LONG";
  if (avg8hPct >= 0.02) return "ELEVATED_LONG";
  if (avg8hPct <= -0.05) return "EXTREME_SHORT";
  if (avg8hPct <= -0.02) return "ELEVATED_SHORT";
  return "NEUTRAL";
}

export function computeFundingAndOiSnapshot(
  symbol: string,
  feeds: ExchangePerpFeed[],
  cached: boolean,
  observedAt?: string
) {
  const prices = feeds.map((f) => f.markPriceUsd);
  const fundings = feeds.map((f) => f.fundingRate8hPct);
  const medianMarkPriceUsd = Math.round(median(prices) * 10000) / 10000;
  const avgFunding8hPct =
    Math.round((fundings.reduce((s, x) => s + x, 0) / fundings.length) * 10000) / 10000;
  const annualizedFundingPct = Math.round(avgFunding8hPct * 3 * 365 * 100) / 100;
  const minF = Math.min(...fundings);
  const maxF = Math.max(...fundings);
  const fundingSpreadBps = Math.round((maxF - minF) * 100 * 100) / 100;
  const totalObservedOiUsd = feeds.reduce((s, f) => s + (f.openInterestUsd ?? 0), 0);

  const servedAt = new Date().toISOString();
  const sourceObservedAt =
    observedAt ?? feeds.find((f) => typeof f.observedAt === "string")?.observedAt ?? servedAt;
  const observedMs = Date.parse(sourceObservedAt);
  const servedMs = Date.parse(servedAt);
  const cacheAgeSeconds =
    Number.isFinite(observedMs) && Number.isFinite(servedMs)
      ? Math.max(0, Math.round((servedMs - observedMs) / 1000))
      : 0;

  const dataQualityNotes: string[] = [];
  if (feeds.some((f) => f.exchange === "deribit")) {
    dataQualityNotes.push(
      "Deribit get_book_summary_by_instrument open_interest reflects an official 8-hour lag."
    );
  }

  return {
    ok: true as const,
    available: true as const,
    symbol,
    median_mark_price_usd: medianMarkPriceUsd,
    avg_funding_8h_pct: avgFunding8hPct,
    annualized_funding_pct: annualizedFundingPct,
    funding_spread_bps: fundingSpreadBps,
    total_observed_oi_usd: totalObservedOiUsd,
    crowding_regime: classifyCrowdingRegime(avgFunding8hPct),
    sources_count: feeds.length,
    data_sources: feeds,
    cached,
    source_observed_at: sourceObservedAt,
    served_at: servedAt,
    cache_age_seconds: cacheAgeSeconds,
    data_quality_notes: dataQualityNotes,
    checked_at: servedAt
  };
}

export function evaluatePositionLiquidationRisk(
  input: z.infer<typeof PositionRiskInputSchema>,
  snapshot: ReturnType<typeof computeFundingAndOiSnapshot>
) {
  const markPrice = snapshot.median_mark_price_usd;
  const entryPrice = input.entryPriceUsd ?? markPrice;

  if (input.stopLossPriceUsd !== undefined) {
    if (input.side === "LONG" && input.stopLossPriceUsd >= entryPrice) {
      throw new ToolError({
        code: "INVALID_INPUT",
        message: "Invalid LONG stopLossPriceUsd: must be strictly below entryPriceUsd.",
        recoveryHint: "Set stopLossPriceUsd below entryPriceUsd for LONG positions.",
        retryable: false
      });
    }
    if (input.side === "SHORT" && input.stopLossPriceUsd <= entryPrice) {
      throw new ToolError({
        code: "INVALID_INPUT",
        message: "Invalid SHORT stopLossPriceUsd: must be strictly above entryPriceUsd.",
        recoveryHint: "Set stopLossPriceUsd above entryPriceUsd for SHORT positions.",
        retryable: false
      });
    }
  }

  const mmr = 0.005; // 0.5% conservative maintenance margin buffer
  const marginFraction = Math.max(0.005, 1 / input.leverage - mmr);
  const estLiqPrice =
    input.side === "LONG"
      ? Math.max(0, entryPrice * (1 - marginFraction))
      : entryPrice * (1 + marginFraction);

  const entryToLiqPct =
    Math.round((Math.abs(entryPrice - estLiqPrice) / entryPrice) * 10000) / 100;

  const rawLiveDistPct =
    input.side === "LONG"
      ? markPrice <= estLiqPrice
        ? 0
        : ((markPrice - estLiqPrice) / markPrice) * 100
      : markPrice >= estLiqPrice
        ? 0
        : ((estLiqPrice - markPrice) / markPrice) * 100;
  const distToLiqPct = Math.round(rawLiveDistPct * 100) / 100;
  const isImminentOrPast =
    distToLiqPct <= 0 ||
    (input.side === "LONG" && markPrice <= estLiqPrice) ||
    (input.side === "SHORT" && markPrice >= estLiqPrice);

  let stopLossRiskPct: number | null = null;
  if (input.stopLossPriceUsd) {
    const movePct =
      input.side === "LONG"
        ? Math.max(0, (entryPrice - input.stopLossPriceUsd) / entryPrice)
        : Math.max(0, (input.stopLossPriceUsd - entryPrice) / entryPrice);
    const lossUsd = input.positionNotionalUsd * movePct;
    stopLossRiskPct = Math.round((lossUsd / input.accountEquityUsd) * 10000) / 100;
  }

  // Funding cost (+) or yield (-) over 24h (3 intervals) & 7d
  const signedFundingFactor = input.side === "LONG" ? 1 : -1;
  const funding24hUsd =
    Math.round(
      input.positionNotionalUsd * (snapshot.avg_funding_8h_pct / 100) * 3 * signedFundingFactor * 100
    ) / 100;
  const funding7dUsd = Math.round(funding24hUsd * 7 * 100) / 100;

  const warnings: string[] = [];
  if (isImminentOrPast) warnings.push("IMMINENT_OR_PAST_LIQUIDATION");
  if (distToLiqPct < 8) warnings.push("TIGHT_LIQUIDATION_DISTANCE_LT_8PCT");
  if (stopLossRiskPct !== null && stopLossRiskPct > input.maxAccountRiskPct) {
    warnings.push("EXCEEDS_MAX_ACCOUNT_RISK_CAP");
  }
  if (!input.stopLossPriceUsd && input.positionNotionalUsd / input.accountEquityUsd > 2) {
    warnings.push("NO_STOP_LOSS_WITH_HIGH_NOTIONAL");
  }
  if (
    (input.side === "LONG" && snapshot.crowding_regime === "EXTREME_LONG") ||
    (input.side === "SHORT" && snapshot.crowding_regime === "EXTREME_SHORT")
  ) {
    warnings.push("CROWDED_FUNDING_SIDE");
  }

  let verdict: "ALLOW" | "REDUCE_SIZE" | "BLOCK" = "ALLOW";
  if (
    isImminentOrPast ||
    (stopLossRiskPct !== null && stopLossRiskPct > input.maxAccountRiskPct * 1.5) ||
    distToLiqPct < 4
  ) {
    verdict = "BLOCK";
  } else if (warnings.length > 0) {
    verdict = "REDUCE_SIZE";
  }

  const maxRiskUsd = input.accountEquityUsd * (input.maxAccountRiskPct / 100);
  const stopMovePct = input.stopLossPriceUsd
    ? Math.max(0.005, Math.abs(entryPrice - input.stopLossPriceUsd) / entryPrice)
    : 0.02; // conservative 2% assumed stop if omitted
  const maxSafeNotionalUsd = Math.round((maxRiskUsd / stopMovePct) * 100) / 100;

  return {
    ok: true as const,
    available: true as const,
    symbol: snapshot.symbol,
    side: input.side,
    risk_verdict: verdict,
    entry_price_usd: entryPrice,
    median_mark_price_usd: markPrice,
    estimated_liquidation_price_usd: Math.round(estLiqPrice * 10000) / 10000,
    entry_to_liquidation_pct: entryToLiqPct,
    distance_to_liquidation_pct: distToLiqPct,
    stop_loss_account_risk_pct: stopLossRiskPct,
    max_account_risk_pct: input.maxAccountRiskPct,
    max_safe_notional_usd: maxSafeNotionalUsd,
    funding_24h_usd: funding24hUsd,
    funding_7d_usd: funding7dUsd,
    crowding_regime: snapshot.crowding_regime,
    warnings,
    sources_count: snapshot.sources_count
  };
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function auditPortfolioRiskShield(
  input: z.infer<typeof PortfolioAuditInputSchema>,
  snapshotsBySymbol: Map<string, ReturnType<typeof computeFundingAndOiSnapshot>>
) {
  let grossNotionalUsd = 0;
  let signedNotionalUsd = 0;
  let dailyFundingCostUsd = 0;
  let majorLongUsd = 0;
  let majorShortUsd = 0;

  const evaluatedPositions = input.positions.map((p) => {
    const sym = p.symbol.toUpperCase();
    const snap = snapshotsBySymbol.get(sym)!;
    const sign = p.side === "LONG" ? 1 : -1;
    grossNotionalUsd += p.notionalUsd;
    signedNotionalUsd += p.notionalUsd * sign;
    const fund24h = p.notionalUsd * (snap.avg_funding_8h_pct / 100) * 3 * sign;
    dailyFundingCostUsd += fund24h;
    if (sym === "BTC" || sym === "ETH" || sym === "SOL") {
      if (p.side === "LONG") majorLongUsd += p.notionalUsd;
      else majorShortUsd += p.notionalUsd;
    }
    return {
      symbol: sym,
      side: p.side,
      notional_usd: p.notionalUsd,
      leverage: p.leverage,
      mark_price_usd: snap.median_mark_price_usd,
      avg_funding_8h_pct: snap.avg_funding_8h_pct,
      crowding_regime: snap.crowding_regime,
      est_daily_funding_usd: Math.round(fund24h * 100) / 100
    };
  });

  const effectiveGrossLeverage =
    Math.round((grossNotionalUsd / input.accountEquityUsd) * 100) / 100;
  const netExposurePct =
    Math.round((Math.abs(signedNotionalUsd) / input.accountEquityUsd) * 10000) / 100;
  const sameSideMajorUsd = Math.max(majorLongUsd, majorShortUsd);
  const correlationClusterPct =
    grossNotionalUsd > 0 ? Math.round((sameSideMajorUsd / grossNotionalUsd) * 10000) / 100 : 0;

  const shock5PctUsd = Math.round(Math.abs(signedNotionalUsd) * 0.05 * 100) / 100;
  const shock10PctUsd = Math.round(Math.abs(signedNotionalUsd) * 0.1 * 100) / 100;
  const killSwitchTriggered = input.dailyDrawdownPct <= input.maxDailyDrawdownPct;
  const maxPositionLeverage = Math.max(...input.positions.map((p) => p.leverage));

  const alerts: string[] = [];
  if (killSwitchTriggered) alerts.push("DAILY_DRAWDOWN_KILL_SWITCH_TRIGGERED");
  if (maxPositionLeverage >= 50) alerts.push("EXTREME_POSITION_LEVERAGE_GTE_50X");
  else if (maxPositionLeverage >= 20) alerts.push("HIGH_POSITION_LEVERAGE_GTE_20X");
  if (effectiveGrossLeverage > 5) alerts.push("HIGH_GROSS_LEVERAGE_GT_5X");
  if (correlationClusterPct >= 75 && grossNotionalUsd > input.accountEquityUsd * 1.5) {
    alerts.push("HIGH_CORRELATED_MAJORS_CONCENTRATION");
  }
  if (dailyFundingCostUsd > input.accountEquityUsd * 0.003) {
    alerts.push("ELEVATED_DAILY_FUNDING_BLEED");
  }

  const shieldVerdict: "SAFE" | "CAUTION" | "CRITICAL_REDUCE" =
    killSwitchTriggered || effectiveGrossLeverage > 8 || maxPositionLeverage >= 50
      ? "CRITICAL_REDUCE"
      : alerts.length > 0 || maxPositionLeverage >= 20
        ? "CAUTION"
        : "SAFE";

  const checkedAt = new Date().toISOString();
  const receiptDigest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      JSON.stringify({
        shieldVerdict,
        grossNotionalUsd,
        effectiveGrossLeverage,
        maxPositionLeverage,
        killSwitchTriggered,
        checkedAt
      })
    )
  );

  return {
    ok: true as const,
    available: true as const,
    shield_verdict: shieldVerdict,
    daily_drawdown_kill_switch_triggered: killSwitchTriggered,
    daily_drawdown_pct: input.dailyDrawdownPct,
    max_daily_drawdown_pct: input.maxDailyDrawdownPct,
    account_equity_usd: input.accountEquityUsd,
    gross_notional_usd: Math.round(grossNotionalUsd * 100) / 100,
    net_signed_notional_usd: Math.round(signedNotionalUsd * 100) / 100,
    effective_gross_leverage: effectiveGrossLeverage,
    max_position_leverage: maxPositionLeverage,
    net_directional_exposure_pct: netExposurePct,
    correlated_majors_concentration_pct: correlationClusterPct,
    estimated_daily_funding_usd: Math.round(dailyFundingCostUsd * 100) / 100,
    stress_test_5pct_move_usd: shock5PctUsd,
    stress_test_10pct_move_usd: shock10PctUsd,
    alerts,
    positions: evaluatedPositions,
    receipt_sha256: toHex(receiptDigest),
    checked_at: checkedAt
  };
}

export function computeFundingArbitrageScanner(
  entries: Array<{ symbol: string; feeds: ExchangePerpFeed[]; cached: boolean; observedAt?: string }>,
  minSpreadBps = 0
) {
  const servedAt = new Date().toISOString();
  const servedMs = Date.parse(servedAt);

  const opportunities = entries
    .filter((entry) => entry.feeds.length >= 2)
    .map((entry) => {
      let minFeed = entry.feeds[0]!;
      let maxFeed = entry.feeds[0]!;
      for (const feed of entry.feeds) {
        if (feed.fundingRate8hPct < minFeed.fundingRate8hPct) minFeed = feed;
        if (feed.fundingRate8hPct > maxFeed.fundingRate8hPct) maxFeed = feed;
      }
      const minF = minFeed.fundingRate8hPct;
      const maxF = maxFeed.fundingRate8hPct;
      const spread_8h_bps = Math.round((maxF - minF) * 100 * 100) / 100;
      const annualized_carry_pct = Math.round((maxF - minF) * 3 * 365 * 100) / 100;
      const source_observed_at =
        entry.observedAt ??
        entry.feeds.find((f) => typeof f.observedAt === "string")?.observedAt ??
        servedAt;
      const observedMs = Date.parse(source_observed_at);
      const cache_age_seconds =
        Number.isFinite(observedMs) && Number.isFinite(servedMs)
          ? Math.max(0, Math.round((servedMs - observedMs) / 1000))
          : 0;

      return {
        symbol: entry.symbol,
        long_exchange: minFeed.exchange,
        short_exchange: maxFeed.exchange,
        long_funding_8h_pct: minF,
        short_funding_8h_pct: maxF,
        spread_8h_bps,
        annualized_carry_pct,
        exchanges_count: entry.feeds.length,
        cached: entry.cached,
        source_observed_at,
        cache_age_seconds
      };
    })
    .filter((opp) => opp.spread_8h_bps >= minSpreadBps)
    .sort((a, b) => b.spread_8h_bps - a.spread_8h_bps);

  const data_quality_notes: string[] = [];
  if (entries.some((e) => e.feeds.some((f) => f.exchange === "deribit"))) {
    data_quality_notes.push(
      "Deribit get_book_summary_by_instrument open_interest reflects an official 8-hour lag."
    );
  }

  return {
    ok: true as const,
    available: true as const,
    opportunities,
    scanned_symbols_count: entries.length,
    opportunities_count: opportunities.length,
    top_opportunity: opportunities[0] ?? null,
    served_at: servedAt,
    data_quality_notes
  };
}

export function computePerpMarketPulse(
  entries: Array<{ symbol: string; feeds: ExchangePerpFeed[]; cached: boolean; observedAt?: string }>
) {
  const servedAt = new Date().toISOString();
  const assets = entries
    .filter((e) => e.feeds.length > 0)
    .map((entry) => {
      const markPrices = entry.feeds.map((f) => f.markPriceUsd);
      const fundings = entry.feeds.map((f) => f.fundingRate8hPct);
      const avgFunding = fundings.reduce((s, v) => s + v, 0) / fundings.length;
      const spreadBps = (Math.max(...fundings) - Math.min(...fundings)) * 100;
      const totalOi = entry.feeds.reduce((s, f) => s + (f.openInterestUsd ?? 0), 0);

      return {
        symbol: entry.symbol,
        median_mark_price_usd: Math.round(median(markPrices) * 10000) / 10000,
        avg_funding_8h_pct: Math.round(avgFunding * 100000) / 100000,
        annualized_funding_pct: Math.round(avgFunding * 3 * 365 * 100) / 100,
        funding_spread_bps: Math.round(spreadBps * 100) / 100,
        total_observed_oi_usd: Math.round(totalOi * 100) / 100,
        crowding_regime: classifyCrowdingRegime(avgFunding),
        sources_count: entry.feeds.length
      };
    });

  const avgFundingAll =
    assets.length > 0
      ? Math.round((assets.reduce((s, a) => s + a.avg_funding_8h_pct, 0) / assets.length) * 100000) / 100000
      : 0;
  const totalOiAll = Math.round(assets.reduce((s, a) => s + a.total_observed_oi_usd, 0) * 100) / 100;

  const market_bias: "LONG_CROWDED" | "SHORT_CROWDED" | "BALANCED" =
    avgFundingAll >= 0.015 ? "LONG_CROWDED" : avgFundingAll <= -0.015 ? "SHORT_CROWDED" : "BALANCED";

  const topCrowded =
    [...assets].sort((a, b) => Math.abs(b.avg_funding_8h_pct) - Math.abs(a.avg_funding_8h_pct))[0] ?? null;

  const arbSummary = computeFundingArbitrageScanner(entries, 0);
  const data_quality_notes: string[] = [];
  if (entries.some((e) => e.feeds.some((f) => f.exchange === "deribit"))) {
    data_quality_notes.push(
      "Deribit get_book_summary_by_instrument open_interest reflects an official 8-hour lag."
    );
  }

  return {
    ok: true as const,
    available: true as const,
    market_bias,
    avg_funding_8h_pct: avgFundingAll,
    total_observed_oi_usd: totalOiAll,
    top_crowded_symbol: topCrowded?.symbol ?? null,
    top_arb_pair: arbSummary.top_opportunity,
    assets,
    scanned_symbols_count: assets.length,
    served_at: servedAt,
    data_quality_notes
  };
}

export function computeExtremeFundingAlerts(
  entries: Array<{ symbol: string; feeds: ExchangePerpFeed[]; cached: boolean; observedAt?: string }>,
  opts: { minAbsFunding8hPct?: number; minSpreadBps?: number } = {}
) {
  const servedAt = new Date().toISOString();
  const minAbs = opts.minAbsFunding8hPct ?? 0.01;
  const minSpread = opts.minSpreadBps ?? 0.5;

  const alerts: Array<{
    symbol: string;
    signal: "CROWDED_LONG_FADE" | "SHORT_SQUEEZE_RISK" | "FUNDING_ARB_SPREAD";
    avg_funding_8h_pct: number;
    annualized_funding_pct: number;
    spread_8h_bps: number;
    suggested_action: string;
  }> = [];

  for (const entry of entries) {
    if (entry.feeds.length === 0) continue;
    const fundings = entry.feeds.map((f) => f.fundingRate8hPct);
    const avgFunding = Math.round((fundings.reduce((s, v) => s + v, 0) / fundings.length) * 100000) / 100000;
    const annualized = Math.round(avgFunding * 3 * 365 * 100) / 100;
    const spreadBps = Math.round((Math.max(...fundings) - Math.min(...fundings)) * 100 * 100) / 100;

    if (avgFunding >= minAbs) {
      alerts.push({
        symbol: entry.symbol,
        signal: "CROWDED_LONG_FADE",
        avg_funding_8h_pct: avgFunding,
        annualized_funding_pct: annualized,
        spread_8h_bps: spreadBps,
        suggested_action: `Avoid chasing ${entry.symbol} longs; evaluate short carry or tighter stop-loss.`
      });
    } else if (avgFunding <= -minAbs) {
      alerts.push({
        symbol: entry.symbol,
        signal: "SHORT_SQUEEZE_RISK",
        avg_funding_8h_pct: avgFunding,
        annualized_funding_pct: annualized,
        spread_8h_bps: spreadBps,
        suggested_action: `Elevated negative funding on ${entry.symbol}; monitor for short squeeze.`
      });
    } else if (entry.feeds.length >= 2 && spreadBps >= minSpread) {
      alerts.push({
        symbol: entry.symbol,
        signal: "FUNDING_ARB_SPREAD",
        avg_funding_8h_pct: avgFunding,
        annualized_funding_pct: annualized,
        spread_8h_bps: spreadBps,
        suggested_action: `Run get_funding_arbitrage_scanner on ${entry.symbol} for delta-neutral leg pair.`
      });
    }
  }

  alerts.sort(
    (a, b) =>
      Math.max(Math.abs(b.avg_funding_8h_pct) * 100, b.spread_8h_bps) -
      Math.max(Math.abs(a.avg_funding_8h_pct) * 100, a.spread_8h_bps)
  );

  const alert_level: "CALM" | "ELEVATED" | "EXTREME" =
    alerts.some((a) => Math.abs(a.avg_funding_8h_pct) >= 0.05)
      ? "EXTREME"
      : alerts.length > 0
        ? "ELEVATED"
        : "CALM";

  const data_quality_notes: string[] = [];
  if (entries.some((e) => e.feeds.some((f) => f.exchange === "deribit"))) {
    data_quality_notes.push(
      "Deribit get_book_summary_by_instrument open_interest reflects an official 8-hour lag."
    );
  }

  return {
    ok: true as const,
    available: true as const,
    alert_level,
    alerts,
    scanned_symbols_count: entries.length,
    alerts_count: alerts.length,
    served_at: servedAt,
    data_quality_notes
  };
}
