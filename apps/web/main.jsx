import {sessionView} from "./pnl-view.mjs";
import {BtcPayoff} from "./btc-payoff.jsx";
import {BtcRecovery} from "./btc-recovery.jsx";
import btcStudy from "../../docs/research/btc-v1.json";
import Decimal from "decimal.js";
import {validCapital} from "../../packages/strategy/src/capital.mjs";
import React,{useEffect,useState,useRef} from "react";
import {createRoot} from "react-dom/client";
import {InstallApp} from "./research.jsx";
import "./style.css";
const fmt=n=>n==null?"—":Number(n).toLocaleString("en-US",{maximumSignificantDigits:9});
const money=n=>{
 if(n==null||n==="")return "—";
 try{
  const v=new Decimal(n);
  if(!v.isFinite())return "—";
  return (v.isZero()||v.abs().gte(".0001")?v.toFixed(4):v.toSignificantDigits(4).toFixed())+" USDT";
 }catch{return "—";}
};
const time=n=>n?new Date(n).toLocaleString("en-GB",{timeZone:"Asia/Dhaka"}):"—";
async function req(path,options={}){
 const r=await fetch(path,{cache:"no-store",...options});if(r.status===401){location.replace("/login");throw Error("Session expired");}
 const j=await r.json();if(!r.ok)throw Error(j.error||"Request failed");return j;
}
function PositionForm({draft,setDraft,save,busy}){
 if(!draft)return null;
 const sell=draft.action==="sell";
 return <section><h2>{sell?"Confirm actual sale":"Record actual purchase"}</h2><p>{sell?"Enter the actual average fill price after selling the entire recorded quantity in Bitget.":"Buy manually on Bitget first. Enter the actual average fill price and net coin quantity received."}</p><form className="historyfilters" onSubmit={e=>{e.preventDefault();save(draft);}}>
 <label>Coin<input required maxLength={34} disabled={sell||busy} value={draft.symbol} onChange={e=>setDraft({...draft,symbol:e.target.value.toUpperCase()})}/></label><label>Actual unit price (USDT)<input required inputMode="decimal" maxLength={31} value={draft.price} disabled={busy} onChange={e=>setDraft({...draft,price:e.target.value})}/></label>{!sell&&<label>Net quantity received<input required inputMode="decimal" maxLength={31} value={draft.quantity} disabled={busy} onChange={e=>setDraft({...draft,quantity:e.target.value})}/></label>}<label>{sell?"Sale fee":"Purchase fee"} (USDT)<input inputMode="decimal" maxLength={31} value={draft.fee} placeholder="Blank = estimate" disabled={busy} onChange={e=>setDraft({...draft,fee:e.target.value})}/></label><button disabled={busy} type="submit">{sell?"Save sold":"Save bought"}</button><button disabled={busy} type="button" onClick={()=>setDraft(null)}>Cancel</button></form><p className="muted">For a purchase, use the net coin quantity received. Enter total USDT paid minus (average fill price × net quantity) as the fee/cost adjustment if known, including fees deducted in coin. For a sale, enter the fee converted to USDT. Blank fees are estimated; reconcile against Bitget. No exchange order is submitted.</p></section>;
}
function AdaptiveDetails({row}){
 const a=row.adaptive,d=a?.detail,p=d?.prediction;
 if(!a)return <span className="muted">Awaiting research</span>;
 return <><strong>{a.regime?.replaceAll("_"," ")}</strong>{d&&<><small style={{display:"block"}}>{d.policy.replaceAll("_"," ")} · {d.side>0?"Long":"Short"}</small>
 <small style={{display:"block"}}>Cost {fmt(d.cost?.totalBps)} bps · stress {fmt(d.stressCostBps)} bps</small>
 {p&&<small style={{display:"block"}}>Est. net {fmt(p.netBps)} bps · buffered {fmt(p.lowerBps)} bps · empirical win {fmt(p.probability*100)}%</small>}
 <small style={{display:"block"}}>{d.reason.replaceAll("_"," ")}</small></>}
 <small className="muted" style={{display:"block"}}>{a.reason?.replaceAll("_"," ")} {a.rank&&a.capacity?.state==="MODELED_ONLY"?" · Research rank "+a.rank:""}</small></>;
}
function ForwardSummary({state}){
 if(!state)return <p className="muted">Awaiting prospective observations.</p>;
 return <><p className="muted">Frozen forward simulations · independent 100 USDT reference accounts · modeled closed-candle fills, not demo or actual trades. Updated {time(state.checkedAt)}. No approvals.</p>
 <div className="tablewrap"><table><thead><tr><th>Research lane</th><th>Settled</th><th>Net P&amp;L</th><th>Profit factor</th><th>Observed drawdown</th><th>State</th></tr></thead>
 <tbody>{Object.entries(state.lanes).map(([k,a])=><tr key={k}><td>{k.replaceAll("_"," ")}</td><td>{a.trades}</td><td>{money(a.net)}</td><td>{fmt(a.profitFactor)}</td><td>{fmt(a.maxDrawdown*100)}%</td><td>{a.halted?"Risk halt":a.lastReason?.replaceAll("_"," ")||"Waiting"}</td></tr>)}</tbody></table></div></>;
}
function BtcEvidence({budget}){
 const [view,setView]=useState(null),[failed,setFailed]=useState(false),[now,setNow]=useState(Date.now());
 useEffect(()=>{
  let active=true;
  async function update(){
   try{const page=await req("/api/research/btc");if(active){setView(page);setFailed(false);setNow(Date.now());}}
   catch{if(active){setView(null);setFailed(true);}}
  }
  update();
  const refresh=setInterval(update,60000),clock=setInterval(()=>setNow(Date.now()),1000);
  return ()=>{active=false;clearInterval(refresh);clearInterval(clock);};
 },[]);
 const row=view?.rows?.[0],t=row?.sources?.ticker?.data;
 const status=!t?"MISSING":now>view.expiresAt||now<t.at?"STALE":view.status;
 const r=btcStudy.runs["F-ridge"]["100"],m=r.BASE;
 return <section>
  <h2>BTCUSDT perpetual · NO TRADE</h2>
  <p>Read-only research · No approved model</p>
  {failed?<p className="bad" role="alert">Observer unavailable. No current quote.</p>:<>
   <p>15-minute collection · {view?.observer?.status?.replaceAll("_"," ")??"Checking"}
    {row&&<> · {view?.state?.count} captures · {view?.observer?.missingSlots} gaps · Last {time(row.recordedAt)}</>}</p>
   {row&&<p>Quote · {status}{t&&<> · {money(t.last)} at {time(t.at)}</>} · Expires after 15 seconds</p>}
   {!!row?.missing?.length&&<p>Missing at capture · {row.missing.join(", ")}</p>}
   {view?.workerVersion&&<small>Worker version · {view.workerVersion}</small>}
  </>}
  <BtcPayoff state={view?.payoffStudy} failed={failed}/>
  <BtcRecovery state={view?.netStudy} request={req} budget={budget} failed={failed}/>
  <details><summary>Historical BTC v1 · Model and execution assumptions</summary>
   <p>Dec 2021 – Nov 2026 · {fmt(btcStudy.coverage.hours)} Bitget hours · 33 expanding fits complete · Test Sep 2023 – Aug 2026</p>
   <p>Combined Ridge · {m.trades} trades · Win {fmt(m.winPct)}% · PF {fmt(m.pf)} · Sharpe {fmt(m.sharpe)} · Marked drawdown {fmt(m.markedDD)}%</p>
   <p>Gross {money(m.gross)} · Fees {money(m.fees)} · Spread and slippage {money(m.friction)} · Funding {money(m.funding)} · Expectancy {money(m.expectancy)}</p>
   <p>Double cost {money(r.STRESS.net)} · Delayed {money(r.DELAY.net)} · Below cost {m.reasons.BELOW_BASE_COST} · Size or price veto {m.reasons.SIZE_OR_PRICE_VETO}</p>
   <p>Losses by primary reason · Direction {m.losses.DIRECTION} · Stop {m.losses.STOP} · Costs {m.losses.COST}</p>
   <p>Shadow data only. No BTC-v1 paper, demo or live performance. 150 forward paper trades still required.</p>
  </details>
 </section>;
}
function OpportunityPanel({budget,marketType,coinMode,fixedSymbol}){
 const [data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const seq=useRef(0);
 async function load(){const id=++seq.current;setBusy(true);setError("");try{const d=await req("/api/opportunities?budget="+encodeURIComponent(budget));if(id===seq.current)setData(d);}catch(e){if(id===seq.current)setError(e.message);}finally{if(id===seq.current)setBusy(false);}}
 useEffect(()=>{setData(null);if(validCapital(budget)){load();const timer=setInterval(load,60000);return()=>{clearInterval(timer);seq.current++;};}setBusy(false);return()=>{seq.current++;};},[budget]);
 const markets=marketType==="AUTO"?["SPOT","FUTURES"]:[marketType];
 return <section><BtcEvidence budget={budget}/><div className="sectionhead"><div><h2>Adaptive market opportunities</h2><p>Automatic screening · closed 4-hour candles · cost-aware research</p></div><button disabled={busy||!(validCapital(budget))} onClick={load}>Refresh snapshot</button></div>
 <p className="muted">The four highest-liquidity pairs per market receive regime and strategy analysis. Estimates are exploratory and snapshot-based. The empirical probability and cost buffer do not authorize trading. Fixed mode only displays the selected coin.</p>
 {error&&<p className="bad" role="alert">{error}</p>}
 {markets.map(m=>{const v=data?.markets?.[m],rows=(v?.items||[]).filter(x=>coinMode!=="FIXED"||x.symbol===fixedSymbol),r=v?.research;return <div key={m}>
 <h3>{m} · {v?.status||"Awaiting snapshot"} · {time(v?.checkedAt)}</h3>
 {r&&<p className="muted">Analyzed {r.evaluated} pairs · Model {r.modelStatus.replaceAll("_"," ")} · Data through {time(r.modelDataEnd)}{coinMode!=="FIXED"&&r.bestResearchPair?" · Highest research rank "+r.bestResearchPair:""}</p>}
 <div className="tablewrap"><table><thead><tr><th>Pair</th><th>24h turnover</th><th>Spread (bps)</th><th>Minimum USDT</th><th>Adaptive research</th><th>Decision</th></tr></thead>
 <tbody>{rows.map(x=><tr key={x.symbol}><td>{x.symbol}</td><td>{fmt(x.volume)}</td><td>{fmt(x.spreadBps)}</td><td>{money(x.minimumBudget)}</td><td><AdaptiveDetails row={x}/></td><td>{x.decision} · {x.status==="BELOW_MINIMUM"?"Below minimum":Date.now()>x.expiresAt?"Quote expired":x.rejectionReason}</td></tr>)}</tbody></table></div>{!rows.length&&<p>{v?.status==="SCREENING_ONLY"?"No matching screened coin in the bounded snapshot. Fixed PI readiness is separate.":"No fresh screening snapshot; no opportunity claim."}</p>}{coinMode!=="FIXED"&&<ForwardSummary state={data?.forward?.[m]}/>}</div>})}</section>;
}

function Admission({data}){
 const release=data?.admission;
 if(!release)return null;
 return <div className="intraday-note" role="status"><strong>{release.decision} · Live trading disabled</strong>
 <p>{release.reason}</p><small>Review {release.revision} · Champion {release.champion||"none"}</small></div>;
}
function Performance({data}){
 const view=data?.performance;
 if(!view)return null;
 const curve=view.curve;
 function chart(key,title,color){
  const values=curve.map(row=>Number(row[key])),min=Math.min(...values),max=Math.max(...values);
  const points=values.map((v,i)=>[i*300/(values.length-1),54-48*(v-min)/(max-min||1)].join(",")).join(" ");
  return <figure><figcaption>{title} · {fmt(min)} to {fmt(max)}</figcaption>
   <svg viewBox="0 0 300 60" role="img" aria-label={title}><polyline points={points} fill="none" stroke={color} strokeWidth="2"/></svg></figure>;
 }
 return <><div className="bot-metrics session-stats">
  <article><small>{data.execution==="PAPER"?"Reserved margin":"Position entry notional"}</small><strong>{money(data.reserved)}</strong></article>
  {Object.entries(view.periods).map(([k,v])=><article key={k}><small>Closed net · UTC {k}</small><strong className={Number(v)<0?"bad":""}>{money(v)}</strong></article>)}
 </div><p className="muted">Recorded closes across sessions in this mode. Weeks start Monday. Missing or incomplete totals show —.</p>
 {curve.length>1&&<div className="session-curves">{chart("equity","Session budget + closed P&L (USDT)","#55d5bf")}{chart("drawdown","Decline from peak by trade (%)","#ffa977")}</div>}
 </>;
}
function DemoPanel(){
 const [readFailed,setReadFailed]=useState(false),[clock,setClock]=useState(Date.now());
 useEffect(()=>{const id=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(id);},[]);
 const [intraday,setIntraday]=useState(false),[dailyLimit,setDailyLimit]=useState(3);

 const [data,setData]=useState(null),[budget,setBudget]=useState("1"),[marketType,setMarketType]=useState("FUTURES"),[technicalTest,setTechnicalTest]=useState(false),[coinMode,setCoinMode]=useState("AUTO"),[fixedSymbol,setFixedSymbol]=useState("PIUSDT"),[busy,setBusy]=useState(false),[err,setErr]=useState(""),[diagnostics,setDiagnostics]=useState(null),[piCheck,setPiCheck]=useState(null),[tools,setTools]=useState(false);
 const serial=useRef(false),seq=useRef(0),initialized=useRef(false);
 async function load(){const token=++seq.current;try{const next=await req("/api/demo-status");if(token!==seq.current)return;setData(next);setReadFailed(false);if(!initialized.current){initialized.current=true;setBudget(next.settings?.budget||next.budget||"1");setMarketType(next.settings?.marketType||"FUTURES");setTechnicalTest(next.settings?.technicalTest===true);setIntraday(next.settings?.strategy==="INTRADAY");setDailyLimit(next.settings?.dailyLimit??3);setCoinMode(next.settings?.coinMode||"AUTO");setFixedSymbol(next.settings?.fixedSymbol||"PIUSDT");}}catch(e){if(token===seq.current){setReadFailed(true);setErr(e.message);}}}
 useEffect(()=>{load();const id=setInterval(load,15000);return()=>{clearInterval(id);seq.current++;};},[]);
 async function control(action){if(serial.current)return;serial.current=true;setBusy(true);setErr("");try{await req("/api/demo-control",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action,budget,marketType,...(rules&&action!=="stop"?{strategy:"INTRADAY",dailyLimit}:{}),technicalTest:marketType==="SPOT"&&technicalTest,coinMode,fixedSymbol:coinMode==="FIXED"?fixedSymbol:null,confirm:"DEMO_ONLY"})});}catch(e){setErr(e.message);}finally{await load();serial.current=false;setBusy(false);}}
 async function checkPi(){if(serial.current)return;serial.current=true;setBusy(true);setErr("");setPiCheck(null);try{setPiCheck(await req("/api/demo-control",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"pi-readiness",budget})}));}catch(e){setErr(e.message);}finally{serial.current=false;setBusy(false);}}
 async function testConnection(){if(serial.current)return;serial.current=true;setBusy(true);setErr("");setDiagnostics(null);try{setDiagnostics(await req("/api/demo-test",{method:"POST"}));}catch(e){setErr(e.message);}finally{serial.current=false;setBusy(false);}}
 const active=!!(data?.enabled||data?.pending||data?.position),validBudget=validCapital(budget);
 const validCoin=coinMode==="AUTO"||/^[A-Z0-9]{2,24}USDT$/.test(fixedSymbol),canSave=!!data&&!readFailed&&!busy&&!active&&validBudget&&validCoin;
 const canStart=canSave&&data?.admission?.entries===true&&!data.profitUnresolved&&(marketType!=="FUTURES"||!!(data?.demoConfigured??data?.configured));
 const technical=marketType==="SPOT"&&technicalTest,rules=marketType==="FUTURES"&&intraday;
 const ready=canStart&&(rules||technical||!!data?.aiConfigured);
 const runningRules=data?.settings?.strategy==="INTRADAY"&&data.execution==="EXCHANGE_DEMO";
 const limit=active?(data?.settings?.dailyLimit??3):rules?dailyLimit:3;
 const open=data?.position,events=data?.events?.length?data.events:(data?.testEvents||[]);
 const paper=data?.execution==="PAPER";
 const session=sessionView(data,clock,readFailed);
 const metrics=[[paper?"Virtual equity":"Demo equity",session.equity],[paper?"Virtual USDT":"Available USDT",readFailed?null:data?.available],
  [paper?"Simulated session net P&L":"Verified session net P&L",session.net],["Open P&L",session.open]];
 return <>
 <section className="bot-overview">
 <div className="sectionhead"><div><h2>Trading bot</h2><p>{data?.symbol||(data?.settings?.coinMode==="FIXED"?data.settings.fixedSymbol:"Auto coin selection")} · {paper?"Paper simulation":"Exchange demo · 1× isolated"} · {data?.selectedMarket||data?.marketType||"FUTURES"} · {runningRules?"Hourly breakout":data?.mode==="EXECUTION_TEST"?"Execution test":data?.selectedStyle||"Scalping / Day trading"}</p></div><span className={"pill "+(["BLOCKED","ATTENTION","RECONCILING","STOPPED"].includes(data?.status)?"bad":data?.enabled?"good":"")}>{data?.status||"LOADING"}</span></div>
 <div className="bot-metrics">{metrics.map(([k,v],i)=><article key={k}><small>{k}</small><strong className={i>=2&&v!=null?(Number(v)<0?"bad":"good"):""}>{money(v)}</strong></article>)}</div>
 {(data||readFailed)&&<p className="muted">{session.kind} · {session.note??"Session closes only"} · Historical backtests excluded.</p>}
 <Admission data={data}/>{!readFailed&&<Performance data={data}/>}
 <form className="bot-controls historyfilters" onSubmit={e=>{e.preventDefault();if(ready)control("start");}}><label>Market<select value={marketType} disabled={busy||active} onChange={e=>setMarketType(e.target.value)}><option value="SPOT">Spot (paper)</option><option value="FUTURES">Futures (exchange demo)</option><option value="AUTO">Auto (both, paper)</option></select></label>
 {marketType==="FUTURES"&&<label>Strategy<select value={intraday?"INTRADAY":"RESEARCH"} disabled={busy||active} onChange={e=>setIntraday(e.target.value==="INTRADAY")}><option value="RESEARCH">Validated model</option><option value="INTRADAY">Intraday rules (demo)</option></select></label>}
 {rules&&<label>Entry attempts per UTC day<select disabled={busy||active} value={dailyLimit} onChange={e=>setDailyLimit(Number(e.target.value))}>{[1,2,3].map(n=><option key={n} value={n}>Up to {n}</option>)}</select></label>}
 {marketType==="SPOT"&&<label>Spot policy<select value={technicalTest?"RULE_TEST":"RESEARCH"} disabled={busy||active} onChange={e=>setTechnicalTest(e.target.value==="RULE_TEST")}><option value="RESEARCH">Validated model</option><option value="RULE_TEST">Rule-based auto test (paper)</option></select></label>}<label>Coin selection<select value={coinMode} disabled={busy||active} onChange={e=>setCoinMode(e.target.value)}><option value="AUTO">Auto select</option><option value="FIXED">Fixed coin</option></select></label>{coinMode==="FIXED"&&<label>Fixed pair<input value={fixedSymbol} maxLength={28} placeholder="PIUSDT" disabled={busy||active} onChange={e=>setFixedSymbol(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,""))} required/></label>}<label>Budget (USDT)<input type="text" inputMode="decimal" maxLength={25} required value={budget} disabled={busy||active} onChange={e=>setBudget(e.target.value)}/></label><button type="button" disabled={!canSave} onClick={()=>control("save-settings")}>Save settings</button><button className="bot-start" disabled={!ready}>{rules?"Start demo bot":"Start bot"}</button><button type="button" className="bot-stop" disabled={busy||!active} onClick={()=>control("stop")}>Stop new entries</button><button type="button" disabled={busy} onClick={load}>Refresh</button>{coinMode==="FIXED"&&fixedSymbol==="PIUSDT"&&<button type="button" disabled={busy||!validBudget} onClick={checkPi}>Check PIUSDT readiness</button>}</form>
 {rules&&<div className="intraday-note">
 <strong>Bitget Demo · virtual USDT only</strong>
 <p>Historical hourly breakout rules. One isolated 1× position at a time. Exits at the stop, target or four-hour limit. Two consecutive losses or a 2% loss stops the session.</p>
 <p>Experimental strategy. At 100 USDT, 10 of 12 historical five-day tests lost money. Research only. New entries are blocked.</p>
 {runningRules&&data?.enabled&&!data.pending&&!data.position&&data.nextScanAt&&<p>Next scan (Dhaka) · {time(data.nextScanAt)}</p>}
 </div>}
 {!validBudget&&<p className="bad" role="alert">Enter a positive USDT amount with up to 16 whole digits and 8 decimal places.</p>}
 {data?.sessionStats&&<div className="bot-metrics session-stats">
 <article><small>Net return on budget</small><strong className={Number(data.sessionStats.returnPct)<0?"bad":"good"}>{data.sessionStats.returnPct}%</strong></article>
 <article><small>Win rate</small><strong>{data.sessionStats.winPct}%</strong></article>
 <article><small>Wins / losses</small><strong>{data.profitSummary.wins} / {data.profitSummary.losses}</strong></article>
 <article><small>Max closed drawdown</small><strong>{data.sessionStats.drawdownPct}%</strong></article></div>}
 {piCheck&&<div className="notice"><strong>PIUSDT public preflight · {piCheck.budget} USDT · {time(piCheck.checkedAt)}</strong>{piCheck.budget!==budget&&<p className="bad">Budget changed; rerun check.</p>}{piCheck.checks.map(c=><p key={c.market}><strong>{c.market} — {c.status}</strong> · {c.reason}{c.minimumBudget!=null&&<> · Exchange minimum {c.exchangeMinimum} USDT · Modeled minimum budget {c.minimumBudget} USDT · Validated styles {c.validatedStyles.join(", ")||"none"}{c.value25Pi!=null&&<> · 25 PI gross bid value {c.value25Pi} USDT (reference only)</>}</>}</p>)}<small>{piCheck.notice}</small></div>}
 <div className="bot-status" role="status"><strong>{data?.regime?.name?.replaceAll("_"," ")||"Market —"}</strong><span>AI: {runningRules?"Off for hourly rules":data?.settings?.technicalTest?"Not used (rule test)":data?.mode==="EXECUTION_TEST"?"Test bypass":data?.lastAI?.decision||"Awaiting setup"}</span><span>ML: {data?.ml?.state||"—"}{data?.mlReview?" · "+data.mlReview.decision:""}</span><span>UTC entry attempts: {data?.dailyRisk?.attempts??0}/{limit}</span>{data?.scan&&<span>{paper?Object.entries(data.scan).map(([k,v])=>k+" "+v).join(" · "):"Market "+data.scan.market+" · Affordable "+data.scan.affordable+" · Ready "+data.scan.ready}</span>}</div>
 {!readFailed&&data?.profitSummary&&<div className="bot-status"><span>Trading fees: {money(data.profitSummary.fee)}</span><span>Funding: {money(data.profitSummary.funding)}</span><span>Closed trades: {data.profitSummary.trades}</span><span>Daily {paper?"simulated":"verified"} net: {money(data?.dailyProfit?.net)}</span></div>}{data?.economics&&<div className="bot-status"><span>Modeled cost: {money(data.economics.estimatedCost)}</span><span>Net target: {money(data.economics.netTarget)}</span><span>Stress R/R: {fmt(data.economics.stressRR)}</span></div>}{paper&&<p className="muted">Virtual USDT only; simulated fills and costs. No actual Spot assets, transfers or exchange orders. Auto compares both markets in the same simulator.</p>}<p className="bot-reason">{data?.reason||"Loading bot"} · {time(data?.updatedAt)}</p>

 {technical&&<p className="muted">Rule-based research uses virtual funds and public quotes. Experimental simulated BUY and SELL only. No exchange orders.</p>}{err&&<div className="notice bad" role="alert">{err}</div>}
 {marketType==="FUTURES"&&data&&!(data.demoConfigured??data.configured)&&<p className="bad">Demo API credentials not configured.</p>}
 {!technical&&!rules&&data?.configured&&!data.aiConfigured&&<p className="bad">AI binding not configured.</p>}
 </section>
 <OpportunityPanel budget={budget} marketType={marketType} coinMode={coinMode} fixedSymbol={fixedSymbol}/>
 <section><div className="sectionhead"><h2>Position</h2><span className="muted">{data?.pending?"Order pending":open?"Open":"Flat / no tracked position"}</span></div>{(open||data?.pending)?<div className="bot-position">{[["Coin",(open||data.pending).symbol||"BTCUSDT"],["Side",(open||data.pending).reduceOnly==="yes"?"CLOSE":open?.market==="SPOT"?"BUY":(open||data.pending).side==="buy"?"LONG":"SHORT"],["Quantity",fmt((open||data.pending).qty)],["Entry",fmt(open?.entryPrice??data.pending?.price)],["Take profit",fmt((open||data.pending).takeProfit)],["Stop loss",fmt((open||data.pending).stopLoss)]].map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div>:<p>No tracked open position.</p>}</section>
 <section><div className="sectionhead"><h2>{paper?"Simulated closed positions":"Verified closed positions"}</h2><span className="muted">Latest 100</span></div><div className="tablewrap"><table><thead><tr><th>Time (Dhaka)</th><th>Market</th><th>Policy</th><th>Coin</th><th>Side</th><th>Gross P&L</th><th>Fees</th><th>Funding</th><th>Net P&L</th></tr></thead><tbody>{[...(data?.profitTrades||[])].reverse().map(p=><tr key={p.positionId}><td>{time(p.at)}</td><td>{p.market||"FUTURES"}</td><td>{paper?p.policy||"RESEARCH":p.style||"—"}</td><td>{p.symbol}</td><td>{p.side==="buy"?"Long":p.side==="sell"?"Short":"—"}</td><td>{money(p.gross)}</td><td>{money(p.fee)}</td><td>{money(p.funding)}</td><td className={Number(p.net)<0?"bad":"good"}>{money(p.net)}</td></tr>)}</tbody></table></div>{!data?.profitTrades?.length&&<p>No closed positions yet.</p>}{data?.profitUnresolved&&<p className="bad">Closed-position reconciliation pending. New trades blocked.</p>}</section><section><div className="sectionhead"><h2>Recent transactions</h2><span className="muted">{events.length} events</span></div><div className="tablewrap"><table><thead><tr><th>Time (Dhaka)</th><th>Coin</th><th>Style</th><th>Action</th><th>Side</th><th>Quantity</th><th>Fill price</th><th>Status</th></tr></thead><tbody>{[...events].reverse().map((e,i)=><tr key={e.clientOid+":"+e.type+":"+i}><td>{time(e.at)}</td><td>{e.symbol||"—"}</td><td>{e.style||"—"}</td><td>{e.type==="FLAT_VERIFIED"?"Flat verified":e.type.replaceAll("_"," ")}</td><td>{e.type==="FLAT_VERIFIED"?"—":e.side?.toUpperCase()}</td><td>{fmt(e.qty)}</td><td>{fmt(e.avgPrice)}</td><td>{e.status}</td></tr>)}</tbody></table></div>{!events.length&&<p>No captured transactions yet.</p>}<p className="muted">Recent bot events only. Flat verification is not a confirmed exit fill.</p></section>
 <details className="bot-details" open={tools} onToggle={e=>setTools(e.currentTarget.open)}><summary>Tools &amp; connection</summary><p>Research candidates: Logistic Regression · XGBoost · LightGBM. Gemma reviews the selected setup. {data?.ml?.state==="UNTRAINED"?"No validated model weights. Connection checks are read-only.":"Selected policies: "+(Object.entries(data?.ml?.policies||{}).map(([k,v])=>k+" "+v).join(", ")||"none")}</p>{!!data?.scan?.needsConfig?.length&&<p>Demo isolated 1× setup needed: {data.scan.needsConfig.join(", ")}</p>}<div className="bot-tools"><button disabled={busy||!data?.configured} onClick={testConnection}>Test connection</button><button disabled={rules||!canStart||coinMode==="FIXED"||marketType!=="FUTURES"} onClick={()=>control("start-test")}>BTCUSDT 5-min execution test (Auto mode)</button><span className="muted">{data?.aiModel||"—"}</span></div>{data?.mode==="EXECUTION_TEST"&&<p>Test cycles: {data.testCycles||0}/2 {data.closeDueAt&&open?"· Close due "+time(data.closeDueAt):""}</p>}{diagnostics&&<div className="notice">{diagnostics.checks.map((c,i)=><p key={i} className={c.ok?"good":"bad"}>{c.ok?"PASS":"FAIL"} · {c.name} — {c.detail}</p>)}</div>}<InstallApp/></details>
 <p className="muted">Actual Spot holdings and manual transaction records are managed separately in Trading assistant.</p>
 </>;
}
function ManualRecords(){
 const [data,setData]=useState(null),[error,setError]=useState(""),[draft,setDraft]=useState(null),[busy,setBusy]=useState(false),[offset,setOffset]=useState(0),[note,setNote]=useState(""),[settings,setSettings]=useState(null),[historyOpen,setHistoryOpen]=useState(false);
 const serial=useRef(false),seq=useRef(0);
 async function load(page=offset){const token=++seq.current;try{const d=await req("/api/assistant?offset="+page);if(token===seq.current){setData(d);setError("");}}catch(e){if(token===seq.current)setError(e.message);}}
 useEffect(()=>{load(offset);const id=setInterval(()=>load(offset),20000);return()=>{clearInterval(id);seq.current++;};},[offset]);
 async function run(fn){if(serial.current)return;serial.current=true;setBusy(true);setNote("");try{await fn();await load();}catch(e){setNote(e.message);await load();}finally{serial.current=false;setBusy(false);}}
 async function save(b){await run(async()=>{await req("/api/assistant-change",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(b)});if(b.action==="buy"||b.action==="sell"){setDraft(null);setNote(b.action==="buy"?"Actual purchase recorded.":"Actual sale recorded.");}else{setSettings(null);setNote("Settings saved.");}});}
 async function scan(){await run(async()=>{const d=await req("/api/assistant-scan",{method:"POST"});setNote(d.skipped?"Recent automatic scan already requested; showing latest snapshot.":"Analysis refreshed.");});}
 const positions=data?.positions||[],c=data?.config,work=data?.work,form=settings||c,requested=work?.requested;
 const fresh=p=>p.fresh&&!error&&Date.now()>=p.quote_ts&&Date.now()-p.quote_ts<=90000;
 const scanFresh=!!data?.scan?.fresh&&!error&&Date.now()>=data.scan.scanned_at&&Date.now()-data.scan.scanned_at<=90000;
 const rows=scanFresh?data.scan.payload.candidates:[];
 const setupReady=a=>!!data?.scan?.usable&&a.action==="BUY_SETUP"&&Number.isSafeInteger(a.quoteTs)&&Date.now()>=a.quoteTs&&Date.now()-a.quoteTs<=90000;
 const buy=symbol=>{setDraft({action:"buy",id:crypto.randomUUID(),symbol:symbol||"",price:"",quantity:"",fee:""});};
 const pct=v=>v==null||!Number.isFinite(v)?"—":(v*100).toFixed(2)+"%";
 const label=p=>!fresh(p)?"WAIT · STALE":p.state==="TARGET"?"SELL · TARGET":p.state==="STOP"?"SELL · STOP":p.state==="TRAIL"?"SELL · TRAIL":p.state==="LOW_DEPTH"?"WAIT · LOW DEPTH":p.state==="HOLD"?"HOLD":"WAIT";
 return <>
 <section className="bot-overview"><div className="sectionhead"><div><h2>Trading assistant</h2><p>Bitget Spot · Manual execution · 10:00–02:00 Dhaka</p></div><span className="pill">{work?.mode||"LOADING"}</span></div>
 <div className="bot-metrics">{[["Planning capital",c?.capital],["Available budget",data?.available],["Session realized net",data?.dailyNet],["Open positions",positions.length]].map(([k,v],i)=><article key={k}><small>{k}</small><strong className={i===2&&v!=null?(Number(v)<0?"bad":"good"):""}>{i===3?v:money(v)}</strong></article>)}</div>
 <Admission data={data}/>
 <p>{work?.reason||"Automatic analysis follows available budget and held positions."} {data&&!data.discoveryEnabled?" · Server has disabled new discovery.":""}</p>
 {c&&requested&&<><div className="manual-switches"><button disabled={busy} className={requested.auto?"switch-on":""} onClick={()=>save({action:"manual-mode",auto:true,revision:c.revision})}>Auto <b>{requested.auto?"ON":"OFF"}</b></button><button disabled={busy} className={!requested.auto&&requested.buy?"switch-on":""} onClick={()=>save({action:"manual-mode",auto:false,buy:!requested.buy,sell:requested.sell,revision:c.revision})}>Manual BUY <b>{!requested.auto&&requested.buy?"ON":"OFF"}</b></button><button disabled={busy} className={!requested.auto&&requested.sell?"switch-on":""} onClick={()=>save({action:"manual-mode",auto:false,buy:requested.buy,sell:!requested.sell,revision:c.revision})}>Manual SELL <b>{!requested.auto&&requested.sell?"ON":"OFF"}</b></button></div>
 <p className="muted">Auto analyzes buys when capital permits and sells for recorded holdings. Stop/trailing protection remains monitored even when normal sell analysis is off. Capital is a planning limit, not a verified exchange balance.</p>
 <form className="historyfilters" onSubmit={e=>{e.preventDefault();save({action:"settings",capital:String(form.capital),fee_bps:Number(form.fee_bps),paused:Boolean(form.paused),revision:form.revision});}}><label>Capital (USDT)<input required type="number" min="2" max="200" step=".01" value={form.capital} disabled={busy} onChange={e=>setSettings({...form,capital:e.target.value})}/></label><label>Fee per side (bps)<input required type="number" min="0" max="100" step="1" value={form.fee_bps} disabled={busy} onChange={e=>setSettings({...form,fee_bps:e.target.value})}/></label><label><span>Pause new buys</span><input type="checkbox" checked={!!form.paused} disabled={busy} onChange={e=>setSettings({...form,paused:e.target.checked})}/></label><button disabled={busy}>Save settings</button>{settings&&<button type="button" disabled={busy} onClick={()=>setSettings(null)}>Discard</button>}</form></>}
 {error&&<div className="notice bad" role="alert">{error} · no fresh signal claimed</div>}{note&&<div className="notice" role="status">{note}</div>}
 </section>
 <section><div className="sectionhead"><div><h2>BUY opportunities</h2><p>{scanFresh?"Last scan: "+time(data.scan.scanned_at):"No fresh scan"}</p></div><button disabled={busy||!data?.discoveryEnabled} onClick={scan}>Analyze now</button></div>
 <p>{scanFresh?data.scan.payload.reason:work?.reason||"Waiting for automatic market analysis. Stale suggestions are hidden."}</p>
 {scanFresh&&<p className="muted">Markets {data.scan.payload.universeCount??0} · Eligible {data.scan.payload.poolCount??0} · Analyzed {data.scan.payload.analyzedCount??0} · Rule-based, not a validated profit model.</p>}
 <div className="setup-grid">{rows.map(a=>{const ready=setupReady(a);return <article key={a.symbol}><div className="sectionhead"><h3>{a.symbol}</h3><span className={"pill "+(ready?"good":"")}>{ready?"BUY SETUP":"WAIT"}</span></div><p>{a.reason}</p><div className="bot-position"><div><small>Ask</small><strong>{fmt(a.price)}</strong></div><div><small>Score (not probability)</small><strong>{a.score??"—"}</strong></div><div><small>Break-even bid*</small><strong>{fmt(a.breakEvenBid)}</strong></div><div><small>Spread (bps)</small><strong>{fmt(a.spreadBps)}</strong></div></div>{a.diagnostics&&<p>Trend {a.diagnostics.trend} · RSI {fmt(a.diagnostics.rsi)} · ATR {fmt(a.diagnostics.atrPct)}%</p>}{ready&&<><div className="bot-position">{[["Entry range",fmt(a.entryLow)+" – "+fmt(a.entryHigh)],["Target bid",fmt(a.targetBid)],["Stop bid",fmt(a.stopBid)],["Allocated budget",money(a.notional)],["Quantity",fmt(a.quantity)],["Modeled net target",money(a.modeledProfit)+" ("+pct(a.net)+")"],["Modeled loss",money(a.modeledLoss)]].map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div><p className="muted">Check executable quote and fees in Bitget. No order has been submitted.</p><button disabled={busy||!!draft} onClick={()=>buy(a.symbol)}>Record actual purchase</button></>}</article>;})}</div>
 {!rows.length&&<p>No current qualified or analyzed coin to display. WAIT is a valid outcome.</p>}
 <small className="muted">*Modeled break-even includes fee and adverse slippage; not a target or prediction.</small></section>
 <section><div className="sectionhead"><div><h2>SELL / HOLD monitoring</h2><p>Actual recorded Spot holdings</p></div><button disabled={busy||!!draft} onClick={()=>buy("")}>Record purchase</button></div>
 {positions.map(p=><article key={p.id} className="position-card"><div className="sectionhead"><h3>{p.symbol}</h3><span className={"pill "+(fresh(p)&&["TARGET","STOP","TRAIL"].includes(p.state)?"good":"")}>{label(p)}</span></div><div className="metrics">{[["Actual buy price",fmt(p.entry_price)],["Quantity",fmt(p.quantity)],["Cost incl. fee",money(p.cost)],["Current bid",fresh(p)?fmt(p.last_bid):"—"],["Estimated net exit",money(fresh(p)?p.exitEstimate:null)],["Break-even bid",fmt(p.breakEven)],["Target bid",fmt(p.target_bid)],["Effective stop",fmt(p.effectiveStop)]].map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div><p>Quote: {time(p.quote_ts)} · Bought: {time(p.bought_at)}{p.entry_estimated?" · Estimated buy fee":""}{fresh(p)&&!p.depthEnough?" · Insufficient visible bid depth; exit estimate withheld":""}</p><button disabled={busy||!!draft} onClick={()=>setDraft({action:"sell",id:p.id,symbol:p.symbol,price:"",fee:""})}>Record actual sale</button></article>)}
 {!positions.length&&<p>{data?"No recorded open holdings.":"Loading positions…"}</p>}</section>
 <PositionForm draft={draft} setDraft={setDraft} save={save} busy={busy}/>
 <details className="bot-details" open={historyOpen} onToggle={e=>setHistoryOpen(e.currentTarget.open)}><summary>Transaction history &amp; notifications</summary>{historyOpen&&<><section><h2>Manual transaction history</h2><div className="tablewrap"><table><thead><tr><th>Coin</th><th>Bought</th><th>Sold</th><th>Buy</th><th>Sell</th><th>Quantity</th><th>Net P&amp;L</th></tr></thead><tbody>{data?.history.map(p=><tr key={p.id}><td>{p.symbol}</td><td>{time(p.bought_at)}</td><td>{time(p.sold_at)}</td><td>{fmt(p.entry_price)}</td><td>{fmt(p.exit_price)}</td><td>{fmt(p.quantity)}</td><td className={Number(p.realized)>=0?"good":"bad"}>{money(p.realized)}{p.entry_estimated||p.exit_estimated?" (est.)":""}</td></tr>)}</tbody></table></div><button disabled={!offset} onClick={()=>setOffset(Math.max(0,offset-50))}>Newer</button> <button disabled={data?.next==null} onClick={()=>setOffset(data.next)}>Older</button></section><section><h2>Notifications</h2><p>Telegram: {data?.telegram?"Configured":"Not configured"}</p>{data?.alerts.map(a=><p key={a.id}>{time(a.created_at)} · {a.symbol} · {a.kind} · {a.status}</p>)}</section></>}</details>
 </>;
}
function App(){
 const [tab,setTab]=useState("assistant");
 return <main className="bot-page"><header className="bot-header"><div className="brand"><b className="logo">T</b><div><h1>TradeMind</h1><small>Market intelligence &amp; trading assistant</small></div></div><div className="headright"><span className="pill">NO LIVE ORDERS</span><form action="/logout" method="post"><button>Sign out</button></form></div></header><nav className="workspace-tabs" aria-label="Workspace"><button className={tab==="assistant"?"active":""} onClick={()=>setTab("assistant")}>Trading assistant</button><button className={tab==="demo"?"active":""} onClick={()=>setTab("demo")}>Demo &amp; research</button></nav>{tab==="assistant"?<ManualRecords/>:<DemoPanel/>}<footer>Manual Spot records are separate from virtual/demo balances · No live orders · No guaranteed returns</footer></main>;
}
createRoot(document.getElementById("root")).render(<App/>);

