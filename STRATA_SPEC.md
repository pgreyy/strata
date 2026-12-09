# STRATA (`STRATA_SPEC.md`): Build-Ready Technical & Game Specification

> **Status:** this is the original design. The shipped game differs: 2-hour rounds (24 checkpoints, 5 minutes apart),
> free-play points instead of USDC, entries open until the start, no boost, no pivot, no fees, one entry per wallet, no
> Blinks or cNFTs (badges are an on-chain win counter). See `README.md` for the rules as implemented.

> **Product Name:** **Strata** (evolved from the AlphaArena concept)  
> **Target Hackathon:** Long Tail Hackathon (CoinGecko API × Superteam × Solana Mobile): **Track 3: Consumer Apps**  
> **Target Audience:** the build team (executing against this spec in a phased spike-first build)

---

## 1. Core Game-Market Thesis & Human-First UX Layer

### 1.1 Core Game-Market Thesis
**Strata** is a 24-hour, multi-phase, risk-budgeted faction arena on Solana where players draft and back **Equal Risk Contribution (ERC) Asset Squads**, pitting tokenized Wall Street stocks, ETFs, and commodities against volatility-normalized Solana long-tail sector cohorts, using real-time CoinGecko market and onchain pool data. Instead of settling on noisy 24-hour spot percentage jumps that invite last-minute "painting the tape" on thin pools, Strata scores **Volatility-Scaled TWAP Alpha** penalized by **Intraday Max Drawdown (MDD)** across a structured 24-hour round lifecycle. Players enter, pivot mid-round, and claim USDC parimutuel payouts directly inside X and Telegram via **Solana Actions & Blinks**, while earning **non-transferable cNFT Tactical Doctrines** across seasonal leagues.

### 1.2 Human-First Naming, Callsigns & Blink Copy Layer
Regular users should never have to decode quant jargon or internal archetype names before placing a stake. Every faction exposes a **human-readable display name**, a **short tactical callsign**, a **plain-English squad summary**, and **action-verb Blink buttons** ($\le 5$ words starting with a verb, as required by the Solana Actions spec).

| Internal Archetype | Human Display Name | Short Callsign | Plain-English Squad Summary | Blink Button Labels (Examples) |
| :--- | :--- | :--- | :--- | :--- |
| **Citadel** | **Wall Street Vault** | `VAULT` | 3 tokenized stocks, ETFs, or gold assets screened for liquidity & steady price action. | `Back Wall Street Vault` · `Stake 10 USDC on Vault` |
| **Vanguard** | **Trend Leaders** | `TREND` | 3 mid-cap Solana narrative leaders with strong multi-day momentum. | `Back Trend Leaders` · `Stake 10 USDC on Trend` |
| **Swarm** | **Micro-Cap Pack** | `PACK` | 3 high-activity Solana long-tail DEX tokens with strict pool-depth & wash filters. | `Back Micro-Cap Pack` · `Stake 10 USDC on Pack` |
| **Contrarian** | **Fade the Crowd** | `FADE` | 3 overheated top gainers scored inversely, wins if hype cools off. | `Back Fade the Crowd` · `Stake 10 USDC on Fade` |

**Plain-English Round Phase Labels (Shown in UI & Blinks):**
* **Hours 0 to 6: `Early Lock (1.25x to 1.00x Boost)`:** "Early entries get a bigger share of the prize pool if your squad wins."
* **Hours 6 to 18: `Mid-Round Pivot (1.00x Shares)`:** "Squads are live. You can stake at 1x or shift up to 50% of a stake to another squad (4% switch fee)."
* **Hours 18 to 24: `Final Stretch (Locked)`:** "Stakes & pivots locked. Final hourly averages decide the winner."
* **Settled: `Round Complete (Claim Ready)`:** "Scores finalized onchain. Winners can claim USDC and track streaks."

---

## 2. Complete System & Data Architecture

### 2.1 High-Level System Topology

```text
+-----------------------------------------------------------------------+
|                       X / Telegram Blink Clients                      |
|         (GET Action Metadata -> POST Unsigned Tx -> NextAction)       |
+-----------------------------------+-----------------------------------+
                                    | HTTPS + CORS (*)
                                    v
+-----------------------------------------------------------------------+
|              Strata Backend & Action/Oracle Service (Node/TS)         |
|  - /api/actions/round/[roundId]     (GET metadata, POST stake/pivot)  |
|  - /api/actions/claim/[roundId]     (GET/POST claim USDC + cNFT)      |
|  - /actions.json                    (Solana Actions discovery rules)  |
|  - Ingestion & Screening Worker     (CoinGecko Analyst API + Cache)   |
|  - Round Oracle & Settlement Signer (Hourly TWAP/MDD -> Anchor)       |
+-----------------+-----------------------------------+-----------------+
                  |                                   |
    CoinGecko Analyst API                   Solana RPC (Devnet / Mainnet)
    (Verify exact schemas in                (Anchor `strata_core` Program,
     Spike 01 before coding)                   USDC SPL Vaults, Bubblegum)
```

### 2.2 Data Ingestion & Anti-Trap Filtering Pipeline (CoinGecko API)
Strata uses CoinGecko across three data surfaces:
1. **Tokenized RWAs** (tokenized stocks, ETFs, commodities, and issuers).
2. **Coin & Market Data** (22,000+ coins, categories, gainers/losers, historical market charts).
3. **Onchain DEX Data** (51M+ tokens and 54M+ pools across chains, including Solana pool reserves, trades, and OHLCV).

> **Spike-Verification Notice:** Exact endpoint paths, query parameters, rate limits, and JSON field names MUST be verified against your live CoinGecko Analyst API key in **Spike 01** before writing production ingestion code.

#### Candidate Selection & Filtering Rules (Per Round Creation at `T - 30m`)
1. **RWA Pool (`Wall Street Vault`):**
   * Select tokenized stocks, ETFs, and commodities with active price/ticker data and historical series.
   * Require minimum 24h volume $\ge \$250,000$ and valid positive non-zero price.
   * Flag whether traditional equity/commodity markets are closed or in off-hours windows so the scorer can apply off-hours spread/basis guardrails.
2. **Solana Long-Tail & Sector Pools (`Trend Leaders` & `Micro-Cap Pack`):**
   * Query Solana DEX pools/tokens across active narrative categories or trending Solana pools.
   * **Liquidity Floor:** Aggregate pool liquidity depth $\ge \$150,000$ (configurable round parameter).
   * **History Requirement:** Sufficient hourly OHLCV bars over the lookback window (default: 7 days = 168 hourly candles) to compute prior volatility $\sigma_{i, t-1}$.
   * **Anti-Wash / Anti-Rug Gate:** Reject tokens/pools with extreme volume-to-liquidity turnover spikes paired with suspiciously low trade counts or missing price continuity.
3. **Overextended Cohort (`Fade the Crowd`):**
   * Select high-momentum / top-gainer tokens passing minimum liquidity floors, scored inversely so overextended moves that mean-revert score positively.

### 2.3 Risk Weighting, Scoring & Parimutuel Math

All off-chain math should use deterministic fixed-point integers or `Decimal` libraries (`decimal.js` / `bignumber.js` in TS; `u128`/`i128` in Rust) and serialize scaled integers (e.g., $10^6$ or $10^8$) when passing values to Anchor or the oracle signer.

#### A. Inverse-Volatility Squad Weights (Equal Risk Contribution)
For each 3-asset squad $S = \{1, 2, 3\}$ prior to round start:
1. Compute trailing hourly log-return standard deviation $\sigma_{i, t-1}$ from the prior 168 hourly bars (floored at a small $\sigma_{\min}$ to avoid division-by-zero or runaway weights on near-flat assets).
2. Assign inverse-volatility weights:
   $$w_i = \frac{1 / \sigma_{i, t-1}}{\sum_{k=1}^{3} 1 / \sigma_{k, t-1}}, \qquad \sum_{i=1}^{3} w_i = 1$$
3. Compute squad hourly return at each hour $h \in \{1..24\}$:
   $$r_{S, h} = \sum_{i=1}^{3} w_i \cdot r_{i, h}$$
   where $r_{i, h}$ is the clamped hourly return of asset $i$ during hour $h$.

#### B. Cross-Squad Volatility Normalization & Path-Dependent Score
To keep low-volatility RWA squads and higher-volatility Solana squads competitive:
1. Compute each squad's historical volatility $\sigma_{S, t-1}$ from its historical weighted returns and define a shared target volatility $\sigma_{\text{target}}$ (e.g., median $\sigma_{S, t-1}$ across the round's squads, clamped to $[\sigma_{\text{low}}, \sigma_{\text{high}}]$).
2. Compute the volatility scale factor $\kappa_S = \text{clamp}\left(\frac{\sigma_{\text{target}}}{\sigma_{S, t-1}}, \; \kappa_{\min}, \; \kappa_{\max}\right)$.
3. Track cumulative squad path index $I_{S, 0} = 1.0$, $I_{S, h} = I_{S, h-1} \cdot (1 + r_{S, h})$ for $h = 1..24$, and compute:
   * **TWAP End Return ($R^{\text{TWAP}}_S$):** Compare the initial reference level against the average of the final 3 hourly closes ($h = 22, 23, 24$), dampening single-candle "painting the tape" at hour 24.
   * **Intraday Max Drawdown ($\text{MDD}_S$):** Maximum peak-to-trough percentage drop across the 24 hourly checkpoints:
     $$\text{MDD}_S = \max_{1 \le a \le b \le 24} \left( \frac{\text{Peak}_{S, a} - \text{Trough}_{S, b}}{\text{Peak}_{S, a}} \right)$$
   * **Final Squad Score:**
     $$\text{Score}_S = \kappa_S \cdot R^{\text{TWAP}}_S - \lambda_{\text{dd}} \cdot \text{MDD}_S + \text{Bonus}_S$$
     where $\lambda_{\text{dd}}$ is the drawdown penalty weight and $\text{Bonus}_S$ is a small deterministic bonus (e.g., low-drawdown stability bonus for `VAULT` when $\text{MDD}_S$ is below threshold).

#### C. Anti-Manipulation, Stale-Feed & Basis Safeguards
* **Per-Candle Return Clamp:** Clamp single-hour asset return $r_{i, h} \in [-r_{\max}, +r_{\max}]$ (e.g., $\pm 35\%$) so an illiquid wick or bad print cannot single-handedly blow up a round.
* **Pool Liquidity Drop Freeze:** If a squad constituent's DEX pool liquidity drops sharply mid-round (e.g., $>35\%$ drop) or its feed goes stale beyond `max_staleness_secs`, freeze that constituent's incremental delta for affected intervals and flag the anomaly in the settlement payload.
* **Off-Hours RWA Basis Guardrail:** When traditional markets are closed and a tokenized RWA's DEX price diverges sharply from its last reference/NAV price beyond a configured basis band, clamp the effective move to the bounded band so weekend thin-liquidity prints do not distort settlement.

#### D. Parimutuel Pool, Early Boost & Tactical Pivot Math
* **Round Timeline (24h total, configurable in tests):**
  * `Phase 1 (0h to 6h)`: Early conviction window. Share weight multiplier decays linearly from `12500` ($1.25\times$) at $t=0$ to `10000` ($1.00\times$) at $t=6\text{h}$ (basis points, `BPS_SCALE = 10_000`).
  * `Phase 2 (6h to 18h)`: Active skirmish & pivot window. New stakes get `10000` ($1.00\times$) share weight. A user may perform **at most 1 Tactical Pivot** per round, moving up to `50%` (`5000` bps) of their current stake on Squad $A$ to Squad $B$ ($B \ne A$). A `4%` (`400` bps) pivot fee is deducted from the pivoted amount and retained in the round's distributable/fee accounting (specify exact routing in Anchor and test thoroughly).
  * `Phase 3 (18h to 24h)`: Locked window. No new stakes or pivots; settlement oracle runs after `24h`.
* **Payout & Edge Cases:**
  * **Protocol Fee:** Deduct `fee_bps` (e.g., `200` bps = `2%`) from the total distributable pool at settlement (or on claim) and send to `treasury_ata`.
  * **Winning Squad Shares:** Each user's effective shares on Squad $S$ are $\text{shares} = \sum \frac{\text{amount}_k \times \text{weight\_bps}_k}{10\_000}$. Winning squad users split the net prize pool pro-rata by their winning squad share balance.
  * **Edge Case 1: Zero or Single-Squad Stakes:** If total round pool is `0`, or if only 1 squad received stakes (no opposing pool), allow `refund` of original staked USDC with `0` penalty.
  * **Edge Case 2: Tie / All-Negative Scores:** Define deterministic tie-breaking (e.g., highest $\text{Score}_S$ wins; if exact tie, highest `total_pool_usd` or split evenly among tied squads). If all squads have negative scores, the highest (least-negative) score wins, never leave funds permanently stuck.
  * **Edge Case 3: Rounding Dust:** Use floor division in integer math (`checked_mul` / `checked_div`) and let any sub-lamport rounding dust remain safely in the vault (or sweepable only after claim window expiry).

### 2.4 Solana Anchor Program Design (`programs/strata_core`)

#### Accounts & PDAs
1. **`ArenaConfig` (PDA: `["config"]`)**
   * `admin: Pubkey`
   * `oracle_authority: Pubkey`
   * `usdc_mint: Pubkey`
   * `treasury_ata: Pubkey`
   * `protocol_fee_bps: u16` (e.g., `200`)
   * `pivot_fee_bps: u16` (e.g., `400`)
   * `max_pivot_bps: u16` (e.g., `5000`)
   * `bump: u8`
2. **`Round` (PDA: `["round", round_id.to_le_bytes()]`)**
   * `round_id: u64`
   * `creator: Pubkey`
   * `usdc_vault: Pubkey` (PDA `["vault", round_id.to_le_bytes()]`, token account for `usdc_mint`)
   * `start_ts: i64`
   * `early_boost_end_ts: i64` (`start_ts + 6h`)
   * `pivot_end_ts: i64` (`start_ts + 18h`)
   * `lock_ts: i64` (`start_ts + 18h`, or `start_ts + 24h` for final settlement, keep timestamps explicit and unambiguous)
   * `end_ts: i64` (`start_ts + 24h`)
   * `faction_count: u8` (`3` or `4`)
   * `faction_pools: [u64; 4]` (raw USDC staked per faction)
   * `faction_shares: [u128; 4]` (boost-weighted shares per faction)
   * `faction_scores: [i64; 4]` (final scaled scores set at settlement)
   * `winning_faction: Option<u8>`
   * `status: RoundStatus` (`Open`, `Locked`, `Settled`, `CancelledRefundable`)
   * `settlement_hash: [u8; 32]`
   * `bump: u8`
   * `vault_bump: u8`
3. **`UserPosition` (PDA: `["position", round_id.to_le_bytes(), user.key()]`)**
   * `user: Pubkey`
   * `round_id: u64`
   * `faction_stakes: [u64; 4]`
   * `faction_shares: [u128; 4]`
   * `pivots_used: u8`
   * `claimed: bool`
   * `bump: u8`

#### Instructions
* `initialize_config(oracle_authority, treasury_ata, protocol_fee_bps, pivot_fee_bps, max_pivot_bps)`
* `create_round(round_id, start_ts, early_boost_end_ts, pivot_end_ts, end_ts, faction_count)`
* `place_stake(round_id, faction_idx, amount)`: transfers `amount` USDC from `user_ata` to `usdc_vault`; computes early-window share multiplier (`10000..12500` bps) on-chain from `Clock::get()?.unix_timestamp`; updates `Round` and `UserPosition`.
* `pivot_stake(round_id, from_faction, to_faction, amount)`: valid only during `[early_boost_end_ts, pivot_end_ts)` with `pivots_used < 1` and `amount <= faction_stakes[from_faction] * max_pivot_bps / 10000`; applies `pivot_fee_bps` and moves remaining stake & shares to `to_faction`.
* `settle_round(round_id, faction_scores, winning_faction, settlement_hash)`: restricted to `oracle_authority` after `end_ts`; finalizes scores and winner.
* `claim_payout(round_id)`: transfers pro-rata winning USDC share (minus `protocol_fee_bps`) from `usdc_vault` to `user_ata` once; marks `claimed = true`.
* `claim_refund(round_id)`: available if `status == RoundStatus::CancelledRefundable` or single-faction/zero-opposing-pool refund condition applies.

#### Events & Error Codes
* **Events:** `RoundCreated`, `StakePlaced`, `StakePivoted`, `RoundSettled`, `PayoutClaimed`, `RoundRefunded`.
* **Error Codes:** `InvalidRoundWindow`, `InvalidFactionIndex`, `ZeroAmount`, `PivotLimitExceeded`, `PivotExceedsMaxPercent`, `SameFactionPivot`, `RoundNotEnded`, `AlreadySettled`, `NotSettled`, `AlreadyClaimed`, `ZeroWinningShares`, `UnauthorizedOracle`, `MathOverflow`.

### 2.5 Solana Actions, Blinks & Social Rendering Architecture
To ensure Blinks render reliably across X, Telegram bots/mini-views, and Solana Blink clients:
1. **`GET /actions.json` at Domain Root:**
   * Returns valid `ActionRuleObject` rules mapping Blink/site URLs to `/api/actions/...` routes.
   * Must return `Access-Control-Allow-Origin: *` and handle `OPTIONS` preflight requests cleanly.
2. **Action Endpoints (`/api/actions/round/[roundId]`, `/api/actions/pivot/[roundId]`, `/api/actions/claim/[roundId]`):**
   * `OPTIONS`: Returns `204` or `200` with `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET, POST, OPTIONS`, and `Access-Control-Allow-Headers: Content-Type, Authorization, Accept-Encoding`.
   * `GET`: Returns `ActionGetResponse` with:
     * `icon`: Absolute HTTPS URL to a PNG/SVG/WebP card image (generated dynamically or cached per round/hour).
     * `title`: `"Strata: 24h Squad Arena"`
     * `description`: Clear human-readable summary of the 3 to 4 squads, active phase, and payout odds.
     * `label`: Primary CTA ($\le 5$ words, starting with a verb, e.g., `"Stake 10 USDC"`), plus `links.actions` buttons for each squad (`Vault`, `Trend`, `Pack`, `Fade`) and optional USDC amount parameter input.
   * `POST`: Accepts `{ "account": "<base58_pubkey>" }` (plus query/body params like `faction` and `amount`). Validates account & round state, builds an **unsigned** `VersionedTransaction` (with fresh blockhash and compute budget instructions), serializes to base64, and returns `ActionPostResponse` (`{ transaction, message, links: { next: ... } }`).
   * **`NextAction` Chaining:** After signing and confirmation, return a `NextAction` pointing to a post-stake status/share action (`type: "post"` or inline `Action`) so the user sees confirmation and a one-click share/pivot option without leaving the Blink flow.
3. **X & Telegram Behavior:**
   * X unfurls Blink URLs (`https://<domain>/?action=<url-encoded-action-url>` or registered domain URLs per `actions.json`) into interactive cards when supported by the client, and falls back to the underlying web page on any click outside a button/input.
   * Telegram may unfurl links as standard link previews rather than executing wallet signing inline; therefore, every Blink URL must resolve to a real, fast web page showing the live round state and a direct wallet connect/stake UI.

### 2.6 Progression Layer (Non-Transferable cNFT Tactical Doctrines)
* Use **Metaplex Bubblegum (cNFTs)** with a non-transferable policy (or soulbound/restricted transfer enforcement per collection/asset rules, verify exact Bubblegum v2 / Token-2022 non-transferable behavior in **Spike 05**).
* **Progression Tracks (Earned via Verifiable Round Wins):**
  * `Vault Tactician` (wins backing `Wall Street Vault`)
  * `Trend Rider` (wins backing `Trend Leaders`)
  * `Pack Scout` (wins backing `Micro-Cap Pack`)
  * `Contrarian Edge` (wins backing `Fade the Crowd`)
* **Tiers:** Tier I (1 win), Tier II (3 wins), Tier III (7 wins). Progression is earned by winning rounds and recorded cleanly; keep any UI/API perks strictly transparent and bounded so parimutuel math stays auditable.

---

## 3. Mandatory Pre-Build Technical Spikes (Run Before Full Implementation)

Do **not** build the full app until these 5 isolated spikes pass. Keep each spike self-contained under `spikes/` and delete or archive throwaway scripts once verified.

### Spike 01: `spikes/01-coingecko-data/`: CoinGecko API & Data Sanity Check
* **Goal:** Confirm live CoinGecko Analyst API connectivity, exact response shapes, and data availability for tokenized RWAs, Solana DEX pools, and hourly OHLCV before writing ingestion code.
* **What to Test:**
  * Authenticate with your CoinGecko Analyst API key and test RWA endpoints, Solana onchain pool/token endpoints, and hourly OHLCV endpoints.
  * Inspect real payloads for missing fields, nulls, rate-limit headers, and weekend/off-hours behavior on tokenized stocks/commodities.
* **Pass/Fail Exit Criteria:**
  * **Pass:** Script fetches real data for at least 3 tokenized RWAs and $\ge 10$ Solana tokens/pools with hourly OHLCV without schema surprises, and logs exact field paths into a fixture file.
  * **Fail:** Auth errors, missing historical bars on candidate assets, or undocumented field shapes, adjust query/filter rules before Phase 1.
* **Estimated Scope:** ~1 to 2 hours.

### Spike 02: `spikes/02-scoring-engine/`: Volatility, TWAP, Drawdown & Parimutuel Math
* **Goal:** Validate the mathematical fairness, numerical stability, and edge-case behavior of ERC weighting, volatility scaling, TWAP/MDD scoring, and parimutuel share/pivot math using real fixture data from Spike 01.
* **What to Test:**
  * Run inverse-volatility weights, $\sigma_{\text{target}}$ scaling, 24-hour TWAP end return, MDD penalty, and off-hours/return clamps against fixture series and synthetic spike/crash scenarios.
  * Test early-conviction share multipliers (`1.25x` decaying to `1.0x`), single mid-round pivot (`<=50%`, `4%` fee), and edge cases (0 stakers, 1 faction only, ties, all-negative scores).
* **Pass/Fail Exit Criteria:**
  * **Pass:** All invariants hold (`sum(weights) == 1`, zero `NaN`/`Infinity`, bounded returns under extreme spikes, exact conservation of vault USDC minus fees, clean handling of zero/tie edge cases).
  * **Fail:** Extreme weights on near-zero-vol assets or unclear payout math on edge cases, tune clamps/formulas and lock the exact math spec.
* **Estimated Scope:** ~2 hours.

### Spike 03: `spikes/03-anchor-parimutuel/`: Anchor Escrow, Pivot & Settlement on Localnet/Devnet
* **Goal:** Prove that the core Anchor state machine (`create_round`, `place_stake`, `pivot_stake`, `settle_round`, `claim_payout`, `claim_refund`) compiles cleanly, enforces time windows and authority checks, and settles USDC accurately.
* **What to Test:**
  * Initialize USDC mint and test accounts on `solana-test-validator` (or devnet).
  * Execute happy-path stake -> pivot -> settle -> claim, plus negative tests (pivot after window closes, second pivot attempt, unauthorized `settle_round`, double claim).
* **Pass/Fail Exit Criteria:**
  * **Pass:** `anchor test` passes 100% of happy and rejection cases with exact token balance deltas and emitted events.
  * **Fail:** Account sizing, signer/PDA constraint, or arithmetic errors, fix in isolation before wiring frontend/Blinks.
* **Estimated Scope:** ~3 to 4 hours.

### Spike 04: `spikes/04-blinks-actions/`: Solana Actions, `actions.json`, CORS & Blink Inspector
* **Goal:** Verify that `GET`, `POST`, and `OPTIONS` handlers, `actions.json`, CORS headers, unsigned transaction serialization, and `NextAction` chaining pass Solana Blink validation tools and sign in a wallet.
* **What to Test:**
  * Serve local/tunnelled Action endpoints and `/.well-known/actions.json` or `/actions.json` (verify exact path expected by your Blink client/inspector).
  * Test with Solana Blinks Inspector / Dialect Blink tooling and a real Solana wallet adapter (`Phantom` / `Solflare` on devnet) to confirm transaction deserialization and signing.
* **Pass/Fail Exit Criteria:**
  * **Pass:** Zero CORS errors, valid `ActionGetResponse` and `ActionPostResponse` payloads, and a wallet signs and confirms the built `place_stake` transaction cleanly.
  * **Fail:** Malformed base64 tx, wrong blockhash/feePayer handling, or CORS blocks, resolve before building full UI.
* **Estimated Scope:** ~2 hours.

### Spike 05: `spikes/05-cnft-progression/`: Non-Transferable cNFT Minting & Progression Check
* **Goal:** Verify how non-transferable cNFTs (or progression badges) are minted and queried on Solana devnet with minimal dependency overhead.
* **What to Test:**
  * Mint a test progression cNFT on devnet and verify ownership lookup + transfer restriction behavior.
* **Pass/Fail Exit Criteria:**
  * **Pass:** Repeatable devnet mint script succeeds and returns asset ID/owner cleanly; if Bubblegum setup adds excessive friction for the sprint, fall back to a clean onchain/signed progression attestation or lightweight badge account without blocking Phase 3/4.
  * **Fail:** Tree authority/RPC issues, isolate or switch to fallback badge mechanic so core round + Blink gameplay is never delayed.
* **Estimated Scope:** ~1 to 2 hours.

---

## 4. Testing & Pre-Deployment Verification Checklist

### 4.1 Unit Tests
* [ ] **ERC Weighting:** Weights for any 3 valid assets sum to `1.0` (within rounding tolerance) and are strictly positive.
* [ ] **Volatility Scaling:** Higher-volatility squads scale down relative to $\sigma_{\text{target}}$; zero/low-volatility assets hit $\sigma_{\min}$ safely without divide-by-zero.
* [ ] **TWAP & MDD Scoring:** Final 3-hour TWAP average resists a single-hour spike; MDD accurately captures worst peak-to-trough drop across the 24h series.
* [ ] **Guards & Clamps:** Extreme hourly spikes clamp to `[-r_max, +r_max]`; stale timestamps and wide weekend RWA basis clamp cleanly.
* [ ] **Parimutuel & Pivot Math:** Early boost decays monotonically across `[0h, 6h]`; pivot enforces `<=50%` cap, `1` pivot per user per round, and `4%` pivot fee; payouts sum $\le$ distributable pool with zero negative balances.
* [ ] **Edge Cases:** Zero stakers, single-squad stakes, exact score ties, and all-negative round scores all resolve deterministically.

### 4.2 Integration / Localnet / Devnet Tests
* [ ] **Full Round Lifecycle:** Round created -> user stakes in Phase 1 -> user pivots in Phase 2 -> time advances past round end -> oracle posts scores & settles -> winner claims USDC payout -> progression badge/cNFT updates.
* [ ] **Failure & Guardrail Tests:** Staking after lock fails; second pivot fails; non-oracle calling `settle_round` fails; double-claiming payout fails; refund path works when opposing side has 0 stakes.
* [ ] **Blink End-to-End:** `GET` returns valid card metadata & action buttons; `POST` returns signable transaction; wallet signs and confirms onchain; `NextAction` updates state cleanly.

### 4.3 Pre-Deployment Go / No-Go Checklist
* [ ] **Security & Keys:** Zero API keys, private keys, or oracle signing secrets hardcoded in frontend or committed to Git; `.env.example` documented.
* [ ] **Onchain Authority & Fees:** `oracle_authority` and `treasury_ata` verified for target cluster (`devnet` vs `mainnet`); `protocol_fee_bps` and `pivot_fee_bps` within sane bounds.
* [ ] **Caching & Rate Limits:** CoinGecko responses cached with sensible TTLs and backoff/retry logic so bursty Blink `GET` requests never exhaust API rate limits.
* [ ] **Fallback Behavior:** If a CoinGecko endpoint times out or returns thin/incomplete data for a candidate token, the screener skips/falls back gracefully instead of crashing round creation or settlement.
* [ ] **CORS & Blink Inspector:** `Access-Control-Allow-Origin: *` and `OPTIONS` handling verified on `/actions.json` and all `/api/actions/**` routes; tested in Blink Inspector.
* [ ] **Hackathon Compliance:** Built cleanly within the Dec 1 to 15 window (or new work explicitly documented in `README.md`), clean public repo, and working demo link ready.

---

## 5. Execution Instructions

Follow this exact phased sequence. **Do not skip ahead or mix spike throwaway code into `src/` / `programs/` production modules.**

### Phase 0: Spikes (`spikes/01` through `spikes/05`)
1. Create isolated directories under `spikes/01-coingecko-data/` through `spikes/05-cnft-progression/`.
2. Run **Spike 01** first and save sanitized sample responses under `spikes/01-coingecko-data/fixtures/`. Only after Spike 01 passes should you lock the exact CoinGecko fetcher types.
3. Run **Spikes 02, 03, 04, and 05** in order. Record any API quirks, program IDs, or fallback decisions in a brief `SPIKE_NOTES.md` (or summarize in your working notes) before starting Phase 1.

### Phase 1: Core Math & Data Layer
1. Implement the pure, deterministic scoring, ERC weighting, guardrail/clamp, and parimutuel payout modules using exact verified types from Spikes 01 to 02.
2. Write comprehensive unit tests covering all normal paths and edge cases from Section 4.1 and run them to 100% pass before touching UI or deployment scripts.
3. Build the CoinGecko ingestion & squad-builder service with caching, retries, and liquidity/wash/off-hours filters.

### Phase 2: Anchor Program & Oracle/Settlement Service
1. Implement `programs/strata_core` using the verified account layout, PDAs, instructions, events, and error codes from Spike 03.
2. Write Anchor integration tests for the full lifecycle and all unauthorized/invalid-state rejections; run the test suite and verify build artifacts.
3. Implement the round scheduler & settlement worker that snapshots initial squad compositions, records hourly checkpoints, computes scores via the Phase 1 engine, and calls `settle_round`.

### Phase 3: Solana Actions / Blinks API & Web Frontend
1. Implement `/actions.json`, `OPTIONS` CORS middleware, and `/api/actions/...` (`GET`, `POST`, `NextAction`) using the human-first labels from Section 1.2 and transaction builder verified in Spike 04.
2. Build the web app with clear round overview, squad cards (`Wall Street Vault`, `Trend Leaders`, `Micro-Cap Pack`, `Fade the Crowd`), live phase timer, pivot/claim controls, and Blink share URLs.
3. Wire progression/cNFT status display using the flow verified in Spike 05.

### Phase 4: End-to-End Verification & Demo Prep
1. Run full integration tests against localnet/devnet and verify every item on the Section 4.3 Pre-Deployment Go / No-Go Checklist.
2. Prepare a concise `README.md` explaining **Strata**, how CoinGecko data + Solana parimutuel/Blinks work together, exact build/test commands, and what was built during the hackathon window.
3. Record a crisp, unhurried 3-minute walkthrough showing: (a) squad drafting & volatility/liquidity filtering, (b) staking & mid-round pivoting via a Blink, (c) settlement & payout claiming, and (d) progression badges.