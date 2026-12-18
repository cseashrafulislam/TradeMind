# Bitget profitability audit · 18 December 2026 UTC

**NO APPROVED STRATEGY.** No champion, paper approval or real-money order. [Reproducible results](channel-study-2026-12-18.json) cover all policies, including rejections, benchmark returns, cost components and capital sensitivity. [Earlier evidence](review-2026-12-18.md) covers ML, wallet research and the separate five-day reset diagnostic. The stricter gates below supersede earlier thresholds.

## What changed the outcome

- The existing hourly TradeMind reference on the latest 60 days closed four trades for +0.253889 USDT before its persistent stop on October 22. Stress closed three for +0.063717. The slower research policy earned +1.868997, a descriptive difference of +1.615108 percentage points on 100 USDT. It had different risk, execution and halt rules. A causal improvement cannot be inferred.
- Compared under common research rules, replacing ordinary Futures breakout with failed breakout improved the base result by 0.448 points, still losing 7.613%. Short setups earned +0.931 before costs and lost 2.462 after costs. Longs lost 0.695 before costs and 5.151 after. Together the 143 trades made just +0.236 before friction. Fees 2.441, half-spreads 1.017, slippage 4.068, tick rounding and a small funding credit absorbed the edge. SOL and XRP contributed −4.211 combined. The normal-volatility downtrend subset lost 5.542 in 69 trades. These are exploratory attributions, unsuitable as symbol exclusions.
- Spot failed breakouts lost 2.856 before costs and a further 5.053 in costs. BTC lost 4.171 in 20 trades and PI lost 1.145 in seven. Requiring trend alignment slowed trading to 24 trades and reduced loss to 3.681, with worse per-trade expectancy. Extending the hold or removing the target failed too.
- After observing high turnover losses, we tested a slower channel and then measured volume confirmation separately. BTC/ETH Spot with volume gained 2.604% in the early window and lost 1.753% on exactly the same symbols in the later window. The wider later universe lost 6.390%. Futures had just two Long trades in the earlier period and six Short trades in the later period. Removing the best trade gave −0.172 and −0.008 USDT respectively. The two Futures variants had identical aggregate results, providing no independent confirmation. At 7.50 USDT there were zero slow Futures fills. At 100,000 USDT the volume-constrained slow policy lost 0.474% and 0.043% respectively. These amounts are sensitivity examples.
- A long Spot / short perpetual feasibility screen aligned ten common instruments on 3,590 four-hour closes. Its proxy assumes the premium converges to zero and the preceding seven days of settled funding repeat. The best reading was 40.586 bps against at least 107 bps modeled round-trip cost across both legs. Zero signals cleared that hurdle. No paired execution, borrow, hedging or fill claim.

## Historical results

Each sample starts separately with 100 USDT. Cash returned 0%. All times are UTC and ends exclusive. The later two Spot samples overlap. The two Futures samples have a three-hour gap. Do not pool them. Gross win and loss use price moves before execution costs. Net USDT also equals percentage return for these examples. PF and win rate use net outcomes. CI is the descriptive 95% interval for net USDT per trade.

| Sample and policy | Trades | Win % | Gross win | Gross loss | Costs | Net | PF | MTM DD % | Sharpe | Stress % | CI | Decision |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|
| SPOT_EARLY TREND | 40 | 42.500 | 6.324 | -4.050 | 3.655 | -1.381 | 0.770 | 3.915 | -0.721 | -5.328 | -0.127, 0.065 | Rejected |
| SPOT_EARLY BREAK | 90 | 41.111 | 12.473 | -10.431 | 7.895 | -5.852 | 0.601 | 8.166 | -2.087 | -6.998 | -0.118, -0.008 | Rejected |
| SPOT_EARLY RECLAIM | 89 | 46.067 | 12.214 | -9.871 | 7.627 | -5.285 | 0.615 | 6.420 | -1.853 | -8.155 | -0.125, 0.012 | Rejected |
| SPOT_EARLY RECLAIM_TREND | 3 | 33.333 | 0.572 | -0.515 | 0.281 | -0.223 | 0.687 | 0.709 | -0.318 | -0.686 | -0.372, 0.489 | Rejected |
| SPOT_EARLY RECLAIM_12 | 80 | 36.250 | 12.073 | -10.648 | 6.876 | -5.451 | 0.632 | 6.849 | -1.708 | -7.995 | -0.142, 0.013 | Rejected |
| SPOT_EARLY RECLAIM_TIME | 89 | 46.067 | 12.180 | -9.834 | 7.610 | -5.264 | 0.615 | 6.602 | -1.762 | -8.534 | -0.127, 0.016 | Rejected |
| SPOT_EARLY SLOW | 18 | 38.889 | 5.181 | -3.302 | 0.832 | 1.047 | 1.277 | 2.532 | 0.510 | -0.267 | -0.216, 0.382 | Rejected |
| SPOT_EARLY SLOW_VOLUME | 15 | 40.000 | 5.501 | -2.197 | 0.700 | 2.604 | 2.013 | 1.094 | 1.267 | 1.291 | -0.158, 0.536 | Rejected |
| SPOT TREND | 122 | 35.246 | 16.686 | -15.985 | 8.942 | -8.240 | 0.615 | 8.240 | -1.687 | -8.199 | -0.121, -0.013 | Rejected |
| SPOT BREAK | 76 | 34.211 | 11.149 | -12.514 | 5.621 | -6.986 | 0.564 | 8.045 | -1.519 | -8.236 | -0.177, -0.015 | Rejected |
| SPOT RECLAIM | 73 | 31.507 | 8.735 | -11.591 | 5.053 | -7.909 | 0.470 | 8.006 | -1.766 | -8.084 | -0.174, -0.038 | Rejected |
| SPOT RECLAIM_TREND | 24 | 25.000 | 1.784 | -3.529 | 1.936 | -3.681 | 0.243 | 3.908 | -1.884 | -5.418 | -0.240, -0.059 | Rejected |
| SPOT RECLAIM_12 | 78 | 33.333 | 10.711 | -13.197 | 5.448 | -7.934 | 0.529 | 8.046 | -1.630 | -8.483 | -0.168, -0.027 | Rejected |
| SPOT RECLAIM_TIME | 70 | 31.429 | 7.995 | -11.177 | 4.796 | -7.978 | 0.442 | 8.075 | -1.724 | -7.987 | -0.181, -0.038 | Rejected |
| SPOT SLOW | 38 | 23.684 | 5.735 | -10.442 | 1.552 | -6.259 | 0.457 | 8.047 | -1.304 | -6.482 | -0.296, -0.022 | Rejected |
| SPOT SLOW_VOLUME | 37 | 24.324 | 5.063 | -9.873 | 1.580 | -6.390 | 0.419 | 8.175 | -1.345 | -6.477 | -0.296, -0.039 | Rejected |
| FUTURES TREND | 107 | 28.037 | 7.397 | -9.536 | 5.966 | -8.105 | 0.401 | 8.196 | -9.012 | -7.946 | -0.120, -0.031 | Rejected |
| FUTURES BREAK | 106 | 31.132 | 8.327 | -10.554 | 5.834 | -8.061 | 0.438 | 8.061 | -8.647 | -8.398 | -0.110, -0.044 | Rejected |
| FUTURES RECLAIM | 143 | 41.259 | 13.479 | -13.243 | 7.849 | -7.613 | 0.570 | 8.298 | -7.463 | -7.428 | -0.076, -0.029 | Rejected |
| FUTURES RECLAIM_TREND | 16 | 31.250 | 0.891 | -1.826 | 0.918 | -1.853 | 0.239 | 2.060 | -5.152 | -2.965 | -0.207, -0.037 | Rejected |
| FUTURES RECLAIM_12 | 132 | 33.333 | 14.432 | -15.230 | 7.219 | -8.017 | 0.595 | 8.050 | -6.711 | -8.472 | -0.103, -0.019 | Rejected |
| FUTURES RECLAIM_TIME | 115 | 40.870 | 9.642 | -10.577 | 6.398 | -7.333 | 0.487 | 8.037 | -8.274 | -7.888 | -0.091, -0.036 | Rejected |
| FUTURES SLOW | 6 | 50.000 | 2.802 | -0.745 | 0.188 | 1.869 | 3.202 | 1.251 | 2.630 | 1.706 | -0.224, 1.149 | Rejected |
| FUTURES SLOW_VOLUME | 6 | 50.000 | 2.802 | -0.745 | 0.188 | 1.869 | 3.202 | 1.251 | 2.630 | 1.706 | -0.224, 1.149 | Rejected |
| SPOT_MATCHED TREND | 90 | 32.222 | 9.487 | -9.359 | 7.851 | -7.723 | 0.462 | 7.754 | -2.189 | -8.343 | -0.139, -0.030 | Rejected |
| SPOT_MATCHED BREAK | 89 | 35.955 | 10.797 | -9.972 | 8.281 | -7.456 | 0.505 | 8.011 | -1.870 | -8.364 | -0.143, -0.024 | Rejected |
| SPOT_MATCHED RECLAIM | 81 | 29.630 | 8.744 | -9.757 | 7.137 | -8.149 | 0.428 | 8.246 | -2.103 | -8.248 | -0.157, -0.039 | Rejected |
| SPOT_MATCHED RECLAIM_TREND | 10 | 20.000 | 0.682 | -0.878 | 1.004 | -1.200 | 0.209 | 1.200 | -1.288 | -2.038 | -0.249, 0.005 | Rejected |
| SPOT_MATCHED RECLAIM_12 | 66 | 30.303 | 7.762 | -10.177 | 5.748 | -8.162 | 0.419 | 8.259 | -2.113 | -8.014 | -0.192, -0.049 | Rejected |
| SPOT_MATCHED RECLAIM_TIME | 79 | 29.114 | 8.194 | -9.222 | 6.963 | -7.990 | 0.414 | 8.087 | -1.976 | -8.701 | -0.156, -0.038 | Rejected |
| SPOT_MATCHED SLOW | 27 | 29.630 | 5.795 | -5.967 | 1.489 | -1.661 | 0.762 | 3.690 | -0.449 | -4.387 | -0.244, 0.144 | Rejected |
| SPOT_MATCHED SLOW_VOLUME | 27 | 29.630 | 5.723 | -5.997 | 1.480 | -1.753 | 0.749 | 3.698 | -0.481 | -4.478 | -0.246, 0.138 | Rejected |
| FUTURES_EARLY TREND | 59 | 32.203 | 3.583 | -5.122 | 3.181 | -4.720 | 0.341 | 5.035 | — | -8.011 | -0.104, -0.053 | Rejected |
| FUTURES_EARLY BREAK | 79 | 37.975 | 6.750 | -7.180 | 4.088 | -4.518 | 0.530 | 5.093 | — | -7.380 | -0.114, 0.001 | Rejected |
| FUTURES_EARLY RECLAIM | 87 | 37.931 | 8.253 | -8.048 | 4.534 | -4.329 | 0.591 | 4.534 | — | -8.361 | -0.114, 0.027 | Rejected |
| FUTURES_EARLY RECLAIM_TREND | 6 | 50.000 | 0.474 | -0.471 | 0.310 | -0.306 | 0.513 | 0.707 | — | -0.757 | -0.196, 0.125 | Rejected |
| FUTURES_EARLY RECLAIM_12 | 63 | 34.921 | 6.152 | -8.082 | 3.340 | -5.270 | 0.483 | 5.394 | — | -8.061 | -0.141, -0.010 | Rejected |
| FUTURES_EARLY RECLAIM_TIME | 87 | 36.782 | 8.087 | -7.481 | 4.432 | -3.827 | 0.617 | 4.130 | — | -8.221 | -0.106, 0.025 | Rejected |
| FUTURES_EARLY SLOW | 2 | 50.000 | 0.699 | -0.126 | 0.090 | 0.483 | 3.808 | 0.809 | — | 0.412 | — | Rejected |
| FUTURES_EARLY SLOW_VOLUME | 2 | 50.000 | 0.699 | -0.126 | 0.090 | 0.483 | 3.808 | 0.809 | — | 0.412 | — | Rejected |

| Sample | From | Until | Symbols | Bar |
|---|---|---|---:|---|
| SPOT_EARLY | 2023-12-27T04:00 | 2024-12-19T00:00 | 2 | 4h |
| SPOT | 2024-12-19T00:00 | 2026-12-18T08:00 | 12 | 4h |
| FUTURES | 2026-10-19T15:00 | 2026-12-18T15:00 | 12 | 1h |
| SPOT_MATCHED | 2024-12-19T00:00 | 2026-12-18T08:00 | 2 | 4h |
| FUTURES_EARLY | 2026-09-20T12:00 | 2026-10-19T12:00 | 12 | 1h |

## Study design and limits

- Reused the verified Bitget archive. Added 2,196 earlier four-hour bars each for BTC and ETH starting 2023-12-19 via the [public Spot history endpoint](https://www.bitget.com/legacy-docs/uta/public/Get-History-Candle-Data). PI only enters after listing and sufficient history. The two BTC/ETH series cover nearly three years including warm-up. Spot hold uses an approximate 20% BTC allocation including modeled fees and friction. No matching BTC perpetual exists in the frozen Futures cohort.
- Added a 29-day prefix of hourly Bitget market and mark bars per perpetual. Earlier funding was incomplete. The first 20 days are reserved for indicator history, then nine days of complete funding join the original 20-day warm-up. Every settlement in the resulting 29-day trading interval must exist. No missing rates are imputed. Both compressed prefixes have locked uncompressed digests. Sources use Bitget V2 public mix history-candles, history-mark-candles and history-fund-rate. Historical universe membership, delistings and past contract-rule changes remain unverified.
- TREND uses the 12/48 bar moving-average cross. BREAK closes beyond the previous 20-bar channel. RECLAIM sweeps just one boundary and closes inside the channel. TREND suffix requires direction aligned with a move of at least one prior ATR from the 48-bar mean. HIGH means ATR above 2% of price. Fast rules use a 1.5 ATR stop, 3 ATR target and six bars. RECLAIM_12 doubles duration. RECLAIM_TIME removes only the profit target. SLOW breaks a 20-day channel with four bar-ATRs of stop distance and a ten-day time exit. SLOW_VOLUME additionally requires volume above the prior 20-day mean.
- Only closed bars determine signals and rank by preceding turnover. One position, 1× notional leverage, 0.5% planned risk, 20% equity ceiling including entry fees, and 0.1% of minimum recent base volume. Next open, 1% price collar, quantity and tick rounding, order minimums and maximums, no partial fills, adverse stop gaps, stop before target, and one bar for reconciliation. No entry if the full horizon cannot fit. A breach of 8% observed drawdown blocks further entries. A gap or existing exposure can overshoot. This research harness does not model liquidation tiers, queue priority, actual historical depth, network fills or intrabar equity extrema. Drawdown samples open positions at bar-end marks, and realized equity at exit. Current specification constraints are proxies.
- Spot applies at least 20 bps taker fee, 5 bps half-spread and 10 bps slippage each way. Stress doubles fees and uses 12.5 and 25 bps respectively. Futures uses contract taker fees, 2.5 and 10 bps, doubled in stress. Mark triggers approximate execution, with adverse stop-bar extremes in stress. Funding uses the actual settlement series and mark close, suppressing uncertain exit-bar credits. DELAY shifts entry one extra bar. Stress or delay can change fills, sizing and halt dates. Execution costs include fees, modeled spread and slippage and tick rounding less signed funding.
- Daily equity returns include idle days and zero cash yield. Sharpe uses 365 days and is omitted below 30 days. Four chronological subperiods measure marked equity returns. A fixed-seed circular seven-day bootstrap of realized net P&L and counts uses 10,000 draws. Omit intervals if more than 5% of draws contain no trades. The lower-bound screen also divides the 2.5% tail by 120 policy/sample/budget combinations. Sparse tail estimates, early halts, overlapping samples, later strategy design and prior searches preclude confirmatory inference. No reranking by test returns. No new ML training on these dates.
- Require positive net with PF at least 1.50, meaningful Sharpe at least 1.50, MTM drawdown at most 8%, positive stress and delay, positive adjusted lower bound, positive windows and profit without the best trade. Under 50 trades triggers an additional sparse-data warning. No count establishes independence. Untouched prospective validation is still missing. At least 150 forward paper closes in a frozen version, adequate duration across regimes, execution validation and separate owner approval remain mandatory before live consideration.

## Forward research

The existing scheduled Spot scan now records a separate 90-day study, version `spot-depth-30m-v1`. The hypothesis asks whether the liquidity-ranked leader with bid size at least twice ask size and spread at most five bps covers crossing the book over approximately 30 minutes. No additional exchange requests, credentials, new cron, schema, paid service or order permissions. Reference simulation starts at 100 USDT with at most 10% allocated and 10% quoted size, 10 bps adverse price slippage per side and taker fees floored at 20 bps. Realized drawdown of 8% halts entries. An illiquid or missing quote leaves the hypothetical position unresolved until a feasible exit. Late exits remain in the record. No historical quote imbalance is inferred.

Read the owner-authenticated `GET /api/research/shadow` and page backwards using `?before=<oldest slot>` (48 records per page). Check state, missing slots, rejected observations, any unresolved position and late exits. The coordinator serializes updates and stores each observation and cursor together. The state is realized simulated equity, with open debit disclosed separately. Do not count these exploratory records as forward paper acceptance for any strategy. A code or universe change requires a new version and evaluation window. The protocol never promotes or enables trading.

## Offline verification

Follow the [dependency instructions](review-2026-12-18.md#offline-reproduction), then run from the root. The complete verifier reproduces all five reports. The last command runs the study separately with an optional decimal budget. Prefix collectors are archival tools only. The current public funding archive will eventually age out.

```sh
python3 scripts/verify-evidence.py
mkdir -p .wrangler/evidence
tar -xJf docs/research/inputs/bitget-2026-12-18.tar.xz -C .wrangler/evidence
node --experimental-strip-types scripts/channel-study.mjs .wrangler/evidence .wrangler/channel.json 100
```
