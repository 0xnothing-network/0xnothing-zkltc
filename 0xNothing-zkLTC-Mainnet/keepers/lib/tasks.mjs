// Keeper decisions for N and RewardStaking (README "Việc phải xong trước khi lên mainnet", item 7).
// Every call is permissionless. Each task reads first, simulates, and only then sends, so a keeper
// that has nothing to do spends no gas. The chain client is injected: tests pass a fake one.

export const N_ABI = [
  { type: "function", name: "oracleFailureReportedAt", stateMutability: "view", inputs: [], outputs: [{ type: "uint40" }] },
  { type: "function", name: "oracleFailureExitAt", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "clearOracleFailure", stateMutability: "nonpayable", inputs: [], outputs: [] },
  {
    type: "function",
    name: "surplusMintCapacity",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "amountN", type: "uint256" }, { name: "ready", type: "bool" }],
  },
  { type: "function", name: "releaseSurplus", stateMutability: "nonpayable", inputs: [], outputs: [{ type: "uint256" }] },
];

export const REWARD_STAKING_ABI = [
  { type: "function", name: "sync", stateMutability: "nonpayable", inputs: [], outputs: [] },
];

function reason(error) {
  return error?.shortMessage ?? error?.message ?? String(error);
}

/**
 * @typedef {object} KeeperChain
 * @property {(call: {address: string, abi: unknown[], functionName: string}) => Promise<unknown>} read
 * @property {(call: {address: string, abi: unknown[], functionName: string}) => Promise<void>} simulate  throws on revert
 * @property {(call: {address: string, abi: unknown[], functionName: string}) => Promise<string>} send  returns the tx hash once mined
 */

/**
 * Clears a standing oracle-failure report once the oracle prices again. Without this, a report
 * that nobody clears lets a second outage seven days later open the price-free exit at once.
 * @param {{ chain: KeeperChain, n: string, dryRun?: boolean, log?: (line: string) => void }} options
 */
export async function runOracleTask({ chain, n, dryRun = false, log = console.log }) {
  const call = { address: n, abi: N_ABI };
  const reportedAt = BigInt(await chain.read({ ...call, functionName: "oracleFailureReportedAt" }));
  if (reportedAt === 0n) {
    log("oracle: no failure report standing");
    return { action: "none" };
  }
  try {
    await chain.simulate({ ...call, functionName: "clearOracleFailure" });
  } catch (error) {
    const exitAt = BigInt(await chain.read({ ...call, functionName: "oracleFailureExitAt" }));
    log(`oracle: report from ${reportedAt} stands and the oracle still cannot price (${reason(error)}); exit opens at ${exitAt}`);
    return { action: "oracle-down", reportedAt, exitAt };
  }
  if (dryRun) {
    log(`oracle: would clear the report from ${reportedAt}`);
    return { action: "would-clear", reportedAt };
  }
  const hash = await chain.send({ ...call, functionName: "clearOracleFailure" });
  log(`oracle: cleared the report from ${reportedAt} in ${hash}`);
  return { action: "cleared", reportedAt, hash };
}

/**
 * Daily: RewardStaking.sync() books income before newcomers share in it, and tries the surplus
 * release on the way. If a release is still ready afterwards (the harvest ran out of its gas
 * budget), calls N.releaseSurplus() directly.
 * @param {{ chain: KeeperChain, n: string, rewardStaking: string, dryRun?: boolean, log?: (line: string) => void }} options
 */
export async function runStakingTask({ chain, n, rewardStaking, dryRun = false, log = console.log }) {
  const result = { sync: null, release: null };
  const syncCall = { address: rewardStaking, abi: REWARD_STAKING_ABI, functionName: "sync" };
  try {
    await chain.simulate(syncCall);
    if (dryRun) {
      result.sync = "would-sync";
      log("staking: would call sync()");
    } else {
      result.sync = await chain.send(syncCall);
      log(`staking: sync() in ${result.sync}`);
    }
  } catch (error) {
    result.sync = "failed";
    log(`staking: sync() would revert (${reason(error)})`);
  }

  const nCall = { address: n, abi: N_ABI };
  let ready = false;
  let amountN = 0n;
  try {
    [amountN, ready] = await chain.read({ ...nCall, functionName: "surplusMintCapacity" });
  } catch (error) {
    // The view reverts while the oracle cannot price; the oracle task reports that case.
    result.release = "oracle-down";
    log(`staking: surplusMintCapacity() reverted (${reason(error)})`);
    return result;
  }
  if (!ready) {
    result.release = "not-ready";
    log(`staking: no surplus release ready (capacity ${amountN})`);
    return result;
  }
  const releaseCall = { ...nCall, functionName: "releaseSurplus" };
  try {
    await chain.simulate(releaseCall);
  } catch (error) {
    // `ready` does not check the price age: a stale price makes the release wait.
    result.release = "blocked";
    log(`staking: release of ${amountN} is ready but would revert (${reason(error)})`);
    return result;
  }
  if (dryRun) {
    result.release = "would-release";
    log(`staking: would call releaseSurplus() for ${amountN}`);
  } else {
    result.release = await chain.send(releaseCall);
    log(`staking: releaseSurplus() for ${amountN} in ${result.release}`);
  }
  return result;
}
