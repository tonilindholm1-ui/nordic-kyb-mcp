import { type FactoryToolDefinition } from "@jarvis-marketplace/mcp-kit";

export const CRYPTO_RISK_TOOLS: readonly FactoryToolDefinition[] = [
  {
    name: "check_risk_coverage",
    description:
      "FREE ($0.00). List supported crypto perpetual symbols, live exchanges (Hyperliquid, OKX, Deribit), and Jarvis Risk Shield thresholds.",
    priceUsd: 0,
    jsonSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Optional ticker symbol to check (e.g. BTC, ETH, SOL)." }
      }
    },
    exampleInput: { symbol: "BTC" },
    exampleOutput: {
      ok: true,
      exchanges: ["hyperliquid", "okx", "deribit"],
      defaultMaxAccountRiskPct: 1.0,
      defaultDailyDrawdownKillSwitchPct: -3.0
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    }
  },
  {
    name: "get_funding_and_oi_snapshot",
    description:
      "PAID ($0.01 USDC). Live cross-exchange perpetual funding rate (8h & annualized), spread bps, median mark price, open interest USD, and crowding regime ($0.00 on total outage).",
    priceUsd: 0.01,
    jsonSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Crypto base ticker symbol (e.g. BTC, ETH, SOL, ARB, SUI)." }
      },
      required: ["symbol"]
    },
    exampleInput: { symbol: "BTC" },
    exampleOutput: {
      ok: true,
      symbol: "BTC",
      avg_funding_8h_pct: 0.01,
      crowding_regime: "NEUTRAL",
      sources_count: 3
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }
  },
  {
    name: "evaluate_position_liquidation_risk",
    description:
      "PAID ($0.02 USDC). Deterministic pre-trade liquidation distance, 24h/7d funding carry, 1% account risk-cap check, and ALLOW/REDUCE_SIZE/BLOCK verdict using live exchange feeds.",
    priceUsd: 0.02,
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
    exampleInput: {
      symbol: "BTC",
      side: "LONG",
      accountEquityUsd: 10000,
      positionNotionalUsd: 5000,
      leverage: 5
    },
    exampleOutput: {
      ok: true,
      risk_verdict: "ALLOW",
      distance_to_liquidation_pct: 19.5
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }
  },
  {
    name: "portfolio_risk_shield_audit",
    description:
      "PAID ($0.05 USDC). Multi-position crypto leverage, correlated majors concentration, daily funding bleed, -5%/-10% shock stress test, -3% drawdown kill-switch & SHA-256 receipt.",
    priceUsd: 0.05,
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
      shield_verdict: "SAFE",
      effective_gross_leverage: 0.8
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }
  },
  {
    name: "get_funding_arbitrage_scanner",
    description:
      "PAID ($0.02 USDC). Scan 2-10 crypto perpetual symbols across Hyperliquid, OKX, and Deribit to rank cross-exchange delta-neutral funding arbitrage spreads (8h bps & annualized carry %).",
    priceUsd: 0.02,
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
    exampleInput: {
      symbols: ["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"],
      minSpreadBps: 0.5
    },
    exampleOutput: {
      ok: true,
      available: true,
      scanned_symbols_count: 6,
      opportunities_count: 1
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }
  },
  {
    name: "get_perp_market_pulse",
    description:
      "PAID ($0.003 USDC). High-frequency multi-asset perpetual market pulse across Hyperliquid, OKX, and Deribit: market bias, funding, OI, crowding & top arb pair ($0.00 on total outage).",
    priceUsd: 0.003,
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
    exampleInput: { symbols: ["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"] },
    exampleOutput: {
      ok: true,
      available: true,
      market_bias: "BALANCED",
      scanned_symbols_count: 6
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }
  },
  {
    name: "get_extreme_funding_alerts",
    description:
      "PAID ($0.004 USDC). Detect crowded longs, short-squeeze funding regimes, and cross-exchange funding arbitrage alerts across top crypto perpetuals ($0.00 on total outage).",
    priceUsd: 0.004,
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
    exampleInput: {
      symbols: ["BTC", "ETH", "SOL", "ARB", "SUI", "HYPE"],
      minAbsFunding8hPct: 0.01,
      minSpreadBps: 0.5
    },
    exampleOutput: {
      ok: true,
      available: true,
      alert_level: "ELEVATED",
      alerts_count: 1
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }
  }
];
