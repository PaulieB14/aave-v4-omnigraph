import { Address, BigInt, Bytes, ethereum } from "@graphprotocol/graph-ts";
import {
  assert,
  clearStore,
  createMockedFunction,
  dataSourceMock,
  newMockEvent,
  test,
} from "matchstick-as/assembly/index";
import { AddAsset, AddSpoke } from "../generated/HubCore/Hub";
import { Supply } from "../generated/templates/Spoke/Spoke";
import { handleAddAsset, handleAddSpoke } from "../src/hub";
import { handleSupply } from "../src/spoke";

const HUB = "0xd138fcb0e8c52fdbb2ac4573fa4d8925cf11e9c2";
const SPOKE = Address.fromString("0x00000000000000000000000000000000000000c9");
const ORACLE = Address.fromString("0x00000000000000000000000000000000000000d1");
const UNDERLYING = Address.fromString("0x00000000000000000000000000000000000000aa");
const USER = Address.fromString("0x00000000000000000000000000000000000000f1");

function stamp(event: ethereum.Event, logIndex: i32): void {
  event.logIndex = BigInt.fromI32(logIndex);
  event.transaction.hash = Bytes.fromHexString("0xefefefefefefefefefefefefefefefefefefefefefefefefefefefefefefefef");
  event.block.number = BigInt.fromI32(26191476);
  event.block.timestamp = BigInt.fromI32(1700000100);
}

function reserveTuple(): ethereum.Tuple {
  let t = new ethereum.Tuple();
  t.push(ethereum.Value.fromAddress(UNDERLYING));
  t.push(ethereum.Value.fromAddress(Address.fromString(HUB)));
  t.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(0)));
  t.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(18)));
  t.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(100)));
  t.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(0)));
  t.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1)));
  return t;
}

function configTuple(): ethereum.Tuple {
  let t = new ethereum.Tuple();
  t.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(100)));
  t.push(ethereum.Value.fromBoolean(false));
  t.push(ethereum.Value.fromBoolean(false));
  t.push(ethereum.Value.fromBoolean(true));
  t.push(ethereum.Value.fromBoolean(true));
  return t;
}

function dynamicTuple(): ethereum.Tuple {
  let t = new ethereum.Tuple();
  t.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(8000)));
  t.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(10500)));
  t.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1000)));
  return t;
}

function liqTuple(): ethereum.Tuple {
  let t = new ethereum.Tuple();
  t.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromString("1050000000000000000")));
  t.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromString("950000000000000000")));
  t.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(5000)));
  return t;
}

test("AddSpoke backfills constructor fields and reserves added before the template", () => {
  clearStore();
  dataSourceMock.setAddressAndNetwork(HUB, "mainnet");

  createMockedFunction(SPOKE, "ORACLE", "ORACLE():(address)").returns([ethereum.Value.fromAddress(ORACLE)]);
  createMockedFunction(SPOKE, "MAX_USER_RESERVES_LIMIT", "MAX_USER_RESERVES_LIMIT():(uint16)").returns([
    ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(15)),
  ]);
  createMockedFunction(SPOKE, "getLiquidationConfig", "getLiquidationConfig():((uint128,uint64,uint16))").returns([
    ethereum.Value.fromTuple(liqTuple()),
  ]);
  createMockedFunction(SPOKE, "getReserveCount", "getReserveCount():(uint256)").returns([
    ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1)),
  ]);
  createMockedFunction(SPOKE, "getReserve", "getReserve(uint256):((address,address,uint16,uint8,uint24,uint8,uint32))")
    .withArgs([ethereum.Value.fromUnsignedBigInt(BigInt.zero())])
    .returns([ethereum.Value.fromTuple(reserveTuple())]);
  createMockedFunction(SPOKE, "getReserveConfig", "getReserveConfig(uint256):((uint24,bool,bool,bool,bool))")
    .withArgs([ethereum.Value.fromUnsignedBigInt(BigInt.zero())])
    .returns([ethereum.Value.fromTuple(configTuple())]);
  createMockedFunction(
    SPOKE,
    "getDynamicReserveConfig",
    "getDynamicReserveConfig(uint256,uint32):((uint16,uint32,uint16))",
  )
    .withArgs([
      ethereum.Value.fromUnsignedBigInt(BigInt.zero()),
      ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1)),
    ])
    .returns([ethereum.Value.fromTuple(dynamicTuple())]);

  let event = changetype<AddSpoke>(newMockEvent());
  stamp(event, 1);
  event.parameters = [
    new ethereum.EventParam("assetId", ethereum.Value.fromUnsignedBigInt(BigInt.zero())),
    new ethereum.EventParam("spoke", ethereum.Value.fromAddress(SPOKE)),
  ];
  handleAddSpoke(event);

  let assetEvent = changetype<AddAsset>(newMockEvent());
  stamp(assetEvent, 3);
  assetEvent.parameters = [
    new ethereum.EventParam("assetId", ethereum.Value.fromUnsignedBigInt(BigInt.zero())),
    new ethereum.EventParam("underlying", ethereum.Value.fromAddress(UNDERLYING)),
    new ethereum.EventParam("decimals", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(18))),
  ];
  handleAddAsset(assetEvent);

  assert.fieldEquals("Hub", Bytes.fromHexString(HUB).toHexString(), "name", "Sentora");
  assert.fieldEquals("Spoke", SPOKE.toHexString(), "maxUserReservesLimit", "15");
  assert.fieldEquals("Spoke", SPOKE.toHexString(), "oracle", ORACLE.toHexString());
  assert.fieldEquals("SpokeLiquidationConfig", SPOKE.toHexString(), "liquidationBonusFactor", "5000");

  let reserveId = Bytes.fromHexString(SPOKE.toHexString()).concat(Bytes.fromByteArray(Bytes.fromBigInt(BigInt.zero())));
  assert.fieldEquals("Reserve", reserveId.toHexString(), "borrowable", "true");
  assert.fieldEquals("Reserve", reserveId.toHexString(), "collateralFactor", "8000");
  assert.fieldEquals("Reserve", reserveId.toHexString(), "assetId", "0");
  assert.dataSourceCount("Spoke", 1);
});

test("spoke handler backfills maxUserReservesLimit when the constructor event was missed", () => {
  clearStore();
  dataSourceMock.setAddress(SPOKE.toHexString());

  createMockedFunction(SPOKE, "ORACLE", "ORACLE():(address)").returns([ethereum.Value.fromAddress(ORACLE)]);
  createMockedFunction(SPOKE, "MAX_USER_RESERVES_LIMIT", "MAX_USER_RESERVES_LIMIT():(uint16)").returns([
    ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(20)),
  ]);
  createMockedFunction(SPOKE, "getLiquidationConfig", "getLiquidationConfig():((uint128,uint64,uint16))").returns([
    ethereum.Value.fromTuple(liqTuple()),
  ]);
  createMockedFunction(SPOKE, "getReserveCount", "getReserveCount():(uint256)").returns([
    ethereum.Value.fromUnsignedBigInt(BigInt.zero()),
  ]);
  // Supply enrichment calls; reverts keep the handler from needing prices.
  let reserveArg = ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1));
  let userArg = ethereum.Value.fromAddress(USER);
  createMockedFunction(SPOKE, "getReserve", "getReserve(uint256):((address,address,uint16,uint8,uint24,uint8,uint32))")
    .withArgs([reserveArg])
    .reverts();
  createMockedFunction(SPOKE, "getReserveSuppliedAssets", "getReserveSuppliedAssets(uint256):(uint256)")
    .withArgs([reserveArg])
    .reverts();
  createMockedFunction(SPOKE, "getReserveTotalDebt", "getReserveTotalDebt(uint256):(uint256)")
    .withArgs([reserveArg])
    .reverts();
  createMockedFunction(SPOKE, "getUserSuppliedAssets", "getUserSuppliedAssets(uint256,address):(uint256)")
    .withArgs([reserveArg, userArg])
    .reverts();
  createMockedFunction(SPOKE, "getUserTotalDebt", "getUserTotalDebt(uint256,address):(uint256)")
    .withArgs([reserveArg, userArg])
    .reverts();
  createMockedFunction(
    SPOKE,
    "getUserAccountData",
    "getUserAccountData(address):((uint256,uint256,uint256,uint256,uint256,uint256,uint256))",
  )
    .withArgs([userArg])
    .reverts();
  createMockedFunction(ORACLE, "getReservePrice", "getReservePrice(uint256):(uint256)")
    .withArgs([reserveArg])
    .reverts();

  let event = changetype<Supply>(newMockEvent());
  stamp(event, 2);
  event.parameters = [
    new ethereum.EventParam("reserveId", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1))),
    new ethereum.EventParam("user", ethereum.Value.fromAddress(USER)),
    new ethereum.EventParam("caller", ethereum.Value.fromAddress(USER)),
    new ethereum.EventParam("suppliedShares", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1))),
    new ethereum.EventParam("suppliedAmount", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1))),
  ];
  handleSupply(event);

  assert.fieldEquals("Spoke", SPOKE.toHexString(), "maxUserReservesLimit", "20");
  assert.fieldEquals("Spoke", SPOKE.toHexString(), "oracle", ORACLE.toHexString());
});
