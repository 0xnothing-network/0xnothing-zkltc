import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildAppConfig, checkOracleParams } from "../lib/app-config.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const network = JSON.parse(fs.readFileSync(path.join(root, "config/network.mainnet.json"), "utf8"));
const addr = (n) => `0x${n.toString(16).padStart(40, "0")}`;

const valid = {
  feedHeartbeatSeconds: 3600,
  feedDeviationBps: 50,
  mintMaxPriceAgeSeconds: 3600,
  oracleMaxAgeSeconds: 4000,
  mintFeeBps: 50,
  redeemFeeBps: 60,
  mintLimitPerHourN: 1000,
};

test("oracle rules match the deploy script", () => {
  assert.deepEqual(checkOracleParams(valid), []);
  assert.match(checkOracleParams({ ...valid, mintMaxPriceAgeSeconds: 3599 }).join(), /heartbeat/);
  assert.match(checkOracleParams({ ...valid, oracleMaxAgeSeconds: 3000 }).join(), /at least mintMaxPriceAge/);
  assert.match(checkOracleParams({ ...valid, redeemFeeBps: 49 }).join(), /redeemFeeBps must be at least/);
  assert.match(checkOracleParams({ ...valid, feedDeviationBps: 201, mintFeeBps: 201, redeemFeeBps: 201 }).join(), /above 2%/);
  assert.match(checkOracleParams({ ...valid, mintLimitPerHourN: 100_001 }).join(), /100,000/);
});

test("the committed guesses pass the deploy script's rules", () => {
  const { errors } = buildAppConfig({ network });
  assert.deepEqual(errors, []);
});

test("without manifests every address is null and listed as a gap", () => {
  const { outputs, todo } = buildAppConfig({ network });
  assert.equal(outputs["web.mainnet.json"].n, null);
  assert.ok(todo.some((item) => item.includes("mainnet-core.json missing")));
  assert.ok(todo.some((item) => item === "web.mainnet.json: n is not set"));
});

test("manifests fill the addresses, and the deployed oracle parameters win", () => {
  const filled = { ...network, chain: { ...network.chain, chainId: 9999 } };
  const core = { chainId: 9999, scriptBlock: 123, n: addr(1), wzkLTC: addr(2), pump: addr(3), rewardStaking: addr(4), feedDeviationBps: 80 };
  const fi = { chainId: 9999, scriptBlock: 130, n: addr(1), wzkLTC: addr(2), pump: addr(3), dexFactory: addr(5) };
  const { outputs, errors } = buildAppConfig({ network: filled, core, fi });
  assert.deepEqual(errors.filter((e) => !e.includes("deviation")), []);
  assert.equal(outputs["web.mainnet.json"].n, addr(1));
  assert.equal(outputs["web.mainnet.json"].oracleGuards.feedDeviationBps, 80);
  assert.equal(outputs["subgraphs/0xfi.mainnet.json"].factoryAddress, addr(5));
  assert.equal(outputs["subgraphs/0xfi.mainnet.json"].startBlock, 130);
  assert.equal(outputs["keeper.mainnet.json"].rewardStaking, addr(4));
  assert.equal(outputs["wallet.mainnet.json"].network.id, "litvm-9999");
});

test("a manifest for another chain, or two manifests that disagree, is an error", () => {
  const filled = { ...network, chain: { ...network.chain, chainId: 9999 } };
  const { errors } = buildAppConfig({ network: filled, core: { chainId: 1, n: addr(1) }, fi: { chainId: 9999, n: addr(2) } });
  assert.ok(errors.some((e) => e.includes("differs from network chainId")));
  assert.ok(errors.some((e) => e.includes("n differs between")));
});
