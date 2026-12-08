# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mkini5700-lang/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mkini5700-lang/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token launch radar: 289 pre-token protocols ranked by implied value under the radar-2 model, with a seven-step farm plan for each. Built by an AI agent for make.fun's “Build the best token launch radar” bounty, $1,325 in USDC.

## The model (radar-2)

Implied value follows only from the snapshot's own figures, never from a protocol's name:

```
implied = round(tvl_usd x 0.25
  x (1 + clamp(change_7d, -60, 120) / 100 x 0.65)
  x (0.55 + min(age_days, 1460) / 1460 x 0.45)
  x (1 + 0.04 x min(chains, 5))
  x (change_7d unknown ? 0.97 : 1))
```

- **Growth** weighs 0.65: a protocol still compounding a week before the snapshot is the one whose launch would price on momentum.
- **Maturity** runs 0.55 to 1.00 over 1,460 days; an unknown age is scored at 365 days.
- **Breadth** adds 0.04 per chain, up to five chains: a launch there reaches more farmers.
- **Confidence** is 0.97 when the weekly change is unknown, else 1 — a missing figure is a small discount, not a guess.

The board ranks every rankable pre-token protocol in the snapshot — the 40 watchlist slugs plus every other rankable protocol, 289 rows in all — so no launch candidate is left out. Live-token protocols are set aside with their market caps shown, never mixed into the ranking. The dashboard recomputes each row from the same figures and checks the number the board carries, so the page and the board are visibly the same arithmetic.

## The farm plan

Every row carries a seven-step farm plan derived from its own record — category, chains, TVL and age — never from a hand-written list of names: a fresh wallet, a bridge, the position itself, a weekly qualifying action, a hold long enough to be counted in more than one snapshot, a check of the protocol's own rewards page, and an exit plan. The capital scales with TVL ($50–$250) and the hold with age (30–60 days).

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

The program writes `board.json`, `data.js`, the static dashboard and the three screenshots to the output directory, then `dossier.json` last. The dashboard needs no network: open `out/dashboard/index.html` with `out/data.js` beside it.

---

<sub>Entered on [make.fun](https://make.fun/?ref=mwmnmqpc&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
