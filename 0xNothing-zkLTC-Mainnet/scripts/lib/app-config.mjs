// Builds the mainnet configuration of the web app, 0xWallet, the three subgraphs and the keeper
// from one network file (config/network.mainnet.json) and the two deploy manifests. Pure: no file
// or network access, so the rules can be tested without a chain.

const ADDRESS = /^0x[0-9a-fA-F]{40}$/u;
const ZERO = /^0x0{40}$/iu;

function address(value) {
  return typeof value === "string" && ADDRESS.test(value) && !ZERO.test(value) ? value : null;
}

function blockNumber(value) {
  const text = value === undefined || value === null ? "" : String(value);
  return /^\d+$/u.test(text) ? text : null;
}

/** Every rule the core deploy script enforces on the oracle guards, plus the adapter's age range. */
export function checkOracleParams(params) {
  const problems = [];
  const {
    feedHeartbeatSeconds: h,
    feedDeviationBps: d,
    mintMaxPriceAgeSeconds: mintAge,
    oracleMaxAgeSeconds: maxAge,
    mintFeeBps,
    redeemFeeBps,
    mintLimitPerHourN: limit,
  } = params ?? {};
  const whole = (value) => Number.isSafeInteger(value) && value > 0;
  for (const [name, value] of Object.entries({ h, d, mintAge, maxAge, mintFeeBps, redeemFeeBps, limit })) {
    if (!whole(value)) problems.push(`oracle parameter ${name} must be a positive integer`);
  }
  if (problems.length) return problems;
  if (mintAge < h) problems.push("mintMaxPriceAgeSeconds must be at least the feed heartbeat");
  if (maxAge < mintAge) problems.push("oracleMaxAgeSeconds must be at least mintMaxPriceAgeSeconds");
  if (maxAge < 300 || maxAge > 86_400) problems.push("oracleMaxAgeSeconds must be within 300-86400");
  if (d > 200) problems.push("feed deviation above 2%: no fee configuration satisfies the fee rule");
  for (const [name, fee] of [["mintFeeBps", mintFeeBps], ["redeemFeeBps", redeemFeeBps]]) {
    if (fee < d) problems.push(`${name} must be at least the feed deviation (${d} bps)`);
    if (fee > 200) problems.push(`${name} must be at most 200`);
  }
  if (limit > 100_000) problems.push("mintLimitPerHourN must be at most 100,000");
  return problems;
}

function goldskyEndpoint(goldsky, key) {
  const subgraph = goldsky?.subgraphs?.[key];
  if (!goldsky?.projectId || !subgraph?.name || !subgraph?.version) return null;
  return `https://api.goldsky.com/api/public/${goldsky.projectId}/subgraphs/${subgraph.name}/${subgraph.version}/gn`;
}

/**
 * @param {{ network: object, core?: object | null, fi?: object | null }} input
 * @returns {{ outputs: Record<string, object>, todo: string[], errors: string[] }}
 */
export function buildAppConfig({ network, core = null, fi = null }) {
  const errors = [];
  const todo = Object.entries(network._status ?? {}).map(([field, state]) => `${field}: ${state}`);
  const chain = network.chain ?? {};
  const c = core ?? {};
  const f = fi ?? {};

  if (!core) todo.push("contracts/deployments/mainnet-core.json missing: core addresses are null");
  if (!fi) todo.push("0xFi/contracts/deployments/mainnet-fi.json missing: 0xFi addresses are null");

  // The manifests record what was actually deployed; they win over the network file.
  for (const manifest of [core, fi]) {
    if (manifest?.chainId !== undefined && chain.chainId !== null && Number(manifest.chainId) !== chain.chainId) {
      errors.push(`manifest chainId ${manifest.chainId} differs from network chainId ${chain.chainId}`);
    }
  }
  if (core && fi) {
    for (const key of ["n", "pump", "wzkLTC", "ltcOracle", "btcOracle", "ethOracle"]) {
      if (address(core[key]) && address(fi[key]) && core[key].toLowerCase() !== fi[key].toLowerCase()) {
        errors.push(`${key} differs between the core and 0xFi manifests`);
      }
    }
  }
  const chainId = chain.chainId ?? (core?.chainId !== undefined ? Number(core.chainId) : null);

  const oracleParams = { ...network.oracleParams };
  delete oracleParams._envNames;
  if (core) {
    for (const key of Object.keys(oracleParams)) {
      if (core[key] === undefined) continue;
      const deployed = Number(core[key]);
      if (deployed !== oracleParams[key]) {
        todo.push(`oracleParams.${key}: network file says ${oracleParams[key]}, core manifest says ${deployed}; using the manifest`);
      }
      oracleParams[key] = deployed;
    }
  }
  for (const problem of checkOracleParams(oracleParams)) errors.push(problem);

  const startBlock = blockNumber(c.scriptBlock);
  const fiStartBlock = blockNumber(f.scriptBlock) ?? startBlock;
  const goldsky = network.goldsky ?? {};
  const appUrl = network.web?.appUrl ?? null;

  const web = {
    _note: "Mainnet twin of apps/web/features/fi/config/testnet.generated.json. Keys renamed from NUSD to N. Gauges are not listed: read gaugeForPair(pair) on gaugeFactory.",
    chain: {
      id: chainId,
      name: chain.name ?? null,
      rpcUrl: chain.rpcUrl ?? null,
      wsUrls: chain.wsUrls ?? [],
      explorerUrl: chain.explorerUrl ?? null,
      explorerName: chain.explorerName ?? null,
      multicall3: address(chain.multicall3),
      nativeCurrency: chain.nativeCurrency ?? null,
    },
    appUrl: appUrl ? `${appUrl}${network.web?.fiPath ?? ""}` : null,
    goldskyEndpoint: goldskyEndpoint(goldsky, "fi"),
    pumpGoldskyEndpoint: goldskyEndpoint(goldsky, "pump"),
    nMarketGoldskyEndpoint: goldskyEndpoint(goldsky, "nMarket"),
    deploymentBlock: startBlock,
    synthRiskActionsEnabled: Boolean(network.web?.synthRiskActionsEnabled),
    lendingRiskActionsEnabled: Boolean(network.web?.lendingRiskActionsEnabled),
    n: address(c.n),
    wzkltc: address(c.wzkLTC),
    nbtc: address(f.nBTC),
    neth: address(f.nETH),
    dexFactory: address(f.dexFactory),
    dexRouter: address(f.dexRouter),
    gaugeFactory: address(f.gaugeFactory),
    synthSafetyReserve: address(f.synthSafetyReserve),
    lendingPool: address(f.lendingPool),
    nbtcVault: address(f.nBTCVault),
    nethVault: address(f.nETHVault),
    ltcOracle: address(c.ltcOracle),
    btcOracle: address(c.btcOracle),
    ethOracle: address(c.ethOracle),
    diaLtcFeed: address(c.ltcFeed),
    diaBtcFeed: address(c.btcFeed),
    diaEthFeed: address(c.ethFeed),
    wzkLtcNPair: address(f.wzkLtcNPair),
    nbtcNPair: address(f.nBTCNPair),
    nethNPair: address(f.nETHNPair),
    pumpGraduationAdapter: address(f.pumpGraduationAdapter),
    pumpGraduationController: address(f.pumpGraduationController),
    pumpGraduationRouter: address(c.pumpGraduationRouter),
    pump: address(c.pump),
    pumpLiquidityLocker: address(c.pumpLiquidityLocker),
    lpLocker: address(f.lpLocker),
    tokenMetadataRegistry: address(f.tokenMetadataRegistry),
    treasury: address(c.treasury),
    feeSplitter: address(c.feeSplitter),
    rewardStaking: address(c.rewardStaking),
    pixel: address(c.pixel),
    nMarketplace: address(c.nMarketplace),
    nMarketplaceDeploymentBlock: startBlock,
    oracleGuards: oracleParams,
  };

  const wallet = {
    _note: "Mainnet twin of apps/wallet/src/config/chain.ts, networks.ts (LITVM_NETWORK) and contracts.ts. No Pixel Classic collection and no legacy marketplace on mainnet.",
    network: {
      id: chainId === null ? null : `litvm-${chainId}`,
      name: chain.name ?? null,
      chainId,
      rpcUrl: chain.rpcUrl ?? null,
      explorerUrl: chain.explorerUrl ?? null,
      nativeCurrency: chain.nativeCurrency ?? null,
      builtin: true,
    },
    multicall3: address(chain.multicall3),
    contracts: {
      n: web.n,
      wzkltc: web.wzkltc,
      nbtc: web.nbtc,
      neth: web.neth,
      dexFactory: web.dexFactory,
      dexRouter: web.dexRouter,
      lendingPool: web.lendingPool,
      rewardStaking: web.rewardStaking,
      nOracleAdapter: web.ltcOracle,
      diaLtcFeed: web.diaLtcFeed,
      pumpFactory: web.pump,
      pixelNft: web.pixel,
      nMarketplace: web.nMarketplace,
    },
    fiDeploymentBlock: fiStartBlock,
    pixelStartBlock: startBlock,
  };

  const goldskyNetwork = goldsky.network ?? null;
  const subgraphFi = {
    network: goldskyNetwork,
    factoryAddress: web.dexFactory,
    gaugeFactoryAddress: web.gaugeFactory,
    nbtcVaultAddress: web.nbtcVault,
    nethVaultAddress: web.nethVault,
    lendingPoolAddress: web.lendingPool,
    nAddress: web.n,
    startBlock: Number(fiStartBlock ?? 0) || null,
    factoryStartBlock: Number(fiStartBlock ?? 0) || null,
    gaugeFactoryStartBlock: Number(fiStartBlock ?? 0) || null,
    nbtcVaultStartBlock: Number(fiStartBlock ?? 0) || null,
    nethVaultStartBlock: Number(fiStartBlock ?? 0) || null,
    lendingPoolStartBlock: Number(fiStartBlock ?? 0) || null,
    deploymentName: goldsky.subgraphs?.fi?.name ?? null,
  };
  const subgraphPump = {
    network: goldskyNetwork,
    chainId,
    rpcUrl: chain.rpcUrl ?? null,
    contractAddress: web.pump?.toLowerCase() ?? null,
    startBlock: Number(startBlock ?? 0) || null,
    deploymentName: goldsky.subgraphs?.pump?.name ?? null,
    deploymentVersion: goldsky.subgraphs?.pump?.version ?? null,
    deploymentTag: "untagged",
    goldskySupported: goldskyNetwork !== null,
    approvedNetworks: goldskyNetwork ? [goldskyNetwork] : [],
    graduationPolicy: {
      mode: "controller-active",
      controllerAddress: web.pumpGraduationController?.toLowerCase() ?? null,
      adapterAddress: web.pumpGraduationAdapter?.toLowerCase() ?? null,
    },
  };
  const subgraphNMarket = {
    _note: "The testnet subgraph hardcodes its sources in subgraph.yaml. Mainnet has one collection (Pixel V2) and the marketplace with listing epochs and offerIdOf, so the ABI and handlers must be updated before deploying.",
    network: goldskyNetwork,
    marketplaceAddress: web.nMarketplace,
    pixelAddress: web.pixel,
    startBlock: Number(startBlock ?? 0) || null,
    deploymentName: goldsky.subgraphs?.nMarket?.name ?? null,
    deploymentVersion: goldsky.subgraphs?.nMarket?.version ?? null,
  };

  const keeper = {
    chainId,
    rpcUrl: chain.rpcUrl ?? null,
    n: web.n,
    rewardStaking: web.rewardStaking,
    oracleCheckIntervalSeconds: network.keeper?.oracleCheckIntervalSeconds ?? 300,
    stakingSyncIntervalSeconds: network.keeper?.stakingSyncIntervalSeconds ?? 86_400,
    maxGasPriceGwei: network.keeper?.maxGasPriceGwei ?? null,
  };

  const outputs = {
    "web.mainnet.json": web,
    "wallet.mainnet.json": wallet,
    "subgraphs/0xfi.mainnet.json": subgraphFi,
    "subgraphs/0xpump.mainnet.json": subgraphPump,
    "subgraphs/0xpixel-n-market.mainnet.json": subgraphNMarket,
    "keeper.mainnet.json": keeper,
  };

  // Anything still null is something a person must fill in; list it next to the guesses.
  for (const [file, value] of Object.entries(outputs)) {
    const walk = (node, path) => {
      if (node === null) todo.push(`${file}: ${path} is not set`);
      else if (typeof node === "object" && !Array.isArray(node)) {
        for (const [key, child] of Object.entries(node)) {
          if (!key.startsWith("_") && key !== "maxGasPriceGwei") walk(child, path ? `${path}.${key}` : key);
        }
      }
    };
    walk(value, "");
  }

  return { outputs, todo, errors };
}
