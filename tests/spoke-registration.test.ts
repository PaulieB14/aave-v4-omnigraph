import { Address, BigInt, Bytes, ethereum } from "@graphprotocol/graph-ts";
import {
  assert,
  clearStore,
  createMockedFunction,
  dataSourceMock,
  newMockEvent,
  test,
} from "matchstick-as/assembly/index";
import { Add, AddSpoke, UpdateSpokeConfig } from "../generated/HubCore/Hub";
import { HubSpokeFlow } from "../generated/schema";
import { handleAdd, handleAddSpoke, handleUpdateSpokeConfig } from "../src/hub";

const HUB = "0x00000000000000000000000000000000000000a1";
const FEE = Address.fromString("0x00000000000000000000000000000000000000b1");
const TOKENIZATION = Address.fromString("0x00000000000000000000000000000000000000b2");
const MARKET = Address.fromString("0x00000000000000000000000000000000000000c1");
const MARKET_2 = Address.fromString("0x00000000000000000000000000000000000000c2");
const BASE_DYNAMIC = Address.fromString("0x00000000000000000000000000000000000000c3");
const ORACLE = Address.fromString("0x00000000000000000000000000000000000000d1");
// Listed in STATIC_SPOKES and indexed by a static data source on Base.
const STATIC_BASE = Address.fromString("0x17905db0e4a3514467539956c084180616ae7b8d");
const AVALANCHE_MAIN = Address.fromString("0x435272ceff93a1e657e8abfdf0a13e95900a3a56");

let nextLog = 1;

function stamp(event: ethereum.Event): void {
  event.logIndex = BigInt.fromI32(nextLog);
  nextLog += 1;
  event.transaction.hash = Bytes.fromHexString("0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd");
  event.block.number = BigInt.fromI32(90000000 + nextLog);
  event.block.timestamp = BigInt.fromI32(1700000000 + nextLog);
}

function mockOracle(addr: Address, ok: boolean): void {
  let fn = createMockedFunction(addr, "ORACLE", "ORACLE():(address)");
  if (ok) fn.returns([ethereum.Value.fromAddress(ORACLE)]);
  else fn.reverts();
}

function mockHub(addr: Address, returnsHub: boolean): void {
  let fn = createMockedFunction(addr, "hub", "hub():(address)");
  if (returnsHub) fn.returns([ethereum.Value.fromAddress(Address.fromString(HUB))]);
  else fn.reverts();
}

function mockMarketBackfillReverts(addr: Address): void {
  createMockedFunction(addr, "MAX_USER_RESERVES_LIMIT", "MAX_USER_RESERVES_LIMIT():(uint16)").reverts();
  createMockedFunction(addr, "getLiquidationConfig", "getLiquidationConfig():((uint128,uint64,uint16))").reverts();
  createMockedFunction(addr, "getReserveCount", "getReserveCount():(uint256)").reverts();
}

function addSpoke(spoke: Address): void {
  let event = changetype<AddSpoke>(newMockEvent());
  stamp(event);
  event.parameters = [
    new ethereum.EventParam("assetId", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1))),
    new ethereum.EventParam("spoke", ethereum.Value.fromAddress(spoke)),
  ];
  handleAddSpoke(event);
}

function updateConfig(spoke: Address): void {
  let event = changetype<UpdateSpokeConfig>(newMockEvent());
  stamp(event);
  let config = new ethereum.Tuple();
  config.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(100)));
  config.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(50)));
  config.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(3)));
  config.push(ethereum.Value.fromBoolean(true));
  config.push(ethereum.Value.fromBoolean(false));
  event.parameters = [
    new ethereum.EventParam("assetId", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1))),
    new ethereum.EventParam("spoke", ethereum.Value.fromAddress(spoke)),
    new ethereum.EventParam("config", ethereum.Value.fromTuple(config)),
  ];
  handleUpdateSpokeConfig(event);
}

function addLiquidity(spoke: Address): ethereum.Event {
  let event = changetype<Add>(newMockEvent());
  stamp(event);
  event.parameters = [
    new ethereum.EventParam("assetId", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1))),
    new ethereum.EventParam("spoke", ethereum.Value.fromAddress(spoke)),
    new ethereum.EventParam("shares", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(5))),
    new ethereum.EventParam("amount", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(5))),
  ];
  handleAdd(event);
  return event;
}

function flowId(event: ethereum.Event): Bytes {
  return event.transaction.hash.concat(Bytes.fromByteArray(Bytes.fromBigInt(event.logIndex)));
}

test("AddSpoke indexes user spokes and skips fee receivers and tokenization vaults", () => {
  clearStore();
  nextLog = 1;
  dataSourceMock.setAddressAndNetwork(HUB, "mainnet");
  assert.dataSourceCount("Spoke", 0);

  mockOracle(FEE, false);
  mockHub(FEE, false);
  addSpoke(FEE);
  updateConfig(FEE);
  let feeFlow = addLiquidity(FEE);

  assert.entityCount("Spoke", 0);
  assert.entityCount("HubSpokeConfig", 0);
  assert.dataSourceCount("Spoke", 0);
  assert.fieldEquals("NonMarketHubSpoke", FEE.toHexString(), "kind", "FEE_RECEIVER");
  let flow = HubSpokeFlow.load(flowId(feeFlow));
  if (!flow || flow.spoke) {
    assert.assertTrue(false);
    return;
  }
  assert.bytesEquals(flow.spokeAddress, Bytes.fromHexString(FEE.toHexString()));

  mockOracle(TOKENIZATION, false);
  mockHub(TOKENIZATION, true);
  addSpoke(TOKENIZATION);
  assert.entityCount("Spoke", 0);
  assert.dataSourceCount("Spoke", 0);
  assert.fieldEquals("NonMarketHubSpoke", TOKENIZATION.toHexString(), "kind", "TOKENIZATION");
  assert.entityCount("NonMarketHubSpoke", 2);

  // A later hub event for an address already classified must not promote it.
  addLiquidity(TOKENIZATION);
  assert.entityCount("Spoke", 0);
  assert.dataSourceCount("Spoke", 0);

  mockOracle(MARKET, true);
  mockMarketBackfillReverts(MARKET);
  addSpoke(MARKET);
  assert.entityCount("Spoke", 1);
  assert.dataSourceCount("Spoke", 1);
  assert.dataSourceExists("Spoke", MARKET.toHexString());
  assert.notInStore("NonMarketHubSpoke", MARKET.toHexString());
  // Registering the same market on another asset does not spawn a second template.
  addSpoke(MARKET);
  assert.dataSourceCount("Spoke", 1);

  updateConfig(MARKET);
  assert.entityCount("HubSpokeConfig", 1);

  let marketFlow = addLiquidity(MARKET);
  let linked = HubSpokeFlow.load(flowId(marketFlow));
  let linkedSpoke = linked ? linked.spoke : null;
  if (!linked || !linkedSpoke) {
    assert.assertTrue(false);
    return;
  }
  assert.bytesEquals(linkedSpoke, Bytes.fromHexString(MARKET.toHexString()));
  assert.bytesEquals(linked.spokeAddress, Bytes.fromHexString(MARKET.toHexString()));

  mockOracle(MARKET_2, true);
  mockMarketBackfillReverts(MARKET_2);
  addSpoke(MARKET_2);
  assert.entityCount("Spoke", 2);
  assert.dataSourceCount("Spoke", 2);
  assert.dataSourceExists("Spoke", MARKET_2.toHexString());

  // Base Coinbase Stocks is a static data source: still a Spoke, but no second template.
  dataSourceMock.setAddressAndNetwork(HUB, "base");
  mockOracle(STATIC_BASE, true);
  mockMarketBackfillReverts(STATIC_BASE);
  addSpoke(STATIC_BASE);
  assert.entityCount("Spoke", 3);
  assert.dataSourceCount("Spoke", 2);
  assert.notInStore("NonMarketHubSpoke", STATIC_BASE.toHexString());

  mockOracle(BASE_DYNAMIC, true);
  mockMarketBackfillReverts(BASE_DYNAMIC);
  addSpoke(BASE_DYNAMIC);
  assert.entityCount("Spoke", 4);
  assert.dataSourceCount("Spoke", 3);
  assert.dataSourceExists("Spoke", BASE_DYNAMIC.toHexString());

  // Avalanche Main is a static data source from its deployment block.
  dataSourceMock.setAddressAndNetwork(HUB, "avalanche");
  mockOracle(AVALANCHE_MAIN, true);
  mockMarketBackfillReverts(AVALANCHE_MAIN);
  addSpoke(AVALANCHE_MAIN);
  assert.entityCount("Spoke", 5);
  assert.dataSourceCount("Spoke", 3);
  assert.notInStore("NonMarketHubSpoke", AVALANCHE_MAIN.toHexString());
});
