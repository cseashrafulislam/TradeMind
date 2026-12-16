# TradeMind — private paper-trading market intelligence

Single-owner, Bitget USDT Spot research dashboard. No private exchange API, no actual exchange order, no leverage. Signals and P&L are simulated. No promise of profit.
## Included
- Dynamic coarse market scan of all public tickers; detailed closed 1-minute candle analysis for at most five coins. EMA, RSI, ATR, MACD, 5m/15m confirmation from complete aggregated candles, breakout and volume rules; liquidity, fee, spread, minimum-order and risk filters.
- Asia/Dhaka schedule: 10:00–02:00; entries stop at 01:30. One simulated position; monitor continues outside session. WebSocket ticker triggers with 15-second REST fallback; alarms and Cron recover after eviction. No guarantee of a specific response time or continuous coverage on free quotas.
- Integer micro-USDT ledger, decimal quantity/price arithmetic, unique open-position constraint, atomic SQL triggers for paper BUY/SELL and outbox, session loss budget, two consecutive losses stop entries. Fee charged conservatively in quote currency. Cost and sell proceeds are authoritative. Actual trade results can differ.
- React dashboard, signal/position/history views, Telegram retry outbox, optional on-demand Workers AI explanations. AI never decides. Telegram delivery is at least once, duplicate messages are possible after ambiguous timeouts. A stepped trailing stop persists favorable bid peaks after 1R. No browser push in this release.
- Historical single-symbol OHLC replay and unit tests. Historical spreads, depth, volume and fees are assumptions; not a validated market-wide strategy. Entry/exit model deliberately conservative, but gap risk, book depth, delistings and missed ticks require further research.
- Private single-owner HTTPS login using an encrypted Worker password secret, HMAC-derived opaque D1 session tokens, 12-hour sessions, logout revocation and persistent login throttles. No Zero Trust, registration, or authentication bypass.

## Browser-only deployment (recommended)

No installation on your PC. Follow [Cloudflare browser deployment](docs/cloudflare-browser-setup.md). Cloudflare Workers Builds runs the tests, Vite build, D1 migrations and Wrangler deploy on its own build infrastructure. GitHub `main` is the only deployment branch. Runtime owner authentication and AI configuration is kept in the Cloudflare dashboard, not blank defaults in Wrangler.

## Optional CLI setup (Node 22.13+)
1. Clone this repository, run `npm install`, `npm test`, `npm run build`.
2. `npx wrangler login` then `npx wrangler d1 create trademind`. Replace the zero database_id in wrangler.toml with the returned ID.
3. Set INITIAL_CAPITAL (2–200 USDT) before first initialization. It is immutable once the account exists. Set SCAN_LIMIT=3–5, fee and slippage assumptions as needed. Default is 10 virtual USDT. Risk parameters are unvalidated hypotheses, not guaranteed loss caps.
4. In Worker Settings > Variables and Secrets, set OWNER_USERNAME (Text) and OWNER_PASSWORD (Secret), a password of 6–128 characters, preferably a unique randomly generated password of 24–128 characters. Short or numeric-only credentials are weaker and limited to five attempts per fixed 30-minute window and twelve per UTC day globally, including successful logins. Do not use a common PIN. Do not commit credentials. Open /login after deployment.
5. Optional Telegram: create bot with BotFather, open a chat with it, obtain the intended chat ID. Set `npx wrangler secret put TELEGRAM_TOKEN` and `npx wrangler secret put TELEGRAM_CHAT_ID`. Never commit bot tokens. Optional AI: choose a currently available Cloudflare text model and set AI_MODEL; daily request count is capped but neuron quota is not guaranteed.
6. Run `npm run db:remote` then `npm run deploy`. Cron initializes the database/account. Verify scheduled events, public API responses and outbox delivery. Dashboard refreshes every 10s; stop/target monitoring uses WebSocket best effort + periodic REST. Monitor Worker/DO/D1 quotas. If free limits are exceeded, reduce workload or deliberately upgrade; no automatic paid upgrade.
7. Optional local development requires HTTPS and the same authentication configuration; there is no authentication bypass. Browser-only deployment is recommended.

## Backtest
`npm run backtest -- candles.json 10 20 1 6 1000000`
JSON input: {"symbol":"BTCUSDT","candles":[{"ts":1760000040000,"open":100,"high":101,"low":99,"close":100,"volume":500}, ...]}.
Supply at least 361 contiguous closed 1-minute candles sorted in ascending UTC millisecond order. Positional arguments: initial USD, assumed spread bps, minimum quote size, quantity precision, assumed 24h quote volume. Uses next candle open; if both stop/target touch within same candle, stop wins. Open position at end is reported, not silently closed. Drawdown is closed-trade equity only, not full mark-to-market drawdown.

## Operational limits and validation
Free tier is a target, not a guarantee. Check Bitget availability and API terms, Cloudflare limits, monitoring gaps, D1 read/write budgets and DO usage. Monitor errors and stale status. The market scan uses the documented Classic v2 public endpoints and v2 ticker WebSocket. New-listing detection is not authoritative because openTime is deprecated; stable/leveraged-token exclusion is heuristic. Full market-wide historical replay, browser push, manual actual fill tracking and full marked equity reports are not included yet. Existing paper positions are not real positions. No real trading functionality should be enabled without separate design and legal review.

Before relying on results: at least 150 closed paper trades across market regimes, out-of-sample and walk-forward replay, positive after-cost expectancy, profit factor >1.3, acceptable full marked drawdown, verified data freshness and recovery, and no accounting invariant violations. No threshold guarantees future returns.

Docs: https://www.bitget.com/docs/classic/catalog?tab=spot ; https://developers.cloudflare.com/workers/platform/limits/ ; https://developers.cloudflare.com/workers/configuration/secrets/

## V2 controls and reporting
Apply migration 0004 before deploying the Worker. It preserves existing capital and trades. Owner pause blocks new entries, not exits; a scan already in progress may finish before the serialized pause request returns. Controls can tighten the original 1% per-trade and 2% session loss budgets and raise the score threshold. Revisions are audited and saved on new trades. Marked equity uses modeled liquidation proceeds after costs; stale quotes produce unavailable values. History supports cursor pagination and filters. No live exchange orders or new paid infrastructure. Back up D1 before rollout; require passing PR CI. Rollback: redeploy the prior Worker without dropping 0004; a paused database still rejects entry inserts. Multi-coin replay, depth-aware fills, full historical equity series and PWA remain follow-up work.

## V3 research workspace
- Markets: authenticated on-demand Bitget USDT snapshot (top 100 by volume or search), spread, server-persisted watchlist (20 symbols), closed 1m candles and EMA/RSI/ATR/MACD. This is separate from the trading engine. Snapshots are timestamped; refresh explicitly.
- Performance: 7/30/90 Dhaka calendar days, closed-trade net P&L, wins, fees, daily/coin/exit-reason breakdowns. No accounting mutations.
- Backtests: browser-local web worker, 1–5 independent USDT datasets, 361–10,080 contiguous candles per file. Same deterministic replay as CLI. CLI accepts a single dataset or a JSON array of distinct datasets. No live execution or shared-capital portfolio simulation; historical assumptions are shown in the UI.
- Mobile: responsive navigation and web app manifest; supported browsers can add the site to their home screen. No offline private-data cache/service worker.
- Existing AI explanation and Telegram diagnostics remain unchanged. AI is optional and never drives execution.
- Apply additive migration `0005_watchlist.sql` before using Markets: `npm run db:remote` (after checking the target D1 binding), then deploy. No trading data reset. Verify owner login, markets, analytics, replay and cron/monitor after deployment.

## V4 research console
- Separate 15-minute cron archives recent closed 1m candles from the first five watchlist coins, rotating one coin per invocation; seven-day retention and bounded pruning. Empty watchlist means no collection. Outages or new symbols can leave gaps; no synthetic candles or unlimited historical download. Export JSON from Markets.
- One-minute informational price alerts: max 20 active, one-shot bid-above/ask-below conditions, persistent event history and Telegram retries with claim leases. Telegram can duplicate messages after an ambiguous timeout; the alert event itself is unique. No trades are created.
- Coin AI analysis: Bengali/English explanations of fresh deterministic indicators, using the existing shared UTC daily request cap. No order generation.
- Shared portfolio replay: up to five aligned historical coin datasets, one virtual balance and max one open position; candidates ranked using only previous closed candles. Model assumptions remain visible; no actual universe-selection replay.
- Responsive console, install prompt and 192/512 PNG icons. Installation metadata is public, private screens/API still require owner authentication. No service worker or offline cache of private information.
- Apply `0006_research.sql` and any earlier pending migrations before deploying. Verify both Cron triggers, archive and alert delivery, AI budget, and actual browser installation after deployment. Monitor account-wide D1/Worker/AI usage; free quotas are not guaranteed.

## V5 default: private manual signal assistant
Starting working budget 10 USDT. The default dashboard exposes Dashboard, My Positions, History, Settings. Every minute the Worker analyzes Bitget public market data during the entry window, selects only qualified setups, and monitors actual recorded positions around the clock. User manually buys and sells at Bitget; the app only records fills and sends informational alerts. Actual purchases/sales are isolated from the legacy simulated ledger. One position per symbol, maximum five; only full-position closure supported. The budget is a configurable exposure cap, not a synced exchange balance. Actual fees may be entered; blanks are estimates. Daily net is Dhaka calendar-day realized P&L. No daily profit guarantee; 2% daily loss guard and two consecutive losses stop new suggestions. No automatic exchange orders. Legacy research code is retained; archive and research alerts run only with RESEARCH_AUTOMATION=true. New paper entries are disabled; any old open paper position is monitored separately until closed. Apply migration 0007 before deployment. Verify actual Telegram delivery, fresh market data and manual workflow in production. Alerts are sampled, not tick-guaranteed, and Telegram delivery may duplicate on ambiguous timeout.

Manual assistant session: 10:00–02:00 Asia/Dhaka, with session P&L resetting at 10:00 rather than midnight. Open positions continue to be monitored outside entry hours for safety. Up to three simultaneous new setups share the remaining planning capital and aggregate modeled loss budget; existing positions reserve downside risk. Selling releases the recorded cost for subsequent scans; session losses reduce the budget, profits do not automatically increase the configured exposure cap. One position per coin, maximum five open positions. Actual exchange minimums may prevent three purchases on 10 USDT. Legacy strategy entry window remains unchanged.
