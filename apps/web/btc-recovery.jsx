import audit from "../../docs/research/btc-attribution.json";
import React,{useState} from "react";
import report from "../../docs/research/btc-net-v2.json";
import Decimal from "decimal.js";
const money=x=>new Decimal(x).toFixed(5);
const stamp=t=>new Date(t).toLocaleString("en-GB",{timeZone:"Asia/Dhaka"});
const number=x=>Number(x).toLocaleString("en-US");
const {control,veto}=report.comparison;
export function BtcRecovery({state,request,budget,failed}){
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 async function download(){
  setError("");setBusy(true);
  try{
   const rows=[];
   let cursor=null,header;
   for(let k=0;k<26;k++){
    const page=await request("/api/research/btc-net"+(cursor===null?"":"?before="+cursor));
    if(!header)header=page.state;
    if(!header||page.version!==report.version||page.decision!=="NO TRADE"||
       page.state?.modelDigest!==report.modelDigest||page.state?.count!==header.count||
       page.state?.last!==header.last||!Array.isArray(page.rows)||page.rows.length>96)
     throw Error("Capture changed. Refresh and retry.");
    rows.push(...page.rows);
    if(page.before===null)break;
    if(!Number.isSafeInteger(page.before)||cursor!==null&&page.before>=cursor)throw Error("Invalid page");
    cursor=page.before;
   }
   if(rows.length!==header.count||new Set(rows.map(x=>x.h)).size!==rows.length)throw Error("Export incomplete");
   const raw=JSON.stringify({version:report.version,state:header,rows,decision:"NO TRADE"});
   const url=URL.createObjectURL(new Blob([raw],{type:"application/json"}));
   const a=document.createElement("a");a.href=url;a.download="btc-net-"+header.last+".json";
   document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch(e){setError(e.message);}finally{setBusy(false);}
 }
 const validBudget=typeof budget==="string"&&/^\d+(\.\d+)?$/.test(budget);
 return <div className="btc-review">
  <div className="btc-heading"><h3>Historical simulation · BTCUSDT</h3><strong>Rejected</strong></div>
  <p>F-Ridge · Sep 2023 – Aug 2026 · Excluded from account balances</p>
  <p>Gross +0.01482 − modeled costs 0.23176 = <strong>{money(control.BASE.netUSDT)} USDT</strong></p>
  <details><summary>Why the simulation lost money</summary>
   <p>Of 144 overlapping runs, 58 had no fills. 45 lost before costs and 41 turned negative after costs.</p>
   <p>All eight reference fills were short. Gross movement averaged 2.37 bp on traded notional against 37.01 bp in costs.</p>
   <div className="tablewrap"><table><thead><tr><th>Entry UTC</th><th>Gross</th><th>Costs</th><th>Net</th><th>Outcome</th></tr></thead>
    <tbody>{audit.detail.map(t=><tr key={t.entryUTC}><td>{t.entryUTC}</td><td>{money(t.raw)}</td><td>{money(t.cost)}</td><td>{money(t.net)}</td><td>{t.loss}</td></tr>)}</tbody></table></div>
   <p className="muted">{Object.entries(audit.costs).map(([k,v])=>k+" "+v).join(" · ")} USDT. Rows rounded.</p>
  </details>
  <p>At 100 USDT, the filter removed {veto.BASE.reasons.NET_VETO??0} signals that also failed the original fill checks. The same {veto.BASE.trades} trades lost {money(-veto.BASE.netUSDT)} USDT.</p>
  {validBudget&&new Decimal(budget).mul(".2").lt(5)&&<p className="btc-notice">At this budget, the 20% exposure cap is below the 5 USDT minimum in the archived BTC contract. No simulated entry fits.</p>}
  <details><summary>Compare historical costs and delays</summary>
   <div className="tablewrap"><table><thead><tr><th>USDT</th><th>Original</th><th>Net filter</th></tr></thead>
    <tbody>{[["BASE","Base"],["STRESS","Double cost"],["DELAY","Extra hour"]].map(([k,label])=>
     <tr key={k}><td>{label}</td><td>{money(control[k].netUSDT)}</td><td>{money(veto[k].netUSDT)}</td></tr>)}</tbody></table></div>
   <p className="muted">{number(report.decisions)} previously examined decisions. No independent paper trades credited.</p>
  </details>
  <div className="btc-heading"><h3>90-day observation</h3><span>{failed?"Unavailable":state?.status?.replaceAll("_"," ")??"Awaiting first capture"}</span></div>
  {state&&<><p>{number(state.count)} / 2,352 hourly records including warm-up · {number(state.missed)} missed · {number(state.failures)} failed attempts</p>
   <p className="muted">Evaluation starts {stamp(state.start)} and ends {stamp(state.end)} Dhaka time.</p>
   {state.missing?.length>0&&<p role="status">Unavailable · {state.missing.join(", ")}</p>}
   <button type="button" disabled={busy||!state.count||state.modelDigest!==report.modelDigest} onClick={download}>{busy?"Checking pages…":"Export observations"}</button></>}
  {error&&<p role="alert" className="bad">{error}</p>}
 </div>;
}
