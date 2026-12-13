# TradeMind — private paper-trading market intelligence

Single-owner, Bitget USDT Spot research dashboard. No private exchange API, no actual exchange order, no leverage. Signals and P&L are simulated. No promise of profit.

## Included
- Dynamic coarse market scan of all public tickers; detailed closed 1-minute candle analysis for at most five coins. EMA, RSI, ATR, MACD, 5m/15m confirmation from complete aggregated candles, breakout and volume rules; liquidity, fee, spread, minimum-order and risk filters.
- Asia/Dhaka schedule: 10:00–02:00; entries stop at 01:30. One simulated position; monitor continues outside session. WebSocket ticker triggers with 15-second REST fallback; alarms and Cron recover after eviction. No guarantee of a specific response time or continuous coverage on free quotas.
- Integer micro-USDT ledger, decimal quantity/price arithmetic, unique open-position constraint, atomic SQL triggers for paper BUY/SELL and outbox, session loss budget, two consecutive losses stop entries. Fee charged conservatively in quote currency. Cost and sell proceeds are authoritative. Actual trade results can differ.
- React dashboard, signal/position/history views, Telegram retry outbox, optional on-demand Workers AI explanations. AI never decides. Telegram delivery is at least once, duplicate messages are possible after ambiguous timeouts. A stepped trailing stop persists favorable bid peaks after 1R. No browser push in this release.
- Historical single-symbol OHLC replay and unit tests. Historical spreads, depth, volume and fees are assumptions; not a validated market-wide strategy. Entry/exit model deliberately conservative, but gap risk, book depth, delistings and missed ticks require further research.
- Private Cloudflare Access JWT validation and owner email allowlist; fail closed if unconfigured. No public API or frontend bypass in production.

## Browser-only deployment (recommended)

No installation on your PC. Follow [Cloudflare browser deployment](docs/cloudflare-browser-setup.md). Cloudflare Workers Builds runs the tests, Vite build, D1 migrations and Wrangler deploy on its own build infrastructure. GitHub `main` is the only deployment branch. Runtime Access and AI configuration is kept in the Cloudflare dashboard, not blank defaults in Wrangler.

## Optional CLI setup (Node 22.13+)
1. Clone this repository, run `npm install`, `npm test`, `npm run build`.
2. `npx wrangler login` then `npx wrangler d1 create trademind`. Replace the zero database_id in wrangler.toml with the returned ID.
3. Set INITIAL_CAPITAL (2–200 USDT) before first initialization. It is immutable once the account exists. Set SCAN_LIMIT=3–5, fee and slippage assumptions as needed. Default is 10 virtual USDT. Risk parameters are unvalidated hypotheses, not guaranteed loss caps.
4. Create a Cloudflare Zero Trust Access application protecting the Worker hostname (or custom domain). Allow only the owner's verified email. Set ACCESS_ISSUER (https://YOUR-TEAM.cloudflareaccess.com), ACCESS_AUD (application AUD), ACCESS_EMAIL in Cloudflare runtime variables. Do not expose an unprotected alternative hostname; the Worker independently checks signed JWT claims. Set workers_dev=false if using a protected custom domain.
5. Optional Telegram: create bot with BotFather, open a chat with it, obtain the intended chat ID. Set `npx wrangler secret put TELEGRAM_TOKEN` and `npx wrangler secret put TELEGRAM_CHAT_ID`. Never commit bot tokens. Optional AI: choose a currently available Cloudflare text model and set AI_MODEL; daily request count is capped but neuron quota is not guaranteed.
6. Run `npm run db:remote` then `npm run deploy`. Cron initializes the database/account. Verify scheduled events, public API responses and outbox delivery. Dashboard refreshes every 10s; stop/target monitoring uses WebSocket best effort + periodic REST. Monitor Worker/DO/D1 quotas. If free limits are exceeded, reduce workload or deliberately upgrade; no automatic paid upgrade.
7. For local UI/worker development, apply `npm run db:local`. Configure Access for a test environment, or use a local-only .dev.vars LOCAL_DEV_TOKEN and an HTTP client sending x-local-dev-token to localhost (do not configure this in production). `npm run dev`. Cron can be invoked by Wrangler's --test-scheduled development option; see official Wrangler documentation. No live orders exist.

## Backtest
`npm run backtest -- candles.json 10 20 1 6 1000000`
JSON input: {"symbol":"BTCUSDT","candles":[{"ts":1760000040000,"open":100,"high":101,"low":99,"close":100,"volume":500}, ...]}.
Supply at least 361 contiguous closed 1-minute candles sorted in ascending UTC millisecond order. Positional arguments: initial USD, assumed spread bps, minimum quote size, quantity precision, assumed 24h quote volume. Uses next candle open; if both stop/target touch within same candle, stop wins. Open position at end is reported, not silently closed. Drawdown is closed-trade equity only, not full mark-to-market drawdown.

## Operational limits and validation
Free tier is a target, not a guarantee. Check Bitget availability and API terms, Cloudflare limits, monitoring gaps, D1 read/write budgets and DO usage. Monitor errors and stale status. The market scan uses the documented Classic v2 public endpoints and v2 ticker WebSocket. New-listing detection is not authoritative because openTime is deprecated; stable/leveraged-token exclusion is heuristic. Full market-wide historical replay, browser push, manual actual fill tracking and full marked equity reports are not included yet. Existing paper positions are not real positions. No real trading functionality should be enabled without separate design and legal review.

Before relying on results: at least 150 closed paper trades across market regimes, out-of-sample and walk-forward replay, positive after-cost expectancy, profit factor >1.3, acceptable full marked drawdown, verified data freshness and recovery, and no accounting invariant violations. No threshold guarantees future returns.

Docs: https://www.bitget.com/docs/classic/catalog?tab=spot ; https://developers.cloudflare.com/workers/platform/limits/ ; https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
