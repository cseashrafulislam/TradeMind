# Flexible futures research wallet — 2026-12-18

Research only. The existing dashboard already supports arbitrary USDT budgets (1–100 with up to two decimals). This change removes the two-value restriction in the historical futures research tool; it does not change live or exchange-demo execution, validation gates, leverage, or risk settings.

## Reproduce with existing validated cache

```bash
python3 scripts/futures-wallet-research.py path/to/verified-cache report.json --budget 23.75
python3 scripts/futures-wallet-research.py path/to/verified-cache report.json --budget 10 --budget 12.50 --budget 17.35 --budget 23.75 --budget 33.33 --budget 40 --budget 49.99 --budget 50 --summary-only
```

Omitting --budget preserves the original 10/50 comparison for backward compatibility. Repeating it compares separate virtual wallets, never combines the amounts. Valid initial capital is 10–50 USDT inclusive, cent precision. All sizing and accounting use Decimal; numeric report metadata is for display. The original report reproduced byte for byte.

## Same cached historical evidence (not new out-of-sample data)

- 8 coins, 60 evaluation days after 20 warm-up days; identical source hashes to the prior report.
- 8 initial wallets × 5 strategies × 3 modeled costs × 3 overlapping windows = 360 scenarios; 0 of 40 wallet/strategy combinations passed the full diagnostic gate.
- The table shows the same predefined short breakout strategy for all budgets; the best historical result is not a recommendation.

| USDT | Base net USDT | Base trades | Stress net USDT | Stress trades |
|---:|---:|---:|---:|---:|
| 10.00 | +0.0000 | 0 | +0.0000 | 0 |
| 12.50 | +0.0000 | 0 | +0.0000 | 0 |
| 17.35 | +0.0000 | 0 | +0.0000 | 0 |
| 23.75 | -0.3638 | 2 | -0.1934 | 1 |
| 33.33 | +0.2274 | 11 | -0.2545 | 7 |
| 40.00 | -0.4124 | 16 | -0.3762 | 13 |
| 49.99 | +0.0086 | 17 | -1.3380 | 17 |
| 50.00 | +0.0086 | 17 | -1.3380 | 17 |

Zero trades means no qualifying order, not profitable execution. Exchange minima, fee reserve, position rounding and risk sizing can block trades for any budget. No leverage increase to bypass these limits.

Historical simulation only, fixed non-PI/BTC currently listed universe and previously observed market era; no independent future validation. Current contract rules applied retrospectively; actual size rules/ticks/fees/account eligibility may differ. Actual public historical funding rates, modeled settlement mark prices and synthetic spread/slippage. Fixed 1x notional cap and conservative margin-distress check are not exact venue liquidation. Intrabar path and order book unavailable; stops simulated, adverse worst scenario uses candle extreme. Full and half windows overlap. No borrowed leverage above 1x, account access, actual order or automatic model promotion.
