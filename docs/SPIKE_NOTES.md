# Spike Notes

> A record of the five spikes run on 6 to 8 December 2026 before the game was built. The findings on CoinGecko data and
> Solana tooling still hold. The game rules tested here do not: the live game has 2-hour races of 24 checkpoints, 5
> minutes apart (not 24 hourly checkpoints), free play points instead of USDC, one team per wallet per round with top
> ups until entries close, and no early boost, pivot, fees, Blinks or cNFTs. The tuned constants below are the hourly
> values; the engine scales the volatility bounds and the Wall Street Vault bonus to the 5-minute spacing (0.072% bonus
> under 0.289% drawdown). The score form, `kappa x (TWAP - 0.5 x MDD) + bonus` over the last 3 checkpoints, is the one
> the live game uses. [`README.md`](../README.md) describes the game as it runs.

## Spike 01: CoinGecko data (status: PASS, Analyst key verified 2026-12-06)

Run: `npm run spike:01` (reads `COINGECKO_API_KEY` and `COINGECKO_PLAN` from `.env`).
Keyless dry run on 2026-12-06 (a Sunday, US markets closed): `COINGECKO_PLAN=none npm run spike:01`.
Output: `spikes/01-coingecko-data/fixtures/keyless/` (`_summary.json` = verdict and call log, `_shapes.json` = every field
path with types and null counts, one JSON file per response).

Analyst run on 2026-12-06 02:30 UTC: `npm run spike:01` with `COINGECKO_PLAN=pro`. Output: `fixtures/analyst/`
(same layout, plus `run.log`). Scanned: no fixture or log contains the key.

### Result
| Check | Need | Keyless | Analyst |
| :--- | :--- | :--- | :--- |
| RWAs with 7 days of hourly prices | >= 3 | 6 (169 points, 0 gaps, 0 nulls) | 6 (169 points, 0 gaps, 0 nulls) |
| Solana pools with 168 hourly OHLCV bars | >= 10 | 14 of 14 (0 gaps, 0 zero-volume bars) | 14 of 14 (0 gaps, 0 zero-volume bars) |
| RWAs passing $250k 24h volume floor | | 97 of 160 in 4 categories | 94 of 160 |
| Solana pools passing $150k reserve floor | | 16 of 39 unique | 16 of 39 unique |
| Calls / HTTP errors | | 47 / 14 x 429 | 37 / 0 (median 557 ms, max 1230 ms) |

### Verified endpoints
Base URLs: Analyst `https://pro-api.coingecko.com/api/v3` with header `x-cg-pro-api-key`; onchain under `/onchain`.
Keyless: `https://api.coingecko.com/api/v3`; onchain at `https://api.geckoterminal.com/api/v2` (same JSON shapes).

| Use | Path | Key fields |
| :--- | :--- | :--- |
| RWA categories | `/coins/categories/list` | `[].category_id`, `[].name` |
| RWA pool | `/coins/markets?vs_currency=usd&category=<id>&order=volume_desc&per_page=50` | `id, symbol, current_price, total_volume, market_cap, last_updated, price_change_percentage_24h` (numbers) |
| RWA / coin hourly history | `/coins/{id}/market_chart?vs_currency=usd&days=7` (PRO: add `&interval=hourly`) | `prices[][ts_ms, price]`, `market_caps`, `total_volumes` |
| RWA venues | `/coins/{id}/tickers?depth=true` | `tickers[].is_stale`, `is_anomaly`, `converted_last.usd`, `cost_to_move_up_usd/down_usd`, `last_traded_at` |
| Solana sector coins | `/coins/markets?category=solana-ecosystem&order=volume_desc` | same as markets |
| Solana trending pools | `{onchain}/networks/solana/trending_pools?include=base_token,quote_token,dex&duration=24h` | see pool shape |
| Solana top pools | `{onchain}/networks/solana/pools?include=base_token,quote_token,dex&sort=h24_volume_usd_desc` | see pool shape |
| Pool hourly OHLCV | `{onchain}/networks/solana/pools/{addr}/ohlcv/hour?aggregate=1&limit=168&currency=usd&token=base` | `data.attributes.ohlcv_list[][ts_s, o, h, l, c, vol_usd]`, `meta.base/quote.{address,symbol,coingecko_coin_id}` |
| Token safety info | `{onchain}/networks/solana/tokens/{addr}/info` | `gt_score`, `gt_score_details.*`, `holders.count`, `holders.distribution_percentage.top_10`, `mint_authority`, `freeze_authority`, `is_honeypot` |
| Pool trades | `{onchain}/networks/solana/pools/{addr}/trades` | `kind, volume_in_usd, block_timestamp, tx_from_address, is_anomalous` |
| Token price batch | `{onchain}/simple/networks/solana/token_price/{addrs}?include_total_reserve_in_usd=true&...` | maps keyed by token address |
| PRO: top gainers (FADE) | `/coins/top_gainers_losers?vs_currency=usd&duration=24h&top_coins=1000` | `top_gainers[]` and `top_losers[]` (30 each): `id, symbol, name, image, market_cap_rank, usd, usd_24h_vol, usd_24h_change` (numbers, no nulls) |
| PRO: onchain categories | `{onchain}/categories?sort=h24_volume_usd_desc` | `data[]` (50): `id`, `attributes.{name, description, reserve_in_usd, fdv_usd, h24_volume_usd, h24_tx_count, volume_change_percentage.{h1,h6,h12,h24}}` |
| PRO: category pools | `{onchain}/categories/{id}/pools?include=base_token` | pool shape, but flat `h24_volume_usd` and `h24_tx_count` instead of the `volume_usd` / `transactions` breakdowns; network in `relationships.network.data.id` |
| PRO: key usage | `/key` | `plan, rate_limit_request_per_minute, monthly_call_credit, current_total_monthly_calls, current_remaining_monthly_calls` |

Pool shape (`data[].attributes`): `address, name, pool_created_at, reserve_in_usd, fdv_usd, market_cap_usd,
base_token_price_usd, price_change_percentage.{m5..h24}, volume_usd.{m5..h24}, transactions.{m5..h24}.{buys, sells, buyers,
sellers, unique_traders}`. Token and DEX ids are in `relationships.*.data.id`, formatted `solana_<address>`, with details in
`included[]`.

### Quirks and edge cases (code must handle these)
1. **Onchain numbers are strings** (`reserve_in_usd`, `volume_usd.*`, prices, `price_change_percentage.*`). Coin endpoints use
   numbers. Parse onchain values with a decimal library, never `parseFloat` into the scoring math.
2. **OHLCV is newest first** with timestamps in **seconds**; `market_chart` is oldest first with timestamps in **milliseconds**.
   Both are aligned to the hour.
3. **The last `market_chart` point is a live, partial-hour price** (18 to 78 minutes after the previous point). Drop it before
   computing hourly returns.
4. **Nulls:** `market_cap_usd` (7 of 20 trending pools), `included[].coingecko_coin_id` (7 of 22), `market_cap_rank` (20 of 100),
   `max_supply`, `roi`, `fully_diluted_valuation`, ticker `trust_score` (always null for the RWA tested),
   `bid_ask_spread_percentage` (3 of 27), `trade_url`. One pool came back with no reserve.
5. **Tokenized stocks trade 24/7 while the real market is closed.** On Sunday: NVDA (bStocks) moved over a 5.4% range, NVDA
   (Coinbase) 6.7%, SOXL 3x ETF 8.7% with a single 10.8% hour. SPY and gold stayed under 0.8%. This confirms the off-hours basis
   guardrail is needed. The same stock has several issuer tokens (bStocks, Coinbase, Robinhood, xStocks) with different prices;
   the screener should pick one issuer per stock.
6. **Ticker flags:** the NVDA token had 27 venue tickers, 8 marked `is_stale` and 8 `is_anomaly`. Usable as a data-quality filter.
7. **Trending pools are mostly young and wash-like:** 19 of 39 were under 7 days old. 18 had 24h volume over 20x their reserve,
   including legitimate cbBTC/USDC arbitrage pools. Turnover alone is not a wash signal. Combine it with `unique_traders` per trade,
   pool age, `gt_score` and `holders.top_10`.
8. **RWA category ids** (confirmed live): `tokenized-stock`, `tokenized-gold`, `tokenized-commodities`,
   `tokenized-exchange-traded-funds-etfs`. Issuer-specific ones also exist (`xstocks-ecosystem`, `bstocks-ecosystem`,
   `ondo-tokenized-assets`, `robinhood-chain-stocks-ecosystem`, `tokenized-silver`, ...).
9. **Rate limits:** the free tier sent 14 HTTP 429 (too many requests) replies over 47 calls even with 6.5 s between calls. The
   script backs off 15 s, then 30 s, and so on; every 429 recovered. **Neither tier sends rate-limit headers** (full header list
   checked on Analyst: only `cache-control`, `etag`, `cf-cache-status`, `x-request-id`, `x-runtime`, CORS and security headers).
   Read limits from `/key` instead: this key allows **500 requests per minute and 500,000 calls per month** (37 used by the spike).
   Throttle client-side and back off on 429.
10. **Local network:** Node's `fetch` failed on this machine (WSL) because TCP connects take longer than Node's 250 ms per-address
    default. Fix: `net.setDefaultAutoSelectFamilyAttemptTimeout(2500)` at startup, or
    `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=2500` for npm.

### Analyst-tier findings and differences from the keyless run
11. **Same shapes.** Every endpoint both runs called returned the same field paths. The only addition: Analyst pool trades
    carry `meta.next_cursor` for paging. `interval=hourly` gave the same 169 points as the free tier's automatic hourly data.
12. **Top gainers span every chain** and have no chain or platform field. Today's leaders were MAPO, CKB and STRK; only 4 of
    30 were in the Solana-ecosystem top 100 by volume. One of those was Starknet, so the ecosystem tag is not proof of a native
    Solana token. FADE must match gainers to a Solana mint (`/coins/{id}` platforms, or `meta.base.coingecko_coin_id` from pool
    data) and apply the liquidity floor; the smallest gainer had only $58k of 24h volume.
13. **Category pools ignore `network=solana`:** the `inu` category returned 15 Solana pools, 4 on elysium and 1 on robinhood.
    Filter on `relationships.network.data.id == "solana"` in code. `market_cap_usd` was null in 18 of 20 and
    `included[].coingecko_coin_id` in 13 of 14.
14. **The newest OHLCV bar is the unfinished current hour** (both tiers): at 02:30 UTC the first bar opened at 02:00. Drop it,
    like the last `market_chart` point (item 3).
15. Responses carry `cache-control: max-age=30` (`s-maxage` 10 to 30 s) on market endpoints. A server cache of 30 to 60 s for
    Blink traffic matches the data's own freshness.

## Spike 02: scoring engine and parimutuel math (status: PASS, 2026-12-06)

Code: `spikes/02-scoring-engine/` (`src/` engine, `test/` assertions, `replay.ts`, `fairness.ts`).
Run: `npm run spike:02` (38 tests), `npm run spike:02:replay`, `npm run spike:02:fairness -- 2000`.
Math: `decimal.js` (40 significant digits, round half to even) for scoring; `bigint` with u64/u128 bounds checks and floor
division for the pool, written to mirror Anchor's `checked_*` arithmetic.

### Tuned constants
| Constant | Value | Why |
| :--- | :--- | :--- |
| `sigma_min` | 0.10% per hour | Lowest real asset is SPY at 0.18%/h; the floor only catches flat or broken feeds. A flat asset can then hold at most ~50% of a squad against a 5%/h asset. |
| `sigma_target` | median of squad sigmas, clamped to [0.25%, 5%] per hour | Replay median: 1.54%/h. |
| `kappa` | clamped to [0.25, 4] | Replay: VAULT hits the 4x cap (0.23%/h), PACK 0.48, TREND 0.93, FADE 1.08. |
| `lambda_dd` | 0.5 | |
| TWAP window | final 3 completed hours | Spec. A last-hour spike counts one third. |
| `r_max` per candle | ±35% | Spec. Real data: CLAUDIA +110% and JOB +51% in one hour; both clamp. |
| Basis band (off hours) | ±2% around the last open-market price | Real Sunday drift from Friday's close: NVDA -5.3% / -6.7%, SOXL -5.6% (clamped); SPY -0.8%, gold -0.5% (untouched). |
| Liquidity drop freeze | reserve more than 35% below its round-start level | Spec. |
| `max_staleness_secs` | 5400 (90 min) | |
| VAULT stability bonus | +0.25% when raw MDD < 1% | Adds ~0.6 points of win share to VAULT in the Monte Carlo. |
| Weight scale | 1e9, sum exactly 1e9 (largest-remainder rounding) | |
| Score scale | i64 at 1e8 | Worst case (-35% every hour at kappa 4) scores -6.0, far inside i64. |

### Decisions (all approved by the owner on 2026-12-08)
1. **Score form: `kappa * (TWAP - lambda * MDD) + bonus`** instead of the spec's `kappa * TWAP - lambda * MDD + bonus`.
   Monte Carlo, 2000 zero-drift rounds at the replay's real squad volatilities, win share VAULT / TREND / PACK / FADE:
   spec form 34.4 / 24.1 / 16.5 / 25.0 %; scaled form 25.4 / 24.2 / 25.3 / 25.1 %. The spec form punishes volatile squads
   twice. (A first try that measured MDD on a kappa-scaled path broke at kappa 4: a -35% hour became -140%.) The spec
   form stays available as `mddMode: "raw"`.
2. **Exact ties share the win:** the prize is split pro rata by shares across all tied factions. Anchor stores
   `winning_factions_mask: u8` instead of `winning_faction: Option<u8>`; the shares of every winning faction pool together.
3. **Refund cases:** no stakes; only one faction staked; or the top-scoring faction has no backers ("nobody called it").
   Refunds return everything deposited, pivot fees included, and charge no protocol fee.
4. **Pivot accounting:** the 4% fee (floor) stays in the vault and joins the prize pool. The protocol fee (2%) is taken once
   at settlement from the total, pivot fees included. Moved shares keep their early boost, reduced by the fee:
   `shares_in = shares_out * (amount - fee) / amount`, `shares_out = position_shares * amount / position_stake`.
5. **Windows:** stakes accepted in [start, 18h). Pivots in [6h, 18h). Phase 3 is locked. Settlement at or after 24h.
6. **Boost:** `12500 - 2500 * elapsed / 6h` bps (floor), so 1.125x at 3h; checked monotone at every second of the 6 hours.
7. **Normalization:** an OHLCV bar's close is the price at open + 1h; the newest bar is dropped while unfinished; the oldest
   bar's open adds one point. `market_chart` keeps only points within 5 minutes of an hour boundary, which drops the live
   point. Missing hours are forward-filled (zero return) and flagged; more than 6 missing hours rejects the asset.
8. **Freeze rule:** an hour's return is 0 if the checkpoint at either end is unhealthy (stale, liquidity drop, or missing
   reserve on a DEX asset). The move inside the unhealthy window is discarded, not carried over.
9. **Basis guard** applies to the lookback too, so weekend noise does not inflate sigma. Market hours: US equities
   09:30 to 16:00 ET (the 16:00 snapshot counts as the close), CME gold Sun 18:00 to Fri 17:00 ET, both through
   `America/New_York` so daylight saving time is handled. **US market holidays are left out of v1**; post-hackathon: add a holiday date list per market.
10. **MDD includes the start level** I_0 as a possible peak.
11. **FADE** is a short basket: its squad return is the negated weighted return.
12. **Phase 1 data need:** a real round needs 168 lookback hours plus 24 round hours, so production ingestion requests
    at least 200 hourly bars (OHLCV `limit=200`, `market_chart days=9` gives about 216). The replay only had 168, so it used 144 lookback hours.

### Real-fixture replay (Sat 2026-12-05 02:00 to Sun 02:00 UTC, all weekend)
| Squad | Weights | Squad sigma/h | kappa | TWAP | MDD | Score (1e8) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| VAULT (NVDA, SPY, PAXG) | 0.127 / 0.587 / 0.286 | 0.233% | 4.000 | +0.12% | 0.43% | -140,044 |
| TREND (ZEC, TRUMP, Fartcoin) | 0.335 / 0.284 / 0.381 | 1.654% | 0.931 | +4.35% | 8.99% | -137,503 |
| PACK (CLAUDIA, mihao, STONK) | 0.205 / 0.405 / 0.390 | 3.206% | 0.480 | +16.97% | 11.14% | **5,477,051 (winner)** |
| FADE (ZEREBRO, ACT, TROLL) | 0.500 / 0.234 / 0.266 | 1.427% | 1.079 | -21.01% | 23.18% | -35,187,758 |

VAULT had basis clamps on 24 asset-hours (whole weekend window). Replay squads are hand-picked; the rule-based screener is
Phase 1 work.

### Test coverage (38 tests, all pass)
Real fixtures: normalization of both history formats, 12 assets on one 168-hour grid, ERC weights, Sunday basis clamp,
CLAUDIA +110% clamp, replay determinism and winner. Synthetic: malformed/unsorted/duplicate rows, gaps, zero and 1e-30
sigma, kappa and target clamps, flat/spike/crash/pump/sawtooth paths at kappa 4, exact MDD and score formulas, FADE and
bonus, all outcome kinds, every rejection code (window, pivot limit, >50%, same faction, double claim, loser claim, early
settle, double settle, overflow), dust, and 300 random rounds with exact fund conservation (deposits = payouts + dust + fee).

## Spike 03: Anchor program on localnet (status: PASS, 2026-12-08)

Code: `spikes/03-anchor-parimutuel/` (program `strata_arena`, test `tests/strata_arena.ts`).
Run: `npm run spike:03` (= `ANCHOR_TEST_VALIDATOR=legacy anchor test` in the spike folder). Result: **10 passing (56 s)** on
`solana-test-validator`, plus 1 Rust unit test (`cargo test -p strata_arena --lib`, outcome rules).
Localnet program ID: `FnbVfawMSVvP9zLx6LMk5ZzhmB17iKBNtBf1bak4hbtN`. Its keypair is `target/deploy/strata_arena-keypair.json`
(git-ignored). Deleting `target/` changes the ID; back the keypair up outside the repo before any devnet deploy.

Toolchain: Anchor CLI 1.2.2 (built from source through avm), Solana/Agave 4.1.2 (the version Anchor 1.2.2 pins), SBF
platform-tools v1.57, Rust 1.89.0 for the program (`rust-toolchain.toml`). TS client `@anchor-lang/core` 1.2.2,
`@solana/web3.js` 1.x, `@solana/spl-token` 0.4.

### PDA seeds
| Account | Seeds | Notes |
| :--- | :--- | :--- |
| `ArenaConfig` | `["config"]` | One per program. `has_one` checks on admin, usdc_mint, treasury_ata. |
| `Round` | `["round", round_id.to_le_bytes()]` | `round_id` is u64, little endian, 8 bytes. |
| Round vault (SPL token account) | `["vault", round_id.to_le_bytes()]` | Mint = config USDC mint; authority = the `Round` PDA, which signs payouts with `["round", id, bump]`. |
| `UserPosition` | `["position", round_id.to_le_bytes(), user]` | Created on first stake (`init_if_needed`); fields set only when `user` is still default. |

### Account sizes (checked on-chain by the test)
| Account | Bytes | Rent-exempt minimum |
| :--- | :--- | :--- |
| `ArenaConfig` | 143 = 8 + 4 x 32 + 3 x 2 + 1 | 0.00137668 SOL |
| `Round` | 309 = 8 + 301 (id 8, creator 32, vault 32, 4 timestamps 32, faction_count 1, pools 4 x u64 32, shares 4 x u128 64, scores 4 x i64 32, pivot_fees 8, net_prize 8, winning_shares 16, winning_factions_mask 1, status 1, settlement_hash 32, bump 1, vault_bump 1) | 0.00221996 SOL |
| `UserPosition` | 155 = 8 + 147 (user 32, round_id 8, stakes 32, shares 64, deposited 8, pivots_used 1, claimed 1, bump 1) | 0.00143764 SOL |
| Round vault | 165 (SPL token account) | 0.00148844 SOL |

### What the localnet test proves
Timeline per test run: start T, boost ends T+15 s, stakes and pivots close T+30 s, settlement from T+40 s (all rounds share it).
- **Happy path (round 1):** boosted phase 1 stakes (shares between 1.00x and 1.25x), a 100 USDC pivot in phase 2 (fee exactly
  4 USDC, moved shares = shares_out x 96/100), a 1.00x phase 2 stake, settlement with mask `0b0001`, 2% fee (11 USDC) to the
  treasury, and every winner paid exactly `net_prize x shares / winning_shares`. Deposits = payouts + dust + fee; dust < 3 base units.
  The `RoundSettled` event was read back from the transaction logs.
- **Tie (round 2):** scores `[-7, -7, -9, -8]` (all negative), mask `0b0011`: 122.5 and 367.5 USDC, exactly 490 x 100/400 and x 300/400.
- **Refunds:** round 3 (top score on an unbacked faction; a pivot fee was paid) returns 40 and 60 USDC, pivot fee included;
  round 4 (single faction) returns 70 and 30; round 5 (no stakes) becomes refundable; treasury unchanged.
- **Rejections:** stake before start (`StakingClosed`), stake after lock (`StakingClosed`), pivot in phase 1 and phase 3
  (`PivotWindowClosed`), second pivot (`PivotLimitExceeded`), pivot over 50% by 1 base unit (`PivotExceedsMaxPercent`), same-faction
  pivot, bad faction index, zero amount, non-admin `create_round` (`Unauthorized`), bad window, settle before end
  (`RoundNotEnded`), settle by a non-oracle wallet and by the admin (`UnauthorizedOracle`), wrong mask (`InvalidWinningMask`),
  double settle (`AlreadySettled`), double claim and double refund (`AlreadyClaimed`), loser claim (`ZeroWinningShares`),
  payout claim on a refund round (`NotSettled`), refund claim on a settled round (`NotRefundable`).

### Design notes
1. **The oracle cannot pick the winner.** `settle_round(round_id, faction_scores, winning_factions_mask, settlement_hash)`
   recomputes the outcome from the scores and on-chain shares and rejects a mask that does not match. Refund outcomes require
   mask 0. A compromised oracle can still post false scores; the settlement hash is there to make them checkable.
2. **Tokens sent straight to the vault** (not staked) are ignored: settlement requires `vault >= stakes + pivot fees` and pays
   from the accounted total, so such tokens stay as dust.
3. Fees are capped at 10% each in `initialize_config`; `max_pivot_bps` must be 1..10000.
4. `token_interface` + `transfer_checked`, so the same program works with SPL Token or Token-2022 USDC.
5. The spec's separate `lock_ts` was dropped: `pivot_end_ts` is the lock time.
6. **Not built yet:** claim-window expiry and a dust sweep, closing accounts to reclaim rent, admin rotation, pausing.

### Anchor / Solana lessons (cost real time, keep for Phase 2)
1. **GitHub's API rate limit** (60 requests per hour without a login) blocked `avm list`, avm's binary check and the
   platform-tools download. avm then refused the prebuilt Anchor binary because it could not verify its provenance, so Anchor was
   built from source (`avm install 1.2.2 --from-source`, about 8 minutes). Waiting for the hourly reset fixed platform-tools.
2. **The first `anchor` command after install downloads Solana 4.1.2** (413 MB) and switches the active Solana release to it.
   It looks like a hang; it is a download.
3. **Anchor 1.x `CpiContext::new` takes the program id** (`ctx.accounts.token_program.key()`), not an `AccountInfo`.
4. **Anchor 1.x starts `surfpool` as its test validator by default.** Set `ANCHOR_TEST_VALIDATOR=legacy` to use
   `solana-test-validator`; Anchor.toml has no key for it.
5. **`anchor init` defaults to LiteSVM Rust tests**; `--test-template mocha` gives the TypeScript and localnet setup.
6. **Node 22's built-in TypeScript stripping** makes mocha load `.ts` tests as ES modules, which breaks named imports from
   the CommonJS `@anchor-lang/core`. Fix: `NODE_OPTIONS=--no-experimental-strip-types` in the Anchor.toml test script.
7. After `.rpc()`, wait for `confirmTransaction(sig, "confirmed")` before `getTransaction`, or it can return null.
8. The test validator's clock tracks wall time, so window tests sleep in real time (the whole suite takes about 56 s).
   For 24 h windows in later tests, use a clock-warping harness (LiteSVM or bankrun) instead.

## Spike 04: Solana Actions and Blinks (status: PASS on localnet, 2026-12-08)

Code: `spikes/04-blinks-actions/` (`src/server.ts` routes, `src/chain.ts` transaction builder, `src/squads.ts` copy layer,
`src/validate.ts` schema checks, `src/localnet.ts` throwaway validator and seed, `idl/strata_arena.json` pinned from Spike 03).
Run: `npm run spike:04` (**9 tests, all pass, 15 s**; starts its own `solana-test-validator` with the Spike 03 `.so`, so build
Spike 03 first). Manual: `npm run spike:04:dev` (port 8787). Spec packages: `@solana/actions` 1.6.6, `@solana/actions-spec` 2.4.2.

### Routes
| Method and path | Returns |
| :--- | :--- |
| `GET /actions.json` | `{ rules: [ {"/round/*" -> "/api/actions/round/*"}, {"/api/actions/**" -> "/api/actions/**"} ] }` |
| `OPTIONS *` | 204 with CORS headers |
| `GET /api/actions/round/{id}` | `ActionGetResponse`: phase label and line, prize pool, each squad's pool and estimated payout multiple; buttons `Stake 10 USDC on Vault/Trend/Pack/Fade` plus a form `Back your squad` (select `faction` + number `amount`). Outside phases 1-2: `disabled: true`, label `Wait for next round`. |
| `POST /api/actions/round/{id}?faction=&amount=` | `TransactionResponse`: unsigned base64 v0 `VersionedTransaction` (fee payer = account; compute unit limit + price; `place_stake`), message `Back <Squad> with <n> USDC at about <boost>x shares.`, `links.next = {type: "post", href: ".../next?faction="}` |
| `POST /api/actions/round/{id}/next` | `NextAction` (type `action`): `You backed <Squad>` with the confirmed position; buttons `Stake 10 USDC more` and `Share this round` |
| `POST /api/actions/round/{id}/share` | `ExternalLinkResponse` to an X post intent with the round link |
| `GET /round/{id}`, `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/icon.svg` | Server-rendered fallback page with Open Graph and Twitter tags; crawler files |

Every response carries `Access-Control-Allow-Origin: *`, `Allow-Methods: GET,POST,PUT,OPTIONS`, `Allow-Headers: Content-Type,
Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids`, `Expose-Headers`, and
`X-Action-Version: 2.4`. Errors are `{ "message": "..." }` with status 400 (bad input), 404 (no round) or 500.

### What the tests prove
- CORS on preflight and on every route, including errors. `actions.json`, GET, POST and NextAction payloads pass the schema
  checks in `src/validate.ts` (field types, absolute icon URL, link types, parameter names matching `{placeholders}`,
  select options) and the copy rules (labels of 5 words or fewer, starting with a verb; no dash characters).
- POST transaction: deserializes as v0; only the user signs; signature slot empty; blockhash valid; instructions are
  compute unit limit, compute unit price, then `place_stake` with args decoded via the IDL (round 1, faction 0, 10,000,000
  base units) and the expected accounts (user, config, round, vault, position PDAs, user ATA). `simulateTransaction` passes
  within the compute limit. Signing with the test key (in place of a wallet) and sending lands the stake: vault holds
  10 USDC and the 155-byte position exists.
- NextAction callback verifies the signature is confirmed on-chain before answering; a fake signature gets 400.
- Form path: `faction=3&amount=2.5` encodes 2,500,000 base units on faction 3.
- Ten rejection cases return 400 with a plain message: bad or missing account, faction out of range, more than 6 decimals,
  zero, over 10,000 USDC, wallet with no USDC account, wallet with too little USDC, round not open yet, bad round id.

### Lessons
1. `@solana/actions` and its spec have not changed since late 2024 (1.6.6 / 2.4.2); the constants (CORS headers,
   CAIP-2 chain ids) are taken from the package, not retyped.
2. `X-Blockchain-Ids` uses CAIP-2 ids (devnet `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1`, mainnet
   `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`). Localnet has none, so the header is omitted there.
3. **Simulate before answering a POST.** It sizes the compute unit limit (1.2x measured plus 2,000) and turns Anchor errors
   (for example `StakingClosed`) into plain messages, so the wallet never shows a transaction that would fail. Cost: one
   extra RPC call per POST.
4. Check the wallet first: missing USDC account, low USDC and low SOL (fees plus 0.00144 SOL position rent) each get a
   clear 400 instead of a failed simulation.
5. Blink clients render a separate input set for every action that has parameters, so the card uses four fixed buttons
   plus one form (select + amount) instead of an amount box on every squad.
6. `@solana/web3.js` `confirmTransaction` leaves a websocket open, so `node --test` never exits after passing. The suite
   uses `--test-force-exit`.
7. `@anchor-lang/core` is CommonJS: from ES modules use the default import (`import anchor from ...`), not named imports.
8. The spec's title used an em dash, which the copy rules forbid: it is `Strata: 24h Squad Arena`.
9. Deferred to Phase 3: `/api/actions/pivot/{id}` and `/api/actions/claim/{id}` (the spec lists them; this spike covers
   stake), a PNG card image (X link previews may not render SVG), and response caching for bursty GETs.

### Checking it in the Blinks Inspector (manual, not part of the automated tests)
1. Build Spike 03 once (`anchor build` in `spikes/03-anchor-parimutuel`).
2. Terminal 1: `cloudflared tunnel --url http://localhost:8787`. Note the printed `https://<random>.trycloudflare.com`.
   While it runs, the local server is reachable by anyone with that URL.
3. Terminal 2: `PUBLIC_BASE_URL=https://<random>.trycloudflare.com npm run spike:04:dev`.
4. Paste `https://<random>.trycloudflare.com/api/actions/round/1` into Dialect's Blinks Inspector, or open
   `https://dial.to/?action=solana-action:https://<random>.trycloudflare.com/api/actions/round/1`.
5. Expected: the card, buttons, form, CORS and POST responses validate. **Wallet signing will not land**: the program and
   USDC mint live on your local validator, while Phantom and Solflare use devnet or mainnet. A full wallet test needs the
   Spike 03 program and a test USDC mint deployed on devnet.

## Spike 05: progression badges (status: PASS, 2026-12-08)

**Chosen approach: a `UserProgression` PDA inside `strata_arena`, written only by `claim_payout`.** Not Bubblegum cNFTs:
Bubblegum needs the compression programs cloned onto localnet, a Merkle tree, and a DAS indexer (normally a hosted RPC)
for ownership lookups, which localnet does not have. Token-2022 non-transferable mints would make badges visible in
wallets, but still need a win counter on-chain; they can be layered on later, minted from this account.

Code: `spikes/05-cnft-progression/` (a copy of the Spike 03 workspace plus progression; Spike 03 itself is untouched).
Run: `npm run spike:05`. Result: **9 passing (57 s)** on `solana-test-validator`, plus 2 Rust unit tests (outcome, tiers).
Localnet program ID: `9SitDaYmWm4yREJYdrB1x8jaD1j8BkfMfXba2iXgd5wG` (keypair in its git-ignored `target/deploy/`).

### Design
- PDA seeds `["progression", user]`; **57 bytes** = 8 + user 32 + wins `[u16; 4]` 8 + tiers `[u8; 4]` 4 + total_wins u32 4
  + bump 1. Rent paid once by the winner at their first claim (`init_if_needed`).
- Doctrine = faction index: 0 Vault Tactician, 1 Trend Leaders -> Trend Rider, 2 Pack Scout, 3 Contrarian Edge.
  **Rule for Phase 2: factions must always be ordered VAULT, TREND, PACK, FADE** (3-faction rounds drop FADE).
- Tiers: I at 1 win, II at 3, III at 7 (`tier_for`). `BadgeEarned { user, doctrine, tier, wins }` only when a tier is crossed.
- A win counts for each winning faction where the claimer's stake is at least **1 USDC** (`MIN_BADGE_STAKE`); ties credit
  every winning doctrine the claimer backed. Refunds never touch progression.
- **Non-transferable by construction:** the address is derived from the wallet, the account is owned by the program (token
  programs cannot move it), only `claim_payout` writes it and only for the signer's own winning position, and no
  instruction changes `user`, closes or reassigns it.
- Lookup: derive `["progression", wallet]`, read `wins` and `tiers`; no account means no badges. No indexer needed.

### What the tests prove
Alice's tier after each of 7 Vault wins: 1, 1, 2, 2, 2, 2, 3 (`Vault Tactician Tier III`), with BadgeEarned exactly at
wins 1, 3 and 7. A Fade win gives `Contrarian Edge Tier I`. A Trend/Pack tie gives the backer of both `Trend Rider I` and
`Pack Scout I` (total_wins 2). A 0.5 USDC winning stake pays out but earns nothing. A refund leaves progression unchanged; a
wallet that never won has no account. Forgery attempts on an unclaimed win are rejected (`ConstraintSeeds`): crediting
your win to someone else's badge account, claiming someone else's position, or both; the honest claim still works after.

### Known limit
Hedging (1 USDC on every squad) still guarantees one badge win per round. A real fix needs a rule such as crediting only
a wallet's largest stake, or only single-squad positions. Decide in Phase 2.
