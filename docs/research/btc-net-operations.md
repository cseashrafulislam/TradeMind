# BTC net v2 research and accounting

**NO TRADE. This package has no trading approval.** Apply the source only in an isolated checkout. No workflow, migration, deployment, order, key rotation or position reset is required to check it. The release guard in `apps/worker/admission.mjs` is unchanged. Open positions and unresolved intents must still be monitored. A changed local source tree has no effect on a running Worker.

## Results from the original development period

| 100 USDT reference | Gross signal with v1 fills | Same signal after new veto |
|---|---:|---:|
| Base net | −0.216938922 (8) | −0.216938922 (8) |
| Double cost and adverse stop | −0.343058788 (8) | −0.343058788 (8) |
| One extra hour of delay | −0.025778776 (5) | −0.063860920 (4) |

The 3 new vetoes overlapped old execution rejections at base cost. No additional base loss was prevented. The delayed replay lost a further 0.038082144 USDT. The base difference interval is exactly zero on the reused days. This gives no evidence of generalizable improvement. Do not select a new threshold from these dates. The net estimation heads are offline research coefficients only. The UI shows the rejected comparison. Existing exits and the BTC v1 policy remain frozen.

## Offline checks

Use Node 22.13+ and Python 3.12. The package lock pins the local verification toolchain. Install the locked Node dependencies once with `npm ci` and the CPU libraries in `research/requirements-btc-net.txt` into an isolated Python environment. The original v1 deep-learning packages are unnecessary for the new offline comparison.

1. `npm run check:local` runs JS tests, Vite, a Wrangler dry build, and local in-memory Worker authentication and pagination checks with external requests denied.
2. `python research/test_btc_net.py` and `python research/test_demo_import.py` run synthetic tests. `python research/test_btc.py` runs the existing BTC invariants.
3. The supplied frozen folder is the input to forward scoring. For a separate integrity reproduction use `python research/btc_net.py --cache .btc-cache --out .research/reproduction` with the original private checkpoint. Never overwrite the frozen forward artifact. Bitget hours are sliced before 2026-09-01 UTC. Binance reference ZIP files are used only if a Parquet reader is unavailable. Label files are reused by digest. No market download, pickle loading or threshold search occurs.
4. The historical scripts in the repository may have other behavior. Do not invoke the old download, research-dispatch or deployment workflows for this review. All four Actions triggers in this copy are manual only.

## Demo account reconciliation

Keep raw owner files outside the repository or in the ignored `.private/` directory. Never include credentials. This is an offline reader for one-way, isolated linear USDT futures. The source must cover one account and the same closed time range on both sides. Obtain all pages first and preserve identifiers as text. No private Bitget API is called. Spot, hedge-mode, dividend, rebate, unsupported fee currency, incomplete export, mismatched side and ambiguous cases block reconciliation.

For a pair of complete CSV, single-sheet XLSX or JSON files using the Bitget V3 fields, the command is `python scripts/demo-export.py .private/fills.csv .private/positions.csv --fees POSITIVE_COST --complete-demo-export`. Select SIGNED when the fee per fill is a debit with negative sign. The positive cost convention in the sample describes the fill file only. Position fee totals are signed. A JSON array or a successful V3 response with no continuation is accepted. Human-readable exchange column names must first be mapped to the source fields with confirmed units. The reader does not guess dates or missing information.

- Fill fields include execId, orderId, symbol, category, side, tradeSide, createdTime, execPrice, execQty and feeDetail or feeCoin plus fee. Only open and close are supported. Optional positionId, clientOid and execValue are checked where available.
- Position fields include positionId, symbol, category, marginCoin, holdMode, marginMode, posSide, createdTime, updatedTime, openTotalPos, closeTotalPos, openPriceAvg, closePriceAvg, cumRealisedPnl, netProfit, openFeeTotal, closeFeeTotal, cashDividend and totalFunding.
- Times are UTC milliseconds. Use decimal strings and unchanged identifiers. Mixed modes cannot be combined. Rounding differences above 0.00000001 USDT or price units block the match. Matched fills and position totals cannot establish the completeness of the source. An incomplete export must not be marked complete.
- For the optional equity bridge and recorded quotes, use `node scripts/reconcile-bitget.mjs .private/session.json`. The shape is illustrated in `tests/fixtures/bitget-demo-synthetic.json` using fictitious data. Provide opening and closing USDT balances, signed transfers with unique IDs, and confirm flat boundaries. Exclude periods with outstanding exposure from this bridge. An omitted bridge stays explicitly unverified. Quotes must be recorded before submission. Spread and slippage explain execution relative to those quotes and are never deducted twice. A missing quote leaves attribution unavailable.

## Cloudflare operation after a separately authorized deployment

The existing quarter-hour Cron and serial BTC coordinator collect the preceding complete Bitget market and mark bars, Binance USD-M futures reference bars and contract and book observations at decision slots. The original v1 ticker and v2 study have separate status. The new data uses the `btc-net-v2:` key prefix. A failed hour can retry within the hour. The system never fabricates a missing decision from later data. A 15-second book expiry, 60-second minimum entry margin, 8-day warm-up, 90-day evaluation and 96-row pages bound processing. Archive completion does not authorize trading.

No extra Cron, database migration, paid storage or model inference is needed by this change. The Worker does no training. The per-hour public requests, storage operations, CPU and actual API availability still require deployment-specific measurement. A geographic restriction, rate limit, delayed publication or stale book must stay visible. A gap or version mismatch blocks forward conclusions. A 90-day sample is insufficient by itself for admission.

Owner-only GET `/api/research/btc` reports netStudy status. GET `/api/research/btc-net` returns the latest 96 hours for the owner. Older pages use the response's before cursor. The dashboard exports one checked JSON. For a completed window, run `python research/btc_net_forward.py .private/observations.json --out .research/btc-net-v2` with the matching frozen.json. It checks data continuity, captured source times, depth, rule identifiers and code digests. Missing records block evaluation. Output includes both lanes, fee and execution attribution and a signed account-change comparison. The same result can be rechecked. A different result must not replace the first one.

Paper funding uses signed public settlement rates and the previous completed one-minute mark close as a proxy. No accrual is recognized before the first settlement. A positive long funding rate debits longs and credits shorts for an unambiguous settlement. At an exact boundary only adverse charges are modeled. Older positions without a schedule use an explicitly labeled current-contract fallback. Unresolved funding preserves the triggered quote and blocks settlement. Never reprice a pending exit just because a later quote is more convenient.

For rollback preserve all Durable Object records, D1, owner sessions, open monitoring and the entry veto. Roll back the isolated observation and UI changes only after resolving any pending simulated funding or legacy position. A previous version may interpret these states differently.

## Reference material

- [Bitget V3 fills](https://www.bitget.com/docs/catalog/trading/order-management) and [position history](https://www.bitget.com/legacy-docs/uta/trade/Get-Position-History)
- [Bitget funding history](https://www.bitget.com/legacy-docs/classic/contract/market/Get-History-Funding-Rate) and [mark bars](https://www.bitget.com/legacy-docs/classic/contract/market/Get-History-Mark-Candle-Data)
- [Binance USD-M klines](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Kline-Candlestick-Data)
- [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) and [limits](https://developers.cloudflare.com/workers/platform/limits/)
