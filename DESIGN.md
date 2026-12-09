---
version: alpha
name: Strata
description: Light, paper-toned spectator app for a four team asset race on Solana devnet. Calm numbers, four team colours that never carry meaning alone.
colors:
  paper: "#FAF8F4"
  surface: "#F3F0E9"
  line: "#DDD8CC"
  line-strong: "#8C8678"
  ink: "#15181C"
  ink-soft: "#3A4048"
  muted: "#5A626C"
  vault: "#1D5FA6"
  trend: "#B04410"
  micro: "#7A5C00"
  fade: "#45505E"
  positive: "#1A7F37"
  danger: "#B42318"
  focus: "#1D5FA6"
typography:
  sans:
    fontFamily: Inter, system-ui, sans-serif
    fontSize: 16px
    lineHeight: 24px
    fontWeight: 400
  data:
    fontFamily: JetBrains Mono, ui-monospace, monospace
    fontSize: 14px
    lineHeight: 20px
    fontWeight: 500
  title:
    fontFamily: Inter, system-ui, sans-serif
    fontSize: 26px
    lineHeight: 32px
    fontWeight: 600
  label:
    fontFamily: Inter, system-ui, sans-serif
    fontSize: 12px
    lineHeight: 16px
    fontWeight: 500
rounded:
  base: 6px
  panel: 10px
spacing:
  base: 8px
  row: 12px
  panel: 16px
  section: 40px
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.base}"
  panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
---

## Overview

Strata is watched before it is played. A first visit without a wallet shows the current round and the most recent settled replay: four teams of three assets racing over 24 checkpoints, five minutes apart. The replay lasts about 30 seconds and ends on a breakdown that matches the settled result. Playing is a second step and uses free points on devnet.

## Colors

Paper ground with near black ink. Each team owns one colour and one icon and one letter, so the race reads in greyscale: Vault is blue with fa-building-columns, Trend is vermillion with fa-arrow-trend-up, Micro is ochre with fa-coins, Fade is slate with fa-arrow-trend-down. Line charts also differ by dash pattern and end marker. Green and red are used only for return sign and settlement state, always next to a sign or a word.

## Typography

Inter for text, JetBrains Mono for scores, returns and prices, with tabular figures. Page title 26px, body 16px, labels 12px. Returns show a sign and one decimal as a percent. Scores show two decimals and their unit once in the chart title.

## Layout

Mobile first at 390px, checked at 320px. The race chart is full width with team lanes under it as a vertical list on phones and a four column grid from 768px. The replay transport (play, pause, scrub, restart) is one row with 44px targets. Spacing steps 8, 12, 16, 40. Content column 960px at most.

## Elevation & Depth

Flat paper. A 1px line separates sections. No shadows on cards, no gradients, no blur. The only layered element is the wallet dialog, which uses a plain scrim.

## Shapes

6px on controls, 10px on panels. Team lane rows are square with a 4px team colour edge plus the team icon, so the edge is never the only signal.

## Components

- Round header: round number, state word (open, running, settled), checkpoint counter, countdown.
- Race chart: one line per team over checkpoints 1 to 24, y axis "Score" with zero line, direct labels at line ends, no legend lookup needed, tooltip on tap with team, checkpoint and score.
- Team lane: icon, team name, three assets with return, players count and points staked, house entry labelled "house".
- Replay transport: play and pause, scrubber with label, restart, speed fixed at about 30 seconds, jump to end.
- Final breakdown: per team return, max drawdown, risk scale, final score, winner marked with word "Winner".
- Settlement check: shows that the last replay score equals the settled score, with the verify command and the settled.json link. A browser "Check this result" button only if the engine bundles.
- Entry panel: wallet-less by default, with a clear "Connect wallet to join" action and a devnet chip.
- Empty and edge states: no round yet, round running, stale price, missing price, tie, each with one next action.
- Footer: "Data provided by CoinGecko" with link on every page.

## Do's and Don'ts

- Do label free points as having no cash value.
- Do show devnet wherever a transaction or balance appears.
- Do keep the replay score equal to the settled score.
- Don't use emoji. Icons come from Font Awesome only.
- Don't use gradients or glow.
- Don't carry team identity by colour alone.
- Don't animate width, height, top, left, margin or padding.
