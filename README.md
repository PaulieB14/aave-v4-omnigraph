# aave-v4-omnigraph

A subgraph for Aave V4 that indexes everything [AaveKit's GraphQL API](https://api.aave.com/graphql) doesn't expose.

## What it captures

| Niche | What | AaveKit's gap |
|---|---|---|
| **Hub↔Spoke routing** | Every `Add`/`Remove`/`Draw`/`Restore`/`RefreshPremium`/`ReportDeficit`/`TransferShares` event between the three Hubs (Core, Plus, Prime) and their spokes | `IHubBase` events are completely absent from AaveKit's `ActivityType` enum. `hubSummaryHistory` is weekly-bucketed |
| **Risk-premium trajectory** | Per-user `UpdateUserRiskPremium` + `RefreshPremiumDebt` time series across spokes | AaveKit reports `riskPremium.latest` vs `riskPremium.current` only — no history |
| **Liquidation post-mortem** | Full `LiquidationCall` event with `premiumDelta`, share-level granularity, collateral-vs-debt breakdown, liquidator EOA | `LiquidatedActivity` drops 6 of 11 on-chain fields |
| **Config governance trail** | `UpdateSpokeConfig`, `UpdateReserveConfig`, `UpdateLiquidationConfig`, `AddDynamicReserveConfig` history | AaveKit returns current values only |
| **Treasury / fees / deficits** | `MintFeeShares`, `Sweep`, `Reclaim`, `EliminateDeficit`, spoke-side `ReportDeficit` | No coverage in AaveKit |
| **Position managers** | Per-spoke whitelist + per-user authorizations | Mutation-only in AaveKit, no history |

## Contracts indexed (Ethereum mainnet)

- **Hub Core** `0xCca852Bc40e560adC3b1Cc58CA5b55638ce826c9`
- **Hub Plus** `0x06002e9c4412CB7814a791eA3666D905871E536A`
- **Hub Prime** `0x943827DCA022D0F354a8a8c332dA1e5Eb9f9F931`
- **Spokes**: user-market spokes are discovered via `AddSpoke` when the address implements `ORACLE()` (Main, Bluechip, Kelp, Lido, Ethena, EtherFi, Forex, Gold, Lombard, and spokes added later). Treasury fee receivers and TokenizationSpoke vaults are registered on the Hub too, but they are not indexed as `Spoke` entities and do not spawn a Spoke template.

## Contracts indexed (Avalanche C-Chain)

Manifest: `subgraph.avalanche.yaml`. Network slug: `avalanche` (chainId 43114). Studio slug: `aave-v-4-avalanche`.

Addresses match the [Aave DAO permissions book](https://github.com/aave-dao/aave-permissions-book/blob/main/out/AVALANCHE-V4.md). Avalanche V4 has one hub.

| Contract | Address | startBlock |
|---|---|---|
| **Hub Core** | `0xd07369fAE4A5BB13c9Ce446B052c7867B1AbDf6e` | 89721368 |
| **Main Spoke** | `0x435272CefF93a1E657E8ABfdf0A13e95900A3a56` | 89721383 |
| **AVAX Correlated Spoke** | `0x3b517594277c67307CF2d7CBE6FE1D4399B68c41` | 89721395 |
| **Forex Spoke** | `0x6a37776B5E026dBdF043b4F933c323C84DD1B514` | 89721405 |
| **Ethena Ecosystem Spoke** | `0xaf22446124e566e54845f65b722E4dCbf12b650A` | 97438828 |

Each `startBlock` is that contract's deployment block (Core Hub deployed 2026-07-07, before the July 15 public launch). The four market spokes are static data sources: `SetSpokeImmutables` and the initial `UpdateLiquidationConfig` are emitted in the spoke's deployment transaction, before the hub's `AddSpoke`. A template created from `AddSpoke` would miss them, and `maxUserReservesLimit` is only set from `SetSpokeImmutables`. Those addresses are listed in `STATIC_SPOKES` so `AddSpoke` does not create a second data source.

The `Spoke` template still indexes a later user-market spoke the hub registers with `AddSpoke`, which is an address whose `ORACLE()` is set. Treasury fee receivers and TokenizationSpoke vaults are registered the same way but do not implement `ORACLE()`, so they are not `Spoke` entities and do not get a template.

```bash
npm run codegen:avalanche
npm run build:avalanche
npm run deploy:avalanche
```

## Best practices applied

- `Bytes` for entity IDs (perf)
- `@derivedFrom` for reverse relationships (no large arrays)
- `@entity(immutable: true)` for append-only event records
- `indexerHints.prune: auto` in the manifest
- No `eth_call`s — purely event-driven mappings


## Roadmap

- v0.1 (this): MVP — Hub Core + Plus + Prime, dynamic Spoke template, all flow + activity + liquidation + config events on Ethereum mainnet
- v0.2: cross-chain expansion (Base, Avalanche) as V4 deploys to other chains
- v0.3: derived analytics (per-Hub utilization rolling windows, liquidator efficiency rankings, premium-curve fitting)
- v1.0: x402 gateway in front for agent-pay-per-query

## License

MIT
