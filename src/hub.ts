import { Address, BigDecimal, BigInt, Bytes, dataSource } from "@graphprotocol/graph-ts";

// v0.2.0 USD helper: values hub amounts at the latest oracle price mirrored from the spoke.
function hubUSD(a: HubAsset, amount: BigInt): BigDecimal | null {
  let p = a.lastPriceUSD;
  if (p === null) return null;
  let s = "1";
  for (let i = 0; i < a.decimals; i++) s += "0";
  return amount.toBigDecimal().div(BigDecimal.fromString(s)).times(p as BigDecimal);
}
function addBD(x: BigDecimal | null, y: BigDecimal | null): BigDecimal {
  let a = x === null ? BigDecimal.zero() : (x as BigDecimal);
  return y === null ? a : a.plus(y as BigDecimal);
}
const RAY_BD = BigDecimal.fromString("1000000000000000000000000000");
import {
  Add as AddEvent,
  Remove as RemoveEvent,
  Draw as DrawEvent,
  Restore as RestoreEvent,
  RefreshPremium as RefreshPremiumEvent,
  ReportDeficit as ReportDeficitEvent,
  TransferShares as TransferSharesEvent,
  AddAsset as AddAssetEvent,
  UpdateAsset as UpdateAssetEvent,
  UpdateAssetConfig as UpdateAssetConfigEvent,
  AddSpoke as AddSpokeEvent,
  UpdateSpokeConfig as UpdateSpokeConfigEvent,
  MintFeeShares as MintFeeSharesEvent,
  Sweep as SweepEvent,
  Reclaim as ReclaimEvent,
  EliminateDeficit as EliminateDeficitEvent,
} from "../generated/HubCore/Hub";
import {
  Hub,
  HubAsset,
  HubSpokeConfig,
  HubSpokeConfigSnapshot,
  HubSpokeFlow,
  HubAssetDaily,
  Spoke,
  SpokeLiquidationConfig,
  Reserve,
  DynamicReserveConfig,
  NonMarketHubSpoke,
  FeeMint,
  Sweep,
  Reclaim,
  DeficitEliminated,
} from "../generated/schema";
import { Spoke as SpokeTemplate } from "../generated/templates";
import { SpokeProbe } from "../generated/HubCore/SpokeProbe";

// ── Hub name registry ─────────────────────────────────────
const CORE = "0xcca852bc40e560adc3b1cc58ca5b55638ce826c9";
const PLUS = "0x06002e9c4412cb7814a791ea3666d905871e536a";
const PRIME = "0x943827dca022d0f354a8a8c332da1e5eb9f9f931";
const GLOBAL_DOLLAR = "0x62d63197660c080236193ca60b70e49a08e90368";
const SENTORA = "0xd138fcb0e8c52fdbb2ac4573fa4d8925cf11e9c2";
const COINBASE_STOCKS = "0xa4d5947eb727a052bae69c593ffc84247ec9864e";
const AVALANCHE_CORE = "0xd07369fae4a5bb13c9ce446b052c7867b1abdf6e";
const ZERO_ADDR = Address.fromString("0x0000000000000000000000000000000000000000");

// Spokes listed as static data sources in the manifest for this network.
// A template must not also be created for these, or events double-index.
const MAINNET_STATIC_SPOKES: string[] = [
  "0x94e7a5dcbe816e498b89ab752661904e2f56c485", // Main
  "0x973a023a77420ba610f06b3858ad991df6d85a08", // Bluechip
  "0x3131fe68c4722e726fe6b2819ed68e514395b9a4", // Kelp
  "0xe1900480ac69f0b296841cd01cc37546d92f35cd", // Lido
  "0x58131e79531cab1d52301228d1f7b842f26b9649", // Ethena Correlated
  "0xba1b3d55d249692b669a164024a838309b7508af", // Ethena Ecosystem
  "0xbf10bdfe177de0336afd7fccf80a904e15386219", // Etherfi
  "0xd8b93635b8c6d0ff98cbe90b5988e3f2d1cd9da1", // Forex
  "0x65407b940966954b23dfa3caa5c0702bb42984dc", // Gold
  "0x7ec68b5695e803e98a21a9a05d744f28b0a7753d", // Lombard
  "0x956d8e0a89cfa3744428c4641b5a53b56167a7f9", // USDG Pendle
  "0x774b9655413c34809c1f1b16b654465a89ebe989", // Maple SyrupUSDG
  "0xad75ce6354f87f3135ce10621d385d8d1e2562c2", // PAXG Gold
  "0x115af1c2db26cd8eca3f29055e4e424af4edf616", // Gold Correlated
  "0x9ebf0c19bf7dfe859820cc09e846114b53814e52", // RLUSD Yield
  "0xa37e7cdc557f3c7f745fb3f337b6439979662c46", // Bluechip Sentora
  "0xbb97b61ad6747d337e5805f2d159d275bb1f0828", // OUSD Yield
];

const STATIC_SPOKES: string[] = [
  "0x17905db0e4a3514467539956c084180616ae7b8d", // base Coinbase Stocks
  "0x435272ceff93a1e657e8abfdf0a13e95900a3a56", // avalanche Main
  "0x6a37776b5e026dbdf043b4f933c323c84dd1b514", // avalanche Forex
  "0x3b517594277c67307cf2d7cbe6fe1d4399b68c41", // avalanche AVAX Correlated
  "0xaf22446124e566e54845f65b722e4dcbf12b650a", // avalanche Ethena Ecosystem
];

function isStaticSpoke(addr: Address): boolean {
  let n = dataSource.network();
  let a = addr.toHexString().toLowerCase();
  if (n == "mainnet") return MAINNET_STATIC_SPOKES.includes(a);
  if (n == "base" || n == "avalanche") return STATIC_SPOKES.includes(a);
  return false;
}

function chainIdOf(): i32 {
  let n = dataSource.network();
  if (n == "base") return 8453;
  if (n == "avalanche") return 43114;
  return 1;
}

function hubName(addr: Address): string {
  let a = addr.toHexString().toLowerCase();
  if (a == CORE || a == AVALANCHE_CORE) return "Core";
  if (a == PLUS) return "Plus";
  if (a == PRIME) return "Prime";
  if (a == GLOBAL_DOLLAR) return "Global Dollar";
  if (a == SENTORA) return "Sentora";
  if (a == COINBASE_STOCKS) return "Coinbase Stocks";
  return "Unknown";
}

function addrId(addr: Address): Bytes {
  return Bytes.fromHexString(addr.toHexString());
}

// User-market spokes expose ORACLE(). Treasury fee receivers and TokenizationSpoke
// vaults are also registered with AddSpoke, but neither implements ORACLE().
// eth_call runs against the end of the event's block, after the spoke constructor
// has set ORACLE() (SetSpokeImmutables is emitted from the constructor).
function isUserMarketSpoke(addr: Address): boolean {
  let oracle = SpokeProbe.bind(addr).try_ORACLE();
  return !oracle.reverted && !oracle.value.equals(ZERO_ADDR);
}

function nonMarketKind(addr: Address): string {
  // TokenizationSpoke.hub() is the connected hub. TreasurySpoke has no hub().
  let hub = SpokeProbe.bind(addr).try_hub();
  if (!hub.reverted && !hub.value.equals(ZERO_ADDR)) return "TOKENIZATION";
  return "FEE_RECEIVER";
}

// ── ID helpers (Bytes-based for performance) ─────────────
function hubAssetIdOf(hubAddr: Address, assetId: BigInt): Bytes {
  return Bytes.fromHexString(hubAddr.toHexString()).concat(Bytes.fromByteArray(Bytes.fromBigInt(assetId)));
}

function configIdOf(hubAddr: Address, assetId: BigInt, spokeAddr: Address): Bytes {
  return hubAssetIdOf(hubAddr, assetId).concat(Bytes.fromHexString(spokeAddr.toHexString()));
}

function eventIdOf(txHash: Bytes, logIndex: BigInt): Bytes {
  return txHash.concat(Bytes.fromByteArray(Bytes.fromBigInt(logIndex)));
}

function dailyIdOf(hubAssetId: Bytes, day: i32): Bytes {
  return hubAssetId.concat(Bytes.fromI32(day));
}

// ── Entity getters ────────────────────────────────────────
function getOrCreateHub(addr: Address, block: BigInt, tx: Bytes): Hub {
  let id = Bytes.fromHexString(addr.toHexString());
  let hub = Hub.load(id);
  if (hub == null) {
    hub = new Hub(id);
    hub.name = hubName(addr);
    hub.chainId = chainIdOf();
    hub.createdAtBlock = block;
    hub.createdAtTx = tx;
    hub.save();
  }
  return hub as Hub;
}

function getOrCreateHubAsset(hubAddr: Address, assetId: BigInt, block: BigInt, tx: Bytes): HubAsset {
  let id = hubAssetIdOf(hubAddr, assetId);
  let a = HubAsset.load(id);
  if (a == null) {
    a = new HubAsset(id);
    a.hub = getOrCreateHub(hubAddr, block, tx).id;
    a.assetId = assetId;
    a.underlying = Bytes.empty();
    a.decimals = 0;
    a.save();
  }
  return a as HubAsset;
}

// Returns the user-market Spoke, creating it and its template on first sight.
// Fee receivers and tokenization vaults are recorded as NonMarketHubSpoke and
// do not get a Spoke entity or a template. A null return means "not a market".
function ensureUserSpoke(addr: Address, block: BigInt, tx: Bytes): Spoke | null {
  let id = addrId(addr);
  let s = Spoke.load(id);
  if (s != null) {
    if (s.hub === null) {
      // First hub that registers the spoke. A spoke can connect to several hubs;
      // the full set is available via HubSpokeConfig.
      s.hub = Bytes.fromHexString(dataSource.address().toHexString());
      s.save();
    }
    return s as Spoke;
  }
  if (NonMarketHubSpoke.load(id) != null) return null;
  if (!isUserMarketSpoke(addr)) {
    let marker = new NonMarketHubSpoke(id);
    marker.kind = nonMarketKind(addr);
    marker.createdAtBlock = block;
    marker.createdAtTx = tx;
    marker.save();
    return null;
  }
  s = new Spoke(id);
  s.createdAtBlock = block;
  s.createdAtTx = tx;
  s.hub = Bytes.fromHexString(dataSource.address().toHexString());
  s.save();
  // Constructor events and any AddReserve before this AddSpoke are not seen by
  // the template. Read current spoke and reserve state now.
  backfillMarketSpoke(s as Spoke, addr, block, tx);
  // Spokes indexed by a static data source (deployed + configured before the
  // hub's AddSpoke) must not also get a template, or events double-index.
  if (!isStaticSpoke(addr)) SpokeTemplate.create(addr);
  return s as Spoke;
}

function backfillMarketSpoke(s: Spoke, spokeAddr: Address, block: BigInt, tx: Bytes): void {
  let probe = SpokeProbe.bind(spokeAddr);
  if (s.oracle === null) {
    let o = probe.try_ORACLE();
    if (!o.reverted) s.oracle = o.value;
  }
  if (s.maxUserReservesLimit === null) {
    let lim = probe.try_MAX_USER_RESERVES_LIMIT();
    if (!lim.reverted) s.maxUserReservesLimit = lim.value;
  }
  if (s.liquidationConfig === null) {
    let lc = probe.try_getLiquidationConfig();
    if (!lc.reverted) {
      let id = addrId(spokeAddr);
      let c = new SpokeLiquidationConfig(id);
      c.spoke = id;
      c.targetHealthFactor = lc.value.targetHealthFactor;
      c.healthFactorForMaxBonus = lc.value.healthFactorForMaxBonus;
      c.liquidationBonusFactor = lc.value.liquidationBonusFactor;
      c.updatedAtBlock = block;
      c.updatedAtTx = tx;
      c.save();
      s.liquidationConfig = id;
    }
  }
  s.save();
  let count = probe.try_getReserveCount();
  if (count.reverted) return;
  let n = count.value.toI32();
  for (let i = 0; i < n; i++) {
    let reserveId = BigInt.fromI32(i);
    let id = hubAssetIdOf(spokeAddr, reserveId);
    let r = Reserve.load(id);
    let res = probe.try_getReserve(reserveId);
    if (res.reverted) continue;
    if (r == null) {
      r = new Reserve(id);
      r.spoke = addrId(spokeAddr);
      r.reserveId = reserveId;
    }
    r.assetId = BigInt.fromI32(res.value.assetId);
    r.hub = addrId(res.value.hub);
    r.underlying = addrId(res.value.underlying);
    r.decimals = res.value.decimals;
    let cfg = probe.try_getReserveConfig(reserveId);
    if (!cfg.reverted) {
      r.collateralRisk = cfg.value.collateralRisk;
      r.paused = cfg.value.paused;
      r.frozen = cfg.value.frozen;
      r.borrowable = cfg.value.borrowable;
      r.receiveSharesEnabled = cfg.value.receiveSharesEnabled;
    } else if (r.collateralRisk === null) {
      r.collateralRisk = res.value.collateralRisk;
    }
    let key = res.value.dynamicConfigKey;
    r.latestDynamicConfigKey = key;
    let dc = probe.try_getDynamicReserveConfig(reserveId, res.value.dynamicConfigKey);
    if (!dc.reverted) {
      r.collateralFactor = dc.value.collateralFactor;
      r.maxLiquidationBonus = dc.value.maxLiquidationBonus;
      r.liquidationFee = dc.value.liquidationFee;
      let dcId = id.concat(Bytes.fromByteArray(Bytes.fromBigInt(key)));
      if (DynamicReserveConfig.load(dcId) == null) {
        let dyn = new DynamicReserveConfig(dcId);
        dyn.reserve = id;
        dyn.key = key;
        dyn.collateralFactor = dc.value.collateralFactor;
        dyn.maxLiquidationBonus = dc.value.maxLiquidationBonus;
        dyn.liquidationFee = dc.value.liquidationFee;
        dyn.createdAtBlock = block;
        dyn.createdAtTx = tx;
        dyn.save();
      }
    }
    r.save();
  }
}

function setFlowSpoke(f: HubSpokeFlow, spoke: Spoke | null, addr: Address): void {
  f.spokeAddress = addrId(addr);
  if (spoke != null) f.spoke = (spoke as Spoke).id;
}

function dayBucket(timestamp: BigInt): i32 {
  return timestamp.toI32() / 86400;
}

function getOrCreateHubAssetDaily(hubAsset: HubAsset, timestamp: BigInt): HubAssetDaily {
  let day = dayBucket(timestamp);
  let id = dailyIdOf(hubAsset.id, day);
  let d = HubAssetDaily.load(id);
  if (d == null) {
    d = new HubAssetDaily(id);
    d.hubAsset = hubAsset.id;
    d.day = day;
    d.date = BigInt.fromI32(day).times(BigInt.fromI32(86400));
    d.totalAddedAmount = BigInt.zero();
    d.totalRemovedAmount = BigInt.zero();
    d.totalDrawnAmount = BigInt.zero();
    d.totalRestoredAmount = BigInt.zero();
    d.totalDeficitRay = BigInt.zero();
    d.flowCount = 0;
  }
  return d as HubAssetDaily;
}

// ── Flow handlers (IHubBase) ─────────────────────────────
export function handleAdd(event: AddEvent): void {
  let hubAddr = dataSource.address();
  let asset = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  let spoke = ensureUserSpoke(event.params.spoke, event.block.number, event.transaction.hash);
  let f = new HubSpokeFlow(eventIdOf(event.transaction.hash, event.logIndex));
  f.type = "ADD";
  f.hub = asset.hub;
  f.hubAsset = asset.id;
  setFlowSpoke(f, spoke, event.params.spoke);
  f.shares = event.params.shares;
  f.amount = event.params.amount;
  f.block = event.block.number;
  f.timestamp = event.block.timestamp;
  f.txHash = event.transaction.hash;
  f.logIndex = event.logIndex;
  f.save();
  let d = getOrCreateHubAssetDaily(asset, event.block.timestamp);
  d.totalAddedAmount = d.totalAddedAmount.plus(event.params.amount);
  d.addedUSD = addBD(d.addedUSD, hubUSD(asset, event.params.amount));
  let fu = hubUSD(asset, event.params.amount);
  if (fu !== null) { f.amountUSD = fu; f.save(); }
  d.flowCount = d.flowCount + 1;
  d.save();
}

export function handleRemove(event: RemoveEvent): void {
  let hubAddr = dataSource.address();
  let asset = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  let spoke = ensureUserSpoke(event.params.spoke, event.block.number, event.transaction.hash);
  let f = new HubSpokeFlow(eventIdOf(event.transaction.hash, event.logIndex));
  f.type = "REMOVE";
  f.hub = asset.hub;
  f.hubAsset = asset.id;
  setFlowSpoke(f, spoke, event.params.spoke);
  f.shares = event.params.shares;
  f.amount = event.params.amount;
  f.block = event.block.number;
  f.timestamp = event.block.timestamp;
  f.txHash = event.transaction.hash;
  f.logIndex = event.logIndex;
  f.save();
  let d = getOrCreateHubAssetDaily(asset, event.block.timestamp);
  d.totalRemovedAmount = d.totalRemovedAmount.plus(event.params.amount);
  d.removedUSD = addBD(d.removedUSD, hubUSD(asset, event.params.amount));
  let fu = hubUSD(asset, event.params.amount);
  if (fu !== null) { f.amountUSD = fu; f.save(); }
  d.flowCount = d.flowCount + 1;
  d.save();
}

export function handleDraw(event: DrawEvent): void {
  let hubAddr = dataSource.address();
  let asset = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  let spoke = ensureUserSpoke(event.params.spoke, event.block.number, event.transaction.hash);
  let f = new HubSpokeFlow(eventIdOf(event.transaction.hash, event.logIndex));
  f.type = "DRAW";
  f.hub = asset.hub;
  f.hubAsset = asset.id;
  setFlowSpoke(f, spoke, event.params.spoke);
  f.drawnShares = event.params.drawnShares;
  f.drawnAmount = event.params.drawnAmount;
  f.block = event.block.number;
  f.timestamp = event.block.timestamp;
  f.txHash = event.transaction.hash;
  f.logIndex = event.logIndex;
  f.save();
  let d = getOrCreateHubAssetDaily(asset, event.block.timestamp);
  d.totalDrawnAmount = d.totalDrawnAmount.plus(event.params.drawnAmount);
  d.drawnUSD = addBD(d.drawnUSD, hubUSD(asset, event.params.drawnAmount));
  let fu = hubUSD(asset, event.params.drawnAmount);
  if (fu !== null) { f.amountUSD = fu; f.save(); }
  d.flowCount = d.flowCount + 1;
  d.save();
}

export function handleRestore(event: RestoreEvent): void {
  let hubAddr = dataSource.address();
  let asset = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  let spoke = ensureUserSpoke(event.params.spoke, event.block.number, event.transaction.hash);
  let f = new HubSpokeFlow(eventIdOf(event.transaction.hash, event.logIndex));
  f.type = "RESTORE";
  f.hub = asset.hub;
  f.hubAsset = asset.id;
  setFlowSpoke(f, spoke, event.params.spoke);
  f.drawnShares = event.params.drawnShares;
  f.drawnAmount = event.params.drawnAmount;
  f.premiumAmount = event.params.premiumAmount;
  f.premiumSharesDelta = event.params.premiumDelta.sharesDelta;
  f.premiumOffsetRayDelta = event.params.premiumDelta.offsetRayDelta;
  f.restoredPremiumRay = event.params.premiumDelta.restoredPremiumRay;
  f.block = event.block.number;
  f.timestamp = event.block.timestamp;
  f.txHash = event.transaction.hash;
  f.logIndex = event.logIndex;
  f.save();
  let d = getOrCreateHubAssetDaily(asset, event.block.timestamp);
  d.totalRestoredAmount = d.totalRestoredAmount.plus(event.params.drawnAmount);
  d.restoredUSD = addBD(d.restoredUSD, hubUSD(asset, event.params.drawnAmount));
  let fu = hubUSD(asset, event.params.drawnAmount);
  if (fu !== null) { f.amountUSD = fu; f.save(); }
  d.flowCount = d.flowCount + 1;
  d.save();
}

export function handleRefreshPremium(event: RefreshPremiumEvent): void {
  let hubAddr = dataSource.address();
  let asset = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  let spoke = ensureUserSpoke(event.params.spoke, event.block.number, event.transaction.hash);
  let f = new HubSpokeFlow(eventIdOf(event.transaction.hash, event.logIndex));
  f.type = "REFRESH_PREMIUM";
  f.hub = asset.hub;
  f.hubAsset = asset.id;
  setFlowSpoke(f, spoke, event.params.spoke);
  f.premiumSharesDelta = event.params.premiumDelta.sharesDelta;
  f.premiumOffsetRayDelta = event.params.premiumDelta.offsetRayDelta;
  f.restoredPremiumRay = event.params.premiumDelta.restoredPremiumRay;
  f.block = event.block.number;
  f.timestamp = event.block.timestamp;
  f.txHash = event.transaction.hash;
  f.logIndex = event.logIndex;
  f.save();
}

export function handleReportDeficit(event: ReportDeficitEvent): void {
  let hubAddr = dataSource.address();
  let asset = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  let spoke = ensureUserSpoke(event.params.spoke, event.block.number, event.transaction.hash);
  let f = new HubSpokeFlow(eventIdOf(event.transaction.hash, event.logIndex));
  f.type = "REPORT_DEFICIT";
  f.hub = asset.hub;
  f.hubAsset = asset.id;
  setFlowSpoke(f, spoke, event.params.spoke);
  f.drawnShares = event.params.drawnShares;
  f.deficitAmountRay = event.params.deficitAmountRay;
  f.premiumSharesDelta = event.params.premiumDelta.sharesDelta;
  f.premiumOffsetRayDelta = event.params.premiumDelta.offsetRayDelta;
  f.restoredPremiumRay = event.params.premiumDelta.restoredPremiumRay;
  f.block = event.block.number;
  f.timestamp = event.block.timestamp;
  f.txHash = event.transaction.hash;
  f.logIndex = event.logIndex;
  f.save();
  let d = getOrCreateHubAssetDaily(asset, event.block.timestamp);
  d.totalDeficitRay = d.totalDeficitRay.plus(event.params.deficitAmountRay);
  asset.totalDeficitRay = (asset.totalDeficitRay === null ? BigInt.zero() : asset.totalDeficitRay as BigInt).plus(event.params.deficitAmountRay);
  asset.save();
  let du = hubUSD(asset, event.params.deficitAmountRay.div(BigInt.fromString("1000000000000000000000000000")));
  if (du !== null) { f.amountUSD = du; f.save(); }
  d.flowCount = d.flowCount + 1;
  d.save();
}

export function handleTransferShares(event: TransferSharesEvent): void {
  let hubAddr = dataSource.address();
  let asset = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  let sender = ensureUserSpoke(event.params.sender, event.block.number, event.transaction.hash);
  let receiver = ensureUserSpoke(event.params.receiver, event.block.number, event.transaction.hash);
  let f = new HubSpokeFlow(eventIdOf(event.transaction.hash, event.logIndex));
  f.type = "TRANSFER_SHARES";
  f.hub = asset.hub;
  f.hubAsset = asset.id;
  setFlowSpoke(f, sender, event.params.sender);
  f.counterpartyAddress = addrId(event.params.receiver);
  if (receiver != null) f.counterpartySpoke = (receiver as Spoke).id;
  f.shares = event.params.shares;
  f.block = event.block.number;
  f.timestamp = event.block.timestamp;
  f.txHash = event.transaction.hash;
  f.logIndex = event.logIndex;
  f.save();
}

// ── Hub config handlers (IHub) ───────────────────────────
export function handleAddAsset(event: AddAssetEvent): void {
  let hubAddr = dataSource.address();
  let a = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  a.underlying = event.params.underlying;
  a.decimals = event.params.decimals;
  a.save();
}

export function handleUpdateAsset(event: UpdateAssetEvent): void {
  let hubAddr = dataSource.address();
  let a = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  a.drawnIndex = event.params.drawnIndex;
  a.drawnRate = event.params.drawnRate;
  a.accruedFees = event.params.accruedFees;
  a.lastUpdatedBlock = event.block.number;
  // drawnRate is a RAY-scaled annual rate
  a.drawnRateAPR = event.params.drawnRate.toBigDecimal().div(RAY_BD);
  a.save();
  let d = getOrCreateHubAssetDaily(a, event.block.timestamp);
  d.drawnRate = event.params.drawnRate;
  d.drawnRateAPR = a.drawnRateAPR;
  d.drawnIndex = event.params.drawnIndex;
  d.accruedFees = event.params.accruedFees;
  d.save();
}

export function handleUpdateAssetConfig(event: UpdateAssetConfigEvent): void {
  let hubAddr = dataSource.address();
  let a = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  a.feeReceiver = event.params.config.feeReceiver;
  a.liquidityFee = event.params.config.liquidityFee;
  a.irStrategy = event.params.config.irStrategy;
  a.reinvestmentController = event.params.config.reinvestmentController;
  a.save();
}

export function handleAddSpoke(event: AddSpokeEvent): void {
  ensureUserSpoke(event.params.spoke, event.block.number, event.transaction.hash);
}

export function handleUpdateSpokeConfig(event: UpdateSpokeConfigEvent): void {
  let hubAddr = dataSource.address();
  let asset = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  let spoke = ensureUserSpoke(event.params.spoke, event.block.number, event.transaction.hash);
  // Fee receivers and tokenization vaults are configured on the hub, but they
  // are not user markets and have no Spoke entity to hang a config on.
  if (spoke == null) return;
  let market = spoke as Spoke;
  let id = configIdOf(hubAddr, event.params.assetId, event.params.spoke);
  let c = HubSpokeConfig.load(id);
  if (c == null) {
    c = new HubSpokeConfig(id);
    c.hub = asset.hub;
    c.hubAsset = asset.id;
    c.spoke = market.id;
  }
  c.addCap = event.params.config.addCap;
  c.drawCap = event.params.config.drawCap;
  c.riskPremiumThreshold = event.params.config.riskPremiumThreshold;
  c.active = event.params.config.active;
  c.halted = event.params.config.halted;
  c.updatedAtBlock = event.block.number;
  c.updatedAtTx = event.transaction.hash;
  c.save();
  let snap = new HubSpokeConfigSnapshot(eventIdOf(event.transaction.hash, event.logIndex));
  snap.config = c.id;
  snap.addCap = c.addCap;
  snap.drawCap = c.drawCap;
  snap.riskPremiumThreshold = c.riskPremiumThreshold;
  snap.active = c.active;
  snap.halted = c.halted;
  snap.block = event.block.number;
  snap.timestamp = event.block.timestamp;
  snap.txHash = event.transaction.hash;
  snap.logIndex = event.logIndex;
  snap.save();
}

export function handleMintFeeShares(event: MintFeeSharesEvent): void {
  let hubAddr = dataSource.address();
  let asset = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  let f = new FeeMint(eventIdOf(event.transaction.hash, event.logIndex));
  f.hub = asset.hub;
  f.hubAsset = asset.id;
  f.feeReceiver = event.params.feeReceiver;
  f.shares = event.params.shares;
  f.assets = event.params.assets;
  f.assetsUSD = hubUSD(asset, event.params.assets);
  f.block = event.block.number;
  f.timestamp = event.block.timestamp;
  f.txHash = event.transaction.hash;
  f.save();
  asset.totalFeesMinted = (asset.totalFeesMinted === null ? BigInt.zero() : asset.totalFeesMinted as BigInt).plus(event.params.assets);
  asset.totalFeesMintedUSD = addBD(asset.totalFeesMintedUSD, f.assetsUSD);
  asset.save();
  let d = getOrCreateHubAssetDaily(asset, event.block.timestamp);
  d.feesMinted = (d.feesMinted === null ? BigInt.zero() : d.feesMinted as BigInt).plus(event.params.assets);
  d.feesMintedUSD = addBD(d.feesMintedUSD, f.assetsUSD);
  d.save();
}

export function handleSweep(event: SweepEvent): void {
  let hubAddr = dataSource.address();
  let asset = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  let f = new Sweep(eventIdOf(event.transaction.hash, event.logIndex));
  f.hub = asset.hub;
  f.hubAsset = asset.id;
  f.reinvestmentController = event.params.reinvestmentController;
  f.amount = event.params.amount;
  f.block = event.block.number;
  f.timestamp = event.block.timestamp;
  f.txHash = event.transaction.hash;
  f.save();
}

export function handleReclaim(event: ReclaimEvent): void {
  let hubAddr = dataSource.address();
  let asset = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  let f = new Reclaim(eventIdOf(event.transaction.hash, event.logIndex));
  f.hub = asset.hub;
  f.hubAsset = asset.id;
  f.reinvestmentController = event.params.reinvestmentController;
  f.amount = event.params.amount;
  f.block = event.block.number;
  f.timestamp = event.block.timestamp;
  f.txHash = event.transaction.hash;
  f.save();
}

export function handleEliminateDeficit(event: EliminateDeficitEvent): void {
  let hubAddr = dataSource.address();
  let asset = getOrCreateHubAsset(hubAddr, event.params.assetId, event.block.number, event.transaction.hash);
  let caller = ensureUserSpoke(event.params.callerSpoke, event.block.number, event.transaction.hash);
  let covered = ensureUserSpoke(event.params.coveredSpoke, event.block.number, event.transaction.hash);
  let f = new DeficitEliminated(eventIdOf(event.transaction.hash, event.logIndex));
  f.hub = asset.hub;
  f.hubAsset = asset.id;
  f.callerAddress = addrId(event.params.callerSpoke);
  f.coveredAddress = addrId(event.params.coveredSpoke);
  if (caller != null) f.callerSpoke = (caller as Spoke).id;
  if (covered != null) f.coveredSpoke = (covered as Spoke).id;
  f.shares = event.params.shares;
  f.deficitAmountRay = event.params.deficitAmountRay;
  f.block = event.block.number;
  f.timestamp = event.block.timestamp;
  f.txHash = event.transaction.hash;
  f.save();
}
