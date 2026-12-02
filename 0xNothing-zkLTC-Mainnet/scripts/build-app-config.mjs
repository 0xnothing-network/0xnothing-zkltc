#!/usr/bin/env node
// Writes apps-config/*.mainnet.json from config/network.mainnet.json and the deploy manifests.
//
//   node 0xNothing-zkLTC-Mainnet/scripts/build-app-config.mjs            write, list what is missing
//   node 0xNothing-zkLTC-Mainnet/scripts/build-app-config.mjs --check    write nothing, fail if outputs are stale
//   node 0xNothing-zkLTC-Mainnet/scripts/build-app-config.mjs --strict   also fail while anything is a guess or unset
//
// MAINNET_MANIFEST_SUFFIX (".rehearsal" for fork runs) picks the manifests, as in the deploy scripts;
// rehearsal output goes to apps-config/rehearsal/, which Git ignores.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildAppConfig } from "./lib/app-config.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const suffix = (process.env.MAINNET_MANIFEST_SUFFIX ?? "").trim();
if (suffix && !/^\.[a-z0-9-]+$/u.test(suffix)) throw new Error("MAINNET_MANIFEST_SUFFIX must look like .rehearsal");

function readJson(file, optional = false) {
  if (optional && !fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

const network = readJson(path.join(root, "config/network.mainnet.json"));
const core = readJson(path.join(root, `contracts/deployments/mainnet-core${suffix}.json`), true);
const fi = readJson(path.join(root, `0xFi/contracts/deployments/mainnet-fi${suffix}.json`), true);
const { outputs, todo, errors } = buildAppConfig({ network, core, fi });

const outDir = path.join(root, "apps-config", suffix ? suffix.slice(1) : "");
let stale = 0;
for (const [name, value] of Object.entries(outputs)) {
  const file = path.join(outDir, name);
  const text = `${JSON.stringify(value, null, 2)}\n`;
  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  if (current === text) continue;
  if (args.has("--check")) {
    stale += 1;
    console.error(`stale: ${path.relative(root, file)}`);
    continue;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  console.log(`wrote ${path.relative(root, file)}`);
}

for (const error of errors) console.error(`error: ${error}`);
if (todo.length) {
  console.log(`\n${todo.length} item(s) to confirm or fill in:`);
  for (const item of todo) console.log(`  - ${item}`);
}
if (errors.length || stale || (args.has("--strict") && todo.length)) process.exitCode = 1;
