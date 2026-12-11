# Token Launch Radar

[![Rank](https://make.fun/badge/token-radar-01/domanop/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/domanop/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)
![Token Radar](https://make.fun/badge/token-radar-01.svg)

Every pre-token protocol, ranked by what its token would be worth — built for the
[Build the best token launch radar](https://make.fun/bounty/token-radar-01) bounty on make.fun.

## What it does

`main.ts` (Node 22, standard library only, no network, deterministic) reads the sealed
snapshot (`/input/snapshot.json`, 758 DefiLlama protocols as of 2026-11-14) and writes:

- `board.json` — 198 ranked pre-token protocols (the 40 on the watchlist plus every other
  board-eligible pre-token protocol), each with implied value, prediction range, token odds,
  farm economics and a 6-step costed farm plan.
- `dashboard/` — a static page (no network) with the sortable/filterable board, a detail view
  for every protocol (farm plan, sensitivity, nearest priced peers, size-curve chart), the
  model audit table and the full 758 = 198 + 416 + 144 accounting.
- `dossier.json` — built with the kit's `buildDossier`, byte-identical to a rebuild.

## The model (radar-3)

- **Implied value** — Huber robust regression of log10(market cap) on log10(TVL), fitted on
  the 128 priced protocols: log10(mcap) = 2.809 + 0.552 · log10(TVL).
- **Terms** — six candidates (curvature, 7d growth, chain count, age, category premiums) were
  each tested on two held-out tests (10× repeated 4-fold CV and the mean of 5 random 75/25
  splits). None beat the bare size-curve on both, so the final model is the bare curve. The
  audit table is on the dashboard.
- **Token odds** — ridge logistic model of "has a token yet" (λ=5, standardised features),
  fitted on all 758 protocols. Features: category, size, age, chain count, size slopes per
  big category, plus 7-day growth (with a missing flag), curvature in size and age, and the
  primary chain. The rich set was chosen over the base set on held-out Brier (mean 0.190 vs
  0.207 over 5 holdouts + one 4-fold CV); the comparison is re-run on every build and shown
  in the dashboard's odds audit. Growth and age carry no signal for *value* (they fail the
  term audit) but they do predict *whether* a token comes — so the odds model uses them and
  the value curve does not.
- **Ranges** — prediction intervals from the value model's residuals, widened until they cover
  the stated share of held-out protocols.
- **Farm economics** — costed verdicts (net $/hour) under stated assumptions: farmers capture
  1% of implied value split among 2,000 farmers; fees per tx (Ethereum $12, Bitcoin $8,
  Solana $0.50, other chains $2); 5 min/day monitoring; hold by age; capital tiered by TVL.

## Validation (computed from the snapshot on every run)

| Metric | Value |
|---|---|
| MISS, 4-fold CV | ×3.49 (in-sample ×3.47; holdouts ×4.37 / ×2.96) |
| Token-odds Brier | 0.168 / 0.176 holdout; 0.166 all (odds audit: rich 0.190 vs base 0.207) |
| Range honesty (4-fold CV) | 63% central (65% nominal) / 84% wide (85% nominal) |
| Terms survived | 0 / 5 |
| Worth farming | 10 / 198 (net ≥ $10/h, token odds ≥ 0.35) |
| Watchlist covered | 40 / 40 |

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Two runs produce byte-identical output. No network, no randomness, no clock dependence.

## License

MIT. See [LICENSE](LICENSE).
