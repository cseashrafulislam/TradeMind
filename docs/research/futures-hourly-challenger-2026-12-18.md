# Hourly futures profit challenger — 2026-12-18

Research only; no promotion or automated orders. Five fixed strategies evaluated using a broader universe and new one-hour market/mark data. The three pair strategies were run first, then two predefined single-position strategies were tested as an exploratory alternative after seeing the pair results. This is not independent forward testing.

## Evidence and reproduction

- 12 coins: ETH, SOL, XRP, DOGE, ADA, LINK, LTC, AVAX, BNB, DOT, BCH, TRX (USDT futures). No PI or BTC.
- 80 calendar days, 20 warm-up days, 60 evaluation days, cutoff 2026-12-18 12:00 UTC. 23,040 market + 23,040 mark hourly candles, 2,880 funding events. Eight prior funding caches reused, four new funding histories obtained. 7,680 overlapping 4H OHLC checks exactly matched the prior cache. No missing candles filled.
- Current contract sizes and tick rules applied retrospectively. V2 history for the older 40 days, V3 recent candles for the latest 40 days. The hourly cache verifies identity, coverage and digest.
- Single leg or near-dollar-neutral pair (10% notional tolerance), 1x, at most 70% gross margin+entry fees, 0.75% planned risk, 1% daily and 3% session drawdown entry lock. Stop execution can exceed risk estimates.
- Pair relative momentum/reversal require 72h return correlation ≥0.5 and seven-day dispersion ≥3%; funding-spread requires trailing 72h spread above modeled round-trip cost. Single direction uses 60% market breadth and seven-day direction; trend confirms 24h return, pullback uses four-hour retracement and latest hourly reversal, minimum stop distance 2%. No future candles used for signals.

```bash
python3 scripts/futures-hourly-data.py path/to/hourly-cache --prior path/to/prior-4h-cache
python3 scripts/futures-pair-research.py path/to/hourly-cache report.json
python3 scripts/futures-pair-research.py path/to/hourly-cache report.json --budget 23.75
```

270 scenarios (6 wallets × 5 policies × 3 costs × 3 overlapping time windows); 0/30 passed the diagnostic gate. Repeat replay exactly matched; originally tested pair results unchanged.

| Wallet | Strategy | Base net return / trades | Stress net return / trades | Worst-stop net return / trades |
|---:|---|---:|---:|---:|
| 10 | RELATIVE_MOMENTUM | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 10 | RELATIVE_REVERSAL | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 10 | FUNDING_SPREAD | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 10 | SINGLE_TREND_72H | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 10 | SINGLE_PULLBACK_48H | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 17.35 | RELATIVE_MOMENTUM | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 17.35 | RELATIVE_REVERSAL | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 17.35 | FUNDING_SPREAD | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 17.35 | SINGLE_TREND_72H | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 17.35 | SINGLE_PULLBACK_48H | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 23.75 | RELATIVE_MOMENTUM | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 23.75 | RELATIVE_REVERSAL | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 23.75 | FUNDING_SPREAD | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 23.75 | SINGLE_TREND_72H | -2.802% / 6 | -2.319% / 4 | -2.771% / 4 |
| 23.75 | SINGLE_PULLBACK_48H | -2.661% / 7 | +0.136% / 5 | +0.056% / 5 |
| 33.33 | RELATIVE_MOMENTUM | -0.930% / 9 | +0.000% / 0 | +0.000% / 0 |
| 33.33 | RELATIVE_REVERSAL | -2.463% / 6 | +0.000% / 0 | +0.000% / 0 |
| 33.33 | FUNDING_SPREAD | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 33.33 | SINGLE_TREND_72H | -2.822% / 6 | -2.941% / 6 | -2.784% / 5 |
| 33.33 | SINGLE_PULLBACK_48H | -2.583% / 10 | -1.960% / 11 | -2.835% / 3 |
| 40 | RELATIVE_MOMENTUM | -2.783% / 12 | -1.928% / 5 | -2.221% / 5 |
| 40 | RELATIVE_REVERSAL | -2.815% / 8 | -1.717% / 4 | -1.788% / 4 |
| 40 | FUNDING_SPREAD | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 40 | SINGLE_TREND_72H | -2.588% / 7 | -2.869% / 6 | -2.654% / 5 |
| 40 | SINGLE_PULLBACK_48H | -2.803% / 9 | -2.701% / 9 | -2.853% / 3 |
| 50 | RELATIVE_MOMENTUM | -2.638% / 18 | -2.549% / 6 | -2.763% / 6 |
| 50 | RELATIVE_REVERSAL | -2.488% / 8 | -2.624% / 7 | -2.851% / 6 |
| 50 | FUNDING_SPREAD | +0.000% / 0 | +0.000% / 0 | +0.000% / 0 |
| 50 | SINGLE_TREND_72H | -0.381% / 14 | -2.956% / 6 | -2.916% / 5 |
| 50 | SINGLE_PULLBACK_48H | -2.842% / 9 | -2.974% / 9 | -2.842% / 3 |

The only positive traded full-window case under stress was the 23.75 USDT single pullback (+0.136%, 5 trades, 1 win), while its base case was -2.661%. This does not imply a robust profitable strategy or a recommended amount. Funding-spread never had adequate estimated edge after cost, and the pair minimum prevented small-capital fills. No zero-trade case is counted as profitable.

## Limitations

Previously inspected calendar period, newly collected hourly candles and four additional futures symbols; not independent forward validation. Current contract minima and conservative modeled execution; 1x each leg, pair strategies approximately equal notional, single strategies use one position, no guaranteed neutrality or stop fill. Both legs use adverse price envelopes when exit timing is uncertain; funding credits omitted on uncertain intrabar exits, stress funding credit/debit haircuts. Cash/no trades is not profit. No order book historical fills, live orders or promotion.

No model or strategy has been enabled on actual funds. Independent future observations are required, not repeated selection against this period.
