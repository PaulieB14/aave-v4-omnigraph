import { Address, BigDecimal, BigInt, Bytes, ethereum } from "@graphprotocol/graph-ts";
import {
  assert,
  clearStore,
  createMockedFunction,
  dataSourceMock,
  newMockEvent,
  test,
} from "matchstick-as/assembly/index";
import { Reserve, Spoke, User, UserReservePosition } from "../generated/schema";
import { LiquidationCall } from "../generated/templates/Spoke/Spoke";
import { handleLiquidationCall } from "../src/spoke";

const SPOKE = Address.fromString("0x00000000000000000000000000000000000000e1");
const USER = Address.fromString("0x00000000000000000000000000000000000000f1");
const LIQUIDATOR = Address.fromString("0x00000000000000000000000000000000000000f2");
const HUB = Bytes.fromHexString("0x00000000000000000000000000000000000000a1");
const RESERVE_0 = BigInt.fromI32(1);
const RESERVE_1 = BigInt.fromI32(2);

function spokeId(): Bytes {
  return Bytes.fromHexString(SPOKE.toHexString());
}

function userId(): Bytes {
  return Bytes.fromHexString(USER.toHexString());
}

// Event reserve ids keep the test BigInt encoding; a reserveId loaded from the
// store is encoded by the mapping as the minimal unsigned bytes.
function reserveEntityId(reserveId: BigInt): Bytes {
  return spokeId().concat(Bytes.fromByteArray(Bytes.fromBigInt(reserveId)));
}

function positionId(reserveId: BigInt): Bytes {
  return userId()
    .concat(spokeId())
    .concat(Bytes.fromHexString(reserveId.equals(RESERVE_0) ? "0x01" : "0x02"));
}

function mockSpokeSetup(): void {
  createMockedFunction(SPOKE, "getLiquidationConfig", "getLiquidationConfig():((uint128,uint64,uint16))").reverts();
  createMockedFunction(SPOKE, "ORACLE", "ORACLE():(address)").reverts();
  createMockedFunction(SPOKE, "MAX_USER_RESERVES_LIMIT", "MAX_USER_RESERVES_LIMIT():(uint16)").reverts();
  createMockedFunction(SPOKE, "getReserveCount", "getReserveCount():(uint256)").reverts();
  createMockedFunction(SPOKE, "getUserAccountData", "getUserAccountData(address):((uint256,uint256,uint256,uint256,uint256,uint256,uint256))")
    .withArgs([ethereum.Value.fromAddress(USER)])
    .reverts();
}

function mockReserveState(reserveId: BigInt, supplied: i32, debt: i32): void {
  let reserveArg = ethereum.Value.fromUnsignedBigInt(reserveId);
  let userArg = ethereum.Value.fromAddress(USER);
  createMockedFunction(SPOKE, "getReserve", "getReserve(uint256):((address,address,uint16,uint8,uint24,uint8,uint32))")
    .withArgs([reserveArg])
    .reverts();
  createMockedFunction(SPOKE, "getReserveSuppliedAssets", "getReserveSuppliedAssets(uint256):(uint256)")
    .withArgs([reserveArg])
    .returns([ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(supplied))]);
  createMockedFunction(SPOKE, "getReserveTotalDebt", "getReserveTotalDebt(uint256):(uint256)")
    .withArgs([reserveArg])
    .returns([ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(debt))]);
  createMockedFunction(SPOKE, "getUserSuppliedAssets", "getUserSuppliedAssets(uint256,address):(uint256)")
    .withArgs([reserveArg, userArg])
    .returns([ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(supplied))]);
  createMockedFunction(SPOKE, "getUserTotalDebt", "getUserTotalDebt(uint256,address):(uint256)")
    .withArgs([reserveArg, userArg])
    .returns([ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(debt))]);
}

function seedSpoke(): void {
  let s = new Spoke(spokeId());
  s.createdAtBlock = BigInt.fromI32(1);
  s.createdAtTx = Bytes.fromHexString("0x01");
  s.maxUserReservesLimit = 15;
  s.save();
  let u = new User(userId());
  u.latestRiskPremium = BigInt.zero();
  u.save();
}

function seedReserve(reserveId: BigInt, suppliers: i32, borrowers: i32): void {
  let r = new Reserve(reserveEntityId(reserveId));
  r.spoke = spokeId();
  r.reserveId = reserveId;
  r.assetId = reserveId;
  r.hub = HUB;
  r.supplierCount = suppliers;
  r.borrowerCount = borrowers;
  r.save();
}

function seedPosition(reserveId: BigInt, supplied: i32, debt: i32): void {
  let p = new UserReservePosition(positionId(reserveId));
  p.user = userId();
  p.spoke = spokeId();
  p.reserve = reserveEntityId(reserveId);
  p.supplied = BigInt.fromI32(supplied);
  p.debt = BigInt.fromI32(debt);
  p.suppliedUSD = BigDecimal.zero();
  p.debtUSD = BigDecimal.zero();
  p.usingAsCollateral = supplied > 0;
  p.updatedAt = BigInt.fromI32(1);
  p.updatedAtBlock = BigInt.fromI32(1);
  p.save();
}

function premium(): ethereum.Value {
  let tuple = new ethereum.Tuple();
  tuple.push(ethereum.Value.fromSignedBigInt(BigInt.zero()));
  tuple.push(ethereum.Value.fromSignedBigInt(BigInt.zero()));
  tuple.push(ethereum.Value.fromUnsignedBigInt(BigInt.zero()));
  return ethereum.Value.fromTuple(tuple);
}

function liquidate(collateralReserveId: BigInt, debtReserveId: BigInt, debtAmount: i32, collateralAmount: i32): void {
  dataSourceMock.setAddress(SPOKE.toHexString());
  let event = changetype<LiquidationCall>(newMockEvent());
  event.logIndex = BigInt.fromI32(1);
  event.transaction.hash = Bytes.fromHexString("0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd");
  event.block.number = BigInt.fromI32(100);
  event.block.timestamp = BigInt.fromI32(1700000100);
  event.parameters = [
    new ethereum.EventParam("collateralReserveId", ethereum.Value.fromUnsignedBigInt(collateralReserveId)),
    new ethereum.EventParam("debtReserveId", ethereum.Value.fromUnsignedBigInt(debtReserveId)),
    new ethereum.EventParam("user", ethereum.Value.fromAddress(USER)),
    new ethereum.EventParam("liquidator", ethereum.Value.fromAddress(LIQUIDATOR)),
    new ethereum.EventParam("receiveShares", ethereum.Value.fromBoolean(false)),
    new ethereum.EventParam("debtAmountRestored", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(debtAmount))),
    new ethereum.EventParam("drawnSharesLiquidated", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(debtAmount))),
    new ethereum.EventParam("premiumDelta", premium()),
    new ethereum.EventParam("collateralAmountRemoved", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(collateralAmount))),
    new ethereum.EventParam("collateralSharesLiquidated", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(collateralAmount))),
    new ethereum.EventParam("collateralSharesToLiquidator", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(collateralAmount))),
  ];
  handleLiquidationCall(event);
}

function assertCounts(reserveId: BigInt, suppliers: i32, borrowers: i32): void {
  let id = reserveEntityId(reserveId).toHexString();
  assert.fieldEquals("Reserve", id, "supplierCount", suppliers.toString());
  assert.fieldEquals("Reserve", id, "borrowerCount", borrowers.toString());
}

function assertPosition(reserveId: BigInt, supplied: i32, debt: i32): void {
  let id = positionId(reserveId).toHexString();
  assert.fieldEquals("UserReservePosition", id, "supplied", supplied.toString());
  assert.fieldEquals("UserReservePosition", id, "debt", debt.toString());
}

test("same-reserve liquidation that fully repays debt decrements borrowerCount", () => {
  clearStore();
  mockSpokeSetup();
  seedSpoke();
  seedReserve(RESERVE_0, 1, 1);
  seedPosition(RESERVE_0, 100, 40);
  mockReserveState(RESERVE_0, 70, 0);

  liquidate(RESERVE_0, RESERVE_0, 40, 30);

  assertPosition(RESERVE_0, 70, 0);
  assertCounts(RESERVE_0, 1, 0);
  // The decremented borrower count must still be stored after the handler returns.
  assertCounts(RESERVE_0, 1, 0);
});

test("same-reserve liquidation that clears supply decrements supplierCount", () => {
  clearStore();
  mockSpokeSetup();
  seedSpoke();
  seedReserve(RESERVE_0, 1, 1);
  seedPosition(RESERVE_0, 100, 40);
  mockReserveState(RESERVE_0, 0, 15);

  liquidate(RESERVE_0, RESERVE_0, 25, 100);

  assertPosition(RESERVE_0, 0, 15);
  assertCounts(RESERVE_0, 0, 1);
  assertCounts(RESERVE_0, 0, 1);
});

test("liquidation of two different reserves updates each reserve independently", () => {
  clearStore();
  mockSpokeSetup();
  seedSpoke();
  seedReserve(RESERVE_0, 1, 0);
  seedReserve(RESERVE_1, 0, 1);
  seedPosition(RESERVE_0, 100, 0);
  seedPosition(RESERVE_1, 0, 40);
  mockReserveState(RESERVE_0, 0, 0);
  mockReserveState(RESERVE_1, 0, 0);

  liquidate(RESERVE_0, RESERVE_1, 40, 100);

  assertPosition(RESERVE_0, 0, 0);
  assertPosition(RESERVE_1, 0, 0);
  assertCounts(RESERVE_0, 0, 0);
  assertCounts(RESERVE_1, 0, 0);
});
