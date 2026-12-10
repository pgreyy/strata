# Strata

Four teams. Two hours. Winners take the points.

Strata runs back-to-back two-hour rounds on Solana. Each round drafts four teams of up to three assets from CoinGecko
data, weights every team so its risk is balanced, and lets players pick one team before the race starts. After two
hours the team with the best risk-adjusted score wins and its players split the points. Free play uses points with no
cash value, and the site pays the network fees, so a new wallet with no SOL can play.

Live: https://strata.greyy.cc (Solana devnet, free play). Watching needs no wallet: the teams, the race, past results,
the race replay and the result check all work without one. A wallet (set to devnet) is needed only to join.

| Team | What it holds |
| :--- | :--- |
| Wall Street Vault | Tokenized stocks, ETFs and gold with a Solana mint |
| Trend Leaders | Mid-cap Solana tokens with multi-hour momentum |
| Micro-Cap Pack | Busy small-cap Solana tokens that pass depth and wash-trading checks |
| Fade the Crowd | Today's biggest Solana gainers, scored in reverse: wins if the hype cools |

## Screenshots

<!-- Screenshot slots: put the images at these paths, then replace each slot line with the img tag shown. -->

| Slot | Shows | File to add |
| :--- | :--- | :--- |
| **[SCREENSHOT SLOT 1]** | Pick a team (open round, phone) | `docs/screenshots/1-pick-a-team.png` |
| **[SCREENSHOT SLOT 2]** | Live Arena: racing now (provisional figures) | `docs/screenshots/2-racing-now.png` |
| **[SCREENSHOT SLOT 3]** | Race Replay: chart, inspector, final breakdown and "Check this result" showing MATCH | `docs/screenshots/3-replay-check.png` |

<!-- <img src="docs/screenshots/1-pick-a-team.png" width="260"> <img src="docs/screenshots/2-racing-now.png" width="260"> <img src="docs/screenshots/3-replay-check.png" width="260"> -->

## How a round works

1. **Draft.** The round runner reads CoinGecko, screens Solana pools and tokenized assets, and picks up to 3 assets per
   team (rules below). It fixes the weights and risk scales from each asset's last 168 five-minute prices (14 hours).
2. **Create.** The runner creates the round on-chain with a SHA-256 fingerprint of the full draft (assets, weights, risk
   scales, config), published as `snapshot.json`. Entries open at once. The draft never changes after this point.
3. **Enter.** Until the start time, any wallet may join one team, once. The program enforces both rules.
4. **Race.** 24 checkpoints, 5 minutes apart: the race lasts 2 hours. The page shows provisional standings from live
   CoinGecko prices.
5. **Settle.** After the end, the runner rebuilds every checkpoint price from CoinGecko history, scores each team, and
   settles on-chain with a fingerprint of every price and score, published as `settled.json`. The program works out the
   winning teams from those scores and the entries, and refuses any other answer.
6. **Collect.** Winners split all the points entered, pro rata (no fees). If fewer than two teams were entered, or nobody
   backed the top-scoring team, everyone is refunded.

Rounds overlap. When a round starts racing, the runner drafts and creates the next one, which starts when the current
race ends. So a round's draft is fixed about 2 hours before its entries close (15 minutes for the first round after a
restart), and `snapshot.json` holds it, including `lookbackEndTs`, the time the draft's price history ends.

**House entries.** The house puts 1 point on every team of each open round, so a lone player always has rivals; the page
labels these entries "house". The house never changes any score or which team scores highest. Because every team has
an entry, the "nobody backed the top team" refund does not happen while house entries run: the top team always wins,
and the house takes its pro rata share of the split.

### Draft rules

All pools: a Solana pool quoted in SOL, USDC or USDT; base token not a major or a stable; reserve at least $150,000;
24h volume at least $100,000; at least 500 trades in 24h; pool at least 2 days old; 24h volume at most 40 times the
reserve and at least 2 unique traders per 100 trades (wash-trading checks). Token: not a honeypot, mint and freeze
authority renounced, GeckoTerminal score at least 50, top 10 holders at most 90%, home chain Solana (bridged tokens are
refused). Tokenized stocks and gold never enter a crypto team; one asset per base token per round; at most 17 of the 168
history prices may be missing (`packages/data/src/screen.ts`, `packages/data/src/arena.ts`).

| Team | Picked by |
| :--- | :--- |
| Fade the Crowd (picked first) | The biggest 24h gainers with at least +5% in 24h |
| Trend Leaders | FDV $50M to $5B; of the 14 top-volume pools, the strongest 72-checkpoint (6-hour) price momentum |
| Micro-Cap Pack | FDV $2M to $50M; the most unique wallets trading in 24h |
| Wall Street Vault | The top-volume tokenized stock, ETF and gold (one each) with a Solana mint and at least $250,000 24h volume; private-company tokens excluded |

**Fade the Crowd** is a bet against hype. Its tokens are the ones that rose most in the last 24 hours, and its returns
are counted in reverse, like a short position: if those tokens fall back during the race, the team gains. Its drawdown
is measured on that reversed path, so a further spike in the hype hurts it.

## How scoring works

For each team the engine builds a path from the team's weighted 5-minute returns (Fade the Crowd's reversed), then:

- **Return** = the average of the path over the last 3 checkpoints, against the start. A spike at the final
  checkpoint counts one third.
- **Max drawdown** = the biggest fall from a high during the race, the start included.
- **Score** = risk scale x (return minus 0.5 x max drawdown), plus a small Wall Street Vault bonus (0.072%, scaled for
  5-minute checkpoints) when its max drawdown stays under 0.289%. Highest score wins.

Inside a team, each asset's weight is proportional to 1 / its volatility, so every asset carries the same risk.
Across teams, the **risk scale** is the median team volatility (kept within fixed bounds) divided by the team's own volatility (limited to 0.25
to 4). A calm Wall Street Vault that moves 0.2% and a Micro-Cap Pack that moves 3% are brought to the same volatility
target, so the score measures return per unit of risk, not which team happens to hold the wildest assets. A zero-drift
simulation confirms each team wins 20% to 30% of rounds (`packages/engine/test/score.test.ts`, "fairness").

**Worked example** (round 179684550000300 on devnet, from its `settled.json`). Wall Street Vault: return +1.2431%, max
drawdown 0.6006%, risk scale 4 (at the upper limit), no bonus. Score = 4 x (1.2431% minus 0.5 x 0.6006%) = 4 x 0.9428%
= 3.771%. Trend Leaders scored 1.787%, Micro-Cap Pack -3.103% and Fade the Crowd -6.380%, so Wall Street Vault won.
The page shows these as 3.771, 1.787, -3.103 and -6.380.

**Missing prices, delistings and ties** (from the code):

1. A checkpoint with no price takes the last earlier price and is flagged; both intervals touching it count as 0 return.
   A coin price only counts if it lies within 60 seconds of the checkpoint (`toGrid`, `guardedReturns`, `fromMarketChart`).
2. A pool whose reserve is missing at settlement or fell more than 35% since the draft counts as 0 return for the whole
   race; single 5-minute moves are capped at 35%, and stock and gold prices are held within 2% while their market is
   closed (`liquidityCheck`, `applyBasisGuard`).
3. Scores are compared as whole numbers (units of 0.00000001); every top-scoring team with entries wins and they share
   the split pro rata; if no top-scoring team has entries, everyone is refunded (`pickOutcome`, `compute_outcome`).

If an asset's price history cannot be read at all at settlement, the runner stops and retries; there is no automatic
fallback (see Limits).

## Race replay and result check

The site has four pages: Live Arena (`/`: the round open for entries with a join button per team, and the round
racing now with live provisional figures), Race Replay (`/replay`, any settled round), Settled Proofs (`/proofs`: every settled
round with its winner, final score, settlement transaction and a Check button) and Rules & Scoring (`/rules`; the old
`/method` address redirects there). A light and a dark theme follow the system setting and can be switched in the
navbar.

The replay opens on the last checkpoint of the most recent settled round with a winner (any settled round can be
replayed from Settled Proofs). Its race chart draws one line per team over the 24 checkpoints, "score if the race
ended here", computed from the prices in `settled.json` with the same scoring code that settled the round. Nothing is
interpolated: scores start at checkpoint 3, where the 3-checkpoint average first exists. Play runs from checkpoint 1
in about 30 seconds at 1x (2x and 4x available), stops at the last checkpoint and pauses when off screen; under
reduced motion there is no playback, only the slider. Teams differ by colour, dash pattern, end marker, icon and name.
Beside the chart, the checkpoint inspector shows the engine's return, max drawdown so far, risk scale and score for
the selected team at the selected checkpoint. At the last checkpoint, the final breakdown shows each team's settled
return, max drawdown, risk scale, bonus and score, and the settlement check shows the last replay score next to the
settled score for every team; the server refuses to offer a replay whose last frame differs from the settled scores.

"Check this result" (in the settlement check, and Check on Settled Proofs) loads the engine's own modules into the
browser, rescores every team from `settled.json` and the draft in `snapshot.json`, and compares the recomputed
fingerprint with the one stored on-chain, linking to the settlement transaction.

## The oracle and the program

The oracle is the round runner's key. It supplies what the program cannot see: the draft and its fingerprint at
creation, and at settlement the four scores and the settlement fingerprint. The program checks everything it can: only
the admin or oracle may create a round and only the oracle may settle it; the start is in the future with 24 checkpoints on 5-minute boundaries;
settlement comes after the end and only once; the winner mask must equal the program's own computation from the posted
scores and the on-chain entries; payouts are computed on-chain, pro rata, once per entry. The program does not see
prices, so it cannot tell whether the posted scores are right. That is what the published files are for: both
fingerprints are on-chain, and anyone can rebuild the scores from `snapshot.json` and `settled.json` and compare.

**Badges** are cosmetic. Collecting a win with at least 1 point on the winning team adds one win for that team to the
wallet's on-chain progress account; tiers come at 1, 3 and 7 wins. They do not change points or odds, the page does not
show them yet, and wallet identity is not verified: one person can hold many wallets.

## How CoinGecko API is used

All market data comes from the CoinGecko API (Analyst plan). Calls per round: about 45 to draft and 11 to 13 to settle.

| Purpose | Endpoint |
| :--- | :--- |
| Candidate pools for each team (by 24h gain, volume, trade count, FDV band, reserve, pool age) | `GET /onchain/pools/megafilter` |
| Token safety: honeypot flag, mint and freeze authority, GT score, top-10 holder share | `GET /onchain/networks/solana/tokens/{address}/info` |
| History and settlement prices for DEX assets (5-minute bars) | `GET /onchain/networks/solana/pools/{address}/ohlcv/minute?aggregate=5` with `before_timestamp` at settlement |
| Pool reserves at draft and at settlement (a drop over 35% freezes that asset) | `GET /onchain/networks/solana/pools/multi/{addresses}` |
| Tokenized stocks, ETFs and gold | `GET /coins/markets?category=tokenized-stock` (and the ETF and gold categories) |
| Which tokenized assets have a Solana mint | `GET /coins/list?include_platform=true` |
| History and settlement prices for tokenized assets | `GET /coins/{id}/market_chart/range` |
| Home chain check (tokens bridged in from another chain are excluded) | `GET /coins/{id}` (`asset_platform_id`) |
| Provisional standings on the page (cached one minute) | `pools/multi` and `GET /simple/price` |

Every price used for scoring is published in the round's `settled.json`, so a third party can check the result without
an API key. Recorded live responses replay to the exact same fingerprints in tests
(`packages/data/test/arena.test.ts`).

## How Solana is used

Program `strata_arena` (Anchor), devnet id `Hbn9jC3AJG1ttTeu4tfEfhoppcEeiLV8KiecNr7FKmjf`.

| Instruction | Rules enforced on-chain | Test |
| :--- | :--- | :--- |
| `create_round` | admin or oracle only; start in the future; exactly 24 checkpoints on cadence boundaries; non-zero draft fingerprint | `packages/oracle/test/program.test.ts` |
| `claim_play_points` | 500 play points once per wallet, ever: a per-wallet claim record `["claim", kind, wallet]` is created with the mint, so a second claim fails; the mint authority must sign | `packages/oracle/test/points.test.ts` |
| `join_round` | entries close at the start time; one entry per wallet per round, on one team; any amount from 1 unit up to the wallet's balance; a separate `payer` signer covers rent so a sponsor can pay | `program.test.ts`: "late join rejected, second team rejected", "sponsor pays"; `points.test.ts`: stake limits |
| `settle_round` | oracle only; after the end; non-zero settlement fingerprint; winner mask must equal the program's own computation | same file |
| `add_to_position` | adds whole points to the wallet's existing entry, same team, until entries close; raises the stake and the team pool, not the player count | `program.test.ts`: "add to position: …" |
| `claim_payout` / `claim_refund` | pro rata share of all the points entered; once; badge win credited to the entry's team | same file |

Accounts (PDAs): config `["config"]`, round `["round", round_id]`, round vault `["vault", round_id]`, entry
`["position", round_id, wallet]`, badge progress `["progression", wallet]`, play-points claim `["claim", [0], wallet]`
(kind 0 is play points; the kind byte leaves room for another kind of points later).

Free play: the site's own 6-decimal points mint. A wallet claims 500 play points once (create its token account and
`claim_play_points`), then stakes any whole amount from 1 point up to its balance on one team per round (`join_round`).
The server builds each transaction, the player's wallet signs it, and the server adds its signature as fee payer (and
mint authority for the claim) only if its instructions are exactly the ones built for that wallet (same programs,
accounts and data, in order), the request has not expired (2 minutes), the only signers are the sponsor and the player,
and the player's signature verifies. A phone wallet may refresh the blockhash or add one compute-unit limit and one
compute-unit price (priority fee capped at 100,000 lamports, counted in the daily cap); nothing else is accepted. Rounds that opened before the
upgrade (before 2026-12-10 05:45 UTC) kept their fixed entry and settle as before. A daily SOL cap limits sponsor spending
(`packages/oracle/test/program.test.ts`, "free play").

Devnet evidence (Solana Explorer, devnet):

| Step | Transaction |
| :--- | :--- |
| Program deploy | `xJ31U6z9jWX5VZshpSCBhaCiQZKWrmCA1MzBtbydsGWzHEL9GAXUCz7BwxBBQi9w4fBrhtUSG11aZtdoGPfvpi1` |
| Config and points mint | `4wqkc9WrqP7PRxSwGs84WXd761hExj53NRzQgp53ieVaKYsAtxa1VVntSrcrk8xf5VnDx77ucDvBjkZiE7Vz9kCr` |
| Round 179673750000300 created with its draft fingerprint | `3YQusWsj12oD2v3XNPqhaopXv79XF27P9FPhsiqZS7QhPWukAVidbJWpgcv7yfgFVeYVBKMqY75Wmk5W83AHicPX` |
| Sponsored join, player holds 0 SOL | `4Mn4W9PutS7FVZD1oudvuN1waG6NCmc8NpXqHdrwfPVywrNEArCjJayZ74yzZSUCtBnU2fLCM4Efu8i7S5ueXBCV` |
| Join through the website API | `49vShfkbwHtyEzYccFA2uV7N73AQpxDQA3TDDQyxxsYnJJC31e6Hq6xMCXydks5qQnqM3uHtqABCpeMo46rwWp1k` |
| Next round opened while the first raced | `3gfrG99fR6o4K3Ph28dvZioXVejfHcF2kVDpmLeCLtwVFwmgWjKzMAMJuQbYFAxz1VxjGG5y2aMvL7roMJUVAYe1` |
| Round 179673750000300 settled (settlement fingerprint `16805bd3…8fc929`; `oracle verify` passes all 9 checks, offline verify prints MATCH). Micro-Cap Pack scored highest with no players, so the round refunded | `8apMJECEt2U3aHecbJFySVqbjwfCSz1KFNMq6vLBdfJAg7khbaMM85Fe9cDcag72BY3HTzAetqgrZcr5fD8q99k` |
| Refund collected through the sponsor, player holds 0 SOL | `3ifydmddjmY8L4vWpwiiSDV2Du62GjBbanUB6iB7yZ1tyqvZUJCSH2G1ECsiCG58ZzzMcwKxYk4Eznb1UscXuVQ7` |
| Next round created with house entries on all four teams | `38ybfSsKHhzw8sCb5FUnxEvgZyggi694rFSanoiVP4E6PaqqmeB44whnTDfvn1iWESkKk7qiv1nzwikfBThwKx82` |
| Round 179684550000300 settled with a winner, Wall Street Vault (settlement fingerprint `b646b050…befd5a`; "Check this result" on the site prints MATCH) | `42zTuW7yufbWKPZA98otPyHENwdp5KMeGUw3cf15MvwZTk8ZNNyUdHP1jEy6dizmBjoMGYt5Hm9Br6UpBzQzH5bJ` |

Measured SOL costs on devnet: program deploy 0.776 SOL, one round 0.0018 SOL (oracle), one new player 0.0012 SOL
(sponsor).

## Claims and evidence

| Claim | Evidence |
| :--- | :--- |
| A wallet can claim free play points only once | `points.test.ts`: "claim: 500 free points once per wallet; a second claim fails" |
| A stake must be at least 1 unit and at most the wallet's balance | `points.test.ts`: "stake: below 1 point or above the balance fails; any amount in between works" |
| Entries close at the start; one entry per wallet per round, on one team | `program.test.ts`: "2-hour round: late join rejected, second team rejected, …" |
| A wallet can add points to its stake on the same team until entries close; this raises its stake and the team pool, not the player count; above the balance or after close it fails | `program.test.ts`: "add to position: same team, raises stake and pool but not the player count; fails above balance and after close" |
| A wallet with no SOL can join and collect; the sponsor pays | `program.test.ts`: "sponsor pays"; devnet tx `4Mn4W9…` and `3ifydm…` above |
| The server countersigns only transactions it built, under a daily cap | `program.test.ts`: "free play: one server-built transaction …" |
| The program refuses a wrong winner, a wrong signer, an early or repeated settlement | `program.test.ts`: "2-hour round: … oracle checks …" (`InvalidWinningMask`, `UnauthorizedOracle`, `RoundNotEnded`, `AlreadySettled`) |
| Anyone can rebuild a settlement from the published files; any edit is caught | `round.test.ts`: "offline verification"; `flow.test.ts`; round 179684550000300 rechecked in the browser: MATCH |
| Real CoinGecko responses reproduce the live fingerprints exactly | `arena.test.ts`: "draft reproduces the live snapshot hash exactly", "settlement reproduces the live hash" |
| No team is favored by construction | `score.test.ts`: "fairness: each squad wins 20-30% of zero-drift rounds" |
| Missing prices are carried forward and frozen, never invented; drained pools are frozen | `arena.test.ts`: "two missing settlement bars …", "liquidity rug at settlement"; `guards.test.ts`: "gap freeze" |
| Exact ties share the split | `score.test.ts`: "outcomes: ties share …"; `program.test.ts`: "ties share the pot …" |
| The replay's last frame equals the settled scores | `apps/web/scripts/replay-check.ts` on round 179684550000300: MATCH (3771318, 1786710, -3103069, -6379931) |

## Architecture

```mermaid
flowchart LR
  CG["CoinGecko API"] --> DATA["packages/data: client, screens, draftRound, settleFromApi"]
  DATA --> ENG["packages/engine: weights, guards, scoring, fingerprints"]
  RUN["packages/oracle: round runner (tick: draft, create, house entries, settle)"] --> DATA
  RUN --> FILES[("round files: snapshot.json, settled.json")]
  RUN -->|create_round, settle_round| PROG["strata_arena program (Solana devnet)"]
  WEB["apps/web: arena, replay, proofs and rules pages, free-play API"] --> FILES
  WEB --> ENG
  WEB -->|reads rounds and entries; sponsor countersigns joins and collects| PROG
  WALLET["Player wallet"] -->|signs join or collect| WEB
  BROWSER["Browser: Check this result"] -->|loads engine modules and round files| WEB
```

## Limits

- The program cannot see prices: it trusts the oracle's posted scores. A wrong score can be detected by anyone from the
  published files, but nothing on-chain stops it or reverses it.
- No timeout: if a round is never settled (for example an asset's price history disappears, or CoinGecko is down for
  good), its points stay locked. There is no automatic refund instruction.
- One price source (CoinGecko). Thin pools can be pushed; the 35% move cap, the reserve-drop freeze and the
  last-3-checkpoint average limit this but do not remove it. US market holidays are not modelled in the stock guard.
- The risk scale is limited to 0.25 to 4, so very calm or very wild teams are not fully equalized (Wall Street Vault sat
  at the limit of 4 in round 179684550000300).
- House entries remove the "nobody backed the top team" refund and take a share of each split.
- One entry per wallet does not stop one person using many wallets. Badges are cosmetic.
- Provisional standings on the page are approximate: they skip drawdown and use live prices, not the settled history.
- "Check this result" compares with the on-chain fingerprint as read by the site's server. For a fully independent
  check, compare with the settlement transaction on Explorer or run `npm run oracle -- verify --round <id>`.
- Devnet only. Points have no cash value and cannot be withdrawn. The sponsor's daily SOL cap (0.5 SOL) can pause free
  claims and stakes for the day.
- Deposit (devnet SOL) and withdraw are planned, not built: the buttons on the site are disabled and say Coming soon.
- The sponsor key is also the points mint authority, so it can still mint points directly, outside the one-time claim.
- The site shows real pool sizes, not a payout estimate.

## Verify a round yourself

```bash
curl -O https://strata.greyy.cc/rounds/<round id>/snapshot.json
curl -O https://strata.greyy.cc/rounds/<round id>/settled.json
npm run round:verify -- settled.json <settlement hash shown on the page>   # prints MATCH, no API key needed
npm run oracle -- verify --round <round id>                                # also compares with the program
```

## Setup

Requirements: Node 22.18 or newer. For the program: Rust 1.89, Solana CLI (Agave) 4.1, Anchor 1.2.

```bash
npm ci
cp .env.example .env          # add your CoinGecko API key
npm test                      # engine, data, program (LiteSVM) and oracle tests
npm run test:rust             # Rust unit tests
anchor build && npm run idl:sync
```

Run your own arena on devnet:

```bash
mkdir -p .keys
solana-keygen new -o .keys/upgrade-authority.json   # admin and upgrade authority: keep it off the server
solana-keygen new -o .keys/oracle.json              # creates and settles rounds
solana-keygen new -o .keys/sponsor.json             # points mint authority, pays players' rent and fees
solana program deploy target/deploy/strata_arena.so --program-id target/deploy/strata_arena-keypair.json \
  --upgrade-authority .keys/upgrade-authority.json --keypair .keys/upgrade-authority.json -u devnet
npm run oracle -- init                              # points mint and config
npm run oracle -- run --cadence 300 --entry-min 15  # round runner: keeps one round open, settles ended ones
npm run web                                         # http://localhost:8787
```

A new program id needs a new `target/deploy/strata_arena-keypair.json` and a rebuild. Strata runs on devnet only: the
tools check the cluster by its genesis hash and refuse mainnet by default.

Hosting: `deploy/` holds the server setup used for https://strata.greyy.cc (a dedicated user, user-level systemd
services for the website, the round runner and a Cloudflare tunnel, all restarting automatically).

## Repository

| Path | Contents |
| :--- | :--- |
| `programs/strata_arena` | Anchor program |
| `packages/engine` | Scoring, risk weights, guards, canonical JSON and fingerprints (`parimutuel.ts` is the earlier boost and pivot model, kept for its tests and not used by the program) |
| `packages/data` | CoinGecko client, screening, drafting and settlement from history |
| `packages/oracle` | Program client, round runner, free play, operator CLI |
| `apps/web` | Server-rendered arena, replay, proofs and rules pages (UI units in `apps/web/src/ui`, copy in `copy.ts`), in-browser result check and free-play API |
| `DESIGN.md` | The visual design system (tokens in `apps/web/public/tokens.css`, components in `components.css` and `site.css`) |
| `spikes/` | Early experiments, kept for reference |
| `STRATA_SPEC.md`, `SPIKE_NOTES.md` | The original design and spike notes; where they differ from this README, the code and this README are current |

Points have no cash value. Strata on devnet is a game demo, not a financial product.
