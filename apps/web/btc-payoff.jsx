import React,{useState} from "react";
import study from "../../docs/research/btc-payoff.json";

const labels={NONPOSITIVE_NET:"Costs outweigh the forecast",UNPROVEN_SIDE:"Too few reliable outcomes",
 COST_BUFFER:"Observed cost exhausted the margin",TIE:"No preferred direction",RESEARCH_ONLY:"Research only"};
const format=(x,d=2)=>Number.isFinite(x)?x.toFixed(d):"—";
const bp=x=>Number.isFinite(x)?format(x)+" bp":"—";
const at=t=>new Date(t).toLocaleString("en-GB",{timeZone:"Asia/Dhaka",dateStyle:"medium",timeStyle:"short"});
const cases={BASE:"Base",STRESS:"Double cost",DELAY:"1 h delay"};
const policies={control:"Original model",raw:"Net forecast",filtered:"After validation"};
export function BtcPayoff({state,failed}){
 const [scenario,setScenario]=useState("BASE");
 const incompatible=state&&state.modelDigest!==study.modelDigest;
 const current=failed||incompatible?null:state;
 const status=failed?"Unavailable":incompatible?"Version mismatch":current?.status?.replaceAll("_"," ")??"Awaiting data";
 const last=current?.last;
 const p=study.comparisons.filtered[scenario];
 return <div className="btc-review payoff">
  <div className="btc-heading"><h3>Net return check</h3><strong>Research only</strong></div>
  <p>Long and short forecasts include two fees, spread, slippage and stop risk. Cash remains the default.</p>
  <div className="payoff-strip">
   <div><small>Forecasts saved</small><b>{current?.issued??"—"} / 270</b></div>
   <div><small>Four-hour outcomes</small><b>{current?.settled??"—"}</b></div>
   <div><small>Latest cost estimate</small><b>{bp(last?.costBp)}</b></div>
   <div><small>Observation status</small><b>{status}</b></div>
  </div>
  {(current?.gaps>0||current?.unpaired>0)&&<p className="btc-notice">Incomplete window · {current.gaps} missing forecasts · {current.unpaired} missing outcomes</p>}
  {last&&<details><summary>Last observation · {at(last.issuedAt)} Dhaka</summary>
   <p>{labels[last.reason]??"No decision"} · Long {bp(last.longBp)} · Short {bp(last.shortBp)} · Book reserve {bp(last.costBp-37)}</p>
   <p>Visible spread {bp(last.spreadBp)} · 100 USDT depth cost {bp(last.sweepBp)} · Floor 37 bp</p>
   <p>Matched book pairs {current.pairedBooks} · Mean quoted depth cost {bp(current.meanSweepBp)}</p>
   {current.pairedBooks>0&&<p>Matched quotes after fees {bp(current.meanQuotedBp)} on average · {current.positivePairs} positive. Four-hour prices only, without stops or latency.</p>}
   <p>Mean four-hour move in the higher-scored direction {bp(current.meanMoveBp)}. Includes rejected signals, before stops and costs.</p>
   <p className="muted">Archived quotes cannot confirm exchange fills. Final validation requires the full export.</p>
  </details>}
  <details><summary>Historical comparison · {p.trades?p.trades+" qualified":"No qualifying trades"}</summary>
   <p>Sep 2023 – Aug 2026 · 100 USDT simulation · Same {study.decisions.toLocaleString("en-US")} decisions</p>
   <div className="payoff-switch" role="group" aria-label="Historical execution scenario">
    {Object.entries(cases).map(([k,v])=><button key={k} type="button" aria-pressed={scenario===k} onClick={()=>setScenario(k)}>{v}</button>)}
   </div>
   <div className="tablewrap"><table aria-label="Net return comparison"><thead><tr><th>Model</th><th>Trades</th><th>Net USDT</th><th>Drawdown</th></tr></thead>
    <tbody>{Object.entries(policies).map(([k,v])=>{
     const row=study.comparisons[k][scenario];
     return <tr key={k}><td>{v}</td><td>{row.trades}</td><td className={row.netUSDT<0?"bad":""}>{row.trades?format(row.netUSDT,5):"No trades"}</td>
      <td>{row.trades?format(row.markedDDPct)+"%":"—"}</td></tr>;
    })}</tbody>
   </table></div>
   <p>{p.reasons.NONPOSITIVE_NET??0} forecasts did not cover costs. {p.reasons.UNPROVEN_SIDE??0} lacked independent support in the preceding 180 days.</p>
   <p className="muted">Untraded cash returned 0 USDT. A model with no trades cannot pass. No paper, Demo or live balance changes.</p>
  </details>
 </div>;
}
