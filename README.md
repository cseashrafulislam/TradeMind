# TradeMind

Private Bitget Spot market research and paper-trading project. No real orders, credentials, leverage or guaranteed returns.

## Agreed scope
- Bangladesh time (Asia/Dhaka): scan 10:00–02:00; no new entries from 01:30; monitor an existing position until closed even outside the session.
- Dynamic shortlist of 3–5 eligible USDT spot pairs, not a fixed watchlist.
- $2–$200 virtual capital; one open position; initial per-trade risk budget 1% and daily loss budget 2%, neither a guaranteed maximum loss.
- Deterministic indicators and risk filters decide paper signals; optional AI only explains them.
- Telegram and private web dashboard planned. Free-tier first; actual resource usage must be measured.

## Current branch
Initial experimental strategy foundation: closed-candle validation, EMA/RSI/ATR, momentum and volume rules, cost-adjusted return, risk sizing, entry schedule, and regression tests. Rules and targets are hypotheses, not demonstrated predictive signals. No scanner, live data ingestion, persistence, actual paper execution, notifications, hosting or backtest runner yet.

Run tests locally using Node.js 22.6+:
```sh
npm test
```
No third-party dependencies for the foundation.

## Next implementation milestones
1. Complete historical replay and out-of-sample validation using the same versioned engine. Model spreads, fees, precision, delayed fills, missing bars, and delistings; avoid look-ahead and selection bias.
2. Bitget public REST scanner with coarse universe filter, deep analysis of 3–5 symbols and stale-data rejection. Check live exchange limits and instrument constraints before deployment.
3. D1 atomic paper accounting, idempotent signal and fill handling, per-session loss controls, position monitor (including after 02:00), Telegram outbox and retries. Fail closed on stale data. Never assume a notification means a real fill.
4. Private mobile dashboard, Cloudflare Access, optional quota-limited Workers AI explanations and push notifications. No authenticated trading API or execution integration.

## Validation gate
At least 150 closed paper trades, independent out-of-sample evidence, positive net expectancy, profit factor above 1.3, and acceptable drawdown before considering any live use. These thresholds do not prove future profitability. Verify local legal requirements. This is a research tool, not financial advice.
