# Strata Handoff Blueprint

Read this first. It is the single entry point for any new session or engineer. Full evidence (payload shapes, test
lists, measured numbers) lives in `SPIKE_NOTES.md`; the original product spec is `STRATA_SPEC.md`. Where this file and
the spec disagree, **this file wins**: every difference below was approved by the owner.

Status: **Phase 0 complete. All 5 spikes green and committed.** Next: Phase 1 (core math and data layer).

| Spike | Result | Commit | Run |
| :--- | :--- | :--- | :--- |
| 01 CoinGecko data | PASS (Analyst key) | `ba66e62` | `npm run spike:01` |
| 02 Scoring and parimutuel math | 38/38 tests | `f888c99` | `npm run spike:02` |
| 03 Anchor escrow on localnet | 10/10 + 1 Rust | `54f3ac9` | `npm run spike:03` |
| 04 Solana Actions / Blinks | 9/9 | `dad399a` | `npm run spike:04` |
| 05 Progression badges | 9/9 + 2 Rust | `e44b4de` | `npm run spike:05` |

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
| `Round` | `["round", round_id u64 LE]` | 309 |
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
- Not built: claim-window expiry and dust sweep, closing accounts for rent, admin rotation, pause, hedge-proof badges.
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

Production layout (proposed; confirm at the start of Phase 1):
```
packages/engine/      scoring, risk, guards, parimutuel mirror (from spike 02)
packages/data/        CoinGecko client, cache, screener (from spike 01 findings)
programs/strata_arena (from spike 05)
apps/oracle/          round creation + settlement worker
apps/web/             SSR web app + Actions routes (from spike 04)
spikes/               frozen reference, never imported by production code
```

### Phase 1: Core math and data layer
1. Create `packages/engine` from `spikes/02-scoring-engine/src` (no spike imports). Keep decimal.js settings, the
   approved score form, constants table and every Spike 02 test; add tests for any new code.
2. Add a `settlement payload` type: per-asset hourly prices, guard flags, weights, sigmas, kappas, scores, plus a
   canonical serialization and its SHA-256 (this becomes `settlement_hash`).
3. Create `packages/data`: typed CoinGecko client (Analyst base, key from env, client-side throttle, 429 backoff, timeouts,
   response cache with TTL around 60 s), parsers for both history formats, 200-bar requests.
4. Screener per squad with explicit, logged rules: VAULT (one issuer per stock, $250k volume floor, market-kind tag);
   TREND and PACK (Solana pools, $150k reserve floor, 168+ clean bars, wash gate on turnover + unique traders + age +
   `gt_score` + top-10 holders); FADE (see risks: prefer Solana pools with the largest 24h gains over the global gainers list).
   Skip thin or failing candidates instead of crashing.
5. Snapshot tests on saved fixtures; one live smoke run against the Analyst key (logs, no secrets).
6. Stop and report.

### Phase 2: Anchor program and oracle/settlement service
1. Move the Spike 05 program to `programs/strata_arena` with a new program keypair; back the keypair up outside the repo
   before any deploy.
2. Decide and implement the hedge rule for badges; optional: claim-window expiry and sweep.
3. Port the Spike 03 + 05 tests; add LiteSVM (or bankrun) tests with clock warping for real 24-hour windows.
4. `apps/oracle`: create the next round (screen squads, store the squad snapshot, `create_round`), then at round end
   rebuild the 25 checkpoints from history, score, publish the settlement payload, `settle_round` with the hash.
   Idempotent and safe to rerun.
5. Devnet (owner's go): deploy, initialize config with a self-minted test USDC mint, run one short round end to end.
6. Stop and report.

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
1. **Time to a settled round.** A 24-hour round plus setup must finish before submission. Add a **demo cadence**
   (same 24 checkpoints at 5-minute spacing, a 2-hour round) using minute OHLCV; the program already accepts any windows.
2. **Oracle trust.** Scores are posted by one key. Mitigate with a public settlement payload, its hash on-chain, and a
   script anyone can run to recompute the scores.
3. **Liquidity history is not available after the fact.** CoinGecko has no historical reserves, so the reserve-drop
   freeze needs live snapshots. Simplest v1: check reserves at round start and at settlement only, and rebuild prices
   from OHLCV at settlement. Then no hourly worker is needed.
4. **FADE source.** The global gainers list is cross-chain. Prefer the Solana pools with the largest 24h gains that pass
   the liquidity floor.
5. **Badge hedging.** One USDC on every squad guarantees a badge win. Decide a rule in Phase 2.
6. **X unfurling** of Blinks depends on Dialect's registry and review; plan the demo around dial.to and the web page.
7. **Devnet SOL** for a ~300 KB program deploy is roughly 2+ SOL; faucets are rate-limited, so fund early.
8. **Real-money parimutuel staking is regulated wagering** in many places. Keep the hackathon build on devnet with test
   USDC; any mainnet launch needs legal review.
