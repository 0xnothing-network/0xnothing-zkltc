import assert from "node:assert/strict";
import test from "node:test";
import { runOracleTask, runStakingTask } from "../lib/tasks.mjs";

const N = "0x1000000000000000000000000000000000000001";
const STAKING = "0x2000000000000000000000000000000000000002";

function fakeChain({ reads = {}, reverts = {} } = {}) {
  const sent = [];
  return {
    sent,
    read: async ({ functionName }) => {
      const value = reads[functionName];
      if (value instanceof Error) throw value;
      return value;
    },
    simulate: async ({ functionName }) => {
      if (reverts[functionName]) throw new Error(reverts[functionName]);
    },
    send: async ({ functionName }) => {
      sent.push(functionName);
      return `0xhash-${functionName}`;
    },
  };
}

const quiet = () => {};

test("oracle: does nothing without a standing report", async () => {
  const chain = fakeChain({ reads: { oracleFailureReportedAt: 0n } });
  assert.equal((await runOracleTask({ chain, n: N, log: quiet })).action, "none");
  assert.deepEqual(chain.sent, []);
});

test("oracle: clears a report once the oracle prices", async () => {
  const chain = fakeChain({ reads: { oracleFailureReportedAt: 1_700_000_000n } });
  const result = await runOracleTask({ chain, n: N, log: quiet });
  assert.equal(result.action, "cleared");
  assert.deepEqual(chain.sent, ["clearOracleFailure"]);
});

test("oracle: leaves the report while the oracle is still down", async () => {
  const chain = fakeChain({
    reads: { oracleFailureReportedAt: 100n, oracleFailureExitAt: 100n + 7n * 86_400n },
    reverts: { clearOracleFailure: "OracleUnavailable()" },
  });
  const result = await runOracleTask({ chain, n: N, log: quiet });
  assert.equal(result.action, "oracle-down");
  assert.equal(result.exitAt, 604_900n);
  assert.deepEqual(chain.sent, []);
});

test("oracle: a dry run sends nothing", async () => {
  const chain = fakeChain({ reads: { oracleFailureReportedAt: 5n } });
  assert.equal((await runOracleTask({ chain, n: N, dryRun: true, log: quiet })).action, "would-clear");
  assert.deepEqual(chain.sent, []);
});

test("staking: syncs and skips the release when none is ready", async () => {
  const chain = fakeChain({ reads: { surplusMintCapacity: [0n, false] } });
  const result = await runStakingTask({ chain, n: N, rewardStaking: STAKING, log: quiet });
  assert.equal(result.release, "not-ready");
  assert.deepEqual(chain.sent, ["sync"]);
});

test("staking: releases directly when sync left a ready release", async () => {
  const chain = fakeChain({ reads: { surplusMintCapacity: [10n ** 21n, true] } });
  await runStakingTask({ chain, n: N, rewardStaking: STAKING, log: quiet });
  assert.deepEqual(chain.sent, ["sync", "releaseSurplus"]);
});

test("staking: a ready release blocked by a stale price is not sent", async () => {
  const chain = fakeChain({
    reads: { surplusMintCapacity: [1n, true] },
    reverts: { releaseSurplus: "StalePrice()" },
  });
  const result = await runStakingTask({ chain, n: N, rewardStaking: STAKING, log: quiet });
  assert.equal(result.release, "blocked");
  assert.deepEqual(chain.sent, ["sync"]);
});

test("staking: a reverting capacity view (oracle down) still lets sync run", async () => {
  const chain = fakeChain({ reads: { surplusMintCapacity: new Error("OracleUnavailable()") } });
  const result = await runStakingTask({ chain, n: N, rewardStaking: STAKING, log: quiet });
  assert.equal(result.release, "oracle-down");
  assert.deepEqual(chain.sent, ["sync"]);
});
