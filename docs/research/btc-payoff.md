# BTCUSDT net return study

This is a read-only experiment. No unlock, exchange command, transfer, workflow dispatch or change to existing open positions. All historical results are development diagnostics. No independent paper credit.

## Fixed design

The previous net veto could only remove F-ridge entries. Here both sides compete with cash directly. Estimate net basis points on **filled** entry notional, including the four-hour exit, stop, adverse tick, spread, slippage and both fees. A price or quantity veto supplies no return label. A missing hour cannot become a zero return. Train two Ridge fits with the existing fixed penalty 1,000. Use 12 closed-hour features from Bitget market and mark bars and Binance futures activity. No threshold search, model sweep or post-result refit.

For each of the three original expanding windows, withhold the most recent 180 days of the training slice for calibration. Keep the original six-hour label allowance and 24-hour embargo at both boundaries. Select the higher side only if its net estimate exceeds zero after the excess book reserve. Validate that selection separately for long and short on the unseen calibration slice. Require at least 30 eligible fills, 12 occupied ten-day blocks, a positive mean after removing the best outcome, and a positive conservative block estimate. The latter is the mean of occupied block means less twice its standard error. It is a screening heuristic, not a probability guarantee. Keep the fit unchanged through calibration and test. Fail closed on unavailable support.

Compare the uncalibrated proposal, the calibrated proposal, frozen F-ridge and cash on the same days at 100 USDT. Retain the original execution engine, capital limits, funding boundaries, daily pause, marked halt, double-cost and one-hour delay cases. No-trade and undefined statistics fail qualification. Keep the v2 validation bars and a minimum of 150 genuinely independent paper trades plus human review before any separate release. September through November 2026 remains excluded.

## Forward measurement

Use the existing eight-day warm-up and fixed 90-day BTC archive. Append forecasts before the modeled entry. Compare them with closed outcomes, including rejected signals for diagnostic purposes. Track observed spread and depth separately from assumed adverse execution. A quote is evidence at capture time only. It is never a fill and never reduces the 37 bp floor. Missing evidence, changed terms, drift in feature order or timestamps and incomplete windows cannot pass. The Worker has no training or execution path from this study.

## Reproducing the evidence

Use Node 22.13+ with the lockfile and Python 3.12 with `research/requirements-btc-net.txt`. The offline run only needs the original unmodified BTC checkpoint under `.btc-cache`. Missing input is a hard error. It never fetches data. Run from the repository root.

```sh
npm ci
npm run check:local
python3 research/test_btc_payoff.py
OPENBLAS_NUM_THREADS=1 python3 research/btc_payoff.py
```

The script writes the per-decision comparison and the reproducible research model to `.research/btc-payoff`. A saved development report is in `docs/research/btc-payoff.json`. Reproducing does not publish a model. Exact saved labels are reused by content digest. Archived v1 and v2 inputs are unchanged. Model weights are for the shadow observer only. The held-out calendar is never used by this experiment.

## Operating the observer

The existing serialized BTC coordinator writes one forecast at each 00, 08 and 16 UTC decision time after the closed bars are available. It must finish before the next hour with at least 60 seconds to spare. The last 25 completed hourly bars supply the 12 features. The book must be at most 15 seconds old when scored. The associated result is recorded only after all four subsequent holding bars close. Retries cannot overwrite a forecast or count a result twice. The digest includes the calculation, archive reader, protocol and observer. Changes require a new reviewed study identity. Inconsistent versions block comparisons.

The owner can open **Demo & research → BTCUSDT perpetual → Net return check** to inspect status and switch the historical scenario. The owner-only BTC response adds `payoffStudy`. Its directional four-hour change is a diagnostic over every higher-scoring side, including rejected predictions. It is not a return on a portfolio. When timely paired book snapshots exist, the separate quote diagnostic crosses the entry and exit VWAPs for the nominal 100 USDT sweep and charges the archived taker fee at both ends. It does not add spread again, estimate actual exchange slippage, include stops or grant credit. The quarter-hour stream can end before the hourly window. Missing book pairs stay unavailable and never alter the primary simulation.

After completion, use **Export observations**. The existing owner-only paginated export adds forecast and outcome records at decision hours. Keep the JSON and all account evidence private. Use the original v2 frozen file for control parity. If it is absent, regenerate it from the verified checkpoint using `OPENBLAS_NUM_THREADS=1 python3 research/btc_net.py`. Then run the following command.

```sh
python3 research/btc_payoff.py --forward .private/observations.json
```

The verifier requires 2,352 contiguous archived hours and all 270 forecasts recorded before their modeled entries. It independently recomputes features and checks timed forecasts and market outcomes. It rejects changed inputs, incomplete exports or overwritten results. Only the offline replay computes modeled account returns. Quote-pair diagnostics are excluded from qualification. Exports are local copies, not third-party proof of archive authenticity.

For verified position exports, `npm run audit:bitget -- .private/session.json` adds per-symbol cost evidence to the existing offline reconciliation. Use the original [export schema](btc-net-operations.md). Matched positions are the unit of analysis. Costs include spread, signed slippage, fees and signed funding. A missing quote on any fill suppresses the execution breakdown for that symbol. The median and 90th percentile use nearest ranks on round trips. Midpoint attribution never changes realized fill P&L or updates the model automatically.

No new tables, bindings, paid service, Cron schedule, exchange permission or account key is needed. Rolling back the study requires reverting its integration and UI together while keeping the independent storage records, active monitoring, owner checks and admission lock. Never delete the v2 archive to restart a weak window.
