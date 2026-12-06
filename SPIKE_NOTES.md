# Spike Notes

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
