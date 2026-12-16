import React,{useState,useEffect,useRef} from "react";
import {ArchivePanel,CoinAI} from "./research.jsx";
const fmt=n=>n==null?"—":Number(n).toLocaleString("en-US",{maximumSignificantDigits:8});
const usd=n=>n==null?"—":"$"+(n/1e6).toFixed(4);
const percent=n=>n==null?"—":(n*100).toFixed(2)+"%";
const date=n=>n?new Date(n).toLocaleString("en-GB",{timeZone:"Asia/Dhaka"}):"—";
async function api(path,options={}){
 const res=await fetch(path,{cache:"no-store",...options});
 if(res.status===401){location.replace("/login");throw Error("Session expired");}
 const j=await res.json();if(!res.ok)throw Error(j.error||"Request failed");return j;
}
function useRequest(){
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false);
 async function run(fn){if(lock.current)return;lock.current=true;setBusy(true);setError("");try{await fn();}catch(e){setError(e.message);}finally{lock.current=false;setBusy(false);}}
 return {busy,error,run};
}
function Candles({bars}){
 if(!bars?.length)return <p>Complete, recent candle series unavailable.</p>;
 const lo=Math.min(...bars.map(b=>b.low)),hi=Math.max(...bars.map(b=>b.high)),span=hi-lo||hi*0.001||1;
 const w=720,h=240,step=(w-82)/bars.length,y=v=>12+(hi-v)/span*(h-32);
 return <svg className="market-chart" viewBox="0 0 720 260" role="img" aria-label="Latest closed one-minute candlestick chart">
 {[0,.25,.5,.75,1].map(f=><g key={f}><line x1="0" x2="638" y1={y(hi-f*span)} y2={y(hi-f*span)} stroke="#33455d"/><text x="645" y={y(hi-f*span)+4} fill="#a4b5cb" fontSize="10">{fmt(hi-f*span)}</text></g>)}
 {bars.map((b,i)=>{const x=step*(i+.5),color=b.close>=b.open?"#65e0b3":"#ff9292";return <g key={b.ts}><title>{date(b.ts)} O {b.open} H {b.high} L {b.low} C {b.close}</title><line x1={x} x2={x} y1={y(b.high)} y2={y(b.low)} stroke={color}/><rect x={x-step*.3} y={Math.min(y(b.open),y(b.close))} width={step*.6} height={Math.max(1,Math.abs(y(b.open)-y(b.close)))} fill={color}/></g>;})}
 <text x="0" y="255" fill="#a4b5cb" fontSize="10">{date(bars[0].ts)}</text><text x="638" y="255" textAnchor="end" fill="#a4b5cb" fontSize="10">{date(bars.at(-1).ts)}</text></svg>;
}
export function Markets(){
 const [data,setData]=useState(null),[search,setSearch]=useState(""),[coin,setCoin]=useState("BTCUSDT"),[detail,setDetail]=useState(null),[onlyWatch,setOnlyWatch]=useState(false);
 const {busy,error,run}=useRequest();
 const refresh=()=>run(async()=>setData(await api("/api/market?search="+encodeURIComponent(search.trim().toUpperCase()))));
 const inspect=s=>{setCoin(s);setDetail(null);return run(async()=>setDetail(await api("/api/coin?symbol="+encodeURIComponent(s))));};
 const toggle=s=>run(async()=>{const action=data.watch.some(w=>w.symbol===s)?"remove":"add";const result=await api("/api/watchlist?"+new URLSearchParams({symbol:s,action}),{method:"POST"});setData(old=>({...old,watch:result.items,watched:action==="remove"?old.watched.filter(r=>r.symbol!==s):[...old.watched,...old.items.filter(r=>r.symbol===s&&!old.watched.some(w=>w.symbol===s))]}));});
 const rows=onlyWatch?data?.watched:data?.items;
 return <><section><div className="sectionhead"><h2>Bitget market explorer</h2><button disabled={busy} onClick={refresh}>Load / refresh market</button></div><div className="historyfilters"><label>Search USDT pair<input value={search} maxLength={34} onChange={e=>setSearch(e.target.value)} placeholder="BTC"/></label><button disabled={busy} onClick={refresh}>Search</button><label><input type="checkbox" checked={onlyWatch} onChange={e=>setOnlyWatch(e.target.checked)}/> Watchlist only</label></div><p className="muted">On-demand quote snapshot · {data?date(data.asOf)+" · "+data.total+" markets":"Not loaded"} · top 100 by quote volume. This view does not change the scanner shortlist or execute trades.</p>{error&&<p role="alert" className="bad">{error}</p>}<div className="tablewrap"><table><thead><tr><th>Pair</th><th>Bid</th><th>Ask</th><th>24h</th><th>Volume USDT</th><th>Spread bps</th><th>Watch</th></tr></thead><tbody>{rows?.map(r=><tr key={r.symbol}><td><button disabled={busy} onClick={()=>inspect(r.symbol)}>{r.symbol}</button></td><td>{fmt(r.bid)}</td><td>{fmt(r.ask)}</td><td className={r.change>=0?"good":"bad"}>{percent(r.change)}</td><td>{fmt(r.volume)}</td><td>{fmt(r.spreadBps)}</td><td><button disabled={busy} onClick={()=>toggle(r.symbol)}>{data.watch.some(w=>w.symbol===r.symbol)?"Remove":"Add"}</button></td></tr>)}</tbody></table></div>{!rows?.length&&<p>No market rows. Load or change filters.</p>}<p>Saved watchlist ({data?.watch.length??0}/20)</p><div className="historyfilters">{data?.watch.map(w=><span key={w.symbol}><button disabled={busy} onClick={()=>inspect(w.symbol)}>{w.symbol}</button> <button aria-label={"Remove "+w.symbol} disabled={busy} onClick={()=>toggle(w.symbol)}>×</button></span>)}</div></section>
 <section><h2>Coin intelligence</h2><div className="historyfilters"><label>USDT pair<input maxLength={34} value={coin} onChange={e=>setCoin(e.target.value.toUpperCase())}/></label><button disabled={busy} onClick={()=>inspect(coin.trim())}>Analyze candles</button></div>{detail&&<><p>{detail.symbol} · {detail.status} · {date(detail.asOf)} · 1m closed candles</p><Candles bars={detail.candles}/><div className="metrics">{Object.entries(detail.indicators||{}).map(([k,v])=><article key={k}><small>{k}</small><strong>{typeof v==="boolean"?(v?"Yes":"No"):fmt(v)}</strong></article>)}</div><p className="muted">Indicators describe historical data, not predictive probabilities or trading recommendations.</p><CoinAI key={detail.symbol} symbol={detail.symbol}/></>}</section><ArchivePanel/></>;
}
function Summary({rows,label}){
 return <div className="tablewrap"><table><thead><tr><th>{label}</th><th>Closed</th><th>Wins</th><th>Net P&L</th><th>Fees</th></tr></thead><tbody>{rows.map(r=><tr key={r.day||r.symbol||r.reason}><td>{r.day||r.symbol||r.reason}</td><td>{r.trades}</td><td>{r.wins}</td><td className={r.pnl_micro>=0?"good":"bad"}>{usd(r.pnl_micro)}</td><td>{usd(r.fees_micro)}</td></tr>)}</tbody></table></div>;
}
export function Performance(){
 const [days,setDays]=useState("30"),[data,setData]=useState(null);
 const {busy,error,run}=useRequest(),load=()=>run(async()=>setData(await api("/api/analytics?days="+days)));
 const t=data?.total,max=Math.max(1,...(data?.daily||[]).map(r=>Math.abs(r.pnl_micro)));
 return <><section><h2>Realized performance</h2><div className="historyfilters"><label>Dhaka calendar days<select value={days} onChange={e=>setDays(e.target.value)}>{[7,30,90].map(n=><option key={n}>{n}</option>)}</select></label><button disabled={busy} onClick={load}>Load report</button></div>{error&&<p role="alert" className="bad">{error}</p>}{data&&<><p>{date(data.start)} – {date(data.asOf)} · closed trades only</p><div className="metrics">{[["Net P&L",usd(t.pnl_micro)],["Closed trades",t.trades],["Win rate",t.trades?percent(t.wins/t.trades):"—"],["Profit factor",t.gross_loss?fmt(t.gross_profit/t.gross_loss):"—"],["Fees",usd(t.fees_micro)],["Expectancy",t.trades?usd(t.pnl_micro/t.trades):"—"]].map(([k,v])=><article key={k}><small>{k}</small><strong>{v}</strong></article>)}</div><h2>Daily net realized P&L</h2>{data.daily.length?<svg className="market-chart" viewBox="0 0 720 180" role="img" aria-label="Daily realized profit and loss"><line x1="0" x2="720" y1="90" y2="90" stroke="#8fa2ba"/>{data.daily.map((r,i)=>{const step=720/data.daily.length,h=Math.abs(r.pnl_micro)/max*75;return <rect key={r.day} x={i*step+step*.1} y={r.pnl_micro>=0?90-h:90} width={step*.8} height={Math.max(1,h)} fill={r.pnl_micro>=0?"#65e0b3":"#ff9292"}><title>{r.day}: {usd(r.pnl_micro)}</title></rect>;})}</svg>:<p>No closed trades in this period.</p>}<Summary rows={data.daily} label="Date"/></>}</section>{data&&<><section><h2>Coin performance · top 100 by net P&L</h2><Summary rows={data.coins} label="Coin"/></section><section><h2>Exit reasons</h2><Summary rows={data.reasons} label="Reason"/></section></>}</>;
}
export function Backtests(){
 const [mode,setMode]=useState("independent"),[files,setFiles]=useState([]),[capital,setCapital]=useState("10"),[spread,setSpread]=useState("20"),[result,setResult]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const worker=useRef(null),active=useRef(true);
 useEffect(()=>{active.current=true;return()=>{active.current=false;worker.current?.terminate();};},[]);
 async function run(){
  setBusy(true);setError("");setResult(null);
  try{
   if(files.length<1||files.length>5||files.some(f=>f.size>2000000))throw Error("Choose 1–5 JSON files, max 2 MB each");
   const inputs=await Promise.all(files.map(async f=>JSON.parse(await f.text())));
   if(!active.current)return;
   const w=new Worker(new URL("./replay-worker.mjs",import.meta.url),{type:"module"});worker.current=w;
   w.onmessage=({data})=>{setResult(data.items||null);setError(data.error||"");setBusy(false);w.terminate();worker.current=null;};
   w.onerror=()=>{setError("Replay worker failed");setBusy(false);w.terminate();worker.current=null;};
   w.postMessage({inputs,mode,options:{capital:Number(capital),spreadBps:Number(spread)}});
  }catch(e){if(active.current){setError(e.message);setBusy(false);}}
 }
 return <section><h2>Historical strategy replay</h2><p>Compare independent coins or a single shared-capital portfolio with at most one position. Files stay in this browser; no ledger changes.</p><p className="muted">JSON format: symbol and candles array; each candle has ts (UTC milliseconds), open, high, low, close, volume. Provide 361–10,080 contiguous closed one-minute candles per coin. Shared mode aligns the common historical time window and ranks candidates from the previous closed candles. Neither mode recreates the full live exchange universe.</p><div className="historyfilters"><label>Replay mode<select disabled={busy} value={mode} onChange={e=>setMode(e.target.value)}><option value="independent">Independent coins</option><option value="portfolio">Shared portfolio</option></select></label><label>Historical JSON files<input type="file" multiple accept=".json,application/json" disabled={busy} onChange={e=>setFiles(Array.from(e.target.files))}/></label><label>Virtual capital USD<input type="number" min="2" max="200" value={capital} disabled={busy} onChange={e=>setCapital(e.target.value)}/></label><label>Assumed spread bps<input type="number" min="0" max="999" value={spread} disabled={busy} onChange={e=>setSpread(e.target.value)}/></label><button disabled={busy} onClick={run}>{busy?"Running…":"Run replay"}</button>{busy&&<button onClick={()=>{if(worker.current){worker.current.terminate();worker.current=null;setBusy(false);}}}>Cancel replay</button>}</div><p className="muted">Defaults: 10 bps fee and slippage each side; 1 USDT minimum; quantity precision 6; assumed 24h volume 1M USDT; infinite depth. OHLC stop-first on ambiguous bars. Open positions are not valued in realized returns. Historical performance does not predict returns.</p>{error&&<p className="bad" role="alert">{error}</p>}{result&&<div className="tablewrap"><table><thead><tr><th>Coin</th><th>Closed trades</th><th>Realized net USD</th><th>Closed drawdown</th><th>Profit factor</th><th>Open at end</th></tr></thead><tbody>{result.map(r=><tr key={r.symbol}><td>{r.symbol}</td><td>{r.closedTrades}</td><td>{fmt(r.realizedNetUsd)}</td><td>{percent(r.closedTradeDrawdown)}</td><td>{fmt(r.profitFactor)}</td><td>{r.openPosition?"Yes":"No"}</td></tr>)}</tbody></table></div>}</section>;
}
