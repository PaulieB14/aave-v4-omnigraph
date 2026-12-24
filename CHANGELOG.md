# Changelog

## v0.2.4

### Added
- **Static Ethereum market spokes.** The 17 user-market spokes are data sources in `subgraph.yaml`, each starting at the block of its first event (the proxy deployment transaction). `SetSpokeImmutables`, the initial `UpdateLiquidationConfig`, and the later pre-`AddSpoke` liquidation and position-manager updates on RLUSD Yield, OUSD Yield, and Bluechip Sentora are indexed from those events. `AddSpoke` still attaches `hub` when the spoke row already exists, and it does not create a template for these addresses. Future spokes still use the template.

### Fixed
- **Reserve metadata and risk parameters at setup.** `AddReserve` stores `underlying`, `symbol`, `name`, and `decimals`. `AddDynamicReserveConfig` and `UpdateDynamicReserveConfig` store `collateralFactor`, `maxLiquidationBonus`, and `liquidationFee` from the latest dynamic config key. These fields no longer wait for the first supply or borrow.
- Maple SyrupUSDG's first `AddSpoke` is block 25662269, the same block as its `AddReserve` and before the first `Supply` at 25662272.

## v0.2.3

### Added
- **Sentora hub on Ethereum.** `0xD138FcB0E8C52fDbB2Ac4573FA4d8925cf11e9c2`, start block 26190792 (proxy deployment). Its user-market spokes (RLUSD Yield, OUSD Yield, and the Sentora Bluechip) are discovered through `AddSpoke`, the same path as the other Ethereum spokes.

### Fixed
- **Spoke constructor and pre-`AddSpoke` reserve state.** On Ethereum, `SetSpokeImmutables` and the initial `UpdateLiquidationConfig` are emitted in the spoke deployment transaction, before the hub registers the spoke. A template created from `AddSpoke` does not see those events. Maple SyrupUSDG also emits `AddReserve` before its first `AddSpoke`. On first registration the mapping now reads `ORACLE()`, `MAX_USER_RESERVES_LIMIT()`, `getLiquidationConfig()`, and each reserve's `getReserve` / `getReserveConfig` / `getDynamicReserveConfig`. The spoke handler repeats that backfill if `maxUserReservesLimit` is still empty.

## v0.2.2

### Fixed
- **User totals across spokes.** `User.totalCollateralUSD` and `User.totalDebtUSD` were replaced by `getUserAccountData` for the spoke of the latest event, so a user active on more than one spoke showed only that spoke. Each spoke's latest account data is now stored on `UserSpokeAccount` and summed onto `User`. `activeCollateralCount` and `borrowCount` are summed the same way. `avgCollateralFactor` is the collateral-weighted average. `healthFactor` is the lowest health factor among spokes that currently have debt. Liquidation prices are updated only for positions on the spoke that emitted the event.
- **Fee receivers and tokenization vaults are not spokes.** Hub `addAsset` registers the fee receiver (`TreasurySpoke`) via `AddSpoke`, and `TokenizationSpoke` ERC-4626 vaults are registered the same way. Neither implements `ORACLE()`. They were stored as stub `Spoke` rows (`oracle: null`) and each spawned a Spoke template that can never decode user-market events. `AddSpoke` (and later hub events) now create a `Spoke` and a template only when `ORACLE()` returns a non-zero address. Other addresses are recorded once as `NonMarketHubSpoke` (`FEE_RECEIVER` or `TOKENIZATION`) and are not templated. User-market spokes added after the initial deploy still get a template. Spokes that are already static data sources (Base Coinbase Stocks, and Avalanche Main, AVAX Correlated, Forex, and Ethena) still do not get a second template.

### Added
- `UserSpokeAccount`, `NonMarketHubSpoke`.
- `HubSpokeFlow.spokeAddress` (and `counterpartyAddress` on share transfers) so hub flows keep the counterparty address when it is not a user-market spoke.
- `DeficitEliminated.callerAddress` / `coveredAddress`. The spoke relations are set only for user-market spokes.

## v0.2.0 — USD pricing, positions, health, daily rollups

### Added
- **Oracle USD pricing**: `Spoke.ORACLE().getReservePrice(reserveId)` (8 decimals, verified `decimals()==8` on Base). Price is read on every spoke user event, so prices follow the same oracle Aave uses for liquidations.
- **Reserve**: `underlying/symbol/name/decimals` (ERC20 calls), `lastPriceUSD`, `totalSupplied/totalDebt` (+USD), `utilization`, current `collateralFactor/maxLiquidationBonus/liquidationFee`, `supplierCount/borrowerCount`, cumulative supplied/borrowed/liquidated USD.
- **UserReservePosition** (new): per user × reserve supplied/debt (+USD), collateral flag, and `liquidationPriceUSD` for single-collateral borrowers (price / HF).
- **User**: `healthFactor`, `totalCollateralUSD`, `totalDebtUSD`, `avgCollateralFactor`, counts (from `getUserAccountData` at the user's last event), `firstSeenTimestamp`, `firstBorrowTimestamp`, `secondsToFirstBorrow`, `activityCount`, `liquidationCount`.
- **UserActivity**: `priceUSD`, `amountUSD`, `hourOfWeekUTC`, `dayOfWeekUTC`, `usMarketHours`. REPAY now also fills `amount` (= totalAmountRepaid).
- **LiquidationCall**: collateral/debt prices, `collateralRemovedUSD`, `debtRestoredUSD`, `liquidatorProfitUSD` (collateral seized − debt repaid, incl. bonus), `healthFactorAfter`, time tags.
- **ReserveDaily** (new): daily open/high/low/close oracle price (as observed at events), TVL/debt/utilization close, supplied/withdrawn/borrowed/repaid/liquidated USD, activity count, unique users.
- **SpokeDaily** (new): TVL/debt close, volume USD, activity, liquidations, unique users, new users, new borrowers (cohorts).
- **Spoke**: `totalSuppliedUSD`, `totalDebtUSD`, `userCount`, `borrowerCount`, `liquidationCount`, `totalLiquidatedDebtUSD`.
- **HubAsset / HubAssetDaily / HubSpokeFlow / FeeMint**: `drawnRateAPR`, daily `drawnRate/drawnIndex/accruedFees` close, USD on flows, fee mints USD + running totals, cumulative deficit.
- New handlers for previously unindexed `RefreshAllUserDynamicConfig` and `RefreshSingleUserDynamicConfig` (new enum value `REFRESH_DYNAMIC_CONFIG`).
- Fixed `deploy:studio` slug (`aave-v-4` → `aave-v4`).

All changes are additive (no renames/removals). All contract reads use `try_`.

### Deliberately skipped
- **Block handlers / live HF for every user**: per-block calls would make sync slow. Position/HF values are "as of the user's last event", noted in field docs.
- **Exact intraday OHLC**: price is sampled at events, not every oracle update (stock oracles update off-chain feeds; polling them per block is too expensive).
- **Supply-side APY / IR strategy curves**: needs Hub view calls (not in the Hub ABI here) and IR-strategy contracts; `drawnRate` from `UpdateAsset` already gives the borrow-rate history.
- **Market-holiday calendar**: `usMarketHours` uses NYSE 9:30–16:00 ET Mon–Fri with approximate DST; holidays ignored.
- **Hub-side USD on the same tx**: hub events fire before the spoke event in a tx, so hub USD uses the previous observed price (seconds old).

## v0.2.1
- Fix: `liquidationPriceUSD` was only computed when the triggering event was on the collateral reserve (usually it is the USDC borrow/repay), so most single-collateral borrowers had null. Now evaluated across all of the user's positions, using the freshly saved price.
