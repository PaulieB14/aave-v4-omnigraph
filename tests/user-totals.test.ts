import { Address, BigDecimal, BigInt, Bytes, ethereum } from "@graphprotocol/graph-ts";
import {
  assert,
  clearStore,
  createMockedFunction,
  dataSourceMock,
  newMockEvent,
  test,
} from "matchstick-as/assembly/index";
import { User, UserSpokeAccount } from "../generated/schema";
import { Borrow, Repay, Supply, Withdraw } from "../generated/templates/Spoke/Spoke";
import { handleBorrow, handleRepay, handleSupply, handleWithdraw } from "../src/spoke";

const SPOKE_A = Address.fromString("0x00000000000000000000000000000000000000e1");
const SPOKE_B = Address.fromString("0x00000000000000000000000000000000000000e2");
const USER = Address.fromString("0x00000000000000000000000000000000000000f1");
const RESERVE = BigInt.fromI32(1);
const VALUE_UNIT = BigInt.fromString("100000000000000000000000000"); // 1e26
const RAY = BigInt.fromString("1000000000000000000000000000"); // 1e27
const WAD = BigInt.fromString("1000000000000000000");

let nextLog = 1;

function usdColl(usd: i32): BigInt {
  return VALUE_UNIT.times(BigInt.fromI32(usd));
}
function usdDebt(usd: i32): BigInt {
  return VALUE_UNIT.times(RAY).times(BigInt.fromI32(usd));
}
function wad(whole: i32, frac: i32): BigInt {
  // whole + frac/100, in 1e18. frac is two decimals (80 -> 0.80).
  return WAD.times(BigInt.fromI32(whole)).plus(WAD.times(BigInt.fromI32(frac)).div(BigInt.fromI32(100)));
}

function mockReverts(spoke: Address, name: string, signature: string, args: ethereum.Value[]): void {
  createMockedFunction(spoke, name, signature).withArgs(args).reverts();
}

function mockSpokeReads(spoke: Address): void {
  let reserveArg = ethereum.Value.fromUnsignedBigInt(RESERVE);
  let userArg = ethereum.Value.fromAddress(USER);
  mockReverts(spoke, "getReserve", "getReserve(uint256):((address,address,uint16,uint8,uint24,uint8,uint32))", [reserveArg]);
  mockReverts(spoke, "getLiquidationConfig", "getLiquidationConfig():((uint128,uint64,uint16))", []);
  mockReverts(spoke, "ORACLE", "ORACLE():(address)", []);
  mockReverts(spoke, "MAX_USER_RESERVES_LIMIT", "MAX_USER_RESERVES_LIMIT():(uint16)", []);
  mockReverts(spoke, "getReserveCount", "getReserveCount():(uint256)", []);
  mockReverts(spoke, "getReserveSuppliedAssets", "getReserveSuppliedAssets(uint256):(uint256)", [reserveArg]);
  mockReverts(spoke, "getReserveTotalDebt", "getReserveTotalDebt(uint256):(uint256)", [reserveArg]);
  mockReverts(spoke, "getUserSuppliedAssets", "getUserSuppliedAssets(uint256,address):(uint256)", [reserveArg, userArg]);
  mockReverts(spoke, "getUserTotalDebt", "getUserTotalDebt(uint256,address):(uint256)", [reserveArg, userArg]);
}

// collUsd / debtUsd are the spoke's own getUserAccountData totals, in USD.
// factorCents is avgCollateralFactor in percent (80 = 0.80). hfCents is health factor in percent (250 = 2.50); ignored when debt is 0.
function mockAccount(spoke: Address, collUsd: i32, debtUsd: i32, collCount: i32, borrowCount: i32, factorCents: i32, hfCents: i32): void {
  let hf = debtUsd == 0 ? BigInt.fromI32(0) : wad(hfCents / 100, hfCents % 100);
  let tuple = new ethereum.Tuple();
  tuple.push(ethereum.Value.fromUnsignedBigInt(BigInt.zero()));
  tuple.push(ethereum.Value.fromUnsignedBigInt(wad(0, factorCents)));
  tuple.push(ethereum.Value.fromUnsignedBigInt(hf));
  tuple.push(ethereum.Value.fromUnsignedBigInt(usdColl(collUsd)));
  tuple.push(ethereum.Value.fromUnsignedBigInt(usdDebt(debtUsd)));
  tuple.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(collCount)));
  tuple.push(ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(borrowCount)));
  createMockedFunction(
    spoke,
    "getUserAccountData",
    "getUserAccountData(address):((uint256,uint256,uint256,uint256,uint256,uint256,uint256))",
  )
    .withArgs([ethereum.Value.fromAddress(USER)])
    .returns([ethereum.Value.fromTuple(tuple)]);
}

function stamp(event: ethereum.Event): void {
  event.logIndex = BigInt.fromI32(nextLog);
  nextLog += 1;
  event.transaction.hash = Bytes.fromHexString("0xabababababababababababababababababababababababababababababababab");
  event.block.number = BigInt.fromI32(nextLog);
  event.block.timestamp = BigInt.fromI32(1700000000 + nextLog);
}

function premium(): ethereum.Value {
  let tuple = new ethereum.Tuple();
  tuple.push(ethereum.Value.fromSignedBigInt(BigInt.zero()));
  tuple.push(ethereum.Value.fromSignedBigInt(BigInt.zero()));
  tuple.push(ethereum.Value.fromUnsignedBigInt(BigInt.zero()));
  return ethereum.Value.fromTuple(tuple);
}

function supply(spoke: Address, amount: i32): void {
  dataSourceMock.setAddress(spoke.toHexString());
  let event = changetype<Supply>(newMockEvent());
  stamp(event);
  event.parameters = [
    new ethereum.EventParam("reserveId", ethereum.Value.fromUnsignedBigInt(RESERVE)),
    new ethereum.EventParam("user", ethereum.Value.fromAddress(USER)),
    new ethereum.EventParam("caller", ethereum.Value.fromAddress(USER)),
    new ethereum.EventParam("suppliedShares", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(amount))),
    new ethereum.EventParam("suppliedAmount", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(amount))),
  ];
  handleSupply(event);
}

function withdraw(spoke: Address, amount: i32): void {
  dataSourceMock.setAddress(spoke.toHexString());
  let event = changetype<Withdraw>(newMockEvent());
  stamp(event);
  event.parameters = [
    new ethereum.EventParam("reserveId", ethereum.Value.fromUnsignedBigInt(RESERVE)),
    new ethereum.EventParam("user", ethereum.Value.fromAddress(USER)),
    new ethereum.EventParam("caller", ethereum.Value.fromAddress(USER)),
    new ethereum.EventParam("withdrawnShares", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(amount))),
    new ethereum.EventParam("withdrawnAmount", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(amount))),
  ];
  handleWithdraw(event);
}

function borrow(spoke: Address, amount: i32): void {
  dataSourceMock.setAddress(spoke.toHexString());
  let event = changetype<Borrow>(newMockEvent());
  stamp(event);
  event.parameters = [
    new ethereum.EventParam("reserveId", ethereum.Value.fromUnsignedBigInt(RESERVE)),
    new ethereum.EventParam("user", ethereum.Value.fromAddress(USER)),
    new ethereum.EventParam("caller", ethereum.Value.fromAddress(USER)),
    new ethereum.EventParam("drawnShares", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(amount))),
    new ethereum.EventParam("drawnAmount", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(amount))),
  ];
  handleBorrow(event);
}

function repay(spoke: Address, amount: i32): void {
  dataSourceMock.setAddress(spoke.toHexString());
  let event = changetype<Repay>(newMockEvent());
  stamp(event);
  event.parameters = [
    new ethereum.EventParam("reserveId", ethereum.Value.fromUnsignedBigInt(RESERVE)),
    new ethereum.EventParam("user", ethereum.Value.fromAddress(USER)),
    new ethereum.EventParam("caller", ethereum.Value.fromAddress(USER)),
    new ethereum.EventParam("drawnShares", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(amount))),
    new ethereum.EventParam("totalAmountRepaid", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(amount))),
    new ethereum.EventParam("premiumDelta", premium()),
  ];
  handleRepay(event);
}

function loadUser(): User {
  let u = User.load(Bytes.fromHexString(USER.toHexString()));
  assert.assertNotNull(u);
  return u as User;
}

function assertBd(actual: BigDecimal | null, expected: string): void {
  if (!actual) {
    assert.assertTrue(false);
    return;
  }
  assert.assertTrue(actual.equals(BigDecimal.fromString(expected)));
}

function accountId(spoke: Address): Bytes {
  return Bytes.fromHexString(USER.toHexString()).concat(Bytes.fromHexString(spoke.toHexString()));
}


test("user collateral and debt sum across spokes", () => {
  clearStore();
  nextLog = 1;
  mockSpokeReads(SPOKE_A);
  mockSpokeReads(SPOKE_B);

  mockAccount(SPOKE_A, 1000, 0, 1, 0, 80, 0);
  supply(SPOKE_A, 1000);
  let u = loadUser();
  assertBd(u.totalCollateralUSD, "1000");
  assertBd(u.totalDebtUSD, "0");
  if (u.healthFactor) assert.assertTrue(false);
  assert.i32Equals(u.activeCollateralCount, 1);
  assert.i32Equals(u.borrowCount, 0);

  // Second spoke must add to the first, not replace it.
  mockAccount(SPOKE_B, 250, 40, 1, 1, 50, 250);
  borrow(SPOKE_B, 40);
  u = loadUser();
  assertBd(u.totalCollateralUSD, "1250");
  assertBd(u.totalDebtUSD, "40");
  assertBd(u.healthFactor, "2.5");
  assertBd(u.avgCollateralFactor, "0.74");
  assert.i32Equals(u.activeCollateralCount, 2);
  assert.i32Equals(u.borrowCount, 1);

  let spokeA = UserSpokeAccount.load(accountId(SPOKE_A));
  let spokeB = UserSpokeAccount.load(accountId(SPOKE_B));
  if (!spokeA || !spokeB) {
    assert.assertTrue(false);
    return;
  }
  assertBd(spokeA.totalCollateralUSD, "1000");
  assertBd(spokeB.totalDebtUSD, "40");

  // Price change is a later event whose getUserAccountData reports a new USD value.
  mockAccount(SPOKE_A, 1100, 0, 1, 0, 80, 0);
  supply(SPOKE_A, 1);
  u = loadUser();
  assertBd(u.totalCollateralUSD, "1350");
  assertBd(u.totalDebtUSD, "40");
  spokeB = UserSpokeAccount.load(accountId(SPOKE_B));
  if (!spokeB) {
    assert.assertTrue(false);
    return;
  }
  assertBd(spokeB.totalCollateralUSD, "250");

  mockAccount(SPOKE_A, 400, 0, 1, 0, 80, 0);
  withdraw(SPOKE_A, 700);
  u = loadUser();
  assertBd(u.totalCollateralUSD, "650");
  assertBd(u.totalDebtUSD, "40");

  mockAccount(SPOKE_B, 250, 10, 1, 1, 50, 400);
  repay(SPOKE_B, 30);
  u = loadUser();
  assertBd(u.totalCollateralUSD, "650");
  assertBd(u.totalDebtUSD, "10");
  assertBd(u.healthFactor, "4");
  spokeA = UserSpokeAccount.load(accountId(SPOKE_A));
  if (!spokeA) {
    assert.assertTrue(false);
    return;
  }
  assertBd(spokeA.totalCollateralUSD, "400");
});
