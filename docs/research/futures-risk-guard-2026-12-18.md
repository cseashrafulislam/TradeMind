# Futures loss-control challenger — 2026-12-18

Research only. No exchange or paper execution model was promoted. The prior behavior and baseline report are unchanged. Two fixed policies were compared to the original five strategies, using eight amounts and all eight existing altcoin futures. Both guard policies use 0.5% planned risk (was 1%), 1% daily entry risk budget (was 2%), and a 3% marked-equity peak drawdown entry lock. The remaining risk budget also constrains new order sizing. REGIME_GUARD additionally checks 60% closed-candle market breadth (mixed breadth for range strategies) and modeled round-trip cost including funding allowance no more than 30% of the raw stop distance. These settings are experimental, not guarantees.

## Reproduce (same verified cache; no further download)

```bash
python3 scripts/futures-risk-guard-research.py path/to/verified-cache report.json
python3 scripts/futures-risk-guard-research.py path/to/verified-cache report.json --budget 23.75
```

Eight sampled budgets: 10.00, 12.50, 17.35, 23.75, 33.33, 40.00, 49.99, 50.00. Every other cent amount in the 10–50 range remains accepted. 1,080 scenarios: 8 wallets × 5 strategies × 3 policies × 3 modeled costs × 3 overlapping windows. All 120 wallet/strategy/policy candidates failed the same positive-return, sample-count, profit-factor and drawdown gate. All 360 baseline rows reconciled exactly with the previous report; repeated guard report matched byte-for-byte.

## Full 60-day results

Each row averages 40 separate wallet/strategy cases, including cash/no-trade cases. Trades are summed across separate hypothetical wallets, not one portfolio.

| Cost | Policy | Mean return | Worst return | Worst drawdown envelope | Trades | Cases trading | Positive cases | Improved / worsened vs baseline |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| BASE | BASELINE | -0.54% | -2.27% | 3.67% | 329 | 25 | 4 | 0 / 0 |
| BASE | CAPITAL_GUARD | -0.18% | -0.97% | 1.23% | 40 | 13 | 0 | 19 / 6 |
| BASE | REGIME_GUARD | -0.11% | -0.77% | 0.79% | 30 | 10 | 1 | 19 / 6 |
| STRESS | BASELINE | -1.07% | -4.10% | 4.60% | 287 | 24 | 0 | 0 / 0 |
| STRESS | CAPITAL_GUARD | -0.19% | -1.08% | 1.24% | 25 | 9 | 0 | 24 / 0 |
| STRESS | REGIME_GUARD | +0.00% | +0.00% | 0.00% | 0 | 0 | 0 | 24 / 0 |
| WORST_STOP | BASELINE | -1.19% | -4.19% | 4.83% | 287 | 24 | 0 | 0 / 0 |
| WORST_STOP | CAPITAL_GUARD | -0.20% | -1.23% | 1.46% | 25 | 9 | 0 | 24 / 0 |
| WORST_STOP | REGIME_GUARD | +0.00% | +0.00% | 0.00% | 0 | 0 | 0 | 24 / 0 |

Capital guard reduced the stress mean loss by about 82%, but also reduced stress trades from 287 to 25 and produced no positive stress cases. Regime guard blocked every stress and worst-stop trade: zero net loss is abstention, not a trading edge. For base-cost cases, guard policies worsened six matched cases; benefit is not universal. No eligibility gate was relaxed.

## Evidence limitations

Same historical data previously inspected; challenger rules are fixed heuristics, not independently validated. 1x, one position, synthetic cost and tick/size constraints; risk caps are planned, not guaranteed realized stop limits. Session drawdown locks new entries, does not guarantee liquidation or force exit. A no-trade result is not profitable. Scenario returns are separate counterfactuals, not one portfolio; full/half windows overlap. No actual orders or model promotion.

Use independent forward evidence before reconsidering promotion. Existing production/demo model approval requirements remain active.
