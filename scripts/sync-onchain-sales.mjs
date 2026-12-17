import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeLedgerSummary,
  deduplicateEventsWithStats,
  validateLedgerEvent
} from "./unified-event-ledger.mjs";

export const TARGET_WALLET = "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d";
export const BASE_USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const TRANSFER_TOPIC0 =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export const INTERNAL_OPS_WALLET = "0x843438cbc5d26c18a25440e6d82e3ce97ba3e40c";
export const DEFAULT_OWNED_WALLETS = Object.freeze([INTERNAL_OPS_WALLET, TARGET_WALLET]);

export const PRIMARY_RPC_URL = "https://base-rpc.publicnode.com";
export const FALLBACK_RPC_URL = "https://mainnet.base.org";
export const DEFAULT_LOOKBACK_BLOCKS = 2_000_000;
export const DEFAULT_LOG_CHUNK_SIZE = 20_000;
export const MIN_LOG_CHUNK_SIZE = 1_000;
export const STATE_REORG_OVERLAP_BLOCKS = 100;
const USD_TO_EUR_APPROX = 0.92;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT_DIR = path.resolve(__dirname, "..");

export function padAddressTopic(address) {
  const clean = String(address).toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{40}$/.test(clean)) {
    throw new TypeError(`Invalid EVM address: ${address}`);
  }
  return `0x${clean.padStart(64, "0")}`;
}

export function encodeBalanceOfCalldata(address) {
  const clean = String(address).toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{40}$/.test(clean)) {
    throw new TypeError(`Invalid EVM address: ${address}`);
  }
  return `0x70a08231${clean.padStart(64, "0")}`;
}

export function toHexBlock(blockNumber) {
  if (!Number.isInteger(blockNumber) || blockNumber < 0) {
    throw new TypeError(`Invalid block number: ${blockNumber}`);
  }
  return `0x${blockNumber.toString(16)}`;
}

export function createBaseRpcClient(
  rpcUrls = [PRIMARY_RPC_URL, FALLBACK_RPC_URL],
  fetchImpl = fetch
) {
  let reqId = 1;
  let lastUsedRpc = rpcUrls[0];

  async function call(method, params = []) {
    const errors = [];
    for (const rpcUrl of rpcUrls) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetchImpl(rpcUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: reqId++,
              method,
              params
            })
          });
          if (!res.ok) {
            throw new Error(`HTTP ${res.status} from ${rpcUrl}`);
          }
          const payload = await res.json();
          if (payload.error) {
            throw new Error(
              `RPC error ${payload.error.code ?? "unknown"}: ${payload.error.message ?? "unknown"}`
            );
          }
          lastUsedRpc = rpcUrl;
          return payload.result;
        } catch (err) {
          errors.push(`${rpcUrl} (attempt ${attempt + 1}): ${err.message}`);
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 150));
          }
        }
      }
    }
    throw new Error(`All Base RPC endpoints failed for ${method}: ${errors.join("; ")}`);
  }

  return {
    call,
    getLastUsedRpc: () => lastUsedRpc
  };
}

/**
 * Recursively finds all blocks in (lo, hi] where balanceOf(hi) > balanceOf(lo).
 * Uses memoization so each block balance is queried at most once.
 *
 * @param {number} lo
 * @param {number} hi
 * @param {(blockNumber: number) => Promise<bigint>} getBalance
 * @param {Map<number, bigint>} [memo]
 * @returns {Promise<number[]>}
 */
export async function findBalanceIncreaseBlocks(lo, hi, getBalance, memo = new Map()) {
  if (hi <= lo) {
    return [];
  }

  async function cachedBalance(blockNumber) {
    if (memo.has(blockNumber)) {
      return memo.get(blockNumber);
    }
    const bal = BigInt(await getBalance(blockNumber));
    memo.set(blockNumber, bal);
    return bal;
  }

  const [balLo, balHi] = await Promise.all([cachedBalance(lo), cachedBalance(hi)]);
  if (balHi <= balLo) {
    return [];
  }
  if (hi - lo === 1) {
    return [hi];
  }

  const mid = Math.floor((lo + hi) / 2);
  const left = await findBalanceIncreaseBlocks(lo, mid, getBalance, memo);
  const right = await findBalanceIncreaseBlocks(mid, hi, getBalance, memo);
  return [...left, ...right];
}

/**
 * Decodes an ERC-20 USDC Transfer log into normalized transfer details.
 * @param {Record<string, any>} log
 */
export function decodeUsdcTransferLog(log) {
  if (!log || !Array.isArray(log.topics) || log.topics.length < 3) {
    throw new TypeError("Invalid ERC-20 Transfer log: missing topics");
  }
  const topic0 = String(log.topics[0]).toLowerCase();
  if (topic0 !== TRANSFER_TOPIC0) {
    throw new TypeError(`Unexpected log topic0: ${topic0}`);
  }

  const from = `0x${String(log.topics[1]).slice(-40).toLowerCase()}`;
  const to = `0x${String(log.topics[2]).slice(-40).toLowerCase()}`;
  const amountAtomic = BigInt(log.data ?? "0x0");
  const amountUsd = Math.round((Number(amountAtomic) / 1_000_000) * 1_000_000) / 1_000_000;
  const txHash = String(log.transactionHash).toLowerCase();
  const logIndex =
    typeof log.logIndex === "string"
      ? Number.parseInt(log.logIndex, 16)
      : Number(log.logIndex ?? 0);
  const blockNumber =
    typeof log.blockNumber === "string"
      ? Number.parseInt(log.blockNumber, 16)
      : Number(log.blockNumber ?? 0);

  return {
    from,
    to,
    amountAtomic,
    amountUsd,
    txHash,
    logIndex,
    blockNumber
  };
}

function isRpcRangeOrLimitError(err) {
  const msg = String(err?.message ?? err ?? "").toLowerCase();
  return (
    msg.includes("range") ||
    msg.includes("limit") ||
    msg.includes("exceed") ||
    msg.includes("too many") ||
    msg.includes("more than") ||
    msg.includes("block") ||
    msg.includes("10000") ||
    msg.includes("timeout") ||
    msg.includes("413") ||
    msg.includes("payload")
  );
}

/**
 * Scans incoming ERC-20 USDC Transfer logs to `wallet` across [fromBlock, toBlock]
 * using chunked `eth_getLogs` with adaptive chunk splitting on RPC range/limit errors.
 *
 * @param {number} fromBlock
 * @param {number} toBlock
 * @param {{ call: (method: string, params: unknown[]) => Promise<any> }} rpc
 * @param {{ wallet?: string; usdcContract?: string; initialChunkSize?: number; minChunkSize?: number }} [opts]
 * @returns {Promise<Array<Record<string, any>>>}
 */
export async function scanIncomingUsdcTransfers(fromBlock, toBlock, rpc, opts = {}) {
  if (!Number.isInteger(fromBlock) || !Number.isInteger(toBlock) || toBlock < fromBlock) {
    return [];
  }

  const wallet = opts.wallet ?? TARGET_WALLET;
  const usdcContract = opts.usdcContract ?? BASE_USDC_ADDRESS;
  const toTopic = padAddressTopic(wallet);
  const minChunkSize = Math.max(1, opts.minChunkSize ?? MIN_LOG_CHUNK_SIZE);
  let chunkSize = Math.max(minChunkSize, opts.initialChunkSize ?? DEFAULT_LOG_CHUNK_SIZE);

  const logs = [];
  const seenLogKeys = new Set();
  let cursor = fromBlock;

  while (cursor <= toBlock) {
    const chunkEnd = Math.min(toBlock, cursor + chunkSize - 1);
    try {
      const batch = await rpc.call("eth_getLogs", [
        {
          fromBlock: toHexBlock(cursor),
          toBlock: toHexBlock(chunkEnd),
          address: usdcContract,
          topics: [TRANSFER_TOPIC0, null, toTopic]
        }
      ]);
      if (Array.isArray(batch)) {
        for (const log of batch) {
          const txHash = String(log?.transactionHash ?? "").toLowerCase();
          const logIndex =
            typeof log?.logIndex === "string"
              ? Number.parseInt(log.logIndex, 16)
              : Number(log?.logIndex ?? 0);
          const key = `${txHash}::${logIndex}`;
          if (!seenLogKeys.has(key)) {
            seenLogKeys.add(key);
            logs.push(log);
          }
        }
      }
      cursor = chunkEnd + 1;
    } catch (err) {
      if (chunkSize > minChunkSize && isRpcRangeOrLimitError(err)) {
        chunkSize = Math.max(minChunkSize, Math.floor(chunkSize / 2));
        continue;
      }
      throw err;
    }
  }

  return logs;
}

export function resolveOwnedWallets(ownedWalletsOpt) {
  let rawList;
  if (Array.isArray(ownedWalletsOpt) || ownedWalletsOpt instanceof Set) {
    rawList = [...ownedWalletsOpt];
  } else if (typeof process !== "undefined" && typeof process.env?.OWNED_WALLETS === "string" && process.env.OWNED_WALLETS.trim() !== "") {
    rawList = process.env.OWNED_WALLETS.split(",");
  } else {
    rawList = DEFAULT_OWNED_WALLETS;
  }

  const normalized = new Set();
  for (const addr of rawList) {
    const trimmed = String(addr ?? "").trim().toLowerCase();
    if (trimmed) {
      normalized.add(trimmed);
    }
  }
  return normalized;
}

const MATCHED_ORDER_OK_STATUSES = new Set(["settled", "paid", "completed", "confirmed"]);

export function extractMatchedTxHashes(raw) {
  const hashes = new Set();
  if (!raw) {
    return hashes;
  }

  const addHash = (val) => {
    if (typeof val === "string" && val.trim() !== "") {
      hashes.add(val.trim().toLowerCase());
    }
  };

  if (raw instanceof Set) {
    for (const item of raw) addHash(item);
    return hashes;
  }

  const items = Array.isArray(raw)
    ? raw
    : Array.isArray(raw.txHashes)
      ? raw.txHashes
      : Array.isArray(raw.orders)
        ? raw.orders
        : [];

  for (const item of items) {
    if (typeof item === "string") {
      addHash(item);
    } else if (item && typeof item === "object") {
      const status = typeof item.status === "string" ? item.status.trim().toLowerCase() : null;
      if (status && !MATCHED_ORDER_OK_STATUSES.has(status)) {
        continue;
      }
      addHash(item.txHash ?? item.tx_hash);
    }
  }

  return hashes;
}

/**
 * Converts a decoded USDC transfer into a Section 9 Unified Event Ledger record.
 *
 * @param {ReturnType<typeof decodeUsdcTransferLog>} transfer
 * @param {string} blockTimestampIso
 * @param {{ ownedWallets?: Iterable<string>; matchedOrderTxHashes?: Set<string> | Iterable<string> | null; requireMatchedOrder?: boolean }} [options]
 */
export function transferToLedgerEvent(transfer, blockTimestampIso, options = {}) {
  const fromLower = String(transfer.from).toLowerCase();
  const ownedSet = resolveOwnedWallets(options.ownedWallets);
  const isInternal = ownedSet.has(fromLower);
  const eurValue =
    Math.round(transfer.amountUsd * USD_TO_EUR_APPROX * 1_000_000) / 1_000_000;

  let eventType = "charge";
  let reconciled;
  if (isInternal) {
    eventType = "internal_transfer";
  } else if (options.requireMatchedOrder || (options.matchedOrderTxHashes !== undefined && options.matchedOrderTxHashes !== null)) {
    const matchedSet =
      options.matchedOrderTxHashes instanceof Set
        ? options.matchedOrderTxHashes
        : extractMatchedTxHashes(options.matchedOrderTxHashes ?? []);
    const isMatched = matchedSet.has(String(transfer.txHash).toLowerCase());
    eventType = isMatched ? "charge" : "unmatched_inflow";
    reconciled = isMatched;
  }

  const isOpsWallet = fromLower === INTERNAL_OPS_WALLET.toLowerCase();
  const baseEvent = {
    order_id: `onchain-base-${transfer.txHash.slice(2, 14)}-${transfer.logIndex}`,
    channel: "x402_base_mainnet",
    event_type: eventType,
    timestamp: blockTimestampIso,
    product_version: "0.4.3",
    agent_id: isInternal
      ? isOpsWallet
        ? "jarvis-agent-ops-0x8434"
        : "jarvis-owned-wallet"
      : "external-x402-buyer",
    job_id: `onchain-base/${transfer.txHash}#${transfer.logIndex}`,
    client_pseudonym: isInternal
      ? isOpsWallet
        ? "internal_ops_wallet"
        : "owned_wallet"
      : `ext_${fromLower.slice(2, 10)}`,
    payment_status: "settled",
    amount: transfer.amountUsd,
    currency: "USDC",
    eur_value: eurValue,
    fx_source: "estimated_usd_eur_0.92",
    receipt_ref: "base-usdc-onchain",
    chain_network: "eip155:8453",
    tx_hash: transfer.txHash,
    log_index: transfer.logIndex,
    is_test: isInternal
  };

  if (!isInternal) {
    baseEvent.payer_wallet = fromLower;
    if (reconciled !== undefined) {
      baseEvent.reconciled = reconciled;
    }
  }

  return validateLedgerEvent(baseEvent);
}

async function readJsonIfExists(filePath, fallbackValue) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return fallbackValue;
    }
    throw err;
  }
}

export async function syncOnChainSales(options = {}) {
  const rootDir = options.rootDir ?? DEFAULT_ROOT_DIR;
  const ledgerPath =
    options.ledgerPath ?? path.join(rootDir, "logs", "unified-event-ledger.json");
  const statePath =
    options.statePath ?? path.join(rootDir, "logs", "onchain-sync-state.json");
  const wallet = options.wallet ?? TARGET_WALLET;
  const usdcContract = options.usdcContract ?? BASE_USDC_ADDRESS;
  const rpc =
    options.rpcClient ??
    createBaseRpcClient(
      options.rpcUrls ?? [PRIMARY_RPC_URL, FALLBACK_RPC_URL],
      options.fetchImpl ?? fetch
    );

  const latestBlockHex = await rpc.call("eth_blockNumber", []);
  const latestBlock = Number.parseInt(latestBlockHex, 16);

  const prevState = await readJsonIfExists(statePath, null);
  let fromBlock;
  if (Number.isInteger(options.fromBlock) && options.fromBlock >= 0) {
    fromBlock = options.fromBlock;
  } else if (Number.isInteger(options.lookbackBlocks) && options.lookbackBlocks > 0) {
    fromBlock = Math.max(0, latestBlock - options.lookbackBlocks);
  } else if (prevState && Number.isInteger(prevState.lastSyncedBlock)) {
    fromBlock = Math.max(0, prevState.lastSyncedBlock - STATE_REORG_OVERLAP_BLOCKS);
  } else {
    fromBlock = Math.max(0, latestBlock - DEFAULT_LOOKBACK_BLOCKS);
  }

  const toBlock =
    Number.isInteger(options.toBlock) && options.toBlock >= fromBlock
      ? options.toBlock
      : latestBlock;

  const ownedWallets = resolveOwnedWallets(options.ownedWallets);
  const knownOrdersPath =
    options.knownOrdersPath ?? path.join(rootDir, "logs", "matched-orders.json");
  const knownOrdersRaw = await readJsonIfExists(knownOrdersPath, null);
  const orderMatchingActive =
    options.matchedOrderTxHashes !== undefined ||
    options.knownOrdersPath !== undefined ||
    knownOrdersRaw !== null ||
    Boolean(options.requireMatchedOrder);

  const matchedOrderTxHashes = orderMatchingActive
    ? new Set([
        ...extractMatchedTxHashes(knownOrdersRaw),
        ...extractMatchedTxHashes(options.matchedOrderTxHashes)
      ])
    : null;

  const logs = await scanIncomingUsdcTransfers(fromBlock, toBlock, rpc, {
    wallet,
    usdcContract,
    initialChunkSize: options.chunkSize,
    minChunkSize: options.minChunkSize
  });

  const blockTimestampCache = new Map();
  const increaseBlockSet = new Set();
  const newEvents = [];

  for (const log of logs) {
    const decoded = decodeUsdcTransferLog(log);
    if (decoded.to !== wallet.toLowerCase()) {
      continue;
    }

    increaseBlockSet.add(decoded.blockNumber);
    let blockTimestampIso = blockTimestampCache.get(decoded.blockNumber);
    if (!blockTimestampIso) {
      const blockObj = await rpc.call("eth_getBlockByNumber", [
        toHexBlock(decoded.blockNumber),
        false
      ]);
      const tsSeconds = Number.parseInt(blockObj.timestamp, 16);
      blockTimestampIso = new Date(tsSeconds * 1000).toISOString();
      blockTimestampCache.set(decoded.blockNumber, blockTimestampIso);
    }

    newEvents.push(
      transferToLedgerEvent(decoded, blockTimestampIso, {
        ownedWallets,
        matchedOrderTxHashes,
        requireMatchedOrder: orderMatchingActive
      })
    );
  }

  const increaseBlocks = [...increaseBlockSet].sort((a, b) => a - b);

  const existingEvents = await readJsonIfExists(ledgerPath, []);
  const { deduplicated, duplicatesRemoved } = deduplicateEventsWithStats([
    ...existingEvents,
    ...newEvents
  ]);

  await fs.mkdir(path.dirname(ledgerPath), { recursive: true });
  await fs.writeFile(ledgerPath, `${JSON.stringify(deduplicated, null, 2)}\n`, "utf8");

  const nextState = {
    chain: "base",
    chainNetwork: "eip155:8453",
    wallet: wallet.toLowerCase(),
    usdcContract: usdcContract.toLowerCase(),
    fromBlock,
    lastSyncedBlock: toBlock,
    lastSyncedAt: new Date().toISOString(),
    blocksWithBalanceIncrease: increaseBlocks.length,
    transfersFound: newEvents.length,
    duplicatesRemoved,
    rpcUsed: rpc.getLastUsedRpc()
  };

  await fs.mkdir(path.dirname(statePath), { recursive: true });
  await fs.writeFile(statePath, `${JSON.stringify(nextState, null, 2)}\n`, "utf8");

  const summary = computeLedgerSummary(deduplicated);

  return {
    fromBlock,
    toBlock,
    increaseBlocks,
    transfersFound: newEvents.length,
    duplicatesRemoved,
    totalLedgerEvents: deduplicated.length,
    summary,
    state: nextState
  };
}

function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--from-block" && argv[i + 1]) {
      opts.fromBlock = Number.parseInt(argv[++i], 10);
    } else if (arg === "--to-block" && argv[i + 1]) {
      opts.toBlock = Number.parseInt(argv[++i], 10);
    } else if (arg === "--lookback-blocks" && argv[i + 1]) {
      opts.lookbackBlocks = Number.parseInt(argv[++i], 10);
    }
  }
  return opts;
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const cliOpts = parseCliArgs(process.argv.slice(2));
  syncOnChainSales(cliOpts)
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}
