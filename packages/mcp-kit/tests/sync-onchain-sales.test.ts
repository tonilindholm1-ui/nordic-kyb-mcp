import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  decodeUsdcTransferLog,
  findBalanceIncreaseBlocks,
  INTERNAL_OPS_WALLET,
  TARGET_WALLET,
  TRANSFER_TOPIC0,
  transferToLedgerEvent,
  syncOnChainSales
} from "../../../scripts/sync-onchain-sales.mjs";
import { REQUIRED_EVENT_FIELDS } from "../../../scripts/unified-event-ledger.mjs";

describe("sync-onchain-sales", () => {
  it("finds balance increase blocks via binary search in O(k log N)", async () => {
    const increaseAt = new Set([1005, 1006, 1542, 1999]);
    let queries = 0;

    const getBalance = async (block) => {
      queries += 1;
      let total = 100_000n;
      for (const b of increaseAt) {
        if (block >= b) total += 20_000n;
      }
      return total;
    };

    const found = await findBalanceIncreaseBlocks(1000, 2000, getBalance);
    expect(found).toEqual([1005, 1006, 1542, 1999]);
    expect(queries).toBeLessThan(60);
  });

  it("returns empty array when balance does not increase", async () => {
    const found = await findBalanceIncreaseBlocks(500, 1500, async () => 50_000n);
    expect(found).toEqual([]);
  });

  it("decodes ERC-20 USDC Transfer log correctly", () => {
    const log = {
      topics: [
        TRANSFER_TOPIC0,
        "0x0000000000000000000000001234567890abcdef1234567890abcdef12345678",
        `0x000000000000000000000000${TARGET_WALLET.slice(2).toLowerCase()}`
      ],
      data: "0x0000000000000000000000000000000000000000000000000000000000007530", // 30000 = 0.03 USDC
      transactionHash: "0xdeadbeef00000000000000000000000000000000000000000000000000000001",
      logIndex: "0x2",
      blockNumber: "0x4200000"
    };

    const decoded = decodeUsdcTransferLog(log);
    expect(decoded.from).toBe("0x1234567890abcdef1234567890abcdef12345678");
    expect(decoded.to).toBe(TARGET_WALLET.toLowerCase());
    expect(decoded.amountAtomic).toBe(30_000n);
    expect(decoded.amountUsd).toBe(0.03);
    expect(decoded.logIndex).toBe(2);
    expect(decoded.blockNumber).toBe(0x4200000);
  });

  it("classifies internal ops wallet vs external buyer and includes all 18 required fields", () => {
    const internalEv = transferToLedgerEvent(
      {
        from: INTERNAL_OPS_WALLET,
        to: TARGET_WALLET.toLowerCase(),
        amountAtomic: 20_000n,
        amountUsd: 0.02,
        txHash: "0xaaaa000000000000000000000000000000000000000000000000000000000001",
        logIndex: 0,
        blockNumber: 100
      },
      "2026-12-14T10:00:00.000Z"
    );

    expect(internalEv.event_type).toBe("internal_transfer");
    expect(internalEv.is_test).toBe(true);
    expect(internalEv.client_pseudonym).toBe("internal_ops_wallet");
    expect(internalEv.agent_id).toBe("jarvis-agent-ops-0x8434");
    for (const field of REQUIRED_EVENT_FIELDS) {
      expect(internalEv[field]).not.toBeUndefined();
    }

    const externalEv = transferToLedgerEvent(
      {
        from: "0xabcdef1234567890abcdef1234567890abcdef12",
        to: TARGET_WALLET.toLowerCase(),
        amountAtomic: 50_000n,
        amountUsd: 0.05,
        txHash: "0xbbbb000000000000000000000000000000000000000000000000000000000002",
        logIndex: 1,
        blockNumber: 101
      },
      "2026-12-15T12:00:00.000Z"
    );

    expect(externalEv.event_type).toBe("charge");
    expect(externalEv.is_test).toBe(false);
    expect(externalEv.client_pseudonym).toBe("ext_abcdef12");
    expect(externalEv.agent_id).toBe("external-x402-buyer");
    expect(externalEv.payer_wallet).toBe("0xabcdef1234567890abcdef1234567890abcdef12");
    for (const field of REQUIRED_EVENT_FIELDS) {
      expect(externalEv[field]).not.toBeUndefined();
    }
  });

  it("syncs mock RPC transfers into ledger and persists state without duplicates", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "jarvis-sync-test-"));
    const ledgerPath = path.join(tmpDir, "unified-event-ledger.json");
    const statePath = path.join(tmpDir, "onchain-sync-state.json");

    const latestBlock = 2_500_000;
    const hitBlock = 2_499_500;
    const mockRpc = {
      getLastUsedRpc: () => "https://mock.base.rpc",
      async call(method, params) {
        if (method === "eth_blockNumber") {
          return `0x${latestBlock.toString(16)}`;
        }
        if (method === "eth_call") {
          const blockNum = Number.parseInt(params[1], 16);
          return blockNum >= hitBlock ? "0x7530" : "0x0"; // 30000 = 0.03 USDC
        }
        if (method === "eth_getLogs") {
          return [
            {
              topics: [
                TRANSFER_TOPIC0,
                "0x0000000000000000000000009999888877776666555544443333222211110000",
                `0x000000000000000000000000${TARGET_WALLET.slice(2).toLowerCase()}`
              ],
              data: "0x7530",
              transactionHash: "0xcccc000000000000000000000000000000000000000000000000000000000003",
              logIndex: "0x0",
              blockNumber: `0x${hitBlock.toString(16)}`
            }
          ];
        }
        if (method === "eth_getBlockByNumber") {
          return { timestamp: `0x${Math.floor(Date.parse("2026-12-15T15:00:00.000Z") / 1000).toString(16)}` };
        }
        throw new Error(`Unexpected RPC method: ${method}`);
      }
    };

    const res1 = await syncOnChainSales({
      ledgerPath,
      statePath,
      rpcClient: mockRpc
    });
    expect(res1.fromBlock).toBe(500_000);
    expect(res1.transfersFound).toBe(1);
    expect(res1.summary.settledPayments).toBe(1);
    expect(res1.summary.grossExternalSalesUsd).toBe(0.03);

    // Second run uses lastSyncedBlock - 100 and deduplicates
    const res2 = await syncOnChainSales({
      ledgerPath,
      statePath,
      rpcClient: mockRpc
    });
    expect(res2.fromBlock).toBe(latestBlock - 100);
    expect(res2.totalLedgerEvents).toBe(1);

    await fs.rm(tmpDir, { recursive: true, force: true });
  });
});
