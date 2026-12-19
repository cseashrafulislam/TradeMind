# Market context research

**NO APPROVED STRATEGY.** All numbers below are modeled on an already viewed Bitget archive. No independent forward profit or feature promotion. No order access.

## Results

Each run starts with 100 USDT. Net, marked drawdown, stress and delay are percentages. The scenarios are separate replays. The 30 runs overlap.

| Market and filter | Net | Trades | PF | Sharpe | DD | Stress | Delay |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Spot technical | -5.010 | 152 | 0.804 | -0.726 | 8.101 | -8.294 | -5.524 |
| Spot cross | -6.385 | 90 | 0.612 | -1.254 | 8.127 | -7.718 | -5.466 |
| Futures technical | 0.459 | 28 | 1.148 | 0.622 | 1.037 | -0.731 | -1.185 |
| Futures cross | 2.207 | 19 | 2.368 | 2.988 | 1.086 | 1.578 | -0.275 |
| Futures funding and premium | 1.241 | 29 | 1.413 | 1.830 | 1.038 | -0.283 | 0.261 |
| Futures both available filters | 1.662 | 16 | 2.232 | 2.877 | 0.690 | 1.383 | 0.223 |

- Baseline uses the existing RULES portfolio across the three adaptive technical setups. Original 4H timing, turnover priority, precision, min/max size, 0.5% risk, 20% exposure, one position, stop-first pricing, adverse tick rounding and 8% drawdown halt remain. The halt can overshoot, as in Spot. Fees per side have 20/6 bp Spot/Futures floors. Assumed half-spread 5/2.5 bp plus 10 bp slippage. Stress doubles these costs and uses worse stop extremes. Delay is one 4H bar. Futures pay signed historical funding. Historical depth and partial fills are unobserved.
- Cross requires strictly positive directional breadth in a majority of at least five other available archived Spot assets and no opposing BTC or ETH move, excluding the candidate from both checks. Use only 24h changes through the last closed bar. The carry veto rejects paying the most recently settled funding while the previous hourly trade close also trades rich to mark in the candidate direction. This is a trade/mark comparison. Historical mark/index basis is unavailable.
- Spot starts 2024-12-19 00:00 UTC. Futures starts 2026-10-19 15:00 UTC. Both stop at 2026-12-18 08:00 UTC, the overlapping data cutoff. Fixed rules roll forward without refits or resetting equity. Spot windows span 180 days, Futures 20 days, with shorter final windows. Returns for the Futures combination were +0.580%, +0.648%, +0.425%. Positions can cross windows. These are not independent replications. Annualized daily Sharpe over roughly 60 days is fragile.
- The Futures combination increased mean modeled profit per fill from 0.0164 to 0.1039 USDT. Its unadjusted 95% block interval for cumulative net is [-0.00038%, 3.35569%]. The paired change of +1.203 percentage points has an approximate family-adjusted interval of [-1.523, +4.084] points. All eight paired intervals include zero. The 10-day circular bootstrap samples the same calendar blocks for each pair, 10,000 draws with Bonferroni adjustment across this study only. It cannot correct prior research reuse, small samples, selection of surviving instruments, or re-simulate the risk halt.
- Cross-only sensitivity at 12h and 48h left Spot negative. In Futures, 12h failed Sharpe and its first interval, 48h failed delay. No threshold search. No full multi-source historical replay is possible. All other historical groups are marked unavailable. See [outputs](context-study-2026-12-18.json).
- The post-study exit reference uses completed candidate outcomes before cutoff, grouped by policy, market and side with at least 30 examples across 15 dates. The horizon median and tenth percentile gross less current estimated costs are descriptive, conditional on filled setups. They expire after 90 days. No reuse in historical decisions, adaptive weights, acceptance, or training on prospective outcomes.

## Collection and controls

The existing quarter-hour cron passes a compact public snapshot after the frozen forward evaluation. A separate serialized Durable Object stores one immutable slot and its cursor atomically, up to 8,640 slots over 90 days. Missed slots remain missing. Each market is sampled every 30 minutes, up to four candidates. Up to 32 public GET requests per cold Futures pass, five concurrent, bounded body sizes, timeout, no redirects or credential forwarding. Slow secondary data are cached with source-specific lifetimes and become eligible on later passes only. No new cron, D1 schema, AI calls, R2 or order client.

[Node smoke measurements](context-smoke-2026-12-19.json) contain status, ingestion milliseconds and URL per feed. They are independent connectivity checks. One Spot CoinDesk request was rate limited. BLS CPI and employment dates ended before the probe, so calendar coverage fails closed. Local HTTPS Worker verified the outage path when its outbound network was unavailable. Cloudflare delivery needs authenticated observation.

- Bitget announcements, CoinDesk, SEC, Fed monetary releases, BLS CPI and employment feeds. HTTPS publisher allowlist, explicit asset dictionary, publication and first ingestion per version, bounded URL and normalized-title deduplication. Unknown assets remain unresolved. Publisher status is provenance, not proof of a claim. Lexical sentiment, event duration and pre-ingestion move flags are unvalidated warnings. Sources can omit notices or correct articles without changing a headline. No full-text verification or inferred historical stream.
- Bitget REST book and recent prints, open interest, mark/index basis, funding and rotating long/short samples. Depth concentration and changes can flag fragile liquidity. They cannot prove manipulation. A 100 USDT book sweep is illustrative. Snapshots and last-50 prints cannot measure continuous activity or liquidation totals.
- CoinGecko supply, FDV, circulating changes, dominance and untrusted search trends. Blockchair BTC activity, address counts and largest transaction with unknown intent. DefiLlama stable circulating USD changes, chain TVL and Ethereum revenue. Bitcoin Core latest commit is an activity proxy. No attribution of transfers to trades or stablecoin issuance to exchange inflows.
- BLS calendar and Fed decision days use Eastern time. Fed H.10 broad dollar releases, SPY and QQQ Bitget derivatives as equity proxies, Binance Spot confirmation, sector subsets, mapped-basket breadth and rolling BTC correlation. No verified ETF flow totals, standardized unlock calendar, attributed exchange wallet flows, holder concentration, continuous liquidation feed or general social firehose. Asset-level/project coverage is partial.

## Reproduction and forward evaluation

Run offline with installed project research dependencies.

    python scripts/verify-evidence.py

For this diagnostic alone, extract the digest-verified archive to a private directory and run from the repository.

    node scripts/context-study.mjs /tmp/inputs /tmp/context.json /tmp/context-exits.mjs

After two scheduled passes, check owner GET /api/research/context. Store full responses privately, paging backward with before equal to the oldest slot. For /api/research/forward use market=SPOT or market=FUTURES and before equal to the oldest seq. Supply individual JSON pages or arrays of pages.

    node scripts/context-forward.mjs private/context/*.json private/forward/*.json

The script deduplicates exports, requires exact decision, symbol, side, model digest, policy, quote, signal and pre-entry chronology, and rejects conflicting evidence. Late secondary refreshes are excluded. Per lane it attributes identical modeled closes and stress debits to technical, news, flow, futures, macro/fundamentals, cross and combined masks. Missing groups remain unknown. This is conditional attribution with no replacement positions, retraining, counterfactual capital compounding or automatic promotion. Retain missingness and rejected entries in future validation. Run a separate independent portfolio replay with stress, delay and exposure before any approval decision. Preserve the 150 forward paper-trade requirement and separate owner authorization.
