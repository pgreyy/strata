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

export const NAV = [
  { href: "/", key: "arena", icon: "fa-bolt", label: "Live Arena", short: "Arena" },
  { href: "/replay", key: "replay", icon: "fa-chart-line", label: "Last Race Replay", short: "Replay" },
  { href: "/proofs", key: "proofs", icon: "fa-shield-halved", label: "Settled Proofs", short: "Proofs" },
  { href: "/rules", key: "rules", icon: "fa-book-open", label: "Rules & Scoring", short: "Rules" },
] as const;

export const PAGES = {
  arena: {
    title: "Strata: four teams, two hours, winners take the points",
    description: `Pick one of four risk-balanced ${TERM.many} of Solana tokens and tokenized stocks. After two hours the best risk-adjusted score wins and its players split the points. Free points on Solana devnet, priced by CoinGecko, verifiable by anyone.`,
  },
  replay: {
    title: "Last race replay: Strata",
    description: `Replay the last settled Strata race checkpoint by checkpoint, see why each ${TERM.one} scored what it did, and check the result against the chain in your browser.`,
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

export const STATE_WORD = { open: "Entries open", racing: "Racing", settling: "Settling", settled: "Settled", refunded: "Refunded" } as const;

export const COPY = {
  freeOnly: "Free points only",
  devnet: "Solana Devnet",
  connect: "Connect wallet",
  watchNoWallet: "Connect a wallet to play, no wallet needed to watch",
  joinToReceive: "Join to receive 100 free points",
  noCash: "Points have no cash value",
  joinWith: "Join with 100 free points",
  walletNetwork: "Your wallet must be on Solana Devnet",
  networkHow: "How",
  networkSteps: [
    "Phantom: Settings, Developer Settings, Testnet Mode, choose Solana Devnet.",
    "Solflare: Settings, Network, Devnet.",
  ],
  sponsorNote: "The site pays the network fee, so you need no devnet SOL.",
  oneEntry: `One ${TERM.one}, one entry per wallet per round. No top-ups.`,
  toast: { title: "Watch the last race in about 30 seconds.", body: `Every checkpoint of the last settled race, with each ${TERM.one}'s score as it stood.`, watch: "Watch", dismiss: "Dismiss" },
  kpi: {
    entriesClose: "Entries close in", settlesIn: "Settles in", settling: "Settling now", noRound: "No round open",
    pool: "Active points pool", leader: "Current pace leader", lastWinner: "Last winner", you: "Your points",
  },
  card: {
    score: "Score", provisional: "Provisional", return: "Return", mdd: "Max drawdown", riskScale: "Risk scale",
    pool: "Points pool", notStarted: "Not started", atSettlement: "At settlement", backed: "Backed", join: "Join",
    excluded: "excluded: drained pool", noPrice: "no price", frozen: "frozen",
  },
  chart: {
    caption: "24 checkpoints, 5 minutes apart",
    axisY: "Score", axisX: "Checkpoint",
    legendNote: `Click a ${TERM.one} to inspect`,
    startsAt3: "Scores start at checkpoint 3: each score averages the last 3 checkpoints.",
  },
  inspector: {
    title: "Checkpoint inspector",
    gaugeTip: "The gauge spans this round's lowest to highest score over all checkpoints and teams.",
    parity: { idle: "Not checked", running: "Checking", ok: "MATCH", bad: "Mismatch" },
  },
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
