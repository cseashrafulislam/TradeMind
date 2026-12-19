# Profit giveback and cost attribution · 19 December 2026

**NO APPROVED STRATEGY.** The new experiment is research only, using existing immutable Bitget data through 18 December. No Worker policy, forward study, demo or live admission was changed. No account data or new forward profitability was observed.

## Fixed hypothesis

Profit can disappear before the original stop, target or time exit. Test one economically motivated exit change, not a parameter search: after a fully held market and mark close advances at least one initial risk distance (1R) from fill, ratchet the stop to a price that covers modeled entry/exit costs and already accrued adverse funding. The new stop takes effect on the next bar; do not use favorable extrema of the current bar to move its stop. Existing stop-first ambiguity, tick rounding, fees, funding, and adverse gap behavior remain. Further funding, gaps, spread and actual order execution can still create losses. Do not interpret the modeled floor as a guarantee.

Compare the original and challenger portfolios with identical initial capital and sizing, plus an exact same-entry, same-quantity paired replay of each original trade. Paired P&L is attribution, not a self-financing alternative portfolio. Only fully held bars are eligible for excursion observations; exit-hour extremes are excluded. Positive hypothetical net excursion is evidence of reversal potential, not proof that those profits could have been captured in real time. Spot uses 4h candles and Futures hourly market/mark candles and settlements. All dates are UTC.

Six non-overlapping time windows within each market, three previously fixed entry policies (combined RULES, SLOW_BREAKOUT, RANGE_RECLAIM), three scenarios (base, doubled cost/adverse stop, 4-hour delay), and baseline versus challenger: 108 retrospective portfolio runs. No threshold optimization. All historical periods were previously inspected, and overlapping policies and reset accounts are not independent.

## Results — normalized 100 USDT per separate window

| Spot RULES window | Baseline trades | Gross P&L | Costs | Baseline net | New exit net | Stress new exit | Delayed new exit | Positive excursion then net loss |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2023–24 | 63 | +2.207 | 4.625 | -2.419 | -2.835 | -6.497 | -2.753 | 23 |
| 2024–25 | 108 | +7.423 | 7.484 | -0.061 | +0.444 | -8.339 | +1.155 | 44 |
| 2025–26 | 91 | -1.483 | 6.371 | -7.854 | -7.854 | -8.209 | -6.477 | 48 |

The 262 baseline Spot RULES closes across these separate date windows include 172 losses, 27 trades with positive raw gross but negative net, and 115 net-losing trades with positive modeled net excursion in an earlier fully held bar. Counts are descriptive observations, not independent samples. In the latest window, 48 of 67 losses had a favorable modeled excursion, but the fixed 1R ratchet changed none of the actual closes for the paired baseline trades. Entry quality also failed: the gross loss of 1.483 USDT predates modeled costs; costs were another 6.371 USDT. Do not attribute all loss to exit timing or fees. The newest Spot SLOW_BREAKOUT challenger also lost 3.508 USDT and the RANGE_RECLAIM challenger lost 3.811 USDT.

| Futures RANGE_RECLAIM window | Trades | Baseline net | Challenger net | Stress challenger | Delayed challenger | Challenger PF |
|---|---:|---:|---:|---:|---:|---:|
| Earlier | 12 | +1.188 | +1.226 | +0.221 | +0.547 | 2.555 |
| Middle | 12 | +0.176 | +0.176 | -0.757 | -0.559 | 1.104 |
| Latest | 10 | +2.159 | +2.159 | +1.726 | +0.926 | 8.507 |

The range rule remains exploratory and fails robustness. The exit change does not repair the middle-window cost and delay failures. Other Futures policies remain rejected or sparse. See [machine-readable all scenarios](exit-study-2026-12-18.json), including actual dates, P&L decomposition, paired deltas, reasons, drawdown, descriptive bootstrap intervals and Sharpe when supported.

**Conclusion: reject this exit challenger for execution.** Retuning its R threshold on these already inspected windows would risk selection bias and is not a meaningful next step. Preserve all prospective experiment versions and the admission veto. Collect fresh public market data, including broader historical Futures and settlement coverage if available, and complete forward outcome audit before evaluating a new economic hypothesis. Reconcile owner-provided demo/actual fills separately if available; these backtests do not explain a particular account's trades without its actual fill history.

Reproduce from frozen inputs:
```sh
node --experimental-strip-types scripts/exit-study.mjs .wrangler/evidence /tmp/exit-study.json
python3 scripts/verify-evidence.py
npm test
```

No new historical download, paid service, runtime model, or exchange permission.
