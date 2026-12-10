// All user-facing copy in one place. Change TERM to switch "team" to another word everywhere.
// No em dashes, no emoji. Numbers are never written here: they come from the chain, the round files or the engine.

export const TERM = { one: "team", many: "teams", One: "Team", Many: "Teams" };

export const TEAMS = [
  { key: "vault", short: "Vault", icon: "fa-building-columns", tagline: "Tokenized stocks, ETFs and gold on Solana." },
  { key: "trend", short: "Trend", icon: "fa-arrow-trend-up", tagline: "Mid-cap Solana, 6-hour momentum." },
  { key: "micro", short: "Micro", icon: "fa-coins", tagline: "Small caps that pass depth and wash-trading checks." },
  { key: "fade", short: "Fade", icon: "fa-arrow-trend-down", tagline: "Hottest Solana gainers, scored in reverse." },
] as const;

export const LINKS = {
  repo: "https://github.com/pgreyy/strata",
  x: "https://x.com/pgreyy",
  coingecko: "https://www.coingecko.com/en/api",
};

export const BRAND = { name: "Strata", tag: "Risk-balanced market races" };

/** Header: the help icon links to the Rules page, which is not a tab. */
export const HEADER = { help: "Rules and scoring" };

export const NAV = [
  { href: "/", key: "arena", icon: "fa-bolt", label: "Live Arena", short: "Arena" },
  { href: "/replay", key: "replay", icon: "fa-chart-line", label: "Race Replay", short: "Replay" },
  { href: "/proofs", key: "proofs", icon: "fa-shield-halved", label: "Settled Proofs", short: "Proofs" },
  { href: "/rules", key: "rules", icon: "fa-book-open", label: "Rules & Scoring", short: "Rules" },
] as const;

export const PAGES = {
  arena: {
    title: "Strata: four teams, two hours, winners take the points",
    description: `Pick one of four risk-balanced ${TERM.many} of Solana tokens and tokenized stocks. After two hours the best risk-adjusted score wins and its players split the points. Free points on Solana devnet, priced by CoinGecko, verifiable by anyone.`,
  },
  replay: {
    title: "Race replay: Strata",
    description: `Replay any settled Strata race checkpoint by checkpoint, see why each ${TERM.one} scored what it did, and check the result against the chain in your browser.`,
  },
  proofs: {
    title: "Settled proofs: Strata",
    description: "Every settled Strata round with its winner, final score, settlement transaction on Solana devnet and a one-click check of the published result.",
  },
  rules: {
    title: "Rules and scoring: Strata",
    description: `How Strata drafts four risk-balanced ${TERM.many} from CoinGecko data, scores two-hour races, settles them on Solana devnet, and how anyone can verify a result.`,
  },
  notFound: { title: "Page not found: Strata", description: "This page does not exist. The arena, the replay, the proofs and the rules are one click away." },
};

/** Round strip under the header: one small card per round with its status and one time. */
export const STRIP = {
  label: "Rounds",
  closesIn: "closes in",
  ends: (t: string) => `ends ${t}`,
  ended: (t: string) => `ended ${t}`,
  none: "No round right now",
};

/** Race Replay search box. */
export const SEARCH = {
  label: "Find a settled race",
  placeholder: "Search: #19 or dec 10",
  recent: "Most recent races",
  none: "No settled race matches. Try a round number like #19 or a date like dec 10.",
  count: (n: number) => `${n} ${n === 1 ? "race" : "races"} found`,
  won: (t: string) => `${t} won`,
};

export const STATE_WORD = { open: "Entries open", racing: "Racing", settling: "Settling", settled: "Settled", refunded: "Refunded" } as const;

export const COPY = {
  freeOnly: "Free points only",
  devnet: "Solana Devnet",
  connect: "Connect wallet",
  watchNoWallet: "Connect a wallet to play, no wallet needed to watch",
  noCash: "Points have no cash value",
  walletNetwork: "Your wallet must be on Solana Devnet",
  networkHow: "How",
  networkSteps: [
    "Phantom: Settings, Developer Settings, Testnet Mode, choose Solana Devnet.",
    "Solflare: Settings, Network, Devnet.",
  ],
  sponsorNote: "The site pays the network fee, so you need no devnet SOL.",
  feeNote: "You pay no fees.",
  oneEntry: "One stake per round, no top-ups.",
  roundNo: (n: number) => `Round #${n}`,
  copyId: "Copy the full round id",
  copyHash: "Copy the full settlement fingerprint",
  copied: "Copied",
  open: {
    title: (n: number) => `Pick a ${TERM.one} for Round #${n}`,
    note: (lock: string) => `Entries lock at ${lock}. Stake any amount of your free points on one ${TERM.one}.`,
    legacy: (next: string) => `This round opened before custom stakes and keeps its old entry rule, so the site does not take new entries for it. Custom stakes start with the next round, which opens at ${next}.`,
    none: "No round is open for entries right now. The next one opens when the current race starts.",
  },
  racing: { title: (n: number) => `Racing now: Round #${n}`, ends: (t: string) => `Ends ${t}` },
  points: {
    claimAmount: 500,
    claim: "Claim 500 free points",
    claimNote: "Once per wallet, recorded on-chain. The site pays the network fee.",
    claimed: (sig: string) => `You claimed 500 free points. Devnet transaction ${sig}...`,
    already: "This wallet has already claimed its free points.",
    stake: (n: string) => `Stake ${n} free points`,
    stakeEmpty: "Stake free points",
    staked: (n: string, team: string, sig: string) => `You staked ${n} free points on ${team}. Devnet transaction ${sig}...`,
    amount: "Amount",
    amountHelp: (max: number) => `Whole points, 1 to ${max}.`,
    balance: "Your balance",
    teamPool: (team: string) => `${team} pool now`,
    noBalance: "You have no free points left to stake. Win a round to get more.",
    deposit: "Deposit devnet SOL",
    withdraw: "Withdraw",
    soon: "Coming soon",
    playOnly: "Free points are play-only and cannot be withdrawn.",
    subClaim: "Claim your free points with the button at the top.",
    subOpen: "Pick a team below and stake any amount.",
    subNone: "Devnet points. No round open right now.",
    onTeam: (amount: string, team: string, n: number) => `${amount} pts on ${team} in Round #${n}. Devnet.`,
    disconnect: "Disconnect",
    menuTitle: "Play points",
    available: "Available balance",
    address: "Address",
    explorer: "Explorer",
    claimShort: "Claim 500",
    depositSoon: "Deposit, coming soon",
    deposit2: "Deposit",
    claimFirstNote: "Claim free points first: once per wallet, on-chain.",
    claimFailed: (reason: string) => `Claim failed: ${reason}. Try again.`,
    joinFailed: (reason: string) => `Join failed: ${reason}. Try again.`,
    claimWorking: "Check your wallet to approve.",
    claimDone: "You claimed 500 free points.",
    reasonDeclined: "you declined in the wallet",
    reasonBudget: "today's free budget is used up, it resets at 00:00 UTC",
    reasonNetwork: "your wallet is not on Solana Devnet",
    reasonUnknown: "something went wrong",
    reasonNoWallet: "no wallet connected",
    reasonExpired: "the request expired",
    reasonWallet: "your wallet could not open the request",
    close: "Close",
    walletOpen: "Wallet menu",
  },
  toast: { title: "Watch the last race in about 30 seconds.", body: `Every checkpoint of the last settled race, with each ${TERM.one}'s score as it stood.`, watch: "Watch", dismiss: "Dismiss" },
  kpi: {
    entriesClose: "Entries close in", settlesIn: "Settles in", settling: "Settling now", noRound: "No round open",
    pool: "Active points pool", leader: "Current pace leader", lastWinner: "Last winner", you: "Your points",
    /** One short line under the value on phones, where the cards form a swipeable row. */
    short: {
      beforeStart: (n: number) => `Before Round #${n} starts`,
      racing: (n: number) => `Round #${n} racing`,
      settling: (n: number) => `Round #${n} settling on-chain`,
      none: "New round within a minute",
      players: (players: string, house: number) => `${players}${house ? ` + ${house} house` : ""}`,
      noPool: "No round open",
      provisional: (v: string) => `Provisional ${v}`,
      won: (n: number) => `Won Round #${n}`,
      noScores: "No live scores yet",
    },
  },
  card: {
    score: "Score", provisional: "Provisional", return: "Return", mdd: "Max drawdown", riskScale: "Risk scale",
    pool: "Points pool", notStarted: "Not started", atSettlement: "At settlement", backed: "Backed", join: "Join",
    excluded: "excluded: drained pool", noPrice: "no price", frozen: "frozen",
    drainedNote: "Drained pool: its reserve is missing or down more than 35% since the draft. Settlement counts it as no change, so it adds nothing here.",
  },
  replay: {
    title: (n: number) => `Race: Round #${n}`,
    pick: "Round",
    pickGo: "Show",
    span: (a: string, b: string) => `${a} to ${b}`,
    checkpoint: (c: number, n: number) => `Checkpoint ${c} / ${n}`,
  },
  check: { close: "Close" },
  chart: {
    axisY: "Score", axisX: "Checkpoint",
    legendNote: `Click a ${TERM.one} to inspect`,
    startsAt3: "Scores start at checkpoint 3: each score averages the last 3 checkpoints.",
  },
  inspector: {
    title: "Checkpoint inspector",
    score: "Score",
    howScores: "How scores work",
    gaugeTip: "The gauge spans this round's lowest to highest score over all checkpoints and teams.",
    parity: { idle: "Not checked", running: "Checking", ok: "MATCH", bad: "Mismatch" },
  },
};

/** Client-side texts for app.js, with {placeholders} filled in the browser. */
export const CLIENT_TEXT = {
  ...Object.fromEntries(Object.entries(COPY.points).filter(([, v]) => typeof v === "string")),
  claimed: COPY.points.claimed("{sig}"),
  claimFailed: COPY.points.claimFailed("{reason}"),
  joinFailed: COPY.points.joinFailed("{reason}"),
  stake: COPY.points.stake("{n}"),
  staked: COPY.points.staked("{n}", "{team}", "{sig}"),
  amountHelp: COPY.points.amountHelp(0).replace("0", "{max}"),
  teamPool: COPY.points.teamPool("{team}"),
  onTeam: COPY.points.onTeam("{amount}", "{team}", 0).replace("#0", "#{n}"),
  connect: COPY.connect,
  copied: COPY.copied,
  close: COPY.check.close,
};

/** Rules and method copy. Values that come from the engine config are passed in. */
export type RulesValues = { lambda: string; twapN: number; vaultBonusPct: string; vaultBonusMaxMddPct: string; dropPct: string; rMaxPct: string; basisPct: string };

export const RULES = {
  formulaWords: (v: RulesValues) => `risk scale x (average return of the last ${v.twapN} checkpoints minus ${v.lambda} x max drawdown)`,
  plain: (v: RulesValues) => [
    `Each ${TERM.one} follows a path: the weighted price move of its assets since the start, checkpoint by checkpoint.`,
    `Return is the average of that path over the last ${v.twapN} checkpoints, so a spike at the very last checkpoint counts one third. Max drawdown is the biggest fall from a high during the race.`,
    `Inside a ${TERM.one} each asset's weight is proportional to 1 / its volatility. Across ${TERM.many} the risk scale (0.25 to 4) brings every ${TERM.one} to the same volatility target, so the score measures return per unit of risk, not which ${TERM.one} holds the wildest assets.`,
    `Vault gets a small bonus of ${v.vaultBonusPct} when its max drawdown stays under ${v.vaultBonusMaxMddPct}. Highest score wins; its players split all points entered, pro rata, with no fees.`,
  ],
};

/** Values for the rules page that come from the newest draft's config. */
export type DocValues = RulesValues & { n: number; mins: number; hours: number; dropPct: string };

/** Rules page (docs layout). Paragraphs may hold <b> and <code>; numbers come from the engine config. */
export const RULES_DOC = {
  title: "Rules and scoring",
  lead: `How a Strata round is drafted, raced, scored, settled and checked, and what the free points can and cannot do.`,
  docs: "Docs",
  onThisPage: "On this page",
  contents: "Contents",
  label: { draft: "Fixed at draft", chain: "Checked on-chain", oracle: "Posted by the oracle", offchain: "Recomputable by anyone", planned: "Planned, not built" },
  sections: [
    { id: "overview", title: "Overview" },
    { id: "round", title: "How a round works" },
    { id: "teams", title: `${TERM.Many} and the draft` },
    { id: "scoring", title: "Scoring" },
    { id: "missing", title: "Missing prices and drained pools" },
    { id: "settlement", title: "Settlement and who can change what" },
    { id: "verify", title: "Verify a round yourself" },
    { id: "points", title: "Points" },
    { id: "limits", title: "Limits" },
  ],
  overview: (v: DocValues) => [
    `Strata drafts four risk-balanced ${TERM.many} of Solana tokens and tokenized stocks from CoinGecko data. Each race lasts ${v.n} checkpoints, ${v.mins} minutes apart, about ${v.hours} hours. The ${TERM.one} with the best risk-adjusted score wins, and the players who backed it split all points entered, pro rata, with no fees.`,
    `It runs on Solana Devnet with free play points. Points have no cash value.`,
  ],
  round: (v: DocValues) => [
    { b: "Draft.", t: `The round runner reads CoinGecko, screens Solana pools and tokenized assets and picks up to 3 assets per ${TERM.one}. Weights and risk scales come from each asset's last 168 five-minute prices (14 hours).`, label: "draft" },
    { b: "Create.", t: "The round goes on-chain with a SHA-256 fingerprint of the full draft, published as snapshot.json. Entries open at once and the draft never changes after this.", label: "chain" },
    { b: "Enter.", t: `Until the start, any wallet may stake on one ${TERM.one}, once. Late entries and a second ${TERM.one} are refused by the program.`, label: "chain" },
    { b: "Race.", t: `${v.n} checkpoints, ${v.mins} minutes apart. The arena shows provisional figures from live CoinGecko prices since the first reading after the start, scaled by each ${TERM.one}'s risk scale. The settled score also subtracts drawdown and uses all ${v.n} checkpoints.` },
    { b: "Settle.", t: `After the end the runner rebuilds every checkpoint price from CoinGecko history, scores each ${TERM.one} and settles on-chain with a fingerprint of every price and score, published as settled.json.`, label: "oracle" },
    { b: "Collect.", t: "Winners split all points entered, pro rata, with no fees. The program computes every payout itself.", label: "chain" },
  ],
  roundNote: "Rounds overlap: when one starts racing, the next is drafted and opens, so a draft is fixed about 2 hours before its entries close. Round numbers (Round #N) count from this program's first round; the full round id is used in files and commands.",
  teams: [
    { key: 0, t: "the top-volume tokenized stock, ETF and gold, one each, with a Solana mint and at least $250,000 of 24h volume." },
    { key: 1, t: "FDV $50M to $5B; of the 14 top-volume pools, the strongest price momentum over the last 6 hours." },
    { key: 2, t: "FDV $2M to $50M; the most unique wallets trading in 24h." },
    { key: 3, t: "the biggest 24h gainers with at least +5%. Its returns count in reverse, like a short position: it gains if the hype cools." },
  ],
  screens: "Every pool: quoted in SOL, USDC or USDT; reserve at least $150,000; 24h volume at least $100,000 and at most 40 times the reserve; at least 500 trades and 2 unique traders per 100 trades in 24h; at least 2 days old. Every token: not a honeypot, mint and freeze authority renounced, GeckoTerminal score at least 50, top 10 holders at most 90%, home chain Solana.",
  scoringIntro: "In words:",
  replayNote: (v: DocValues) => `The replay shows the score each ${TERM.one} would have had if the race had ended at that checkpoint, recomputed from the saved CoinGecko prices with the code that settled the round. Scores start at checkpoint ${v.twapN}, because each score averages the last ${v.twapN} checkpoints. Its last checkpoint equals the settled score.`,
  exampleTitle: "Worked example",
  exampleNone: "A worked example appears here once a race with a winner has settled.",
  missing: (v: DocValues) => [
    `A checkpoint with no price takes the last earlier price and is flagged, and both steps touching it count as no change. A coin price only counts within 60 seconds of its checkpoint. Single ${v.mins}-minute moves are capped at ${v.rMaxPct}, and stock and gold prices are held within ${v.basisPct} while their market is closed.`,
    `Missing prices: in the replay and in settled.json every missing saved price is carried forward and flagged, and the steps touching it count as no change.`,
    `Drained pools: a pool whose reserve is missing at settlement or fell more than ${v.dropPct} since the draft is excluded and counts as no change for the whole race, on the arena, in the replay and at settlement.`,
    "If an asset's price history cannot be read at all at settlement, the runner stops and retries. There is no automatic fallback or refund for that case.",
  ],
  settlement: [
    "The oracle key supplies what the program cannot see: the draft fingerprint at creation, and the four scores and settlement fingerprint at settlement. The program checks who may create and settle, the timing, that the winner equals its own computation from the posted scores and the on-chain entries, and computes every payout itself. It cannot tell whether the scores are right; anyone can rebuild them from snapshot.json and settled.json and compare the fingerprint stored on-chain.",
  ],
  who: [
    { what: `${TERM.Many}, assets and weights`, who: "Nobody after creation: the draft fingerprint is on-chain.", label: "draft" },
    { what: "Entries and stakes", who: "Each wallet, before the start, once per round.", label: "chain" },
    { what: "Scores and the settlement fingerprint", who: "The oracle, once, after the end. Anyone can recompute them.", label: "oracle" },
    { what: "Winners and payouts", who: "The program, from the posted scores and the on-chain entries.", label: "chain" },
    { what: "House entries", who: `The house puts 1 point on every ${TERM.one} of each open round, labelled "house" wherever pools are shown. It never changes a score.`, label: "chain" },
    { what: "Badges", who: "A collected win adds one to a per-wallet counter on-chain, with tiers at 1, 3 and 7 wins. Cosmetic: no effect on points or odds.", label: "chain" },
  ],
  whoHead: ["What", "Who can set or change it", ""],
  ties: `Ties and refunds: scores are compared as whole numbers in units of 0.00000001. Every top-scoring ${TERM.one} with entries wins and they share the points pro rata. If no top-scoring ${TERM.one} has entries, or fewer than two ${TERM.many} have entries, everyone is refunded.`,
  verifyIds: "Settled Proofs shows each round's id and its fingerprint (the settlement hash), each with a copy button. Put them in place of <round id> and <settlement hash> below.",
  copyCmd: "Copy command",
  verify: [
    "Download the round's settled.json and recompute its fingerprint in a copy of the Strata source. It prints MATCH and needs no API key.",
    `Or press Check on the <a href="/proofs">Settled Proofs</a> page, or "Check this result" under a replay: your browser rebuilds the fingerprint from the same files with the scoring engine's own code.`,
  ],
  points: [
    { t: "<b>Claim once.</b> A wallet can claim 500 free points once, ever. The program records the claim in a per-wallet account, so a second claim is refused. The site pays the network fee, within its daily budget.", label: "chain" },
    { t: `<b>Stake.</b> Stake any whole amount from 1 point up to your balance, on one ${TERM.one}. One stake per wallet per round, no top-ups. The program refuses a stake of 0, a stake above your balance, a late stake and a second ${TERM.one}.`, label: "chain" },
    { t: "<b>Play points.</b> Free, with no cash value, and never withdrawable. Winnings come back as more play points.", label: "" },
    { t: "<b>Deposit and withdraw.</b> Depositing devnet SOL and withdrawing are planned, not built. The buttons show Coming soon.", label: "planned" },
    { t: "<b>Older rounds.</b> Rounds that opened before custom stakes keep their fixed entry and settle as before.", label: "" },
  ],
  limits: [
    "The oracle's scores are trusted on-chain; a wrong score is detectable by anyone but not reversible.",
    "No settlement timeout: a round that is never settled keeps its points locked.",
    "One price source, CoinGecko. US market holidays are not modelled in the stock guard.",
    `The risk scale is limited to 0.25 to 4, so very calm or very wild ${TERM.many} are not fully equalized.`,
    "The sponsor key is also the points mint authority, so it can still mint points directly, outside the claim.",
    "The site shows real pool sizes but no payout estimate.",
    "Devnet only. Points have no cash value. Wallet identity is not verified, so one person can use many wallets.",
  ],
};
