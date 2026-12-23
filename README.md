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

The 17 user-market spokes are static data sources, each starting at the block of its first event. `AddSpoke` attaches the hub and does not create a second data source for these addresses. A spoke added later still gets a template when `ORACLE()` returns a non-zero address. Treasury fee receivers and TokenizationSpoke vaults are registered on the Hub too, but they are not indexed as `Spoke` entities and do not spawn a Spoke template.

| Spoke | Address | startBlock |
|---|---|---|
| Main | `0x94e7A5dCbE816e498b89aB752661904E2F56c485` | 24720899 |
| Lido | `0xe1900480ac69f0B296841Cd01cC37546d92F35Cd` | 24720902 |
| Etherfi | `0xbF10BDfE177dE0336aFD7fcCF80A904E15386219` | 24720905 |
| Kelp | `0x3131FE68C4722e726fe6B2819ED68e514395B9a4` | 24720908 |
| Lombard | `0x7EC68b5695e803e98a21a9A05d744F28b0a7753D` | 24720911 |
| Gold | `0x65407b940966954b23dfA3caA5C0702bB42984DC` | 24720914 |
| Forex | `0xD8B93635b8C6d0fF98CbE90b5988E3F2d1Cd9da1` | 24720917 |
| Bluechip | `0x973a023A77420ba610f06b3858aD991Df6d85A08` | 24720920 |
| Ethena Ecosystem | `0xba1B3D55D249692b669A164024A838309B7508AF` | 24720923 |
| Ethena Correlated | `0x58131E79531caB1d52301228d1f7b842F26B9649` | 24720926 |
| USDG Pendle | `0x956d8e0A89cfa3744428C4641b5a53B56167a7f9` | 25094394 |
| Maple SyrupUSDG | `0x774b9655413c34809c1f1b16b654465A89EBE989` | 25594472 |
| PAXG Gold | `0xAD75cE6354f87F3135cE10621d385d8D1e2562C2` | 25883381 |
| RLUSD Yield | `0x9EbF0C19BF7dFE859820Cc09E846114b53814e52` | 26190796 |
| OUSD Yield | `0xbb97b61Ad6747D337E5805F2d159d275BB1f0828` | 26190802 |
| Bluechip Sentora | `0xA37e7cdC557f3C7f745FB3F337b6439979662c46` | 26190808 |
| Gold Correlated | `0x115aF1C2db26cD8ECa3f29055E4E424AF4edF616` | 26283896 |

Each start block is the proxy deployment block. `eth_getLogs` shows no spoke log before that block, and the first log, including `SetSpokeImmutables` and the initial `UpdateLiquidationConfig`, is in that same block. Maple SyrupUSDG's first `AddSpoke` is block 25662269, the same block as its `AddReserve`.

## Validation

RPC checks against a deployed subgraph:

```bash
GRAPHQL_URL=https://api.studio.thegraph.com/query/<id>/aave-v4/<version> npm run validate:ethereum
```

`GRAPHQL_URL` is required. The script reads every subgraph entity first, then compares hubs, spokes, reserves, every position, every spoke account, supplier and borrower counts, and position-manager whitelist rows with archive reads. Positions are compared at `updatedAtBlock`. Account fields are compared at the block of `updatedAt`. Reserve supplied, debt, price, and USD totals are compared at the block of `lastPriceTimestamp`. Hubs and spokes that are not live at the `_meta` block are skipped and listed. The script uses public Ethereum RPCs and does not use a deploy key. See `scripts/validate-ethereum.mjs`.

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
