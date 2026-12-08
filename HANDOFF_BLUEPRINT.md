# Strata Handoff Blueprint

Read this first. It is the single entry point for any new session or engineer. Full evidence (payload shapes, test
lists, measured numbers) lives in `SPIKE_NOTES.md`; the original product spec is `STRATA_SPEC.md`. Where this file and
the spec disagree, **this file wins**: every difference below was approved by the owner.

Status (8 Dec 2026): **Phase 2 committed (`a0635dc`). Owner decisions below replace the boost, pivot and fee rules.
Batch 1 (rules) and Batch 2 (web) built and checked on LiteSVM and devnet; Batch 4 site live at https://strata.greyy.cc
(devnet). Batch 3 (mainnet) is prepared and waits for the owner's go before any mainnet transaction.**

### Owner decisions, 8 Dec 2026 (these win over everything below)
- Entries open at `create_round` and close at `start_ts`. No boost (shares = amount), no `pivot_stake`, no fees.
- One entry per wallet per round, on one team, enforced on-chain (`position` is `init`, not `init_if_needed`).
- A separate `payer` signer pays account rent on join and claim, so a sponsor can pay.
- Free play: the project's own 6-decimal points mint. The server builds one transaction (create token account, mint
  100 points, join), signs as mint authority and fee payer only for messages it built (byte-identical check), with a
  daily SOL cap (`STRATA_DAILY_SOL_CAP`, default 0.5).
- Rounds are 2 hours (cadence 300) and overlap: one racing, the next open. Drafting works for a future `start_ts`: the
  lookback ends at the latest checkpoint and the snapshot records `lookbackEndTs`.
- The first round of a fresh runner gets a 15-minute entry window (`--entry-min 15`); later rounds start when the racing
  round ends, so their entry window is the full 2 hours.
- Badges: one team per entry makes spreading impossible, so a win of at least 1 point credits the entry's team.
- Mainnet only behind `--mainnet` (CLI and web), cluster checked by genesis hash; RPC from `STRATA_MAINNET_RPC_URL`.
- Keys: `.keys/upgrade-authority.json` (program upgrade authority and config admin, never on the server),
  `.keys/oracle.json` and `.keys/sponsor.json` (on the server), plus `target/deploy/strata_arena-keypair.json`.
- Hosting: Contabo server, user `strata`, user-level systemd services `strata-web`, `strata-runner`, `strata-tunnel`
  (own Cloudflare tunnel, only the `strata.greyy.cc` record). Deploy with `deploy/push.sh`.
- Measured SOL (devnet): deploy 0.776, one round 0.0018 (oracle), one new player 0.0012 (sponsor). Mainnet rent is
  1.97x: deploy about 1.53 permanent (3.1 needed during deploy for the temporary buffer), one round about 0.0035, one
  new player about 0.0025, a returning player about 0.001.

| Spike | Result | Commit | Run |
| :--- | :--- | :--- | :--- |
| 01 CoinGecko data | PASS (Analyst key) | `ba66e62` | `npm run spike:01` |
| 02 Scoring and parimutuel math | 38/38 tests | `f888c99` | `npm run spike:02` |
| 03 Anchor escrow on localnet | 10/10 + 1 Rust | `54f3ac9` | `npm run spike:03` |
| 04 Solana Actions / Blinks | 9/9 | `dad399a` | `npm run spike:04` |
| 05 Progression badges | 9/9 + 2 Rust | `e44b4de` | `npm run spike:05` |
| Phase 1 engine + data | 51/51 + 24/24 | `6d5a6f8` + follow-ups | `npm test` |
| Phase 2 program + oracle | 7 program + 4 flow (LiteSVM), 3 validator, 3 Rust | `a0635dc` | `npm test`, `npm run anchor:test`, `npm run test:rust` |
| Batch 1 rules (join window, one team, sponsor, free play, overlap) | 6 program + 4 flow (LiteSVM), devnet round | see git log | `npm test` |
| Batch 2 web (`apps/web`) | build + devnet join through the site API | see git log | `npm run web`, `apps/web/scripts/join-check.ts` |
| Batch 4 hosting + README | https://strata.greyy.cc, all routes 200 | see git log | `deploy/push.sh` |

---

## 0. Working rules (apply to every phase)

- **Secrets:** the CoinGecko key lives only in `.env` (`COINGECKO_API_KEY`, `COINGECKO_PLAN=pro`); `.env` is git-ignored.
  Never print, log or commit it. Before every commit, scan staged files for the key value, `.env`, keypair JSON
  arrays (`[n, n, ... 64 numbers]`), wallet folders, `target/`, ledgers. Program keypairs (`target/deploy/*-keypair.json`)
  and localnet wallets (`.localnet-wallet/`) are git-ignored: never commit them.
- **Commits:** short, factual, imperative (conventional prefixes in use: `feat(...)`, `chore:`). No AI or tool attribution
  anywhere. No personal names, emails, usernames, local paths or machine names in code, comments, docs or commits.
- **Copy:** no em dashes or en dashes in any user-facing text or docs. Button labels: at most 5 words, starting with a verb.
- **Work style:** commit only when the owner asks; run only the checks a task asks for; stop at each phase boundary and
  report (what changed, check results, what was not run).
- **Web apps:** server-render real content in the first HTML; ship `robots.txt` (allow all crawlers including AI bots),
  `sitemap.xml`, `llms.txt`, Open Graph and Twitter image cards. No bot-challenge or firewall modes unless asked.
- **Deploys and money:** devnet deployment waits for Phase 2 and the owner's go. No mainnet transactions.

## 1. Environment (verified on this machine, WSL Linux)

| Tool | Version | Notes |
| :--- | :--- | :--- |
| Node | 22.23 | Runs `.ts` directly (type stripping); `npm run typecheck` uses `tsc` |
| Rust | 1.99 host; programs pin **1.89.0** via `rust-toolchain.toml` | |
| Solana / Agave CLI | **4.1.2** active (4.4.2 also installed) | Anchor 1.2.2 pins 4.1.2 and switches to it on first run |
| Anchor CLI | **1.2.2** via `avm` (built from source) | `~/.avm/bin` on PATH via the shell profile |
| SBF platform-tools | v1.57 | ~1.7 GB in the Solana cache |
| TS client | `@anchor-lang/core` 1.2.2 (not `@coral-xyz/anchor`) | CommonJS: from ESM use `import anchor from "@anchor-lang/core"` |

Gotchas that cost real time:
1. **Node `fetch` and `npm` fail on this network** (TCP connects slower than Node's 250 ms happy-eyeballs default):
   call `net.setDefaultAutoSelectFamilyAttemptTimeout(2500)` at startup, or set
   `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=2500` for npm.
2. **GitHub's unauthenticated API limit (60/hour)** blocks `avm list`, avm's binary provenance check and platform-tools
   downloads. Wait for the hourly reset, or (owner approved, installer/build steps only) pass the `gh` token via env.
   Never write the token anywhere.
3. **Anchor 1.x uses `surfpool` as the default test validator.** Use `ANCHOR_TEST_VALIDATOR=legacy` (no Anchor.toml key).
4. **Anchor 1.x `CpiContext::new(program_id: Pubkey, ...)`**: pass `token_program.key()`, not an `AccountInfo`.
5. **Node type stripping breaks ts-mocha**: the Anchor.toml test script sets `NODE_OPTIONS=--no-experimental-strip-types`.
6. After `.rpc()`, call `confirmTransaction(sig, "confirmed")` before `getTransaction`.
7. `@solana/web3.js` keeps a websocket open: `node --test` needs `--test-force-exit`.
8. The localnet clock is wall time: window tests sleep for real. Use LiteSVM or bankrun for 24-hour windows.

---

## 2. Verified spike findings

### 2.1 CoinGecko (Spike 01)
- Analyst base `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`; onchain under `/onchain`.
  Limits come from `/key`: **500 requests/min, 500,000/month**. **No rate-limit headers on any tier**: throttle client-side,
  back off on 429. Market endpoints send `cache-control: max-age=30`.
- RWA categories: `tokenized-stock`, `tokenized-gold`, `tokenized-commodities`, `tokenized-exchange-traded-funds-etfs`
  (`/coins/markets?category=...`). The same stock has several issuer tokens (bStocks, Coinbase, Robinhood, xStocks) with
  different prices: **pick one issuer per stock**.
- Coin history: `/coins/{id}/market_chart?vs_currency=usd&days=N&interval=hourly` -> `prices[[ts_ms, price]]`, oldest
  first; **the last point is a live partial hour: drop it**.
- Pool OHLCV: `/onchain/networks/solana/pools/{addr}/ohlcv/hour?aggregate=1&limit=200&currency=usd&token=base` ->
  `data.attributes.ohlcv_list[[ts_s, o, h, l, c, vol]]`, **newest first, seconds**; **the newest bar is the unfinished
  current hour: drop it**. A bar's close is the price at open + 1h.
- **Onchain numbers are strings** (`reserve_in_usd`, `volume_usd.*`, prices). Parse with a decimal library.
- Pools: `trending_pools`, `pools?sort=h24_volume_usd_desc` with `include=base_token,quote_token,dex`. Token safety:
  `/onchain/networks/solana/tokens/{addr}/info` (`gt_score`, `holders.distribution_percentage.top_10`, `mint_authority`,
  `freeze_authority`, `is_honeypot`).
- **`/coins/top_gainers_losers` spans all chains** with no chain field. Only 4 of 30 gainers were Solana-ecosystem.
- **`/onchain/categories/{id}/pools` ignores `network=solana`**: filter on `relationships.network.data.id == "solana"`.
- Wash signal: turnover alone flags legitimate cbBTC/USDC arbitrage pools. Combine turnover with unique traders per trade,
  pool age, `gt_score` and top-10 holder share.
- **Tokenized stocks trade 24/7**: on a Sunday NVDA tokens drifted up to 6.7% and a 3x ETF moved 10.8% in one hour, while
  SPY and gold stayed under 0.8%.
- Production ingestion requests **at least 200 hourly bars** (168 lookback + 24 round + slack).

### 2.2 Scoring and parimutuel rules (Spike 02, all approved)
- **Score = kappa x (TWAP_return - lambda x MDD) + bonus.** (The spec's `kappa x TWAP - lambda x MDD` gave VAULT 34% and
  PACK 17% of zero-drift wins; this form gives all four squads about 25%.)
- Weights: inverse volatility of trailing 168-hour log returns, `sigma_min` 0.10%/h, integers on 1e9 summing exactly.
- `sigma_target` = median squad sigma clamped to [0.25%, 5%]/h; `kappa` clamped to [0.25, 4].
- `lambda` 0.5; TWAP = mean of the last 3 completed checkpoints vs the start; MDD includes the start level.
- VAULT bonus +0.25% when MDD < 1%. FADE is a short basket (negated returns).
- Guards: per-hour return clamp ±35%; off-hours RWA basis band ±2% around the last open-market price (US equities
  09:30-16:00 ET, CME gold Sun 18:00 to Fri 17:00 ET, via `America/New_York`; **no US holidays in v1**, add a list
  post-hackathon); an hour freezes to 0 if either end is stale (> 90 min) or the pool reserve fell > 35% below its
  round-start level.
- Scores go on-chain as i64 at 1e8 (worst case -6.0).
- Pool: boost `12500 - 2500 x elapsed / 6h` bps (floor); stakes in [start, 18h); one pivot in [6h, 18h), at most 50% of the
  stake on the source squad, 4% fee (floor) into the prize pool, moved shares keep their boost scaled by `(amount - fee) /
  amount`; protocol fee 2% once at settlement on stakes plus pivot fees.
- Outcome: **all factions with the exact top score win together** (pro rata by shares); all-negative rounds pick the least
  negative. **Full refund (pivot fees included, no protocol fee)** when there are no stakes, only one faction is staked,
  or the top-scoring faction has no backers.
- Reference implementation: `spikes/02-scoring-engine/src/` (decimal.js at 40 digits for scoring; bigint mirroring u64/u128
  for the pool).

### 2.3 Anchor program (Spikes 03 and 05)
Program `strata_arena`. Spike 03 localnet ID `FnbVfawMSVvP9zLx6LMk5ZzhmB17iKBNtBf1bak4hbtN`; Spike 05 (with progression)
`9SitDaYmWm4yREJYdrB1x8jaD1j8BkfMfXba2iXgd5wG`. **Phase 2 starts from the Spike 05 program.**

| Account | Seeds | Bytes |
| :--- | :--- | :--- |
| `ArenaConfig` | `["config"]` | 143 |
| `Round` | `["round", round_id u64 LE]` | 309 (345 since Phase 2) |
| Round vault (token account, authority = Round PDA) | `["vault", round_id u64 LE]` | 165 |
| `UserPosition` | `["position", round_id u64 LE, user]` | 155 |
| `UserProgression` | `["progression", user]` | 57 |

- Instructions: `initialize_config`, `create_round`, `place_stake`, `pivot_stake`,
  `settle_round(round_id, faction_scores[i64;4], winning_factions_mask u8, settlement_hash)`, `claim_payout`, `claim_refund`.
- **The program recomputes the winner mask** from the scores and on-chain shares and rejects a mismatching mask; refund
  outcomes need mask 0. The oracle cannot pay the wrong squad, but it can still post false scores (see risks).
- `token_interface` + `transfer_checked`: works with SPL Token or Token-2022 USDC. Fees capped at 10%.
- `lock_ts` from the spec is dropped: `pivot_end_ts` is the lock.
- Progression: `claim_payout` credits each winning faction where the claimer staked at least 1 USDC; tiers I/II/III at
  1/3/7 wins; `BadgeEarned` event on tier change. **Faction index = doctrine**: 0 VAULT / Vault Tactician, 1 TREND / Trend
  Rider, 2 PACK / Pack Scout, 3 FADE / Contrarian Edge. Rounds must always use that order.
- Not built: claim-window expiry and dust sweep, closing accounts for rent, admin rotation, pause. (Hedge-proof badges:
  built in Phase 2.)
- **Keypair rule:** the program ID comes from `target/deploy/strata_arena-keypair.json`. Wiping `target/` changes the ID.
  Before any devnet deploy, back that keypair up outside the repo (owner-controlled location) and never commit it.
  Record the upgrade authority.

### 2.4 Solana Actions / Blinks (Spike 04)
- Spec packages `@solana/actions` 1.6.6, `@solana/actions-spec` 2.4.2 (unchanged since late 2024). Use their constants.
- Routes: `GET /actions.json` (rules `/round/*` -> `/api/actions/round/*`), `OPTIONS *` (204 + CORS),
  `GET|POST /api/actions/round/{id}`, `POST .../next` (NextAction after verifying the signature is confirmed),
  `POST .../share` (external link to an X post intent), fallback page `/round/{id}`.
- Headers on every response, errors included: `ACTIONS_CORS_HEADERS` + `X-Action-Version: 2.4` + `X-Blockchain-Ids`
  (CAIP-2; devnet `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1`; omitted on localnet). Errors: `{ "message" }` with 400/404/500.
- **Approved UX:** title `Strata: 24h Squad Arena`; four quick buttons `Stake 10 USDC on Vault|Trend|Pack|Fade` plus one form
  `Back your squad` (select squad + amount); closed rounds show `disabled: true` and `Wait for next round`.
- POST builds an unsigned v0 `VersionedTransaction` (fee payer = user; compute unit limit sized from a simulation at 1.2x
  + 2,000; unit price 1,000 micro-lamports), **simulates first** and maps Anchor errors to plain messages, and pre-checks
  the wallet's USDC account, USDC balance and SOL (fees + 0.00144 SOL position rent).
- Deferred to Phase 3 (approved): pivot and claim endpoints, PNG card image, GET response caching.

---

## 3. Product and design specification

### 3.1 Core loop
1. A round opens every 24 hours with four risk-balanced squads of three assets each, drafted from CoinGecko data.
2. Players back a squad with USDC from a Blink (X, Telegram, dial.to) or the web app. Early entries (hours 0-6) get up to
   1.25x shares.
3. Hours 6-18: one pivot of up to 50% to another squad (4% fee). Hours 18-24: locked.
4. After hour 24 the oracle scores each squad (volatility-scaled TWAP return minus drawdown), settles on-chain, and
   winners claim their share of the pool. Winning also builds non-transferable doctrine badges (Tier I-III).

### 3.2 Squads (human-first copy, never show internal archetype names to users)
| Index | Squad | Callsign | Summary | Doctrine |
| :--- | :--- | :--- | :--- | :--- |
| 0 | **Wall Street Vault** | VAULT | 3 tokenized stocks, ETFs, or gold assets screened for liquidity and steady price action. | Vault Tactician |
| 1 | **Trend Leaders** | TREND | 3 mid-cap Solana narrative leaders with strong multi-day momentum. | Trend Rider |
| 2 | **Micro-Cap Pack** | PACK | 3 high-activity Solana long-tail DEX tokens with strict pool-depth and wash filters. | Pack Scout |
| 3 | **Fade the Crowd** | FADE | 3 overheated top gainers scored inversely: wins if hype cools off. | Contrarian Edge |

Phase labels: `Early Lock (1.25x-1.00x Boost)`, `Mid-Round Pivot (1.00x Shares)`, `Final Stretch (Locked)`,
`Round Complete (Claim Ready)`, plus `Round Refunded`. Copy source of truth: `spikes/04-blinks-actions/src/squads.ts`.

### 3.3 Visual direction: minimalist editorial
- **Top bar:** clean, fixed **64px**, white, a single hairline bottom border; wordmark left, a few text links, wallet
  button right.
- **Navigation:** **split-pane hover mega-menu**: left pane lists sections, right pane previews the hovered item (for
  example the four squads with their live pool and phase). Opens on hover and focus, closes on leave and Escape, fully
  keyboard reachable.
- **Geometry:** sharp **0px** radius everywhere (buttons, cards, inputs, menus). Separation by 1px rules and whitespace,
  not shadows.
- **Palette:** light only: `#ffffff` surface, `#f6f5f3` warm off-white for secondary panels and bands, near-black text,
  mid-grey secondary text and hairlines. Color used sparingly for data (gains, losses, the active squad), never decoration.
- **Typography:** editorial hierarchy (a serif or high-contrast display face for headlines, a clean sans for UI,
  tabular numerals for all figures).
- **Zero clutter:** one primary action per view; numbers and plain sentences instead of badges, gradients or icons for
  decoration; generous whitespace; no modal stacks.
- Before building or restyling pages, follow the project's frontend design guidance and check pages at
  mobile widths (Solana Mobile is a hackathon sponsor).

---

## 4. Next up: Phases 1 to 4 (ordered checklist)

Production layout (packages exist since Phase 1; programs and apps come in Phases 2 and 3):
```
packages/engine/      scoring, risk, guards, parimutuel mirror (from spike 02)
packages/data/        CoinGecko client, cache, screener (from spike 01 findings)
programs/strata_arena (from spike 05)
packages/oracle/      round creation + settlement worker and operator CLI (Phase 2)
apps/web/             SSR web app + Actions routes (from spike 04)
spikes/               frozen reference, never imported by production code
```

### Phase 1: Core math and data layer (built; see the Phase 1 record below)
Decisions folded in (owner-approved weigh-in points 1 to 4):
1. **Demo cadence.** One code path, any cadence: hourly rounds (24 x 1 h) and demo rounds (24 x 5 min = 2 h).
   `engineConfig(cadence)` scales the hourly sigma bounds, the VAULT bonus and its MDD threshold by sqrt(cadence / 1 h).
2. **No hourly worker.** Read the API at draft and once at settlement. Prices are rebuilt from OHLCV / market_chart history;
   pool reserves are compared draft vs settlement (`pools/multi`), a drop over 35% (or a missing reserve) freezes that
   pool for the whole round.
3. **Oracle transparency.** The draft snapshot (picks, weights, sigmas, kappas, basis references, draft reserves, full
   config) and the settlement payload (every checkpoint price, gap flags, settlement reserves, guard counts, scores)
   are canonical JSON with SHA-256 hashes. The settlement hash goes on-chain. `npm run round:verify <file>` recomputes
   everything offline with no API key.
4. **(Decided, built in Phase 1) FADE source.** Solana pools with the largest 24h gains from `onchain/pools/megafilter`, with server-side floors
   (reserve, volume, pool age, trade count). FADE picks first; other squads skip base tokens it took.

Phase 1 record:
- `packages/engine`: `series` (normalize pool OHLCV and coin market_chart to cadence-aligned checkpoints, gap grid),
  `guards` (market hours, basis band, per-checkpoint clamp, gap freeze, start/settle liquidity check), `risk` (ERC weights,
  kappa), `score`, `config` (+ `configFromRecord`), `canonical` (JSON + SHA-256), `round` (`buildSnapshot`, `scoreRound`,
  `verifySettlement`), `parimutuel` (unchanged from Spike 02). 51 tests including golden hashes and offline verification.
- `packages/data`: `client` (key in header only, redacted errors, 400/min throttle, retry on 429/5xx/network with
  Retry-After, 15 s timeout, 30 s cache, injectable fetch), `parse`, `screen`, `endpoints`, `arena` (`draftRound`,
  `settleFromApi`). 24 tests: client behavior, parsers on live fixtures, adversarial screens, and replay of two real
  recorded rounds (hourly and demo) that reproduce the live snapshot and settlement hashes exactly.
- Scripts: `npm run round:draft -- --cadence 300|3600 [--backdate sec] [--record dir]`, `npm run round:settle -- --snapshot f`,
  `npm run round:verify -- f [hash]`. Outputs go to `packages/data/.rounds/` (git-ignored).
- Screening rules (all logged with a reason): Solana pool id and token ids; quote token SOL, USDC or USDT; base not a
  major, stable or LST; reserve >= $150k; 24h volume >= $100k; >= 500 trades/24h; pool age >= lookback + round + 1 day
  (9 days hourly, 2 days demo); turnover <= 40x; unique traders / trades >= 0.02; token: not honeypot, mint and freeze
  authority renounced, GT score >= 50, top-10 holders <= 90%; deepest pool per base token; <= 6 gap-filled lookback
  checkpoints. Tokenized RWAs (Solana mints of RWA coins, xStocks names) are VAULT only.
- Squads: FADE = 24h gain >= 5%, biggest first. TREND = FDV $50M to $5B, best momentum over 72 checkpoints. PACK = FDV
  $2M to $50M, most unique traders in 24h. VAULT = top-volume tokenized stock, ETF and gold that have a Solana mint
  (`coins/list?include_platform=true`), >= $250k volume, private-company tokens excluded. Up to 3 per squad.
- Live facts verified in Phase 1: 5-minute and hourly pool OHLCV both return 200 bars (newest unfinished);
  `market_chart` and `/range` give exact 5-minute points for spans up to 1 day and hourly beyond; `interval=5m` is
  refused (Enterprise only); `pools/multi` omits the network relationship (the id prefix still proves Solana);
  `/networks/solana/pools` cannot sort by price change (400) but megafilter can; megafilter `checks=` returned nothing,
  so token checks run client-side; raw 24h gainers are dominated by pools under a day old with implausible reserves.
- A live draft costs about 46 to 47 calls (about 27 s) since the Phase 2 follow-ups; a settlement about 11 to 13 calls.

### Phase 2: Anchor program and oracle/settlement service (built; devnet deploy waits for the owner's go)
Phase 1 follow-ups (approved): demo rounds allow 17 of 168 gap-filled lookback checkpoints (hourly stays 6); tokens
bridged in from another chain (CoinGecko `asset_platform_id` not `solana`, e.g. STRK) are refused in TREND, PACK and
FADE; TREND and PACK read their own FDV band from megafilter (PACK sorted by 24h trade count), so all squads fill 3/3 in
both recorded live rounds; stable-like names (`usd`, `eur...`) are excluded.

Program `programs/strata_arena` (from Spike 05), program id `Hbn9jC3AJG1ttTeu4tfEfhoppcEeiLV8KiecNr7FKmjf`. Its keypair is
`target/deploy/strata_arena-keypair.json` (git-ignored). **Back it up outside the repo before any devnet deploy**: losing it
means the program can never be upgraded at that address.
- `create_round(round_id, start, boost_end, pivot_end, end, faction_count, cadence_sec, snapshot_hash)`: admin or oracle
  only; the window must be exactly 24 checkpoints on cadence boundaries (cadence >= 60 s); `snapshot_hash` (non-zero) is
  stored with `cadence_sec`. Round account is 345 bytes including the 8-byte discriminator (was 309).
- `settle_round` also requires a non-zero `settlement_hash`; the program still recomputes the winner mask.
- **Anti-hedging badge rule:** at `claim_payout` a badge win is credited only to the position's primary squad: the one
  holding a strict majority (> 50%) of the position's stake, at least 1 USDC, and among the winners. Payouts are
  unchanged. A winning claim without a badge emits `BadgeSkipped`. 1 USDC on every squad, an even split, a plurality
  (40/30/30), or a winning minority stake earn no badge.
- Round phases: boost decays over checkpoints 0 to 6, pivots until 18, end at 24 (6 h / 18 h / 24 h hourly; 30 / 90 /
  120 min demo). On-chain round id = `start_ts * 100000 + cadence_sec`.

Oracle `packages/oracle`: `RpcChain` (validator, devnet) and a test-only LiteSVM chain behind one `Chain` interface;
`ArenaClient` (every account explicit); `RoundStore` (published `snapshot.json`, `settled.json`, `chain.json` per round,
atomic writes, default `.rounds/<cluster>/`); `service` (`draftAndCreate`, `settle`, `verifyRound`, `tick`), all
idempotent: reruns reuse the stored snapshot and payload and skip confirmed transactions. Operator CLI
`npm run oracle -- <init|faucet|draft|settle|verify|status|run>` (refuses mainnet). Flow:
`oracle draft --cadence 300|3600` (draft + create with fingerprint) -> players stake -> `oracle settle --round <id>`
(score from history + settle on-chain) -> `oracle verify --round <id>` (9 checks: both fingerprints, recomputed
scores, on-chain scores and mask). `oracle run` loops `tick`.

Remaining for Phase 2 (owner's go needed): back up the program keypair; fund a devnet deployer (about 2.5 SOL for a
333 KB program); `anchor deploy --provider.cluster devnet`; `oracle init --create-test-usdc`; run one demo round end to end.

### Phase 3: Solana Actions / Blinks and editorial web frontend
1. Move the Actions server into `apps/web` routes; add pivot and claim actions, PNG cards per round, GET caching.
2. Web app (server-rendered): home (current round, four squads, phase timer, pool, payout multiples), round page with
   wallet connect, stake / pivot / claim, Blink share URLs, progression page per wallet, crawler files and OG cards.
3. Apply section 3.3 strictly; check mobile.
4. Verify in the Blinks Inspector and dial.to against devnet with a real wallet.
5. Stop and report.

### Phase 4: End-to-end devnet verification and demo prep
1. Run spec section 4.3 go/no-go: keys, authorities, fees, caching, fallbacks, CORS, hackathon compliance.
2. Full lifecycle on devnet with real wallets: create, stake, pivot, settle, claim, badge.
3. README for judges: what Strata is, how CoinGecko data and Solana parimutuel/Blinks fit, build and test commands, what was
   built in the window. Every claim backed by a test or a transaction id.
4. Record the 3-minute walkthrough (drafting and filters, Blink stake and pivot, settlement and claim, badges).

---

## 5. Open risks and decisions (from the Phase 0 engineering review)
1. **(Decided, built in Phase 1) Time to a settled round.** A 24-hour round plus setup must finish before submission. Add a **demo cadence**
   (same 24 checkpoints at 5-minute spacing, a 2-hour round) using minute OHLCV; the program already accepts any windows.
2. **(Decided, built in Phase 1) Oracle trust.** Scores are posted by one key. Mitigate with a public settlement payload, its hash on-chain, and a
   script anyone can run to recompute the scores.
3. **(Decided, built in Phase 1) Liquidity history is not available after the fact.** CoinGecko has no historical reserves, so the reserve-drop
   freeze needs live snapshots. Simplest v1: check reserves at round start and at settlement only, and rebuild prices
   from OHLCV at settlement. Then no hourly worker is needed.
4. **(Decided, built in Phase 1) FADE source.** The global gainers list is cross-chain. Prefer the Solana pools with the largest 24h gains that pass
   the liquidity floor.
5. **(Decided, built in Phase 2) Badge hedging.** Primary-squad strict-majority rule, see Phase 2.
6. **X unfurling** of Blinks depends on Dialect's registry and review; plan the demo around dial.to and the web page.
7. **Devnet SOL** for a ~300 KB program deploy is roughly 2+ SOL; faucets are rate-limited, so fund early.
8. **Real-money parimutuel staking is regulated wagering** in many places. Keep the hackathon build on devnet with test
   USDC; any mainnet launch needs legal review.
