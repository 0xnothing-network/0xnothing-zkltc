#!/usr/bin/env node
// zkLTC mainnet keeper for N and RewardStaking. See README.md next to this file.
//
//   node keeper.mjs --task oracle|staking|all [--dry-run]   one run, for cron
//   node keeper.mjs --watch [--dry-run]                     long-running: oracle every
//                                                            oracleCheckIntervalSeconds, staking every
//                                                            stakingSyncIntervalSeconds
//
// Reads ../apps-config/keeper.mainnet.json (KEEPER_CONFIG overrides the path). KEEPER_RPC_URL
// overrides its rpcUrl. KEEPER_PRIVATE_KEY signs; --dry-run needs no key and sends nothing.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, defineChain, http, isAddress, parseGwei } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { runOracleTask, runStakingTask } from "./lib/tasks.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};

const configPath = process.env.KEEPER_CONFIG ?? path.join(here, "../apps-config/keeper.mainnet.json");
const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
const rpcUrl = process.env.KEEPER_RPC_URL?.trim() || config.rpcUrl;
const dryRun = flag("--dry-run");
const task = option("--task") ?? "all";

const problems = [];
if (!Number.isSafeInteger(config.chainId)) problems.push("chainId is not set");
if (!rpcUrl) problems.push("rpcUrl is not set (config or KEEPER_RPC_URL)");
if (!isAddress(config.n ?? "")) problems.push("n is not set");
if (!isAddress(config.rewardStaking ?? "")) problems.push("rewardStaking is not set");
if (!["oracle", "staking", "all"].includes(task)) problems.push("--task must be oracle, staking or all");
if (problems.length) {
  console.error(`keeper config ${configPath}:\n  - ${problems.join("\n  - ")}`);
  process.exit(1);
}

const chainDef = defineChain({
  id: config.chainId,
  name: "LitVM",
  nativeCurrency: { name: "zkLTC", symbol: "zkLTC", decimals: 18 },
  rpcUrls: { default: { http: [rpcUrl] } },
});
const publicClient = createPublicClient({ chain: chainDef, transport: http(rpcUrl, { timeout: 20_000 }) });

const liveChainId = await publicClient.getChainId().catch((error) => {
  console.error(`cannot reach ${rpcUrl}: ${error?.shortMessage ?? error?.message ?? error}`);
  process.exit(1);
});
if (liveChainId !== config.chainId) {
  console.error(`RPC answers chain ${liveChainId}, config expects ${config.chainId}`);
  process.exit(1);
}

let account = null;
let walletClient = null;
if (!dryRun) {
  const key = (process.env.KEEPER_PRIVATE_KEY ?? "").trim();
  const normalized = key.startsWith("0x") ? key : `0x${key}`;
  if (!/^0x[0-9a-fA-F]{64}$/u.test(normalized)) {
    console.error("KEEPER_PRIVATE_KEY must be a 32-byte hex private key (or pass --dry-run)");
    process.exit(1);
  }
  account = privateKeyToAccount(normalized);
  walletClient = createWalletClient({ account, chain: chainDef, transport: http(rpcUrl, { timeout: 20_000 }) });
}
const maxGasPrice = config.maxGasPriceGwei ? parseGwei(String(config.maxGasPriceGwei)) : null;

/** @type {import("./lib/tasks.mjs").KeeperChain} */
const chain = {
  read: (call) => publicClient.readContract(call),
  simulate: async (call) => {
    await publicClient.simulateContract({ ...call, account: account ?? undefined });
  },
  send: async (call) => {
    if (maxGasPrice !== null) {
      const gasPrice = await publicClient.getGasPrice();
      if (gasPrice > maxGasPrice) throw new Error(`gas price ${gasPrice} above the cap ${maxGasPrice}`);
    }
    const { request } = await publicClient.simulateContract({ ...call, account });
    const hash = await walletClient.writeContract(request);
    const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (receipt.status !== "success") throw new Error(`${call.functionName} reverted in ${hash}`);
    return hash;
  },
};

const log = (line) => console.log(`${new Date().toISOString()} ${line}`);
const oracle = () => runOracleTask({ chain, n: config.n, dryRun, log });
const staking = () => runStakingTask({ chain, n: config.n, rewardStaking: config.rewardStaking, dryRun, log });

async function guarded(name, run) {
  try {
    await run();
    return true;
  } catch (error) {
    log(`${name}: failed: ${error?.shortMessage ?? error?.message ?? error}`);
    return false;
  }
}

if (!flag("--watch")) {
  let ok = true;
  if (task === "oracle" || task === "all") ok = (await guarded("oracle", oracle)) && ok;
  if (task === "staking" || task === "all") ok = (await guarded("staking", staking)) && ok;
  process.exitCode = ok ? 0 : 1;
} else {
  const oracleEvery = (config.oracleCheckIntervalSeconds ?? 300) * 1000;
  const stakingEvery = (config.stakingSyncIntervalSeconds ?? 86_400) * 1000;
  let nextStaking = 0;
  log(`watching chain ${config.chainId}${dryRun ? " (dry run)" : ` as ${account.address}`}`);
  for (;;) {
    await guarded("oracle", oracle);
    if (Date.now() >= nextStaking) {
      // A failed staking run is retried at the next oracle tick instead of a day later.
      if (await guarded("staking", staking)) nextStaking = Date.now() + stakingEvery;
    }
    await new Promise((resolve) => setTimeout(resolve, oracleEvery));
  }
}
