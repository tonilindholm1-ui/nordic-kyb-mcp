import {
  type CanonicalServiceMeta,
  type CanonicalToolSpec
} from "@jarvis-marketplace/mcp-kit";

export const CRYPTO_RISK_SERVICE_VERSION = "0.5.1";
export const CRYPTO_RISK_PRICE_VERSION = "2026-12-17";

export const CRYPTO_RISK_SERVICE_META: CanonicalServiceMeta = {
  serviceId: "crypto-risk-shield-mcp",
  serviceName: "Heimo Studio — Crypto Risk & Liquidation Shield MCP",
  version: CRYPTO_RISK_SERVICE_VERSION,
  provider: "Heimo Studio (Nordic Verify)",
  description:
    "Live multi-exchange crypto perpetual funding, open interest, liquidation risk, funding arbitrage scanner, and -3.0% daily drawdown shield API for AI agents.",
  tags: ["crypto", "risk", "funding", "arbitrage", "liquidation", "hyperliquid", "okx", "deribit", "mcp", "x402"],
  apifyUrl: "https://apify.com/nordic-verify",
  freeWebToolUrl: "https://risk.heimostudio.com/",
  iconUrl: "https://heimostudio.com/icons/risk.svg"
};

export const CRYPTO_RISK_CANONICAL_TOOLS: readonly CanonicalToolSpec[] = [
  {
    name: "check_risk_coverage",
    description:
      "FREE ($0.00). List supported crypto perpetual symbols, live exchanges (Hyperliquid, OKX, Deribit), and Jarvis Risk Shield thresholds.",
    priceUsd: 0,
    priceVersion: CRYPTO_RISK_PRICE_VERSION,
    tags: ["crypto", "coverage", "free", "risk"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    serviceMeta: CRYPTO_RISK_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Optional ticker symbol to check (e.g. BTC, ETH, SOL)." }
      }
    },
    outputSchema: {
      type: "object",
      required: [
        "ok",
        "symbol",
        "supportedSymbols",
        "exchanges",
        "defaultMaxAccountRiskPct",
        "defaultDailyDrawdownKillSwitchPct",
        "policyVersion",
        "pricingUsd"
      ],
      properties: {
        ok: { type: "boolean" },
        symbol: { type: ["string", "null"] },
        supportedSymbols: { type: "array", items: { type: "string" } },
        exchanges: { type: "array", items: { type: "string" } },
        defaultMaxAccountRiskPct: { type: "number" },
        defaultDailyDrawdownKillSwitchPct: { type: "number" },
        policyVersion: { type: "string" },
        buildSha: { type: ["string", "null"] },
        pricingUsd: {
          type: "object",
          properties: {
            check_risk_coverage: { type: "number" },
            get_perp_market_pulse: { type: "number" },
            get_extreme_funding_alerts: { type: "number" },
            get_funding_and_oi_snapshot: { type: "number" },
            evaluate_position_liquidation_risk: { type: "number" },
            portfolio_risk_shield_audit: { type: "number" },
            get_funding_arbitrage_scanner: { type: "number" }
          }
        },
        next_recommended_paid_call: { type: "object" }
      }
    },
    exampleInput: { symbol: "BTC" },
    exampleOutput: {
      ok: true,
      symbol: "BTC",
      supportedSymbols: ["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"],
      exchanges: ["hyperliquid", "okx", "deribit"],
      defaultMaxAccountRiskPct: 1.0,
      defaultDailyDrawdownKillSwitchPct: -3.0,
      policyVersion: "2026-12-17",
      buildSha: null,
      pricingUsd: {
        check_risk_coverage: 0,
        get_funding_and_oi_snapshot: 0.01,
        evaluate_position_liquidation_risk: 0.02,
        portfolio_risk_shield_audit: 0.05,
        get_funding_arbitrage_scanner: 0.02
      }
    },
    negativeExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Unsupported symbol: UNKNOWN",
        recoveryHint: "Use one of BTC, ETH, SOL, ARB, SUI, HYPE.",
        retryable: false
      }
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Unknown tool: check_risk_unknown",
        recoveryHint: "Call tools/list to inspect available tools.",
        retryable: false
      }
    }
  },
  {
    name: "get_funding_and_oi_snapshot",
    description:
      "PAID ($0.01 USDC). Live cross-exchange perpetual funding rate (8h & annualized), spread bps, median mark price, open interest USD, and crowding regime ($0.00 on total outage).",
    priceUsd: 0.01,
    priceVersion: CRYPTO_RISK_PRICE_VERSION,
    tags: ["crypto", "funding", "open-interest", "hyperliquid", "okx", "deribit"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: CRYPTO_RISK_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Crypto base ticker symbol (e.g. BTC, ETH, SOL, ARB, SUI)." }
      },
      required: ["symbol"]
    },
    outputSchema: {
      type: "object",
      required: [
        "ok",
        "available",
        "symbol",
        "median_mark_price_usd",
        "avg_funding_8h_pct",
        "annualized_funding_pct",
        "funding_spread_bps",
        "total_observed_oi_usd",
        "crowding_regime",
        "sources_count",
        "data_sources",
        "cached",
        "source_observed_at",
        "served_at",
        "cache_age_seconds",
        "data_quality_notes"
      ],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        symbol: { type: "string" },
        median_mark_price_usd: { type: "number" },
        avg_funding_8h_pct: { type: "number" },
        annualized_funding_pct: { type: "number" },
        funding_spread_bps: { type: "number" },
        total_observed_oi_usd: { type: "number" },
        crowding_regime: {
          type: "string",
          enum: ["EXTREME_LONG", "ELEVATED_LONG", "NEUTRAL", "ELEVATED_SHORT", "EXTREME_SHORT"]
        },
        sources_count: { type: "integer" },
        data_sources: { type: "array", items: { type: "object" } },
        cached: { type: "boolean" },
        source_observed_at: { type: "string" },
        served_at: { type: "string" },
        cache_age_seconds: { type: "integer" },
        data_quality_notes: { type: "array", items: { type: "string" } }
      }
    },
    exampleInput: { symbol: "BTC" },
    exampleOutput: {
      ok: true,
      available: true,
      symbol: "BTC",
      median_mark_price_usd: 90000,
      avg_funding_8h_pct: 0.01,
      annualized_funding_pct: 10.95,
      funding_spread_bps: 0.5,
      total_observed_oi_usd: 1450000000,
      crowding_regime: "NEUTRAL",
      sources_count: 3,
      data_sources: [{ exchange: "hyperliquid", markPriceUsd: 90000, fundingRate8hPct: 0.01, openInterestUsd: 900000000 }],
      cached: false,
      source_observed_at: "2026-12-17T12:00:00.000Z",
      served_at: "2026-12-17T12:00:00.100Z",
      cache_age_seconds: 0,
      data_quality_notes: ["Deribit get_book_summary_by_instrument open_interest reflects an official 8-hour lag."]
    },
    negativeExampleOutput: {
      ok: true,
      available: true,
      symbol: "DOGE",
      median_mark_price_usd: 0.35,
      avg_funding_8h_pct: 0.06,
      annualized_funding_pct: 65.7,
      funding_spread_bps: 2.1,
      total_observed_oi_usd: 210000000,
      crowding_regime: "EXTREME_LONG",
      sources_count: 2,
      data_sources: [{ exchange: "hyperliquid", markPriceUsd: 0.35, fundingRate8hPct: 0.06, openInterestUsd: 120000000 }],
      cached: false,
      source_observed_at: "2026-12-17T12:00:00.000Z",
      served_at: "2026-12-17T12:00:00.100Z",
      cache_age_seconds: 0,
      data_quality_notes: []
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "UPSTREAM_UNAVAILABLE",
        message: "All upstream exchange feeds failed for BTC.",
        recoveryHint: "Retry shortly; $0.00 charged on total exchange outage.",
        retryable: true
      }
    }
  },
  {
    name: "evaluate_position_liquidation_risk",
    description:
      "PAID ($0.02 USDC). Deterministic pre-trade liquidation distance, 24h/7d funding carry, 1% account risk-cap check, and ALLOW/REDUCE_SIZE/BLOCK verdict using live exchange feeds.",
    priceUsd: 0.02,
    priceVersion: CRYPTO_RISK_PRICE_VERSION,
    tags: ["crypto", "liquidation", "position-sizing", "risk-gate"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: CRYPTO_RISK_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Crypto perpetual ticker (e.g. BTC, ETH, SOL)." },
        side: { type: "string", enum: ["LONG", "SHORT"], description: "Position direction: LONG or SHORT." },
        accountEquityUsd: { type: "number", description: "Total trading account equity in USD." },
        positionNotionalUsd: { type: "number", description: "Proposed or open position notional size in USD." },
        leverage: { type: "number", description: "Effective position leverage (1-100)." },
        entryPriceUsd: { type: "number", description: "Optional entry price USD (defaults to live median mark price)." },
        stopLossPriceUsd: { type: "number", description: "Optional stop-loss price USD for exact account risk % calculation." },
        maxAccountRiskPct: { type: "number", default: 1.0, description: "Max allowed account risk % per trade (default 1.0%)." }
      },
      required: ["symbol", "side", "accountEquityUsd", "positionNotionalUsd", "leverage"]
    },
    outputSchema: {
      type: "object",
      required: [
        "ok",
        "available",
        "symbol",
        "side",
        "risk_verdict",
        "entry_price_usd",
        "median_mark_price_usd",
        "estimated_liquidation_price_usd",
        "entry_to_liquidation_pct",
        "distance_to_liquidation_pct",
        "stop_loss_account_risk_pct",
        "max_account_risk_pct",
        "max_safe_notional_usd",
        "funding_24h_usd",
        "funding_7d_usd",
        "crowding_regime",
        "warnings",
        "sources_count"
      ],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        symbol: { type: "string" },
        side: { type: "string", enum: ["LONG", "SHORT"] },
        risk_verdict: { type: "string", enum: ["ALLOW", "REDUCE_SIZE", "BLOCK"] },
        entry_price_usd: { type: "number" },
        median_mark_price_usd: { type: "number" },
        estimated_liquidation_price_usd: { type: "number" },
        entry_to_liquidation_pct: { type: "number" },
        distance_to_liquidation_pct: { type: "number" },
        stop_loss_account_risk_pct: { type: ["number", "null"] },
        max_account_risk_pct: { type: "number" },
        max_safe_notional_usd: { type: "number" },
        funding_24h_usd: { type: "number" },
        funding_7d_usd: { type: "number" },
        crowding_regime: { type: "string" },
        warnings: { type: "array", items: { type: "string" } },
        sources_count: { type: "integer" }
      }
    },
    exampleInput: {
      symbol: "BTC",
      side: "LONG",
      accountEquityUsd: 10000,
      positionNotionalUsd: 5000,
      leverage: 5
    },
    exampleOutput: {
      ok: true,
      available: true,
      symbol: "BTC",
      side: "LONG",
      risk_verdict: "ALLOW",
      entry_price_usd: 90000,
      median_mark_price_usd: 90000,
      estimated_liquidation_price_usd: 72450,
      entry_to_liquidation_pct: 19.5,
      distance_to_liquidation_pct: 19.5,
      stop_loss_account_risk_pct: null,
      max_account_risk_pct: 1.0,
      max_safe_notional_usd: 5000,
      funding_24h_usd: 1.5,
      funding_7d_usd: 10.5,
      crowding_regime: "NEUTRAL",
      warnings: [],
      sources_count: 3
    },
    negativeExampleOutput: {
      ok: true,
      available: true,
      symbol: "BTC",
      side: "LONG",
      risk_verdict: "BLOCK",
      entry_price_usd: 90000,
      median_mark_price_usd: 90000,
      estimated_liquidation_price_usd: 81450,
      entry_to_liquidation_pct: 9.5,
      distance_to_liquidation_pct: 9.5,
      stop_loss_account_risk_pct: 4.0,
      max_account_risk_pct: 1.0,
      max_safe_notional_usd: 5000,
      funding_24h_usd: 6.0,
      funding_7d_usd: 42.0,
      crowding_regime: "NEUTRAL",
      warnings: ["EXCEEDS_MAX_ACCOUNT_RISK_CAP"],
      sources_count: 3
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Invalid LONG stopLossPriceUsd: must be strictly below entryPriceUsd.",
        recoveryHint: "Set stopLossPriceUsd below entryPriceUsd for LONG positions.",
        retryable: false
      }
    }
  },
  {
    name: "portfolio_risk_shield_audit",
    description:
      "PAID ($0.05 USDC). Multi-position crypto leverage, correlated majors concentration, daily funding bleed, -5%/-10% shock stress test, -3% drawdown kill-switch & SHA-256 receipt.",
    priceUsd: 0.05,
    priceVersion: CRYPTO_RISK_PRICE_VERSION,
    tags: ["crypto", "portfolio", "audit", "drawdown", "stress-test"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: CRYPTO_RISK_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        accountEquityUsd: { type: "number", description: "Total crypto portfolio equity in USD." },
        dailyDrawdownPct: { type: "number", default: 0, description: "Current daily PnL % (e.g. -1.5 or -3.2)." },
        maxDailyDrawdownPct: { type: "number", default: -3.0, description: "Hard daily drawdown kill-switch % (default -3.0%)." },
        positions: {
          type: "array",
          description: "Array of 1 to 12 perpetual positions (symbol, side, notionalUsd, leverage).",
          items: {
            type: "object",
            properties: {
              symbol: { type: "string", description: "Crypto ticker (e.g. BTC, ETH, SOL)." },
              side: { type: "string", enum: ["LONG", "SHORT"], description: "Position direction." },
              notionalUsd: { type: "number", description: "Position notional value in USD." },
              leverage: { type: "number", description: "Position leverage." }
            },
            required: ["symbol", "side", "notionalUsd", "leverage"]
          }
        }
      },
      required: ["accountEquityUsd", "positions"]
    },
    outputSchema: {
      type: "object",
      required: [
        "ok",
        "available",
        "shield_verdict",
        "daily_drawdown_kill_switch_triggered",
        "daily_drawdown_pct",
        "max_daily_drawdown_pct",
        "account_equity_usd",
        "gross_notional_usd",
        "net_signed_notional_usd",
        "effective_gross_leverage",
        "max_position_leverage",
        "net_directional_exposure_pct",
        "correlated_majors_concentration_pct",
        "estimated_daily_funding_usd",
        "stress_test_5pct_move_usd",
        "stress_test_10pct_move_usd",
        "alerts",
        "positions",
        "receipt_sha256",
        "checked_at"
      ],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        shield_verdict: { type: "string", enum: ["SAFE", "CAUTION", "CRITICAL_REDUCE"] },
        daily_drawdown_kill_switch_triggered: { type: "boolean" },
        daily_drawdown_pct: { type: "number" },
        max_daily_drawdown_pct: { type: "number" },
        account_equity_usd: { type: "number" },
        gross_notional_usd: { type: "number" },
        net_signed_notional_usd: { type: "number" },
        effective_gross_leverage: { type: "number" },
        max_position_leverage: { type: "number" },
        net_directional_exposure_pct: { type: "number" },
        correlated_majors_concentration_pct: { type: "number" },
        estimated_daily_funding_usd: { type: "number" },
        stress_test_5pct_move_usd: { type: "number" },
        stress_test_10pct_move_usd: { type: "number" },
        alerts: { type: "array", items: { type: "string" } },
        positions: { type: "array", items: { type: "object" } },
        receipt_sha256: { type: "string" },
        checked_at: { type: "string" }
      }
    },
    exampleInput: {
      accountEquityUsd: 10000,
      dailyDrawdownPct: -0.5,
      positions: [
        { symbol: "BTC", side: "LONG", notionalUsd: 5000, leverage: 5 },
        { symbol: "ETH", side: "LONG", notionalUsd: 3000, leverage: 3 }
      ]
    },
    exampleOutput: {
      ok: true,
      available: true,
      shield_verdict: "SAFE",
      daily_drawdown_kill_switch_triggered: false,
      daily_drawdown_pct: -0.5,
      max_daily_drawdown_pct: -3.0,
      account_equity_usd: 10000,
      gross_notional_usd: 8000,
      net_signed_notional_usd: 8000,
      effective_gross_leverage: 0.8,
      max_position_leverage: 5,
      net_directional_exposure_pct: 80,
      correlated_majors_concentration_pct: 100,
      estimated_daily_funding_usd: 2.4,
      stress_test_5pct_move_usd: 400,
      stress_test_10pct_move_usd: 800,
      alerts: [],
      positions: [
        { symbol: "BTC", side: "LONG", notional_usd: 5000, leverage: 5, mark_price_usd: 90000, avg_funding_8h_pct: 0.01, crowding_regime: "NEUTRAL", est_daily_funding_usd: 1.5 }
      ],
      receipt_sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      checked_at: "2026-12-17T12:00:00.000Z"
    },
    negativeExampleOutput: {
      ok: true,
      available: true,
      shield_verdict: "CRITICAL_REDUCE",
      daily_drawdown_kill_switch_triggered: true,
      daily_drawdown_pct: -3.2,
      max_daily_drawdown_pct: -3.0,
      account_equity_usd: 10000,
      gross_notional_usd: 8000,
      net_signed_notional_usd: 8000,
      effective_gross_leverage: 0.8,
      max_position_leverage: 5,
      net_directional_exposure_pct: 80,
      correlated_majors_concentration_pct: 100,
      estimated_daily_funding_usd: 2.4,
      stress_test_5pct_move_usd: 400,
      stress_test_10pct_move_usd: 800,
      alerts: ["DAILY_DRAWDOWN_KILL_SWITCH_TRIGGERED"],
      positions: [],
      receipt_sha256: "8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4",
      checked_at: "2026-12-17T12:00:00.000Z"
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Invalid parameters: positions: Array must contain at least 1 element(s)",
        recoveryHint: "Provide accountEquityUsd and 1..12 positions.",
        retryable: false
      }
    }
  },
  {
    name: "get_funding_arbitrage_scanner",
    description:
      "PAID ($0.02 USDC). Scan 2-10 crypto perpetual symbols across Hyperliquid, OKX, and Deribit to rank cross-exchange delta-neutral funding arbitrage spreads (8h bps & annualized carry %).",
    priceUsd: 0.02,
    priceVersion: CRYPTO_RISK_PRICE_VERSION,
    tags: ["crypto", "funding", "arbitrage", "scanner", "delta-neutral", "carry"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: CRYPTO_RISK_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        symbols: {
          type: "array",
          items: { type: "string" },
          minItems: 2,
          maxItems: 10,
          default: ["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"],
          description: "2 to 10 crypto perpetual base ticker symbols to scan."
        },
        minSpreadBps: {
          type: "number",
          minimum: 0,
          maximum: 10000,
          default: 0,
          description: "Optional minimum 8h funding spread threshold in basis points (default 0)."
        }
      }
    },
    outputSchema: {
      type: "object",
      required: [
        "ok",
        "available",
        "opportunities",
        "scanned_symbols_count",
        "opportunities_count",
        "top_opportunity",
        "served_at",
        "data_quality_notes"
      ],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        opportunities: {
          type: "array",
          items: {
            type: "object",
            required: [
              "symbol",
              "long_exchange",
              "short_exchange",
              "long_funding_8h_pct",
              "short_funding_8h_pct",
              "spread_8h_bps",
              "annualized_carry_pct",
              "exchanges_count",
              "cached",
              "source_observed_at",
              "cache_age_seconds"
            ],
            properties: {
              symbol: { type: "string" },
              long_exchange: { type: "string" },
              short_exchange: { type: "string" },
              long_funding_8h_pct: { type: "number" },
              short_funding_8h_pct: { type: "number" },
              spread_8h_bps: { type: "number" },
              annualized_carry_pct: { type: "number" },
              exchanges_count: { type: "integer" },
              cached: { type: "boolean" },
              source_observed_at: { type: "string" },
              cache_age_seconds: { type: "integer" }
            }
          }
        },
        scanned_symbols_count: { type: "integer" },
        opportunities_count: { type: "integer" },
        top_opportunity: { type: ["object", "null"] },
        served_at: { type: "string" },
        data_quality_notes: { type: "array", items: { type: "string" } }
      }
    },
    exampleInput: {
      symbols: ["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"],
      minSpreadBps: 0.5
    },
    exampleOutput: {
      ok: true,
      available: true,
      opportunities: [
        {
          symbol: "SOL",
          long_exchange: "hyperliquid",
          short_exchange: "okx",
          long_funding_8h_pct: 0.005,
          short_funding_8h_pct: 0.025,
          spread_8h_bps: 2.0,
          annualized_carry_pct: 21.9,
          exchanges_count: 2,
          cached: false,
          source_observed_at: "2026-12-17T12:00:00.000Z",
          cache_age_seconds: 0
        }
      ],
      scanned_symbols_count: 6,
      opportunities_count: 1,
      top_opportunity: {
        symbol: "SOL",
        long_exchange: "hyperliquid",
        short_exchange: "okx",
        long_funding_8h_pct: 0.005,
        short_funding_8h_pct: 0.025,
        spread_8h_bps: 2.0,
        annualized_carry_pct: 21.9,
        exchanges_count: 2,
        cached: false,
        source_observed_at: "2026-12-17T12:00:00.000Z",
        cache_age_seconds: 0
      },
      served_at: "2026-12-17T12:00:00.120Z",
      data_quality_notes: ["Deribit get_book_summary_by_instrument open_interest reflects an official 8-hour lag."]
    },
    negativeExampleOutput: {
      ok: true,
      available: true,
      opportunities: [],
      scanned_symbols_count: 2,
      opportunities_count: 0,
      top_opportunity: null,
      served_at: "2026-12-17T12:00:00.120Z",
      data_quality_notes: []
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "UPSTREAM_UNAVAILABLE",
        message: "No scanned symbols had >= 2 live exchange feeds available for funding arbitrage.",
        recoveryHint: "Retry shortly when at least two exchanges (Hyperliquid, OKX, Deribit) are reachable.",
        retryable: true
      }
    }
  },
  {
    name: "get_perp_market_pulse",
    description:
      "PAID ($0.003 USDC). High-frequency multi-asset perpetual market pulse across Hyperliquid, OKX, and Deribit: market bias, funding, OI, crowding & top arb pair ($0.00 on total outage).",
    priceUsd: 0.003,
    priceVersion: CRYPTO_RISK_PRICE_VERSION,
    tags: ["crypto", "pulse", "funding", "open-interest", "sub-cent"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: CRYPTO_RISK_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        symbols: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 10,
          default: ["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"],
          description: "1 to 10 crypto perpetual base ticker symbols."
        }
      }
    },
    outputSchema: {
      type: "object",
      required: [
        "ok",
        "available",
        "market_bias",
        "avg_funding_8h_pct",
        "total_observed_oi_usd",
        "top_crowded_symbol",
        "top_arb_pair",
        "assets",
        "scanned_symbols_count",
        "served_at",
        "data_quality_notes"
      ],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        market_bias: { type: "string", enum: ["LONG_CROWDED", "SHORT_CROWDED", "BALANCED"] },
        avg_funding_8h_pct: { type: "number" },
        total_observed_oi_usd: { type: "number" },
        top_crowded_symbol: { type: ["string", "null"] },
        top_arb_pair: { type: ["object", "null"] },
        assets: { type: "array", items: { type: "object" } },
        scanned_symbols_count: { type: "integer" },
        served_at: { type: "string" },
        data_quality_notes: { type: "array", items: { type: "string" } }
      }
    },
    exampleInput: { symbols: ["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"] },
    exampleOutput: {
      ok: true,
      available: true,
      market_bias: "BALANCED",
      avg_funding_8h_pct: 0.01,
      total_observed_oi_usd: 1850000000,
      top_crowded_symbol: "SOL",
      top_arb_pair: null,
      assets: [
        {
          symbol: "BTC",
          median_mark_price_usd: 90000,
          avg_funding_8h_pct: 0.01,
          annualized_funding_pct: 10.95,
          funding_spread_bps: 0.5,
          total_observed_oi_usd: 1200000000,
          crowding_regime: "NEUTRAL",
          sources_count: 3
        }
      ],
      scanned_symbols_count: 1,
      served_at: "2026-12-18T08:00:00.000Z",
      data_quality_notes: []
    },
    negativeExampleOutput: {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Invalid parameters: symbols: Array must contain at least 1 element(s)",
        recoveryHint: "Provide 1..10 valid ticker symbols (e.g. ['BTC','ETH','SOL']).",
        retryable: false
      }
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "UPSTREAM_UNAVAILABLE",
        message: "All upstream exchange feeds failed for requested market pulse symbols.",
        recoveryHint: "Retry shortly; $0.00 charged on total exchange outage.",
        retryable: true
      }
    }
  },
  {
    name: "get_extreme_funding_alerts",
    description:
      "PAID ($0.004 USDC). Detect crowded longs, short-squeeze funding regimes, and cross-exchange funding arbitrage alerts across top crypto perpetuals ($0.00 on total outage).",
    priceUsd: 0.004,
    priceVersion: CRYPTO_RISK_PRICE_VERSION,
    tags: ["crypto", "alerts", "funding", "short-squeeze", "sub-cent"],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    serviceMeta: CRYPTO_RISK_SERVICE_META,
    jsonSchema: {
      type: "object",
      properties: {
        symbols: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 10,
          default: ["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"],
          description: "1 to 10 crypto perpetual base ticker symbols."
        },
        minAbsFunding8hPct: {
          type: "number",
          minimum: 0,
          maximum: 10,
          default: 0.01,
          description: "Minimum absolute 8h funding % to trigger crowded/squeeze alert."
        },
        minSpreadBps: {
          type: "number",
          minimum: 0,
          maximum: 10000,
          default: 0.5,
          description: "Minimum 8h funding spread bps to trigger arbitrage spread alert."
        }
      }
    },
    outputSchema: {
      type: "object",
      required: [
        "ok",
        "available",
        "alert_level",
        "alerts",
        "scanned_symbols_count",
        "alerts_count",
        "served_at",
        "data_quality_notes"
      ],
      properties: {
        ok: { type: "boolean" },
        available: { type: "boolean" },
        alert_level: { type: "string", enum: ["CALM", "ELEVATED", "EXTREME"] },
        alerts: { type: "array", items: { type: "object" } },
        scanned_symbols_count: { type: "integer" },
        alerts_count: { type: "integer" },
        served_at: { type: "string" },
        data_quality_notes: { type: "array", items: { type: "string" } }
      }
    },
    exampleInput: {
      symbols: ["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"],
      minAbsFunding8hPct: 0.01,
      minSpreadBps: 0.5
    },
    exampleOutput: {
      ok: true,
      available: true,
      alert_level: "ELEVATED",
      alerts: [
        {
          symbol: "SOL",
          signal: "CROWDED_LONG_FADE",
          avg_funding_8h_pct: 0.025,
          annualized_funding_pct: 27.38,
          spread_8h_bps: 1.5,
          suggested_action: "Avoid chasing SOL longs; evaluate short carry or tighter stop-loss."
        }
      ],
      scanned_symbols_count: 6,
      alerts_count: 1,
      served_at: "2026-12-18T08:00:00.000Z",
      data_quality_notes: []
    },
    negativeExampleOutput: {
      ok: true,
      available: true,
      alert_level: "CALM",
      alerts: [],
      scanned_symbols_count: 6,
      alerts_count: 0,
      served_at: "2026-12-18T08:00:00.000Z",
      data_quality_notes: []
    },
    errorExampleOutput: {
      ok: false,
      error: {
        code: "UPSTREAM_UNAVAILABLE",
        message: "All upstream exchange feeds failed for extreme funding alert scan.",
        recoveryHint: "Retry shortly; $0.00 charged on total exchange outage.",
        retryable: true
      }
    }
  }
];
