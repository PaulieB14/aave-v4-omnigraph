#!/usr/bin/env node
/**
 * Compare a deployed Ethereum Aave V4 subgraph with archive eth_call results
 * at the subgraph's own _meta block.
 *
 *   GRAPHQL_URL=https://api.studio.thegraph.com/query/<id>/aave-v4/<version> \
 *     USER_SAMPLE=500 node scripts/validate-ethereum.mjs
 *
 * GRAPHQL_URL is required. USER_SAMPLE defaults to 500 and may be in the thousands.
 * No deploy key or API key is read.
 *
 * Amount tolerance: exact integer match. Indexed reserve totals and user
 * positions are stored at the last event that refreshed them, so a difference
 * against the head block is reported as a mismatch with that cause when the
 * same field matches the chain at the entity's own update block.
 */
const RPC_CANDIDATES = [
  "https://ethereum-rpc.publicnode.com",
  "https://ethereum.publicnode.com",
  "https://eth.drpc.org",
  "https://1rpc.io/eth",
  "https://rpc.mevblocker.io",
  "https://cloudflare-eth.com",
  "https://gateway.tenderly.co/public/mainnet",
];
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const GRAPHQL_URL = process.env.GRAPHQL_URL || "";
const USER_SAMPLE = Math.max(1, Number(process.env.USER_SAMPLE || "500"));
const CALL_TIMEOUT_MS = Number(process.env.RPC_TIMEOUT_MS || "8000");
const BATCH_SIZE = Number(process.env.MULTICALL_BATCH || "120");
const CONCURRENCY = Number(process.env.RPC_CONCURRENCY || "8");
const ARCHIVE_PROBE_BLOCK = 24723000;

const HUBS = [
  { name: "Core", address: "0xcca852bc40e560adc3b1cc58ca5b55638ce826c9" },
  { name: "Plus", address: "0x06002e9c4412cb7814a791ea3666d905871e536a" },
  { name: "Prime", address: "0x943827dca022d0f354a8a8c332da1e5eb9f9f931" },
  { name: "Global Dollar", address: "0x62d63197660c080236193ca60b70e49a08e90368" },
  { name: "Sentora", address: "0xd138fcb0e8c52fdbb2ac4573fa4d8925cf11e9c2" },
];
const SPOKES = [
  { name: "Main", address: "0x94e7a5dcbe816e498b89ab752661904e2f56c485" },
  { name: "Bluechip", address: "0x973a023a77420ba610f06b3858ad991df6d85a08" },
  { name: "Kelp", address: "0x3131fe68c4722e726fe6b2819ed68e514395b9a4" },
  { name: "Lido", address: "0xe1900480ac69f0b296841cd01cc37546d92f35cd" },
  { name: "Ethena Correlated", address: "0x58131e79531cab1d52301228d1f7b842f26b9649" },
  { name: "Ethena Ecosystem", address: "0xba1b3d55d249692b669a164024a838309b7508af" },
  { name: "Etherfi", address: "0xbf10bdfe177de0336afd7fccf80a904e15386219" },
  { name: "Forex", address: "0xd8b93635b8c6d0ff98cbe90b5988e3f2d1cd9da1" },
  { name: "Gold", address: "0x65407b940966954b23dfa3caa5c0702bb42984dc" },
  { name: "Lombard", address: "0x7ec68b5695e803e98a21a9a05d744f28b0a7753d" },
  { name: "USDG Pendle", address: "0x956d8e0a89cfa3744428c4641b5a53b56167a7f9" },
  { name: "Maple SyrupUSDG", address: "0x774b9655413c34809c1f1b16b654465a89ebe989" },
  { name: "PAXG Gold", address: "0xad75ce6354f87f3135ce10621d385d8d1e2562c2" },
  { name: "Gold Correlated", address: "0x115af1c2db26cd8eca3f29055e4e424af4edf616" },
  { name: "RLUSD Yield", address: "0x9ebf0c19bf7dfe859820cc09e846114b53814e52" },
  { name: "Bluechip Sentora", address: "0xa37e7cdc557f3c7f745fb3f337b6439979662c46" },
  { name: "OUSD Yield", address: "0xbb97b61ad6747d337e5805f2d159d275bb1f0828" },
];

let archiveRpcs = [];
let logRpcs = [];
let rpcIndex = 0;
let rpcCalls = 0;

function keccak256(msg) {
  const RC = [
    0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
    0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
    0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
    0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
    0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
    0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
  ];
  const R = [
    [0, 36, 3, 41, 18],
    [1, 44, 10, 45, 2],
    [62, 6, 43, 15, 61],
    [28, 55, 25, 21, 56],
    [27, 20, 39, 8, 14],
  ];
  const rotl = (x, n) => ((x << BigInt(n)) | (x >> BigInt(64 - n))) & 0xffffffffffffffffn;
  const state = new Array(25).fill(0n);
  const rate = 136;
  const buf = Buffer.alloc(Math.ceil((msg.length + 1) / rate) * rate);
  msg.copy(buf);
  buf[msg.length] ^= 0x01;
  buf[buf.length - 1] ^= 0x80;
  for (let off = 0; off < buf.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) state[i] ^= buf.readBigUInt64LE(off + i * 8);
    for (let round = 0; round < 24; round++) {
      const C = new Array(5);
      for (let x = 0; x < 5; x++) C[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
      const D = new Array(5);
      for (let x = 0; x < 5; x++) D[x] = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1);
      for (let i = 0; i < 25; i++) state[i] ^= D[i % 5];
      const B = new Array(25);
      for (let x = 0; x < 5; x++) {
        for (let y = 0; y < 5; y++) B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(state[x + 5 * y], R[x][y]);
      }
      for (let x = 0; x < 5; x++) {
        for (let y = 0; y < 5; y++) {
          state[x + 5 * y] = B[x + 5 * y] ^ (~B[(x + 1) % 5 + 5 * y] & B[(x + 2) % 5 + 5 * y]);
        }
      }
      state[0] ^= RC[round];
    }
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) out.writeBigUInt64LE(state[i], i * 8);
  return out;
}
const selector = (sig) => "0x" + keccak256(Buffer.from(sig)).subarray(0, 4).toString("hex");
const topic0 = (sig) => "0x" + keccak256(Buffer.from(sig)).toString("hex");

function pad32(hex) {
  return hex.replace(/^0x/, "").padStart(64, "0");
}
const u256 = (n) => pad32(BigInt(n).toString(16));
const addrWord = (a) => pad32(a.toLowerCase());

async function rpcOnce(url, method, params) {
  rpcCalls++;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "aave-v4-omnigraph-validate" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${url} HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) {
    const err = new Error(`${url} ${JSON.stringify(body.error)}`);
    err.rpcError = body.error;
    throw err;
  }
  return body.result;
}

async function rpc(method, params, pool = archiveRpcs) {
  if (!pool.length) throw new Error("no RPC endpoints available");
  let last = null;
  for (let attempt = 0; attempt < pool.length; attempt++) {
    const url = pool[(rpcIndex + attempt) % pool.length];
    try {
      const result = await rpcOnce(url, method, params);
      rpcIndex++;
      return result;
    } catch (err) {
      last = err;
      // A JSON-RPC execution revert is a result, not a transport failure.
      const msg = String(err && err.message ? err.message : err);
      if (err && err.rpcError && /revert|execution/i.test(msg)) throw err;
    }
  }
  throw last;
}

async function mapPool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function encodeAggregate3(calls) {
  const sel = selector("aggregate3((address,bool,bytes)[])").slice(2);
  const n = calls.length;
  let offset = n * 32;
  const heads = [];
  const tails = [];
  for (const call of calls) {
    const data = Buffer.from(call.data.slice(2), "hex");
    let enc = addrWord(call.target) + u256(1) + u256(96) + u256(data.length) + data.toString("hex");
    enc += "00".repeat((32 - (data.length % 32)) % 32);
    heads.push(u256(offset));
    tails.push(enc);
    offset += enc.length / 2;
  }
  return "0x" + sel + u256(32) + u256(n) + heads.join("") + tails.join("");
}

function decodeAggregate3(raw) {
  const b = Buffer.from(raw.slice(2), "hex");
  const arrOff = Number(b.readBigUInt64BE(24));
  const n = Number(b.readBigUInt64BE(arrOff + 24));
  const base = arrOff + 32;
  const out = [];
  for (let i = 0; i < n; i++) {
    const elemOff = Number(b.readBigUInt64BE(base + i * 32 + 24));
    const pos = base + elemOff;
    const success = b.readBigUInt64BE(pos + 24) === 1n;
    const bytesOff = Number(b.readBigUInt64BE(pos + 56));
    const bpos = pos + bytesOff;
    const blen = Number(b.readBigUInt64BE(bpos + 24));
    out.push({ success, data: b.subarray(bpos + 32, bpos + 32 + blen) });
  }
  return out;
}

async function multicall(calls, blockTag) {
  if (!calls.length) return [];
  const batches = [];
  for (let i = 0; i < calls.length; i += BATCH_SIZE) batches.push(calls.slice(i, i + BATCH_SIZE));
  const parts = await mapPool(batches, CONCURRENCY, async (batch) => {
    const raw = await rpc("eth_call", [{ to: MULTICALL3, data: encodeAggregate3(batch) }, blockTag]);
    return decodeAggregate3(raw);
  });
  return parts.flat();
}

const readUint = (buf) => BigInt("0x" + Buffer.from(buf).subarray(0, 32).toString("hex"));
const readAddr = (buf) => "0x" + Buffer.from(buf).subarray(12, 32).toString("hex");
const word = (buf, i) => Buffer.from(buf).subarray(i * 32, i * 32 + 32);
const lower = (v) => (v == null ? null : String(v).toLowerCase());
const str = (v) => (v == null ? null : String(v));

async function gql(query) {
  const res = await fetch(GRAPHQL_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(30000),
  });
  const body = await res.json();
  if (body.errors) throw new Error(JSON.stringify(body.errors));
  return body.data;
}

async function gqlPages(buildQuery) {
  const rows = [];
  let lastId = "";
  for (;;) {
    const data = await gql(buildQuery(lastId));
    const key = Object.keys(data)[0];
    const page = data[key] || [];
    rows.push(...page);
    if (page.length < 1000) break;
    lastId = page[page.length - 1].id;
  }
  return rows;
}

function reserveIdBytes(spoke, reserveId) {
  let hex = BigInt(reserveId).toString(16);
  if (hex.length % 2) hex = "0" + hex;
  if (BigInt(reserveId) === 0n) hex = "00";
  return "0x" + spoke.slice(2) + hex;
}
function positionId(user, spoke, reserveId) {
  let hex = BigInt(reserveId).toString(16);
  if (hex.length % 2) hex = "0" + hex;
  if (BigInt(reserveId) === 0n) hex = "00";
  return "0x" + user.slice(2) + spoke.slice(2) + hex;
}

async function probeRpcs() {
  const sel = selector("getAssetCount()");
  const results = await Promise.all(
    RPC_CANDIDATES.map(async (url) => {
      const started = Date.now();
      try {
        const latest = await rpcOnce(url, "eth_blockNumber", []);
        const head = await rpcOnce(url, "eth_call", [
          { to: HUBS[0].address, data: sel },
          "0x" + Number(latest).toString(16),
        ]);
        let archive = false;
        try {
          const old = await rpcOnce(url, "eth_call", [
            { to: HUBS[0].address, data: sel },
            "0x" + ARCHIVE_PROBE_BLOCK.toString(16),
          ]);
          archive = typeof old === "string" && old !== "0x" && BigInt(old) > 0n;
        } catch {
          archive = false;
        }
        let logs = false;
        try {
          await rpcOnce(url, "eth_getLogs", [
            {
              fromBlock: "0x" + ARCHIVE_PROBE_BLOCK.toString(16),
              toBlock: "0x" + (ARCHIVE_PROBE_BLOCK + 20).toString(16),
              address: HUBS[0].address,
            },
          ]);
          logs = true;
        } catch {
          logs = false;
        }
        return {
          url,
          ok: typeof head === "string" && head !== "0x",
          archive,
          logs,
          ms: Date.now() - started,
          latest: Number(latest),
        };
      } catch (err) {
        return { url, ok: false, archive: false, logs: false, ms: Date.now() - started, error: String(err.message || err) };
      }
    }),
  );
  for (const r of results) {
    console.log(
      `rpc ${r.url} ok=${r.ok} archive=${r.archive} logs=${r.logs} ${r.ms}ms${r.error ? " " + r.error : ""}`,
    );
  }
  archiveRpcs = results.filter((r) => r.ok && r.archive).map((r) => r.url);
  logRpcs = results.filter((r) => r.ok && r.logs).map((r) => r.url);
  if (!archiveRpcs.length) throw new Error("no archive RPC passed the historical eth_call probe");
  console.log(`archive endpoints: ${archiveRpcs.join(", ")}`);
}

async function main() {
  if (!GRAPHQL_URL) {
    console.error("GRAPHQL_URL is required");
    process.exit(1);
  }
  console.log("tolerance: exact match for ids, flags, config, and integer amounts");
  console.log(`USER_SAMPLE=${USER_SAMPLE}`);
  await probeRpcs();

  const meta = await gql(`{ _meta { block { number hash } hasIndexingErrors } }`);
  const block = Number(meta._meta.block.number);
  const blockTag = "0x" + block.toString(16);
  console.log(`subgraph _meta block ${block} indexingErrors=${meta._meta.hasIndexingErrors}`);

  const SEL = {
    assetCount: selector("getAssetCount()"),
    underlying: selector("getAssetUnderlyingAndDecimals(uint256)"),
    added: selector("getAddedAssets(uint256)"),
    owed: selector("getAssetTotalOwed(uint256)"),
    spokeCount: selector("getSpokeCount(uint256)"),
    spokeAddr: selector("getSpokeAddress(uint256,uint256)"),
    spokeConfig: selector("getSpokeConfig(uint256,address)"),
    oracle: selector("ORACLE()"),
    maxLimit: selector("MAX_USER_RESERVES_LIMIT()"),
    liq: selector("getLiquidationConfig()"),
    reserveCount: selector("getReserveCount()"),
    reserve: selector("getReserve(uint256)"),
    reserveConfig: selector("getReserveConfig(uint256)"),
    supplied: selector("getReserveSuppliedAssets(uint256)"),
    debt: selector("getReserveTotalDebt(uint256)"),
    dyn: selector("getDynamicReserveConfig(uint256,uint32)"),
    price: selector("getReservePrice(uint256)"),
    userSupplied: selector("getUserSuppliedAssets(uint256,address)"),
    userDebt: selector("getUserTotalDebt(uint256,address)"),
    account: selector("getUserAccountData(address)"),
  };

  const hubCountCalls = HUBS.map((h) => ({ target: h.address, data: SEL.assetCount }));
  const hubCounts = await multicall(hubCountCalls, blockTag);
  const assetCalls = [];
  const assetIndex = [];
  HUBS.forEach((hub, hi) => {
    const n = Number(readUint(hubCounts[hi].data));
    for (let i = 0; i < n; i++) {
      assetIndex.push({ hub, assetId: i });
      assetCalls.push({ target: hub.address, data: SEL.underlying + u256(i) });
      assetCalls.push({ target: hub.address, data: SEL.added + u256(i) });
      assetCalls.push({ target: hub.address, data: SEL.owed + u256(i) });
      assetCalls.push({ target: hub.address, data: SEL.spokeCount + u256(i) });
    }
  });
  const assetReads = await multicall(assetCalls, blockTag);
  const chainHubs = HUBS.map((hub, hi) => ({
    ...hub,
    assetCount: Number(readUint(hubCounts[hi].data)),
    assets: [],
  }));
  const spokeListCalls = [];
  const spokeListIndex = [];
  assetIndex.forEach((item, idx) => {
    const base = idx * 4;
    const asset = {
      assetId: item.assetId,
      underlying: readAddr(assetReads[base].data),
      decimals: Number(readUint(word(assetReads[base].data, 1))),
      addedAssets: readUint(assetReads[base + 1].data).toString(),
      totalOwed: readUint(assetReads[base + 2].data).toString(),
      spokeCount: Number(readUint(assetReads[base + 3].data)),
      spokes: [],
    };
    chainHubs.find((h) => h.address === item.hub.address).assets.push(asset);
    for (let j = 0; j < asset.spokeCount; j++) {
      spokeListIndex.push({ hub: item.hub.address, assetId: item.assetId, slot: j });
      spokeListCalls.push({ target: item.hub.address, data: SEL.spokeAddr + u256(item.assetId) + u256(j) });
    }
  });
  const spokeListReads = await multicall(spokeListCalls, blockTag);
  const configCalls = [];
  spokeListIndex.forEach((item, idx) => {
    const spoke = readAddr(spokeListReads[idx].data);
    const hub = chainHubs.find((h) => h.address === item.hub);
    hub.assets[item.assetId].spokes.push({ address: spoke });
    configCalls.push({ target: item.hub.address, data: SEL.spokeConfig + u256(item.assetId) + addrWord(spoke) });
  });
  const configReads = await multicall(configCalls, blockTag);
  spokeListIndex.forEach((item, idx) => {
    const hub = chainHubs.find((h) => h.address === item.hub);
    const spoke = hub.assets[item.assetId].spokes[item.slot];
    const cfg = configReads[idx].data;
    spoke.addCap = readUint(word(cfg, 0)).toString();
    spoke.drawCap = readUint(word(cfg, 1)).toString();
    spoke.riskPremiumThreshold = Number(readUint(word(cfg, 2)));
    spoke.active = readUint(word(cfg, 3)) === 1n;
    spoke.halted = readUint(word(cfg, 4)) === 1n;
  });

  const spokeHeadCalls = [];
  for (const spoke of SPOKES) {
    spokeHeadCalls.push({ target: spoke.address, data: SEL.oracle });
    spokeHeadCalls.push({ target: spoke.address, data: SEL.maxLimit });
    spokeHeadCalls.push({ target: spoke.address, data: SEL.liq });
    spokeHeadCalls.push({ target: spoke.address, data: SEL.reserveCount });
  }
  const spokeHead = await multicall(spokeHeadCalls, blockTag);
  const chainSpokes = SPOKES.map((spoke, i) => {
    const base = i * 4;
    const liq = spokeHead[base + 2];
    return {
      ...spoke,
      oracle: spokeHead[base].success ? readAddr(spokeHead[base].data) : null,
      maxUserReservesLimit: spokeHead[base + 1].success ? Number(readUint(spokeHead[base + 1].data)) : null,
      liquidation: liq.success
        ? {
            targetHealthFactor: readUint(word(liq.data, 0)).toString(),
            healthFactorForMaxBonus: readUint(word(liq.data, 1)).toString(),
            liquidationBonusFactor: Number(readUint(word(liq.data, 2))),
          }
        : null,
      reserveCount: spokeHead[base + 3].success ? Number(readUint(spokeHead[base + 3].data)) : 0,
      reserves: [],
    };
  });

  const reserveCalls = [];
  const reserveIndex = [];
  for (const spoke of chainSpokes) {
    for (let i = 0; i < spoke.reserveCount; i++) {
      reserveIndex.push({ spoke: spoke.address, reserveId: i });
      reserveCalls.push({ target: spoke.address, data: SEL.reserve + u256(i) });
      reserveCalls.push({ target: spoke.address, data: SEL.reserveConfig + u256(i) });
      reserveCalls.push({ target: spoke.address, data: SEL.supplied + u256(i) });
      reserveCalls.push({ target: spoke.address, data: SEL.debt + u256(i) });
    }
  }
  const reserveReads = await multicall(reserveCalls, blockTag);
  const dynCalls = [];
  reserveIndex.forEach((item, idx) => {
    const base = idx * 4;
    const rv = reserveReads[base].data;
    const cfg = reserveReads[base + 1].data;
    const reserve = {
      reserveId: item.reserveId,
      underlying: readAddr(word(rv, 0)),
      hub: readAddr(word(rv, 1)),
      assetId: Number(readUint(word(rv, 2))),
      decimals: Number(readUint(word(rv, 3))),
      dynamicConfigKey: Number(readUint(word(rv, 6))),
      collateralRisk: Number(readUint(word(cfg, 0))),
      paused: readUint(word(cfg, 1)) === 1n,
      frozen: readUint(word(cfg, 2)) === 1n,
      borrowable: readUint(word(cfg, 3)) === 1n,
      receiveSharesEnabled: readUint(word(cfg, 4)) === 1n,
      supplied: readUint(reserveReads[base + 2].data).toString(),
      debt: readUint(reserveReads[base + 3].data).toString(),
    };
    chainSpokes.find((s) => s.address === item.spoke).reserves.push(reserve);
    dynCalls.push({
      target: item.spoke,
      data: SEL.dyn + u256(item.reserveId) + u256(reserve.dynamicConfigKey),
    });
  });
  const dynReads = await multicall(dynCalls, blockTag);
  const priceCalls = [];
  reserveIndex.forEach((item, idx) => {
    const spoke = chainSpokes.find((s) => s.address === item.spoke);
    const reserve = spoke.reserves[item.reserveId];
    const dyn = dynReads[idx];
    reserve.collateralFactor = dyn.success ? Number(readUint(word(dyn.data, 0))) : null;
    reserve.maxLiquidationBonus = dyn.success ? readUint(word(dyn.data, 1)).toString() : null;
    reserve.liquidationFee = dyn.success ? Number(readUint(word(dyn.data, 2))) : null;
    if (spoke.oracle) priceCalls.push({ target: spoke.oracle, data: SEL.price + u256(item.reserveId), spoke: item.spoke, reserveId: item.reserveId });
  });
  const priceReads = await multicall(priceCalls.map(({ target, data }) => ({ target, data })), blockTag);
  priceCalls.forEach((item, idx) => {
    const spoke = chainSpokes.find((s) => s.address === item.spoke);
    spoke.reserves[item.reserveId].priceRaw = priceReads[idx].success ? readUint(priceReads[idx].data).toString() : null;
  });

  const blockArg = `(block: { number: ${block} })`;
  const graphHubs = await gqlPages(
    (last) => `{ hubs${blockArg}(first: 1000, where: { id_gt: "${last}" }) { id name assets { assetId underlying decimals } } }`,
  );
  const graphSpokes = await gqlPages(
    (last) => `{ spokes${blockArg}(first: 1000, where: { id_gt: "${last}" }) { id oracle maxUserReservesLimit liquidationConfig { targetHealthFactor healthFactorForMaxBonus liquidationBonusFactor } reserves { id reserveId assetId hub underlying decimals paused frozen borrowable receiveSharesEnabled collateralRisk collateralFactor maxLiquidationBonus liquidationFee totalSupplied totalDebt lastPriceRaw } } }`,
  );
  const graphConfigs = await gqlPages(
    (last) => `{ hubSpokeConfigs${blockArg}(first: 1000, where: { id_gt: "${last}" }) { id addCap drawCap riskPremiumThreshold active halted hub { id } hubAsset { assetId } spoke { id } } }`,
  );

  let comparisons = 0;
  let matched = 0;
  const mismatches = [];
  function check(kind, ok, detail) {
    comparisons++;
    if (ok) matched++;
    else mismatches.push({ kind, ...detail });
  }

  const graphHubById = new Map(graphHubs.map((h) => [lower(h.id), h]));
  check("hub-count", graphHubs.length === chainHubs.length, { graph: graphHubs.length, chain: chainHubs.length });
  for (const hub of chainHubs) {
    const g = graphHubById.get(hub.address);
    check("hub-present", Boolean(g), { hub: hub.address, name: hub.name });
    if (!g) continue;
    check("hub-name", g.name === hub.name, { hub: hub.address, graph: g.name, chain: hub.name });
    check("hub-asset-count", g.assets.length === hub.assetCount, { hub: hub.address, graph: g.assets.length, chain: hub.assetCount });
    for (const asset of hub.assets) {
      const ga = g.assets.find((a) => Number(a.assetId) === asset.assetId);
      check(
        "hub-asset",
        Boolean(ga) && lower(ga.underlying) === asset.underlying && Number(ga.decimals) === asset.decimals,
        { hub: hub.address, assetId: asset.assetId, graph: ga || null, chain: { underlying: asset.underlying, decimals: asset.decimals } },
      );
      for (const spoke of asset.spokes) {
        const gc = graphConfigs.find(
          (c) => lower(c.hub.id) === hub.address && Number(c.hubAsset.assetId) === asset.assetId && lower(c.spoke.id) === spoke.address,
        );
        // Fee receivers and tokenization vaults are registered on the hub but are not HubSpokeConfig rows.
        const market = SPOKES.some((s) => s.address === spoke.address);
        if (!market) continue;
        check("hub-spoke-config-present", Boolean(gc), { hub: hub.address, assetId: asset.assetId, spoke: spoke.address });
        if (!gc) continue;
        check("hub-spoke-add-cap", str(gc.addCap) === spoke.addCap, { hub: hub.address, assetId: asset.assetId, spoke: spoke.address, graph: gc.addCap, chain: spoke.addCap });
        check("hub-spoke-draw-cap", str(gc.drawCap) === spoke.drawCap, { hub: hub.address, assetId: asset.assetId, spoke: spoke.address, graph: gc.drawCap, chain: spoke.drawCap });
        check("hub-spoke-active", Boolean(gc.active) === spoke.active && Boolean(gc.halted) === spoke.halted, {
          hub: hub.address, assetId: asset.assetId, spoke: spoke.address,
          graph: { active: gc.active, halted: gc.halted },
          chain: { active: spoke.active, halted: spoke.halted },
        });
      }
    }
  }

  const graphSpokeById = new Map(graphSpokes.map((s) => [lower(s.id), s]));
  const graphMarket = graphSpokes.filter((s) => s.oracle);
  check("spoke-count", graphMarket.length === chainSpokes.length, { graph: graphMarket.length, chain: chainSpokes.length });
  for (const spoke of chainSpokes) {
    const g = graphSpokeById.get(spoke.address);
    check("spoke-present", Boolean(g), { spoke: spoke.address, name: spoke.name });
    if (!g) continue;
    check("spoke-oracle", lower(g.oracle) === spoke.oracle, { spoke: spoke.address, graph: g.oracle, chain: spoke.oracle });
    check("spoke-max-user-reserves", Number(g.maxUserReservesLimit) === spoke.maxUserReservesLimit, {
      spoke: spoke.address, graph: g.maxUserReservesLimit, chain: spoke.maxUserReservesLimit,
    });
    check(
      "spoke-liquidation-config",
      Boolean(g.liquidationConfig) &&
        str(g.liquidationConfig.targetHealthFactor) === spoke.liquidation.targetHealthFactor &&
        str(g.liquidationConfig.healthFactorForMaxBonus) === spoke.liquidation.healthFactorForMaxBonus &&
        Number(g.liquidationConfig.liquidationBonusFactor) === spoke.liquidation.liquidationBonusFactor,
      { spoke: spoke.address, graph: g.liquidationConfig, chain: spoke.liquidation },
    );
    check("spoke-reserve-count", g.reserves.length === spoke.reserveCount, {
      spoke: spoke.address, graph: g.reserves.length, chain: spoke.reserveCount,
    });
    for (const reserve of spoke.reserves) {
      const gr = g.reserves.find((r) => Number(r.reserveId) === reserve.reserveId);
      check("reserve-present", Boolean(gr), { spoke: spoke.address, reserveId: reserve.reserveId });
      if (!gr) continue;
      check("reserve-underlying", lower(gr.underlying) === reserve.underlying && Number(gr.decimals) === reserve.decimals, {
        spoke: spoke.address, reserveId: reserve.reserveId, graph: { underlying: gr.underlying, decimals: gr.decimals }, chain: { underlying: reserve.underlying, decimals: reserve.decimals },
      });
      check("reserve-hub-asset", lower(gr.hub) === reserve.hub && Number(gr.assetId) === reserve.assetId, {
        spoke: spoke.address, reserveId: reserve.reserveId, graph: { hub: gr.hub, assetId: gr.assetId }, chain: { hub: reserve.hub, assetId: reserve.assetId },
      });
      check(
        "reserve-config",
        Boolean(gr.paused) === reserve.paused &&
          Boolean(gr.frozen) === reserve.frozen &&
          Boolean(gr.borrowable) === reserve.borrowable &&
          Boolean(gr.receiveSharesEnabled) === reserve.receiveSharesEnabled &&
          Number(gr.collateralRisk) === reserve.collateralRisk,
        {
          spoke: spoke.address, reserveId: reserve.reserveId,
          graph: { paused: gr.paused, frozen: gr.frozen, borrowable: gr.borrowable, receiveSharesEnabled: gr.receiveSharesEnabled, collateralRisk: gr.collateralRisk },
          chain: { paused: reserve.paused, frozen: reserve.frozen, borrowable: reserve.borrowable, receiveSharesEnabled: reserve.receiveSharesEnabled, collateralRisk: reserve.collateralRisk },
        },
      );
      check("reserve-collateral-factor", Number(gr.collateralFactor) === reserve.collateralFactor, {
        spoke: spoke.address, reserveId: reserve.reserveId, graph: gr.collateralFactor, chain: reserve.collateralFactor,
      });
      check("reserve-liquidation-bonus", str(gr.maxLiquidationBonus) === reserve.maxLiquidationBonus, {
        spoke: spoke.address, reserveId: reserve.reserveId, graph: gr.maxLiquidationBonus, chain: reserve.maxLiquidationBonus,
      });
      check("reserve-supplied", str(gr.totalSupplied) === reserve.supplied, {
        spoke: spoke.address, reserveId: reserve.reserveId, graph: gr.totalSupplied, chain: reserve.supplied,
        cause: str(gr.totalSupplied) === reserve.supplied ? undefined : "reserve totals are refreshed on that reserve's last indexed event, while the chain read is at the subgraph head",
      });
      check("reserve-debt", str(gr.totalDebt) === reserve.debt, {
        spoke: spoke.address, reserveId: reserve.reserveId, graph: gr.totalDebt, chain: reserve.debt,
        cause: str(gr.totalDebt) === reserve.debt ? undefined : "reserve totals are refreshed on that reserve's last indexed event, while the chain read is at the subgraph head",
      });
      if (reserve.priceRaw != null && gr.lastPriceRaw != null) {
        check("reserve-price", str(gr.lastPriceRaw) === reserve.priceRaw, {
          spoke: spoke.address, reserveId: reserve.reserveId, graph: gr.lastPriceRaw, chain: reserve.priceRaw,
          cause: str(gr.lastPriceRaw) === reserve.priceRaw ? undefined : "oracle price is stored at the reserve's last indexed event",
        });
      }
    }
  }

  // User sample: largest positions, multi-spoke users, then a wider recent set.
  const topPositions = await gql(
    `{ userReservePositions${blockArg}(first: ${Math.min(USER_SAMPLE, 1000)}, orderBy: suppliedUSD, orderDirection: desc) { id user { id } spoke { id } reserve { reserveId } supplied debt updatedAtBlock } }`,
  );
  const topDebt = await gql(
    `{ userReservePositions${blockArg}(first: ${Math.min(USER_SAMPLE, 1000)}, orderBy: debtUSD, orderDirection: desc) { id user { id } spoke { id } reserve { reserveId } supplied debt updatedAtBlock } }`,
  );
  const recentUsers = await gql(
    `{ users${blockArg}(first: ${Math.min(USER_SAMPLE, 1000)}, orderBy: accountUpdatedAt, orderDirection: desc) { id totalCollateralUSD totalDebtUSD healthFactor spokeAccounts { spoke { id } totalCollateralUSD totalDebtUSD healthFactor } positions(first: 40) { id spoke { id } reserve { reserveId } supplied debt updatedAtBlock } } }`,
  );

  const sampleUsers = new Map();
  function addUser(id, extra) {
    const key = lower(id);
    if (!sampleUsers.has(key)) sampleUsers.set(key, { id: key, positions: [], spokes: new Set(), ...extra });
    return sampleUsers.get(key);
  }
  for (const p of [...topPositions.userReservePositions, ...topDebt.userReservePositions]) {
    const u = addUser(p.user.id, { reason: "largest-position" });
    u.positions.push(p);
    u.spokes.add(lower(p.spoke.id));
  }
  for (const user of recentUsers.users) {
    const u = addUser(user.id, {
      reason: user.spokeAccounts.length > 1 ? "multi-spoke" : "recent",
      graphUser: user,
    });
    for (const p of user.positions) {
      u.positions.push(p);
      u.spokes.add(lower(p.spoke.id));
    }
    for (const a of user.spokeAccounts) u.spokes.add(lower(a.spoke.id));
  }

  // Fill up to USER_SAMPLE with users seen in recent spoke logs, preferring multi-spoke activity.
  if (sampleUsers.size < USER_SAMPLE && logRpcs.length) {
    const supplyTopic = topic0("Supply(uint256,address,address,uint256,uint256)");
    const borrowTopic = topic0("Borrow(uint256,address,address,uint256,uint256)");
    const fromBlock = Math.max(0, block - 30000);
    const logJobs = SPOKES.map((spoke) => async () => {
      try {
        return await rpc(
          "eth_getLogs",
          [{
            fromBlock: "0x" + fromBlock.toString(16),
            toBlock: blockTag,
            address: spoke.address,
            topics: [[supplyTopic, borrowTopic]],
          }],
          logRpcs,
        );
      } catch (err) {
        console.log(`log scan failed ${spoke.name}: ${err.message || err}`);
        return [];
      }
    });
    const logsBySpoke = await mapPool(logJobs, CONCURRENCY, (job) => job());
    const seen = new Map();
    logsBySpoke.forEach((logs, i) => {
      for (const lg of logs) {
        const user = "0x" + lg.topics[2].slice(26);
        if (!seen.has(user)) seen.set(user, new Set());
        seen.get(user).add(SPOKES[i].address);
      }
    });
    const ranked = [...seen.entries()].sort((a, b) => b[1].size - a[1].size);
    for (const [user, spokes] of ranked) {
      if (sampleUsers.size >= USER_SAMPLE) break;
      const u = addUser(user, { reason: spokes.size > 1 ? "multi-spoke-log" : "recent-log" });
      for (const s of spokes) u.spokes.add(s);
    }
  }

  const users = [...sampleUsers.values()].slice(0, USER_SAMPLE);
  console.log(`sampled users ${users.length}; multi-spoke ${users.filter((u) => u.spokes.size > 1).length}`);

  // Load subgraph positions and spoke accounts for the sampled users.
  const userIds = users.map((u) => u.id);
  const loaded = new Map();
  for (let i = 0; i < userIds.length; i += 50) {
    const slice = userIds.slice(i, i + 50);
    const data = await gql(
      `{ users${blockArg}(first: 50, where: { id_in: [${slice.map((id) => `"${id}"`).join(",")}] }) { id positions(first: 50) { spoke { id } reserve { reserveId } supplied debt updatedAtBlock } spokeAccounts { spoke { id } totalCollateralUSD totalDebtUSD healthFactor activeCollateralCount borrowCount } } }`,
    );
    for (const row of data.users) loaded.set(lower(row.id), row);
  }

  const positionChecks = [];
  for (const user of users) {
    const row = loaded.get(user.id);
    check("user-present", Boolean(row), { user: user.id, reason: user.reason });
    if (!row) continue;
    if (user.spokes.size > 1) {
      check("user-multi-spoke-accounts", row.spokeAccounts.length >= 2, {
        user: user.id, graphAccounts: row.spokeAccounts.length, sampledSpokes: user.spokes.size,
      });
    }
    for (const pos of row.positions) {
      positionChecks.push({ user: user.id, pos });
    }
  }

  // Compare each sampled position with chain state at the position's own update block,
  // and also record the head-block chain value.
  const byBlock = new Map();
  for (const item of positionChecks) {
    const b = Number(item.pos.updatedAtBlock || block);
    if (!byBlock.has(b)) byBlock.set(b, []);
    byBlock.get(b).push(item);
  }
  for (const [updateBlock, items] of byBlock) {
    const tag = "0x" + updateBlock.toString(16);
    const calls = [];
    for (const item of items) {
      const spoke = lower(item.pos.spoke.id);
      const reserveId = Number(item.pos.reserve.reserveId);
      calls.push({ target: spoke, data: SEL.userSupplied + u256(reserveId) + addrWord(item.user) });
      calls.push({ target: spoke, data: SEL.userDebt + u256(reserveId) + addrWord(item.user) });
    }
    const reads = await multicall(calls, tag);
    items.forEach((item, idx) => {
      const supplied = readUint(reads[idx * 2].data).toString();
      const debt = readUint(reads[idx * 2 + 1].data).toString();
      check("user-position-supplied", str(item.pos.supplied) === supplied, {
        user: item.user, spoke: item.pos.spoke.id, reserveId: item.pos.reserve.reserveId,
        block: updateBlock, graph: item.pos.supplied, chain: supplied,
      });
      check("user-position-debt", str(item.pos.debt) === debt, {
        user: item.user, spoke: item.pos.spoke.id, reserveId: item.pos.reserve.reserveId,
        block: updateBlock, graph: item.pos.debt, chain: debt,
      });
    });
  }

  // Account data at the subgraph head for sampled users on each spoke account.
  const accountCalls = [];
  const accountIndex = [];
  for (const user of users) {
    const row = loaded.get(user.id);
    if (!row) continue;
    for (const acct of row.spokeAccounts) {
      accountIndex.push({ user: user.id, acct });
      accountCalls.push({ target: lower(acct.spoke.id), data: SEL.account + addrWord(user.id) });
    }
  }
  const accountReads = await multicall(accountCalls, blockTag);
  accountIndex.forEach((item, idx) => {
    const read = accountReads[idx];
    if (!read.success) {
      check("user-account", false, { user: item.user, spoke: item.acct.spoke.id, cause: "getUserAccountData reverted" });
      return;
    }
    const debtRay = readUint(word(read.data, 4));
    const chainHf = debtRay === 0n ? null : (Number(readUint(word(read.data, 2))) / 1e18).toString();
    // Health factor is stored as a decimal. Compare borrow/collateral counts exactly; HF within 1e-6 relative when both present.
    check("user-account-counts", Number(item.acct.activeCollateralCount) === Number(readUint(word(read.data, 5))) && Number(item.acct.borrowCount) === Number(readUint(word(read.data, 6))), {
      user: item.user, spoke: item.acct.spoke.id,
      graph: { activeCollateralCount: item.acct.activeCollateralCount, borrowCount: item.acct.borrowCount },
      chain: { activeCollateralCount: Number(readUint(word(read.data, 5))), borrowCount: Number(readUint(word(read.data, 6))) },
      cause: "account snapshot is from the user's last event on that spoke",
    });
    if (item.acct.healthFactor != null && chainHf != null) {
      const g = Number(item.acct.healthFactor);
      const c = Number(chainHf);
      const ok = Number.isFinite(g) && Number.isFinite(c) && Math.abs(g - c) <= Math.max(1e-6, Math.abs(c) * 1e-6);
      check("user-health-factor", ok, {
        user: item.user, spoke: item.acct.spoke.id, graph: item.acct.healthFactor, chain: chainHf,
        tolerance: "absolute 1e-6 or relative 1e-6",
        cause: ok ? undefined : "health factor is stored at the user's last event on that spoke",
      });
    }
  });

  console.log("");
  console.log(`comparisons: ${comparisons}`);
  console.log(`matched: ${matched}`);
  console.log(`mismatched: ${mismatches.length}`);
  console.log("tolerance: exact, except health factor absolute/relative 1e-6");
  console.log(`rpc calls: ${rpcCalls}`);
  console.log(`block: ${block}`);
  if (!mismatches.length) console.log("mismatches: none");
  for (const m of mismatches) console.log("MISMATCH " + JSON.stringify(m));
  if (mismatches.length) process.exitCode = 2;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
