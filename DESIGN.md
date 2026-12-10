---
version: beta
name: Strata
description: Widescreen card layout for a four team asset race on Solana devnet. Light and dark themes, calm numbers, four team identities that never rely on colour alone.
tokens: apps/web/public/tokens.css
colors:
  light:
    canvas: "#F3F5F7"
    surface: "#FFFFFF"
    subtle: "#EEF1F4"
    inverse: "#101317"
    ink-primary: "#101317"
    ink-secondary: "#4A5565"
    ink-muted: "#5F6B7B"
    accent: "#0F766E"
    positive: "#15803D"
    negative: "#B91C1C"
    vault: "#1D4ED8"
    trend: "#A34A0A"
    micro: "#7E3A8A"
    fade: "#334155"
  dark:
    canvas: "#0B0E11"
    surface: "#141920"
    subtle: "#1B2027"
    ink-primary: "#F1F4F8"
    ink-secondary: "#A9B4C3"
    ink-muted: "#8C98A9"
    accent: "#2DD4BF"
    positive: "#4ADE80"
    negative: "#F87171"
    vault: "#7BA7FF"
    trend: "#F5A524"
    micro: "#D29BE0"
    fade: "#B4C0D0"
typography:
  display: Archivo 500, 600, 700 (headings, labels, team names)
  body: Inter 400, 500, 600 (text; the wordmark keeps its original Inter 600)
  data: Chivo Mono 400, 500, 600 (every number, tabular figures)
  hosting: self-hosted woff2 in apps/web/public/vendor/fonts (OFL), no font CDN
rounded:
  sm: 8px
  md: 12px
  lg: 16px
  pill: 999px
---

## Overview

Strata is watched before it is played. Four pages share one navbar and one footer: Live Arena (round bar, four KPI cards, the four team cards of the round open for entries, then the round racing now), Race Replay (race chart, round picker and checkpoint inspector), Settled Proofs (every settled round with a check) and Rules & Scoring. Nothing illustrative is shown as live: every number comes from the chain, the published round files or the scoring engine.

## Tokens

`apps/web/public/tokens.css` has three layers: primitive (`--p-*`), semantic (`--bg-*`, `--ink-*`, `--accent`, `--positive`, `--negative`, `--team-*`, `--chart-*`) and component (`--navbar-bg`, `--kpi-dark-bg`, `--btn-primary-*`, `--toast-*` and so on). `site.css` adds more component tokens built from semantic ones. Components use only semantic and component tokens, never raw hex. Muted ink is #5F6B7B (5.4:1 on white); body text stays at 4.5:1 or better in both themes.

## Themes

Light is the default unless the system prefers dark. An inline script in `<head>` sets `data-theme` on `<html>` before first paint from the stored choice (localStorage `strata-theme`) or `prefers-color-scheme`, and sets `theme-color` (light #F3F5F7, dark #0B0E11). The navbar toggle is a 40px circle: fa-moon in light, fa-sun in dark, with an aria-label that names the theme it switches to. Light cards carry the soft card shadow; dark uses borders only. The chart reads its colours from CSS variables, so switching needs no re-render.

## Teams

Short names Vault, Trend, Micro, Fade. Each team always shows its colour together with its dash pattern, end marker, icon and name:

| Team | Icon | Dash | Marker |
| :--- | :--- | :--- | :--- |
| Vault | fa-building-columns | solid | circle |
| Trend | fa-arrow-trend-up | 7 4 | square |
| Micro | fa-coins | 2 4 | triangle |
| Fade | fa-arrow-trend-down | 9 3 2 3 | diamond |

The teal accent is for actions only and is never a team colour. Copy lives in `apps/web/src/ui/copy.ts`; `TERM` switches the word "team" everywhere.

## Layout

Full-width shell with clamp(16px, 2.5vw, 42px) side padding from 600px, 12px below. Navbar card: logo left, pill nav in the middle (current page is a solid dark pill), network pill, theme toggle and wallet right. Below 1024px the four pages become a second row of equal tabs, icon above short label. KPI cards: four in a row from 1180px, 2 by 2 below, one column under 360px. Team cards: two columns from 760px. Replay: 8 + 4 of 12 columns from 1180px, stacked below. Tables become labelled blocks below 768px. Pop-ups are native `<dialog>` elements: centred cards on wide screens, bottom sheets with safe-area padding on phones.

## Components

One file each in `apps/web/src/ui`: Layout, Navbar, ThemeToggle, RoundHeader, Kpis, TeamCard, JoinDialog, RaceChart, ReplayTransport, FairnessInspector, FinalBreakdown, SettlementCheck, ProofsTable, RulesPage, Footer, EdgeState, plus the arena and replay pages and `copy.ts`.

- Race chart: white stage, light grid, heavy zero line, direct labels with team name and score at the line ends, end markers, dashed cursor, hover zones, legend pills to inspect a team. Drawn at four widths (300, 420, 600, 840) and picked by a container query, so chart text never renders below 11px.
- Checkpoint inspector: semicircle gauge normalised to the round's own lowest and highest score, the engine's return, max drawdown, risk scale and score at the selected checkpoint, the live result of the in-browser check, and a full-width link to the settlement transaction.
- Join dialog: team, its assets, round, team pool, balance; "Claim 500 free points" until the wallet has claimed, then 25/50/75/100% buttons, an amount box and "Stake N free points"; "Points have no cash value", devnet chip, one primary button. No payout estimate.
- Edge states: no round, stale price, missing price, drained pool ("excluded: drained pool"), tie, no replay. Each has one next action.
- Footer: logo and GitHub and X buttons, a hairline, then "© year Strata" and "Data provided by CoinGecko" left and two rows of links right. On every page, including 404.

## Motion

Transform and opacity only. The pool bar fills by `scaleX`. The replay moves a curtain, a cursor, end markers and labels with transforms: about 30 seconds at 1x (1250 ms per checkpoint), 2x and 4x, opens on the final checkpoint, play starts at checkpoint 1, stops at 24, pauses off screen. Reduced motion turns playback off and leaves the slider.

## Do's and Don'ts

- Do label free points as having no cash value, and devnet wherever a balance or transaction appears.
- Do keep the replay score equal to the settled score.
- Do give every icon-only button an accessible name and keep targets at 44px.
- Don't use emoji or em dashes. Icons come from Font Awesome only, self-hosted.
- Don't use gradients, glow or backdrop blur.
- Don't carry team identity by colour alone.
- Don't animate width, height, top, left, margin or padding.
