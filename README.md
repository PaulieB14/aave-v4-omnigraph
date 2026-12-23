# aave-v4-omnigraph

A subgraph for Aave V4 that indexes everything [AaveKit's GraphQL API](https://api.aave.com/graphql) doesn't expose.

## What it captures

| Niche | What | AaveKit's gap |
|---|---|---|
| **Hub↔Spoke routing** | Every `Add`/`Remove`/`Draw`/`Restore`/`RefreshPremium`/`ReportDeficit`/`TransferShares` event between the Ethereum Hubs (Core, Plus, Prime, Global Dollar, Sentora) and their spokes | `IHubBase` events are completely absent from AaveKit's `ActivityType` enum. `hubSummaryHistory` is weekly-bucketed |
| **Risk-premium trajectory** | Per-user `UpdateUserRiskPremium` + `RefreshPremiumDebt` time series across spokes | AaveKit reports `riskPremium.latest` vs `riskPremium.current` only — no history |
| **Liquidation post-mortem** | Full `LiquidationCall` event with `premiumDelta`, share-level granularity, collateral-vs-debt breakdown, liquidator EOA | `LiquidatedActivity` drops 6 of 11 on-chain fields |
| **Config governance trail** | `UpdateSpokeConfig`, `UpdateReserveConfig`, `UpdateLiquidationConfig`, `AddDynamicReserveConfig` history | AaveKit returns current values only |
| **Treasury / fees / deficits** | `MintFeeShares`, `Sweep`, `Reclaim`, `EliminateDeficit`, spoke-side `ReportDeficit` | No coverage in AaveKit |
| **Position managers** | Per-spoke whitelist + per-user authorizations | Mutation-only in AaveKit, no history |

## Contracts indexed (Ethereum mainnet)

Manifest: `subgraph.yaml`. Network slug: `mainnet`. Studio slug: `aave-v4`.

Hub addresses match the [Aave address book](https://github.com/aave-dao/aave-address-book) (`AaveV4Ethereum` and `AaveV4EthereumSentoraCurated`) and were confirmed with `eth_getCode` / hub view calls.

| Contract | Address | startBlock | Source |
|---|---|---|---|
| **Hub Core** | `0xCca852Bc40e560adC3b1Cc58CA5b55638ce826c9` | 24722000 | Proxy deployed at 24720891; first `AddAsset`/`AddSpoke` at 24722784. Start block is the existing manifest value, before the first event. |
| **Hub Plus** | `0x06002e9c4412CB7814a791eA3666D905871E536A` | 24722000 | Proxy deployed at 24720895; first events at 24722784. |
| **Hub Prime** | `0x943827DCA022D0F354a8a8c332dA1e5Eb9f9F931` | 24722000 | Proxy deployed at 24720887; first events at 24722784. |
| **Hub Global Dollar** | `0x62d63197660c080236193CA60b70E49A08E90368` | 24722000 | Proxy deployed at 25318132; first events at 25396840. Start block is before deployment, so no Global Dollar event is skipped. |
| **Hub Sentora** | `0xD138FcB0E8C52fDbB2Ac4573FA4d8925cf11e9c2` | 26190792 | Proxy deployment block. First `AddAsset`/`AddSpoke` at 26191476. |

User-market spokes are discovered via `AddSpoke` when the address implements `ORACLE()`. On chain today that is 17 spokes: Main, Bluechip, Kelp, Lido, Ethena Correlated, Ethena Ecosystem, Etherfi, Forex, Gold, Lombard, USDG Pendle, Maple SyrupUSDG, PAXG Gold, Gold Correlated, RLUSD Yield, Sentora Bluechip, and OUSD Yield. The five spokes that were missing from the live v0.1.1 subgraph are included once their hub is indexed: RLUSD Yield, Sentora Bluechip, and OUSD Yield come from Sentora `AddSpoke`; PAXG Gold and Gold Correlated come from Global Dollar `AddSpoke`. Treasury fee receivers and TokenizationSpoke vaults are registered on the Hub too, but they are not indexed as `Spoke` entities and do not spawn a Spoke template.

`SetSpokeImmutables` and the initial `UpdateLiquidationConfig` are emitted in each spoke's deployment transaction, before `AddSpoke`. Maple SyrupUSDG also adds reserves before `AddSpoke`. The template therefore misses those events. On first registration the mapping reads the current oracle, `maxUserReservesLimit`, liquidation config, and reserve config from the spoke.

## Validation

RPC checks against a deployed subgraph:

```bash
GRAPHQL_URL=https://api.studio.thegraph.com/query/<id>/aave-v4/<version> npm run validate:ethereum
```

`GRAPHQL_URL` is required. The script reads the subgraph `_meta` block, then compares every hub, asset, spoke, reserve, and a `USER_SAMPLE` of users (default 500) with archive `eth_call` results at that block. It uses public Ethereum RPCs and does not use a deploy key. See `scripts/validate-ethereum.mjs`.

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
