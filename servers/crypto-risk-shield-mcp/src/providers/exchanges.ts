import { ToolError, type CacheStore } from "@jarvis-marketplace/mcp-kit";

export const SUPPORTED_CRYPTO_SYMBOLS = [
  "BTC", "ETH", "SOL", "XRP", "DOGE", "ARB", "AVAX", "SUI",
  "LINK", "HYPE", "ADA", "BNB", "TON", "OP", "NEAR", "LTC", "AAVE", "UNI"
] as const;

export type SupportedCryptoSymbol = (typeof SUPPORTED_CRYPTO_SYMBOLS)[number];

export interface ExchangePerpFeed {
  exchange: "hyperliquid" | "okx" | "deribit";
  symbol: string;
  markPriceUsd: number;
  fundingRate8hPct: number;
  openInterestUsd: number | null;
  volume24hUsd: number | null;
  maxLeverage: number | null;
  fundingIntervalHours?: number;
  observedAt?: string;
  openInterestLagHours?: number;
  openInterestNote?: string;
}

export interface ExchangeProviderContext {
  cache: CacheStore;
  fetchImpl?: typeof fetch;
}

export function normalizeSymbol(raw: string): string {
  const clean = raw
    .trim()
    .toUpperCase()
    .replace(/[-/](USDT|USD|USDC|PERP|PERPETUAL).*$/i, "");
  if (!/^[A-Z0-9]{2,12}$/.test(clean)) {
    throw new ToolError({
      code: "INVALID_INPUT",
      message: `Invalid crypto symbol "${raw}". Expected e.g. BTC, ETH, SOL.`,
      recoveryHint: "Pass a standard base ticker like BTC, ETH, SOL, ARB, SUI.",
      retryable: false
    });
  }
  return clean;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  timeoutMs = 3500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHyperliquidFeed(
  symbol: string,
  cache: CacheStore,
  fetchImpl: typeof fetch
): Promise<ExchangePerpFeed | null> {
  const cacheKey = "risk:hl:metaAndAssetCtxs:v1";
  let raw = await cache.get<unknown[]>(cacheKey);
  if (!raw) {
    try {
      const res = await fetchWithTimeout(
        "https://api.hyperliquid.xyz/info",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "metaAndAssetCtxs" })
        },
        fetchImpl
      );
      if (!res.ok) return null;
      const parsed = (await res.json()) as unknown;
      if (!Array.isArray(parsed) || parsed.length < 2) return null;
      raw = parsed;
      await cache.set(cacheKey, raw, 30);
    } catch {
      return null;
    }
  }

  const meta = raw[0] as { universe?: Array<{ name?: string; maxLeverage?: number }> } | undefined;
  const ctxs = raw[1] as Array<{ markPx?: string; funding?: string; openInterest?: string; dayNtlVlm?: string }> | undefined;
  if (!meta?.universe || !Array.isArray(ctxs)) return null;

  const idx = meta.universe.findIndex((u) => String(u?.name ?? "").toUpperCase() === symbol);
  if (idx === -1 || !ctxs[idx]) return null;

  const u = meta.universe[idx]!;
  const c = ctxs[idx]!;
  const markPriceUsd = Number(c.markPx);
  const hourlyFunding = Number(c.funding);
  const oiContracts = Number(c.openInterest);
  const volUsd = Number(c.dayNtlVlm);
  if (!Number.isFinite(markPriceUsd) || markPriceUsd <= 0 || !Number.isFinite(hourlyFunding)) {
    return null;
  }

  return {
    exchange: "hyperliquid",
    symbol,
    markPriceUsd,
    // Hyperliquid funding is hourly -> convert to 8h % for cross-exchange parity
    fundingRate8hPct: Math.round(hourlyFunding * 8 * 100 * 10000) / 10000,
    openInterestUsd: Number.isFinite(oiContracts) ? Math.round(oiContracts * markPriceUsd) : null,
    volume24hUsd: Number.isFinite(volUsd) ? Math.round(volUsd) : null,
    maxLeverage: typeof u.maxLeverage === "number" ? u.maxLeverage : null,
    fundingIntervalHours: 1,
    observedAt: new Date().toISOString()
  };
}

async function fetchOkxFeed(
  symbol: string,
  fetchImpl: typeof fetch
): Promise<ExchangePerpFeed | null> {
  const instId = `${symbol}-USDT-SWAP`;
  try {
    const [fundRes, oiRes, tickerRes] = await Promise.all([
      fetchWithTimeout(
        `https://www.okx.com/api/v5/public/funding-rate?instId=${encodeURIComponent(instId)}`,
        { method: "GET" },
        fetchImpl
      ),
      fetchWithTimeout(
        `https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=${encodeURIComponent(instId)}`,
        { method: "GET" },
        fetchImpl
      ),
      fetchWithTimeout(
        `https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(instId)}`,
        { method: "GET" },
        fetchImpl
      )
    ]);

    if (!fundRes.ok) return null;
    const fundJson = (await fundRes.json()) as {
      data?: Array<{ fundingRate?: string; fundingTime?: string; nextFundingTime?: string }>;
    };
    const fundRow = fundJson?.data?.[0];
    const rate = Number(fundRow?.fundingRate);
    if (!Number.isFinite(rate)) return null;

    const fundingTime = Number(fundRow?.fundingTime);
    const nextFundingTime = Number(fundRow?.nextFundingTime);
    const rawIntervalHours =
      Number.isFinite(fundingTime) && Number.isFinite(nextFundingTime)
        ? (nextFundingTime - fundingTime) / 3_600_000
        : NaN;
    const intervalHours =
      Number.isFinite(rawIntervalHours) && rawIntervalHours >= 0.5 && rawIntervalHours <= 24
        ? rawIntervalHours
        : 8;

    let markPriceUsd = NaN;
    let volume24hUsd: number | null = null;
    if (tickerRes.ok) {
      const tJson = (await tickerRes.json()) as { data?: Array<{ last?: string; volCcy24h?: string }> };
      markPriceUsd = Number(tJson?.data?.[0]?.last);
      const volCcy = Number(tJson?.data?.[0]?.volCcy24h);
      if (Number.isFinite(volCcy) && Number.isFinite(markPriceUsd)) {
        volume24hUsd = Math.round(volCcy * markPriceUsd);
      }
    }

    let openInterestUsd: number | null = null;
    if (oiRes.ok && Number.isFinite(markPriceUsd) && markPriceUsd > 0) {
      const oJson = (await oiRes.json()) as { data?: Array<{ oiCcy?: string }> };
      const oiCcy = Number(oJson?.data?.[0]?.oiCcy);
      if (Number.isFinite(oiCcy)) {
        openInterestUsd = Math.round(oiCcy * markPriceUsd);
      }
    }

    if (!Number.isFinite(markPriceUsd) || markPriceUsd <= 0) return null;

    return {
      exchange: "okx",
      symbol,
      markPriceUsd,
      fundingRate8hPct: Math.round(rate * (8 / intervalHours) * 100 * 10000) / 10000,
      openInterestUsd,
      volume24hUsd,
      maxLeverage: null,
      fundingIntervalHours: intervalHours,
      observedAt: new Date().toISOString()
    };
  } catch {
    return null;
  }
}

async function fetchDeribitFeed(
  symbol: string,
  fetchImpl: typeof fetch
): Promise<ExchangePerpFeed | null> {
  if (symbol !== "BTC" && symbol !== "ETH" && symbol !== "SOL") return null;
  const instrument = `${symbol}-PERPETUAL`;
  try {
    const res = await fetchWithTimeout(
      `https://www.deribit.com/api/v2/public/get_book_summary_by_instrument?instrument_name=${encodeURIComponent(instrument)}`,
      { method: "GET" },
      fetchImpl
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      result?: Array<{
        mark_price?: number;
        last?: number;
        funding_8h?: number;
        open_interest?: number;
        volume_usd?: number;
      }>;
    };
    const row = json?.result?.[0];
    const markPriceUsd = Number(row?.mark_price ?? row?.last);
    const funding8h = Number(row?.funding_8h);
    if (!Number.isFinite(markPriceUsd) || markPriceUsd <= 0 || !Number.isFinite(funding8h)) {
      return null;
    }

    return {
      exchange: "deribit",
      symbol,
      markPriceUsd,
      fundingRate8hPct: Math.round(funding8h * 100 * 10000) / 10000,
      openInterestUsd: typeof row?.open_interest === "number" ? Math.round(row.open_interest) : null,
      volume24hUsd: typeof row?.volume_usd === "number" ? Math.round(row.volume_usd) : null,
      maxLeverage: null,
      fundingIntervalHours: 8,
      observedAt: new Date().toISOString(),
      openInterestLagHours: 8,
      openInterestNote: "Deribit get_book_summary_by_instrument open_interest reflects an official 8-hour lag."
    };
  } catch {
    return null;
  }
}

interface CachedPerpFeeds {
  feeds: ExchangePerpFeed[];
  observedAt: string;
}

/**
 * Fetches live perpetual funding, mark price, and open interest across
 * Hyperliquid, OKX, and Deribit with 30s cache. Throws UPSTREAM_UNAVAILABLE
 * ($0.00 billable=false) only if all sources fail.
 */
export async function fetchMultiExchangePerpFeeds(
  rawSymbol: string,
  ctx: ExchangeProviderContext
): Promise<{ symbol: string; feeds: ExchangePerpFeed[]; cached: boolean; observedAt: string }> {
  const symbol = normalizeSymbol(rawSymbol);
  const cacheKey = `risk:feeds:v1:${symbol}`;
  const cachedEntry = await ctx.cache.get<CachedPerpFeeds | ExchangePerpFeed[]>(cacheKey);
  if (cachedEntry) {
    if (Array.isArray(cachedEntry) && cachedEntry.length > 0) {
      const observedAt = cachedEntry.find((f) => typeof f.observedAt === "string")?.observedAt ?? new Date().toISOString();
      return { symbol, feeds: cachedEntry, cached: true, observedAt };
    }
    if (!Array.isArray(cachedEntry) && Array.isArray(cachedEntry.feeds) && cachedEntry.feeds.length > 0) {
      return { symbol, feeds: cachedEntry.feeds, cached: true, observedAt: cachedEntry.observedAt };
    }
  }

  const fetchImpl = ctx.fetchImpl ?? fetch;
  const results = await Promise.all([
    fetchHyperliquidFeed(symbol, ctx.cache, fetchImpl),
    fetchOkxFeed(symbol, fetchImpl),
    fetchDeribitFeed(symbol, fetchImpl)
  ]);

  const observedAt = new Date().toISOString();
  const feeds = results
    .filter((f): f is ExchangePerpFeed => f !== null)
    .map((f) => ({ ...f, observedAt: f.observedAt ?? observedAt }));
  if (feeds.length === 0) {
    throw new ToolError({
      code: "UPSTREAM_UNAVAILABLE",
      message: `No live exchange perpetual data available for ${symbol}.`,
      recoveryHint: "Verify ticker symbol (e.g. BTC, ETH, SOL) or retry shortly; $0.00 charged.",
      retryable: true
    });
  }

  await ctx.cache.set(cacheKey, { feeds, observedAt }, 30);
  return { symbol, feeds, cached: false, observedAt };
}
