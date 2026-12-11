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

export const BRAND = {
  name: "Strata",
  // footer explainer under the mark: three short lines on desktop, worded to match the Rules page
  about: "Every two hours four teams of tokens race. Back one with free points on Solana Devnet. The best risk-adjusted team's backers split the pool, checked on-chain.",
};

/** Header: the help icon links to the Rules page, which is not a tab. */
export const HEADER = { help: "Rules and scoring" };

export const NAV = [
  { href: "/", key: "arena", icon: "fa-bolt", label: "Live Arena", short: "Arena" },
  { href: "/replay", key: "replay", icon: "fa-chart-line", label: "Race Replay", short: "Replay" },
  { href: "/proofs", key: "proofs", icon: "fa-shield-halved", label: "Settled Proofs", short: "Proofs" },
  { href: "/positions", key: "positions", icon: "fa-list-check", label: "Positions", short: "Positions" },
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
    title: "Finished rounds: Strata",
    description: "Every settled Strata round with its winner, final score, settlement transaction on Solana devnet and a one-click check of the published result.",
  },
  positions: {
    title: "Positions: Strata",
    description: "Your Strata stakes round by round: team, stake, status and payout read from Solana devnet, with Collect for winnings and refunds.",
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

/** Positions page (/positions): the connected wallet's stakes, newest round first, plus the "to collect" signals in
 *  the header, the wallet menu and the Arena. */
export const POSITIONS = {
  title: "Positions",
  note: "Winnings and refunds are not sent automatically: press Collect to receive them.",
  noWallet: "Connect a wallet to see your positions.",
  empty: "No positions yet. Pick a team on the",
  emptyLink: "Arena",
  head: ["Round", "Team", "Stake", "Status", "Payout", ""],
  movedNote: "after a move",
  status: { open: "Entries open", racing: "Racing", settling: "Settling", won: "Won", lost: "Lost", refunded: "Refunded" },
  collect: "Collect",
  collected: "Collected",
  collectFailed: "Collect failed: {reason}. Try again.",
  collectedOk: "Collected {n} points. Devnet transaction {sig}...",
  wins: "Wins collected",
  collectN: "Collect {n}",
  notice: "You have {n} winnings to collect",
  badge: "{n} to collect",
  link: "Positions",
  teams: ["Vault", "Trend", "Micro", "Fade"],
};

/** Round phases (version 2 rounds), shown as a strip on the Arena with the time to the next one. */
export const PHASES = {
  labels: ["Early boost", "Entries close", "Race", "Move window", "Locked", "Settled"],
  next: "{phase} in {t}",
  settling: "Settling now",
  aria: "Round phases",
  boost: "Boost",
  boostTip: "Points staked now count this many times toward your share of the pot. It falls from 1.25x to 1.00x when entries close.",
};

/** Move sheet: one move per position, checkpoints 6 to 18 of the race. Labels of 5 words or fewer. */
export const MOVE = {
  button: "Move points",
  title: "Move points",
  from: "From",
  to: "To",
  amount: "Points to move",
  fee: "Fee (4%, stays in the pool)",
  arrive: "Arrive on the new team",
  sharesFrom: "Shares on {team}",
  sharesTo: "Shares on {team}",
  ifWins: "If {team} wins",
  confirm: "Move {n} points",
  confirmEmpty: "Move points",
  help: "Up to {max} points, half of your points on {team}.",
  tooSmall: "You need at least 2 points on a team to move 1.",
  backed: "Backed: {n} pts",
  rule: "One move per position, from checkpoint 6 to 18. At most half the points on a team. Moved points keep their boost.",
  estimate: "Estimates use the pools right now; they change as others move.",
  moved: "You moved {n} points from {from} to {to}. Devnet transaction {sig}...",
  failed: "Move failed: {reason}. Try again.",
  closed: "Move window closed",
  used: "Move used",
};

/** Finished rounds page (/proofs). Short, plain words. */
export const PROOFS = {
  title: "Finished rounds",
  note: "Each finished round saves a fingerprint of all its prices and scores on Solana. Press Check to rebuild it in your browser and see that it matches.",
  region: "Finished rounds",
  head: { round: "Round", winner: "Winning team", score: "Final score", gain: "Gain / worst drop", tx: "Transaction and fingerprint", actions: "Actions" },
  noWinner: "No winner: entries refunded",
  ended: "ended",
  txTip: "The Solana transaction that settled this round.",
  hashTip: "Fingerprint of every price and score in this round (SHA-256). Press Check to rebuild it yourself.",
  empty: "No round has finished yet.",
};

/** Pager: icon-only previous and next with a small range label between them. */
export const PAGER = {
  prev: "Previous page",
  next: "Next page",
  range: "{from} to {to} of {total}",
  nav: "Pages",
};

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
  oneEntry: "Top up until entries close. One team per round.",
  roundNo: (n: number) => `Round #${n}`,
  copyId: "Copy the full round id",
  copyHash: "Copy the full settlement fingerprint",
  copied: "Copied",
  open: {
    title: (n: number) => `Pick a ${TERM.one} for Round #${n}`,
    note: (lock: string) => `Entries lock at ${lock}. Stake any amount of your free points on one ${TERM.one}, and top up until entries lock. The earlier you stake, the bigger your boost.`,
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
    topUp: "Top up",
    topUpN: (n: string) => `Top up ${n} points`,
    topUpTitle: (team: string) => `Top up your ${team} stake`,
    joinVerb: "Join",
    yourStake: "Your stake now",
    newTotal: "New total",
    toppedUp: (n: string, team: string, total: string, sig: string) => `You topped up your ${team} stake by ${n} points. Your stake is now ${total} points. Devnet transaction ${sig}...`,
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
  topUpN: COPY.points.topUpN("{n}"),
  topUpTitle: COPY.points.topUpTitle("{team}"),
  toppedUp: COPY.points.toppedUp("{n}", "{team}", "{total}", "{sig}"),
  amountHelp: COPY.points.amountHelp(0).replace("0", "{max}"),
  teamPool: COPY.points.teamPool("{team}"),
  onTeam: COPY.points.onTeam("{amount}", "{team}", 0).replace("#0", "#{n}"),
  connect: COPY.connect,
  copied: COPY.copied,
  positions: POSITIONS,
  phases: PHASES,
  move: MOVE,
  pager: PAGER,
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
  lead: "How a round is built, scored and checked.",
  onThisPage: "On this page",
  copyCmd: "Copy command",
  sections: [
    { id: "overview", title: "Overview" },
    { id: "rounds", title: "Rounds" },
    { id: "boost", title: "Boost and moves" },
    { id: "teams", title: "Teams" },
    { id: "scoring", title: "Scoring" },
    { id: "gaps", title: "Data gaps" },
    { id: "settlement", title: "Settlement" },
    { id: "verify", title: "Verify" },
    { id: "points", title: "Points" },
    { id: "limits", title: "Limits" },
  ],
  overview: (v: DocValues) => `Four ${TERM.many} of Solana assets race for about ${v.hours === 2 ? "two" : v.hours} hours. You stake free points on one ${TERM.one}. Early stakes get a boost, and once during the race you may move part of your points to another ${TERM.one}. Backers of the winning ${TERM.one} split every point in the round, in proportion to their shares, with no fees to anyone. Strata runs on Solana Devnet and points have no cash value.`,
  rounds: (v: DocValues) => [
    { b: "Draft", t: `${TERM.Many} and weights are fixed when the round is created; a fingerprint of the draft is stored on-chain and the draft is published as snapshot.json.` },
    { b: "Entries", t: `Open until the race starts. One ${TERM.one} per wallet per round. You can top up your stake on the same ${TERM.one} until entries close; it raises your stake and the ${TERM.one}'s pool. No late joins.` },
    { b: "Race", t: `${v.n} checkpoints, ${v.mins} minutes apart, with prices from CoinGecko.` },
    { b: "Move window", t: `From checkpoint 6 to checkpoint 18 of the race. The last 6 checkpoints are locked.` },
  ],
  boost: [
    { b: "Shares", t: `Every point you stake earns shares: points x boost. The boost is 1.25x when a round's entries open and falls in a straight line to 1.00x when entries close. Top ups get the boost of the moment they are made.` },
    { b: "One move", t: `Once per position, from checkpoint 6 to checkpoint 18, you may move up to half the points on a ${TERM.one} to another ${TERM.one}. A 4% fee on the moved points stays in the pool. Moved points keep their boost, reduced by the fee. After a move your position holds two ${TERM.many}.` },
    { b: "Payout", t: `Winners split every point in the round (stakes plus move fees) by shares: all points x your shares on the winning ${TERM.one} / all shares on it, rounded down.` },
  ],
  boostNote: "Rounds created before the boost (up to Round #37) keep their old rules: no boost, no moves, payout by stake.",
  teamsHead: [TERM.One, "How it is picked", "Assets"],
  teams: [
    { key: 0, pick: "The top-volume tokenized stock, ETF and gold with a Solana mint and at least $250,000 of 24h volume.", assets: "1 stock, 1 ETF, 1 gold" },
    { key: 1, pick: "Mid-cap Solana tokens (FDV $50M to $5B) with the strongest 6-hour momentum.", assets: "Up to 3 tokens" },
    { key: 2, pick: "Small caps (FDV $2M to $50M) with the most unique traders, after depth and wash-trading checks.", assets: "Up to 3 tokens" },
    { key: 3, pick: "The hottest Solana gainers (at least +5% in 24h), scored in reverse.", assets: "Up to 3 tokens" },
  ],
  formula: (v: RulesValues) => `score = risk scale x (return - ${v.lambda} x max drawdown) + bonus`,
  defs: (v: RulesValues) => [
    { b: "Return", t: `average of the last ${v.twapN} checkpoints against the start.` },
    { b: "Max drawdown", t: "largest fall from a peak during the race, the start included." },
    { b: "Risk scale", t: `the median ${TERM.one} volatility divided by the ${TERM.one}'s own, limited to 0.25 to 4, so every ${TERM.one} races at the same risk.` },
    { b: "Bonus", t: `Vault only: +${v.vaultBonusPct} when its max drawdown stays under ${v.vaultBonusMaxMddPct}; otherwise 0.` },
  ],
  exampleTitle: (no: string, id: string) => `Worked example: Round #${no} (${id})`,
  exampleNone: "A worked example appears here once a race with a winner has settled.",
  gaps: (v: DocValues) => [
    "A missing price carries the last price forward and the step counts as no change. Stock and gold prices must be within 60 seconds of their checkpoint.",
    `A drained pool (reserve missing, or down more than ${v.dropPct} since the draft) counts as zero for the whole race.`,
    "Exact ties share the win.",
  ],
  settlement: `The oracle posts the four scores. The program recomputes the winner from them and from the on-chain shares: a ${TERM.one} with no shares cannot win, and exact ties share. If fewer than two ${TERM.many} hold shares, or the top ${TERM.one} holds none, everyone gets back every point they put in, a move fee included. Each winner collects all points x own winning shares / winning shares, rounded down, with no fees. The fingerprint of every price used is stored on-chain.`,
  badges: `A badge win goes only to the ${TERM.one} holding more than half of your position's points (and at least 1 point), if that ${TERM.one} won.`,
  verify: {
    button: `Press "Check this result" (Check on <a href="/proofs">Settled Proofs</a>): your browser recomputes the fingerprint.`,
    cmds: "Or run these two commands in a copy of the repo, no API key needed. Settled Proofs shows each round id and fingerprint, with copy buttons.",
    oracle: "With the round files at hand, this compares them with the on-chain state:",
  },
  points: "Claim 500 free points once per wallet, then stake any whole number from 1 up to your balance on one team, top it up until entries close, and move up to half of it once during the race. Free points are play-only and cannot be withdrawn. Deposit and withdraw are planned, not built.",
  pointsCollect: `Winnings and refunds are paid when you press Collect in <a href="/positions">Positions</a>.`,
  limits: [
    "Devnet only.",
    "The oracle supplies the scores; anyone can recompute every score from settled.json against the on-chain fingerprint.",
    "A fully delisted asset has no rule yet: settlement retries and points stay locked.",
    "The sponsor key that mints points could still mint outside the claim path.",
    "Moves happen while the race is visible, so a mover sees the scores so far; the 4% fee, the 50% cap and the locked last 6 checkpoints limit this.",
  ],
};

