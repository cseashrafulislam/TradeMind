# Cost-aware adaptive selection · 19 December 2026 Dhaka

**NO APPROVED STRATEGY.** No paper, demo or live entry authorization. The scanner, models and estimates are exploratory. All dates below are UTC.

## Historical results

[Machine-readable study](adaptive-study-2026-12-18.json) uses the verified frozen Bitget snapshots, including the previously recovered Spot and Futures prefixes. No historical data was downloaded again. The data ends 18 December 2026 at 08:00 (Spot) and 15:00 (Futures). Four-hour signals for both markets use hourly mark, market and settlement observations for Futures executions. Spot training includes older BTC/ETH history. The historical universe still has survivorship bias; the frozen Futures cohort has no BTC.

Spot replay covers 19 December 2024 through 18 December 2026. Futures replay covers 20 November through 18 December 2026. Each policy starts with 100 USDT and uses the same sizing and execution rules. These periods were inspected in prior studies; no new untouched test or prospective performance is claimed. Base, stress, delayed and earlier fixed-rule tests make 36 scenarios. Net USDT equals percentage return for these accounts.

| Market | Policy | Trades | Win % | Gross win | Gross loss | Costs | Net | PF | DD % | Stress net | Delay net | Status |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| SPOT | RULES | 152 | 35.5 | 24.932 | -19.429 | 10.513 | -5.010 | 0.804 | 8.101 | -8.294 | -5.524 | Rejected / insufficient evidence |
| SPOT | SLOW_BREAKOUT | 42 | 31.0 | 6.870 | -9.461 | 1.804 | -4.395 | 0.583 | 6.080 | -6.886 | 1.426 | Rejected / insufficient evidence |
| SPOT | TREND_PULLBACK | 206 | 38.8 | 28.825 | -20.228 | 14.387 | -5.790 | 0.794 | 6.854 | -7.485 | -6.885 | Rejected / insufficient evidence |
| SPOT | RANGE_RECLAIM | 102 | 36.3 | 12.051 | -12.333 | 7.766 | -8.048 | 0.526 | 8.145 | -8.032 | -4.210 | Rejected / insufficient evidence |
| SPOT | ADAPTIVE | 3 | 33.3 | 0.091 | -0.383 | 0.237 | -0.529 | 0.017 | 0.824 | -0.779 | -0.435 | Rejected / insufficient evidence |
| FUTURES | RULES | 11 | 54.5 | 1.399 | -0.669 | 0.437 | 0.293 | 1.369 | 0.884 | -0.081 | -0.529 | Rejected / insufficient evidence |
| FUTURES | SLOW_BREAKOUT | 1 | 100.0 | 1.273 | 0.000 | 0.065 | 1.208 | — | 0.727 | 1.034 | 1.211 | Rejected / insufficient evidence |
| FUTURES | TREND_PULLBACK | 14 | 35.7 | 1.838 | -1.426 | 0.470 | -0.057 | 0.965 | 1.412 | -0.495 | -0.054 | Rejected / insufficient evidence |
| FUTURES | RANGE_RECLAIM | 10 | 90.0 | 2.735 | -0.252 | 0.323 | 2.159 | 8.507 | 0.462 | 1.726 | 1.096 | Rejected / insufficient evidence |
| FUTURES | ADAPTIVE | 0 | — | 0.000 | 0.000 | 0.000 | 0.000 | — | 0.000 | 0.000 | 0.000 | Rejected / insufficient evidence |

### Earlier fixed-rule Futures Range Reclaim diagnostic

| From | Until | Trades | Net | Stress | Delay |
|---|---|---:|---:|---:|---:|
| 2026-09-20T12:00:00.000Z | 2026-10-19T12:00:00.000Z | 12 | 1.188 | 0.221 | 0.547 |
| 2026-10-19T15:00:00.000Z | 2026-11-20T00:00:00.000Z | 12 | 0.176 | -0.757 | -0.559 |

- Cash returned 0%. Spot liquidity-ranked rules lost 5.010%, compared with adaptive selection losing 0.529%. The reduction in loss was 4.481 percentage points, with three trades, PF 0.017, Sharpe −0.421 and a descriptive 95% portfolio return interval of −1.702% to +0.415%. This is still a losing strategy.
- Futures adaptive selection made zero trades in historical evaluation because prior fit and calibration samples were insufficient. The final frozen fit produced an exploratory pullback model for each market. Generalization remains unproven.
- Fixed Futures Range Reclaim produced +2.159% over ten trades (PF 8.507, stress +1.726%, delay +1.096%). In earlier intervals the same fixed rule had +1.188% and +0.176%, but the second interval lost 0.757% under stress and 0.559% under delay. These separately reset accounts do not establish a scalable or independently validated edge. Retain as a research hypothesis.
- Sharpe is absent in the final Futures window (under 30 calendar days). Confidence intervals, fold returns, without-best-trade results and rejection counts are in the JSON. The 2,000 fixed-seed ten-day block draws are descriptive, subject to overlap, sparse outcomes and selection bias. All policies remain rejected for deployment.

## Method

One shared causal four-hour feature and policy engine is used by the offline study and Worker. It requires 121 consecutive closed bars and a valid prior ATR. A shock or extreme volatility prevents new setups. A 20-day channel break uses a four-ATR stop and ten-day exit. A trend-aligned pullback uses a two-ATR stop, four-ATR target and 24-hour maximum hold. A single-sided channel sweep while sideways uses a 1.5-ATR stop, three-ATR target and 24-hour hold. The previously rejected range family is tested with a distinct four-hour regime restriction.

Ridge regression uses seven bounded features from closed bars. Model fit precedes a disjoint 90-day Spot or 30-day Futures calibration slice. Labels touching boundaries are excluded with a four-hour embargo. Minimum fitting and calibration date coverage, interpolation support and four ten-day calibration blocks are required. The model fits gross price outcomes in basis points. Calibration residuals provide an empirical positive-net probability and an uncertainty buffer based on grouped residual means. This buffer is a heuristic, not a proven confidence bound. Cost screening subtracts conservative round-trip fees, spread, modeled slippage and a Futures funding reserve based on the magnitude of the published rate and settlement interval. No advance funding credit. Require positive buffered net under base and doubled costs and empirical positive-net probability above 50%. Rank by buffered net divided by stop distance. No LLM, paid API, new model dependency or runtime training.

Replay sizes from equity and stop distance (0.5% planned risk, 20% max entry capital), applies historical volume caps, rounding, order minimums, next opening prices, stop-first ambiguity and funding. Stress doubles modeled friction and uses adverse stop-bar extremes. Delayed mode waits another four hours. Current exchange specifications and simulated spread/slippage are proxies. No historical order book, partial fills, tiered liquidation, actual order latency or intrabar equity curve. Marked-equity drawdown stops new entries at 8%, but gaps can overshoot.

## Worker integration

The existing opportunity scanner runs every 30 minutes per market. It analyzes up to four liquidity-ranked pairs per scan, with eight cached symbols per market and a 96,000-character ASCII cache limit. Closed-candle caches are reused within the same four-hour period and only missing bars plus overlap are requested subsequently. At most four extra public candle requests per scan. Churn or missing history may require a full 123-row request. Data, metadata, quote freshness, price collar, stress, empirical edge and budget/size gates fail closed. A modeled capacity is a research cap. The recommended quantity remains zero; central admission is unchanged.

The dashboard displays the regime, exploratory candidate, modeled costs, estimated net and buffered estimate, empirical probability, quote expiry and rejection reason. Fixed mode never substitutes a different coin. A fixed coin outside the bounded liquidity group receives an awaiting-analysis status.

The prospective ledger freezes the first snapshot per four-hour candle per market over 90 days. State includes missing slots, model digest and timestamp. Different model digests must use separate revisions. Forecast records retain observed bid/ask, costs and setup metadata including the hold horizon. Cache, snapshot and observation cursor commit together in the coordinator. The ledger records predictions, not executed or settled forward trades. Existing Spot depth shadow simulation remains separate. Owner-only endpoints:

- GET /api/research/adaptive?market=SPOT
- GET /api/research/adaptive?market=FUTURES
- Append &before=<oldest slot> for older observations (12 per response).

No migration, new cron, paid service, credential or order path. Provider usage and actual production observations must be monitored. Independent evidence, at least 150 forward paper trades, adequate regimes and owner approval remain mandatory before considering live execution.

## Verification

```sh
npm test
npm run build
python3 scripts/verify-evidence.py
mkdir -p .wrangler/evidence
tar -xJf docs/research/inputs/bitget-2026-12-18.tar.xz -C .wrangler/evidence
node --experimental-strip-types scripts/adaptive-study.mjs .wrangler/evidence .wrangler/adaptive.json .wrangler/adaptive-models.mjs
```

The full verifier reproduces six historical reports and compares the generated adaptive model artifact byte-for-byte. The 19 December public feed smoke test returned four bounded rows per market. GENUSDT was rejected for incomplete closed history, XRPUSDT for insufficient buffered expected net, and all eight remained NO TRADE. Local HTTPS tests confirmed anonymous 401, owner 200, invalid scope/cursor 400 and blocked demo start 409. These checks do not establish remote forward performance.
