# Strata

Four teams. Two hours. Winners take the points.

Strata runs back-to-back two-hour rounds on Solana. Each round drafts four teams of three assets from CoinGecko data,
weights every team so its risk is balanced, and lets players pick one team before the round starts. After two hours the
team with the best risk-adjusted return wins and its players split the points. Free play uses points with no cash
value, and the site pays the network fees, so a new wallet with no SOL can play.

Live: https://strata.greyy.cc (Solana devnet, free play; switch your wallet to devnet first)

| Team | What it holds |
| :--- | :--- |
| Wall Street Vault | Tokenized stocks, ETFs and gold with a Solana mint |
| Trend Leaders | Mid-cap Solana tokens with multi-day momentum |
| Micro-Cap Pack | Busy small-cap Solana tokens that pass depth and wash-trading checks |
| Fade the Crowd | Today's hottest Solana gainers, scored in reverse: wins if the hype cools |

## Screenshots

| Pick a team | Racing now | Last result and how to verify it |
| :---: | :---: | :---: |
| _screenshot 1_ | _screenshot 2_ | _screenshot 3_ |

## How a round works

1. **Draft.** The round runner reads CoinGecko, screens Solana pools and tokenized assets, and picks 3 assets per team.
   Inside a team, weights give each asset an equal share of risk; across teams, a scale factor brings every team to the
   same volatility target, so no team is favored by construction (`packages/engine/test/score.test.ts`, "fairness").
2. **Create.** The runner creates the round on-chain with a SHA-256 fingerprint of the full draft (assets, weights,
   risk scales, config). Entries open immediately.
3. **Enter.** Until the start time, any wallet may join one team, once. The program enforces both rules.
4. **Race.** 24 checkpoints, 5 minutes apart. The page shows provisional standings from live CoinGecko prices.
5. **Settle.** After the end, the runner rebuilds every checkpoint price from CoinGecko history, scores each team as
   risk scale x (average return of the last 3 checkpoints minus half the maximum drawdown), and settles on-chain with a
   fingerprint of every price and score. The program recomputes the winning teams from the scores and the entries and
   refuses any other answer.
6. **Collect.** Winners split the points pro rata (no fees). If fewer than two teams were entered, or nobody backed
   the top team, everyone is refunded.

Rounds overlap: while one races, the next is open for entries. The house puts 1 point on every team of each open
round, so a lone player always has rivals; the page labels these entries "house".

## How CoinGecko API is used

All market data comes from the CoinGecko API (Analyst plan). Calls per round: about 45 to draft and 11 to 13 to settle.

| Purpose | Endpoint |
| :--- | :--- |
| Candidate pools for each team (by 24h gain, volume, trade count, FDV band, reserve, pool age) | `GET /onchain/pools/megafilter` |
| Token safety: honeypot flag, mint and freeze authority, GT score, top-10 holder share | `GET /onchain/networks/solana/tokens/{address}/info` |
| Lookback and settlement prices for DEX assets (5-minute bars) | `GET /onchain/networks/solana/pools/{address}/ohlcv/minute?aggregate=5` with `before_timestamp` at settlement |
| Pool reserves at draft and at settlement (a drop over 35% freezes that asset) | `GET /onchain/networks/solana/pools/multi/{addresses}` |
| Tokenized stocks, ETFs and gold | `GET /coins/markets?category=tokenized-stock` (and the ETF and gold categories) |
| Which tokenized assets have a Solana mint | `GET /coins/list?include_platform=true` |
| Lookback and settlement prices for tokenized assets | `GET /coins/{id}/market_chart/range` |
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
| `join_round` | entries close at the start time; one entry per wallet per round, on one team; a separate `payer` signer covers rent so a sponsor can pay | same file: "late join rejected, second team rejected", "sponsor pays" |
| `settle_round` | oracle only; after the end; non-zero settlement fingerprint; winner mask must equal the program's own computation | same file |
| `claim_payout` / `claim_refund` | pro rata share of all the points entered; once; badge win credited to the entry's team | same file |

Accounts (PDAs): config `["config"]`, round `["round", round_id]`, round vault `["vault", round_id]`, entry
`["position", round_id, wallet]`, badge progress `["progression", wallet]`.

Free play: the site's own 6-decimal points mint. The server builds one transaction (create the player's token account,
mint 100 points, join), the player's wallet signs it, and the server adds its signature as fee payer and mint authority
only if the message is byte-identical to one it built. A daily SOL cap limits sponsor spending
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

Measured SOL costs on devnet: program deploy 0.776 SOL, one round 0.0018 SOL (oracle), one new player 0.0012 SOL
(sponsor).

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
| `packages/engine` | Scoring, risk weights, guards, canonical JSON and fingerprints |
| `packages/data` | CoinGecko client, screening, drafting and settlement from history |
| `packages/oracle` | Program client, round runner, free play, operator CLI |
| `apps/web` | Server-rendered page and free-play API |
| `spikes/` | Early experiments, kept for reference |

Points have no cash value. Strata on devnet is a game demo, not a financial product.
