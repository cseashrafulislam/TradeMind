import React,{useEffect,useState,useRef} from "react";
import {createRoot} from "react-dom/client";
import {InstallApp} from "./research.jsx";
import "./style.css";
const fmt=n=>n==null?"—":Number(n).toLocaleString("en-US",{maximumSignificantDigits:9});
const money=n=>n==null?"—":Number(n).toFixed(4)+" USDT";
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
function DemoPanel(){
 const [data,setData]=useState(null),[budget,setBudget]=useState("1"),[busy,setBusy]=useState(false),[err,setErr]=useState(""),[diagnostics,setDiagnostics]=useState(null),[tools,setTools]=useState(false),[records,setRecords]=useState(false);
 const serial=useRef(false),seq=useRef(0),initialized=useRef(false);
 async function load(){const token=++seq.current;try{const next=await req("/api/demo-status");if(token!==seq.current)return;setData(next);if(!initialized.current){initialized.current=true;if(next.enabled||next.pending||next.position)setBudget(next.budget||"1");}}catch(e){if(token===seq.current)setErr(e.message);}}
 useEffect(()=>{load();const id=setInterval(load,15000);return()=>{clearInterval(id);seq.current++;};},[]);
 async function control(action){if(serial.current)return;serial.current=true;setBusy(true);setErr("");try{await req("/api/demo-control",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action,budget,confirm:"DEMO_ONLY"})});}catch(e){setErr(e.message);}finally{await load();serial.current=false;setBusy(false);}}
 async function testConnection(){if(serial.current)return;serial.current=true;setBusy(true);setErr("");setDiagnostics(null);try{setDiagnostics(await req("/api/demo-test",{method:"POST"}));}catch(e){setErr(e.message);}finally{serial.current=false;setBusy(false);}}
 const active=!!(data?.enabled||data?.pending||data?.position),validBudget=/^\d{1,3}(\.\d{1,2})?$/.test(budget)&&Number(budget)>=1&&Number(budget)<=100;
 const canStart=!busy&&!!data?.configured&&!active&&validBudget;
 const pnl=data?.equity!=null&&data?.baseline!=null?Number(data.equity)-Number(data.baseline):null;
 const open=data?.position,events=data?.events?.length?data.events:(data?.testEvents||[]);
 const metrics=[["Account equity",data?.equity],["Available USDT",data?.available],["Equity change",pnl],["Open P&L",open?data?.unrealized:null]];
 return <>
 <section className="bot-overview">
 <div className="sectionhead"><div><h2>Trading bot</h2><p>{data?.symbol||"Auto coin selection"} · 1× isolated · {data?.mode==="EXECUTION_TEST"?"Execution test":data?.selectedStyle||"Scalping first"}</p></div><span className={"pill "+(["BLOCKED","ATTENTION","RECONCILING","STOPPED"].includes(data?.status)?"bad":data?.enabled?"good":"")}>{data?.status||"LOADING"}</span></div>
 <div className="bot-metrics">{metrics.map(([k,v],i)=><article key={k}><small>{k}</small><strong className={i>=2&&v!=null?(Number(v)<0?"bad":"good"):""}>{money(v)}</strong></article>)}</div>
 <form className="bot-controls historyfilters" onSubmit={e=>{e.preventDefault();if(canStart)control("start");}}><label>Budget (USDT)<input type="number" min="1" max="100" step=".01" required value={budget} disabled={busy||active} onChange={e=>setBudget(e.target.value)}/></label><button className="bot-start" disabled={!canStart||!data?.aiConfigured}>Start bot</button><button type="button" className="bot-stop" disabled={busy||!active} onClick={()=>control("stop")}>Stop new entries</button><button type="button" disabled={busy} onClick={load}>Refresh</button></form>
 <div className="bot-status" role="status"><strong>{data?.regime?.name?.replaceAll("_"," ")||"Market —"}</strong><span>AI: {data?.mode==="EXECUTION_TEST"?"Test bypass":data?.lastAI?.decision||"Awaiting setup"}</span><span>Daily attempts: {data?.dailyRisk?.attempts??0}/3</span>{data?.scan&&<span>Market {data.scan.market} · Affordable {data.scan.affordable} · Ready {data.scan.ready}</span>}</div>
 <p className="bot-reason">{data?.reason||"Loading bot"} · {time(data?.updatedAt)}</p>
 {err&&<div className="notice bad" role="alert">{err}</div>}
 {!data?.configured&&data&&<p className="bad">Demo API credentials not configured.</p>}
 {data?.configured&&!data.aiConfigured&&<p className="bad">AI binding not configured.</p>}
 </section>
 <section><div className="sectionhead"><h2>Position</h2><span className="muted">{data?.pending?"Order pending":open?"Open":"Flat / no tracked position"}</span></div>{(open||data?.pending)?<div className="bot-position">{[["Coin",(open||data.pending).symbol||"BTCUSDT"],["Side",(open||data.pending).reduceOnly==="yes"?"CLOSE":(open||data.pending).side==="buy"?"LONG":"SHORT"],["Quantity",fmt((open||data.pending).qty)],["Entry",fmt(open?.entryPrice??data.pending?.price)],["Take profit",fmt((open||data.pending).takeProfit)],["Stop loss",fmt((open||data.pending).stopLoss)]].map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div>:<p>No tracked open position.</p>}</section>
 <section><div className="sectionhead"><h2>Recent transactions</h2><span className="muted">{events.length} events</span></div><div className="tablewrap"><table><thead><tr><th>Time (Dhaka)</th><th>Coin</th><th>Style</th><th>Action</th><th>Side</th><th>Quantity</th><th>Fill price</th><th>Status</th></tr></thead><tbody>{[...events].reverse().map((e,i)=><tr key={e.clientOid+":"+e.type+":"+i}><td>{time(e.at)}</td><td>{e.symbol||"—"}</td><td>{e.style||"—"}</td><td>{e.type==="FLAT_VERIFIED"?"Flat verified":e.type.replaceAll("_"," ")}</td><td>{e.type==="FLAT_VERIFIED"?"—":e.side?.toUpperCase()}</td><td>{fmt(e.qty)}</td><td>{fmt(e.avgPrice)}</td><td>{e.status}</td></tr>)}</tbody></table></div>{!events.length&&<p>No captured transactions yet.</p>}<p className="muted">Recent bot events only. Equity change includes other account assets; flat verification is not a confirmed exit fill.</p></section>
 <details className="bot-details" open={tools} onToggle={e=>setTools(e.currentTarget.open)}><summary>Tools &amp; connection</summary>{!!data?.scan?.needsConfig?.length&&<p>Demo isolated 1× setup needed: {data.scan.needsConfig.join(", ")}</p>}<div className="bot-tools"><button disabled={busy||!data?.configured} onClick={testConnection}>Test connection</button><button disabled={!canStart} onClick={()=>control("start-test")}>5-min execution test</button><span className="muted">{data?.aiModel||"—"}</span></div>{data?.mode==="EXECUTION_TEST"&&<p>Test cycles: {data.testCycles||0}/2 {data.closeDueAt&&open?"· Close due "+time(data.closeDueAt):""}</p>}{diagnostics&&<div className="notice">{diagnostics.checks.map((c,i)=><p key={i} className={c.ok?"good":"bad"}>{c.ok?"PASS":"FAIL"} · {c.name} — {c.detail}</p>)}</div>}<InstallApp/></details>
 <details className="bot-details" open={records} onToggle={e=>setRecords(e.currentTarget.open)}><summary>Previous manual records</summary>{records&&<ManualRecords/>}</details>
 </>;
}
function ManualRecords(){
 const [data,setData]=useState(null),[error,setError]=useState(""),[draft,setDraft]=useState(null),[busy,setBusy]=useState(false),[offset,setOffset]=useState(0),[note,setNote]=useState("");
 const serial=useRef(false),seq=useRef(0);
 async function load(page=offset){const token=++seq.current;try{const d=await req("/api/assistant?offset="+page);if(token===seq.current){setData(d);setError("");}}catch(e){if(token===seq.current)setError(e.message);}}
 useEffect(()=>{load(offset);const id=setInterval(()=>load(offset),15000);return()=>{clearInterval(id);seq.current++;};},[offset]);
 async function save(b){if(serial.current)return;serial.current=true;setBusy(true);setNote("");try{await req("/api/assistant-change",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(b)});setDraft(null);setNote("Actual sale recorded.");await load();}catch(e){setNote(e.message);}finally{serial.current=false;setBusy(false);}}
 const positions=data?.positions||[];
 const fresh=p=>p.fresh&&!error&&Date.now()-p.quote_ts<=90000;
 return <><section><h2>Previously recorded manual positions</h2><p>Archived workflow. These are your original actual spot records, not Demo Auto positions. No new market discovery runs. Existing positions retain best-effort monitoring; they are not automatically sold.</p>{error&&<div className="notice bad">{error}</div>}{note&&<div className="notice" role="status">{note}</div>}
 {positions.map(p=><article key={p.id} className="position-card"><div className="sectionhead"><h3>{p.symbol}</h3><span className="pill">{fresh(p)?p.state:"STALE / WAIT"}</span></div><div className="metrics">{[["Actual buy price",fmt(p.entry_price)],["Quantity",fmt(p.quantity)],["Cost incl. fee",money(p.cost)],["Current bid",fresh(p)?fmt(p.last_bid):"—"],["Estimated net P&L",money(fresh(p)?p.net:null)],["Target bid",fmt(p.target_bid)],["Effective stop",fmt(p.effectiveStop)]].map(([k,v])=><div key={k}><small>{k}</small><strong>{v}</strong></div>)}</div><p>Quote: {time(p.quote_ts)} · Bought: {time(p.bought_at)}{p.entry_estimated?" · Estimated buy fee":""}</p><button disabled={busy} onClick={()=>setDraft({action:"sell",id:p.id,symbol:p.symbol,price:"",fee:""})}>Record actual sale</button></article>)}
 {!positions.length&&<p>{data?"No open manual positions.":"Loading records…"}</p>}</section><PositionForm draft={draft} setDraft={setDraft} save={save} busy={busy}/>
 <section><h2>Manual transaction history</h2><div className="tablewrap"><table><thead><tr><th>Coin</th><th>Bought</th><th>Sold</th><th>Buy</th><th>Sell</th><th>Quantity</th><th>Net P&amp;L</th></tr></thead><tbody>{data?.history.map(p=><tr key={p.id}><td>{p.symbol}</td><td>{time(p.bought_at)}</td><td>{time(p.sold_at)}</td><td>{fmt(p.entry_price)}</td><td>{fmt(p.exit_price)}</td><td>{fmt(p.quantity)}</td><td className={Number(p.realized)>=0?"good":"bad"}>{money(p.realized)}{p.entry_estimated||p.exit_estimated?" (est.)":""}</td></tr>)}</tbody></table></div><button disabled={!offset} onClick={()=>setOffset(Math.max(0,offset-50))}>Newer</button> <button disabled={data?.next==null} onClick={()=>setOffset(data.next)}>Older</button></section>
 <section><h2>Previous manual notifications</h2>{data?.alerts.map(a=><p key={a.id}>{time(a.created_at)} · {a.symbol} · {a.kind} · {a.status}</p>)}</section></>;
}
function App(){
 return <main className="bot-page"><header className="bot-header"><div className="brand"><b className="logo">T</b><div><h1>TradeMind</h1><small>Autonomous AI trader</small></div></div><div className="headright"><span className="pill good">DEMO ONLY</span><form action="/logout" method="post"><button>Sign out</button></form></div></header><DemoPanel/><footer>Virtual funds only · Experimental strategy · No guaranteed returns</footer></main>;
}
createRoot(document.getElementById("root")).render(<App/>);
