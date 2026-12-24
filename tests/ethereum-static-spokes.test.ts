import { Address, BigInt, Bytes, ethereum } from "@graphprotocol/graph-ts";
import {
  assert,
  clearStore,
  createMockedFunction,
  dataSourceMock,
  newMockEvent,
  test,
} from "matchstick-as/assembly/index";
import { AddSpoke } from "../generated/HubCore/Hub";
import {
  AddDynamicReserveConfig,
  AddReserve,
  SetSpokeImmutables,
  UpdateDynamicReserveConfig,
  UpdateLiquidationConfig,
} from "../generated/templates/Spoke/Spoke";
import { handleAddSpoke } from "../src/hub";
import {
  handleAddDynamicReserveConfig,
  handleAddReserve,
  handleSetSpokeImmutables,
  handleUpdateDynamicReserveConfig,
  handleUpdateLiquidationConfig,
} from "../src/spoke";

const HUB = "0xcca852bc40e560adc3b1cc58ca5b55638ce826c9";
const MAIN = Address.fromString("0x94e7a5dcbe816e498b89ab752661904e2f56c485");
const ORACLE = Address.fromString("0x00000000000000000000000000000000000000d1");
const UNDERLYING = Address.fromString("0x00000000000000000000000000000000000000aa");
const FUTURE = Address.fromString("0x00000000000000000000000000000000000000c9");

function stamp(event: ethereum.Event, logIndex: i32): void {
  event.logIndex = BigInt.fromI32(logIndex);
  event.transaction.hash = Bytes.fromHexString("0xabababababababababababababababababababababababababababababababab");
  event.block.number = BigInt.fromI32(24720899);
  event.block.timestamp = BigInt.fromI32(1700000000);
}

function mockSpokeViews(spoke: Address, limit: i32): void {
  createMockedFunction(spoke, "ORACLE", "ORACLE():(address)").returns([ethereum.Value.fromAddress(ORACLE)]);
  createMockedFunction(spoke, "MAX_USER_RESERVES_LIMIT", "MAX_USER_RESERVES_LIMIT():(uint16)").returns([
    ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(limit)),
  ]);
  let liq = new ethereum.Tuple();
  liq.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromString("1050000000000000000")));
  liq.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromString("950000000000000000")));
  liq.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(5000)));
  createMockedFunction(spoke, "getLiquidationConfig", "getLiquidationConfig():((uint128,uint64,uint16))").returns([
    ethereum.Value.fromTuple(liq),
  ]);
  createMockedFunction(spoke, "getReserveCount", "getReserveCount():(uint256)").returns([
    ethereum.Value.fromUnsignedBigInt(BigInt.zero()),
  ]);
}

function mockReserveMetadata(spoke: Address): void {
  let reserve = new ethereum.Tuple();
  reserve.push(ethereum.Value.fromAddress(UNDERLYING));
  reserve.push(ethereum.Value.fromAddress(Address.fromString(HUB)));
  reserve.push(ethereum.Value.fromUnsignedBigInt(BigInt.zero()));
  reserve.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(6)));
  reserve.push(ethereum.Value.fromUnsignedBigInt(BigInt.zero()));
  reserve.push(ethereum.Value.fromUnsignedBigInt(BigInt.zero()));
  reserve.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1)));
  createMockedFunction(spoke, "getReserve", "getReserve(uint256):((address,address,uint16,uint8,uint24,uint8,uint32))")
    .withArgs([ethereum.Value.fromUnsignedBigInt(BigInt.zero())])
    .returns([ethereum.Value.fromTuple(reserve)]);
  createMockedFunction(UNDERLYING, "symbol", "symbol():(string)").returns([ethereum.Value.fromString("USDC")]);
  createMockedFunction(UNDERLYING, "name", "name():(string)").returns([ethereum.Value.fromString("USD Coin")]);
}

function addSpoke(spoke: Address): void {
  let event = changetype<AddSpoke>(newMockEvent());
  stamp(event, 9);
  event.parameters = [
    new ethereum.EventParam("assetId", ethereum.Value.fromUnsignedBigInt(BigInt.zero())),
    new ethereum.EventParam("spoke", ethereum.Value.fromAddress(spoke)),
  ];
  handleAddSpoke(event);
}

test("static Ethereum spoke keeps one row, gains its hub on AddSpoke, and does not spawn a template", () => {
  clearStore();
  dataSourceMock.setAddressAndNetwork(MAIN.toHexString(), "mainnet");
  mockSpokeViews(MAIN, 15);

  let immutables = changetype<SetSpokeImmutables>(newMockEvent());
  stamp(immutables, 1);
  immutables.parameters = [
    new ethereum.EventParam("oracle", ethereum.Value.fromAddress(ORACLE)),
    new ethereum.EventParam("maxUserReservesLimit", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(15))),
  ];
  handleSetSpokeImmutables(immutables);

  let liq = changetype<UpdateLiquidationConfig>(newMockEvent());
  stamp(liq, 2);
  let cfg = new ethereum.Tuple();
  cfg.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromString("1050000000000000000")));
  cfg.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromString("950000000000000000")));
  cfg.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(5000)));
  liq.parameters = [new ethereum.EventParam("config", ethereum.Value.fromTuple(cfg))];
  handleUpdateLiquidationConfig(liq);

  assert.entityCount("Spoke", 1);
  assert.fieldEquals("Spoke", MAIN.toHexString(), "oracle", ORACLE.toHexString());
  assert.fieldEquals("Spoke", MAIN.toHexString(), "maxUserReservesLimit", "15");
  assert.entityCount("SpokeLiquidationConfigSnapshot", 1);

  // A later view call must not replace the constructor values already stored.
  mockSpokeViews(MAIN, 99);
  dataSourceMock.setAddressAndNetwork(HUB, "mainnet");
  addSpoke(MAIN);

  assert.entityCount("Spoke", 1);
  assert.fieldEquals("Spoke", MAIN.toHexString(), "hub", Bytes.fromHexString(HUB).toHexString());
  assert.fieldEquals("Spoke", MAIN.toHexString(), "maxUserReservesLimit", "15");
  assert.fieldEquals("Spoke", MAIN.toHexString(), "oracle", ORACLE.toHexString());
  assert.entityCount("SpokeLiquidationConfigSnapshot", 1);
  assert.dataSourceCount("Spoke", 0);

  // A future market spoke still gets a template.
  mockSpokeViews(FUTURE, 4);
  addSpoke(FUTURE);
  assert.entityCount("Spoke", 2);
  assert.dataSourceCount("Spoke", 1);
  assert.dataSourceExists("Spoke", FUTURE.toHexString());
});

test("AddReserve stores token metadata and dynamic config events store live risk parameters", () => {
  clearStore();
  dataSourceMock.setAddressAndNetwork(MAIN.toHexString(), "mainnet");
  mockSpokeViews(MAIN, 15);
  mockReserveMetadata(MAIN);

  let added = changetype<AddReserve>(newMockEvent());
  stamp(added, 3);
  added.parameters = [
    new ethereum.EventParam("reserveId", ethereum.Value.fromUnsignedBigInt(BigInt.zero())),
    new ethereum.EventParam("assetId", ethereum.Value.fromUnsignedBigInt(BigInt.zero())),
    new ethereum.EventParam("hub", ethereum.Value.fromAddress(Address.fromString(HUB))),
  ];
  handleAddReserve(added);

  let reserveId = Bytes.fromHexString(MAIN.toHexString()).concat(Bytes.fromByteArray(Bytes.fromBigInt(BigInt.zero())));
  assert.fieldEquals("Reserve", reserveId.toHexString(), "underlying", UNDERLYING.toHexString());
  assert.fieldEquals("Reserve", reserveId.toHexString(), "symbol", "USDC");
  assert.fieldEquals("Reserve", reserveId.toHexString(), "name", "USD Coin");
  assert.fieldEquals("Reserve", reserveId.toHexString(), "decimals", "6");

  let dyn = new ethereum.Tuple();
  dyn.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(9580)));
  dyn.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(10500)));
  dyn.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1000)));
  let addCfg = changetype<AddDynamicReserveConfig>(newMockEvent());
  stamp(addCfg, 4);
  addCfg.parameters = [
    new ethereum.EventParam("reserveId", ethereum.Value.fromUnsignedBigInt(BigInt.zero())),
    new ethereum.EventParam("dynamicConfigKey", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1))),
    new ethereum.EventParam("config", ethereum.Value.fromTuple(dyn)),
  ];
  handleAddDynamicReserveConfig(addCfg);
  assert.fieldEquals("Reserve", reserveId.toHexString(), "collateralFactor", "9580");
  assert.fieldEquals("Reserve", reserveId.toHexString(), "maxLiquidationBonus", "10500");
  assert.fieldEquals("Reserve", reserveId.toHexString(), "liquidationFee", "1000");
  assert.fieldEquals("Reserve", reserveId.toHexString(), "latestDynamicConfigKey", "1");

  let dyn2 = new ethereum.Tuple();
  dyn2.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(9300)));
  dyn2.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(10600)));
  dyn2.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1100)));
  let upd = changetype<UpdateDynamicReserveConfig>(newMockEvent());
  stamp(upd, 5);
  upd.parameters = [
    new ethereum.EventParam("reserveId", ethereum.Value.fromUnsignedBigInt(BigInt.zero())),
    new ethereum.EventParam("dynamicConfigKey", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(2))),
    new ethereum.EventParam("config", ethereum.Value.fromTuple(dyn2)),
  ];
  handleUpdateDynamicReserveConfig(upd);
  assert.fieldEquals("Reserve", reserveId.toHexString(), "collateralFactor", "9300");
  assert.fieldEquals("Reserve", reserveId.toHexString(), "maxLiquidationBonus", "10600");
  assert.fieldEquals("Reserve", reserveId.toHexString(), "liquidationFee", "1100");
  assert.fieldEquals("Reserve", reserveId.toHexString(), "latestDynamicConfigKey", "2");
  assert.entityCount("DynamicReserveConfig", 2);
});
