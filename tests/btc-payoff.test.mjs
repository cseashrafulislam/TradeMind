import test from "node:test";
import assert from "node:assert/strict";
import {H,period,study,depthCost,classify,calibrated,checkContract,predict,vector} from "../packages/strategy/src/btc-payoff.mjs";
import {recordPayoff,payoffStatus,withReceipts} from "../apps/worker/btc-payoff.mjs";
import {asset} from "../scripts/btc-net.mjs";
import {replay,labels} from "../scripts/btc-payoff.mjs";
import {memory} from "./btc-payoff-stream.mjs";
import {reconcile} from "../scripts/reconcile-bitget.mjs";
import example from "./fixtures/bitget-demo-synthetic.json" with {type:"json"};
import report from "../docs/research/btc-payoff.json" with {type:"json"};
import {admission} from "../apps/worker/admission.mjs";

const model=report.model,i=model.contract,h=Date.UTC(2027,0,10),at=h+900000;
const book=t=>({at:t,spreadBps:2,sweep100Bps:2,bid:{price:49995,vwap:49995,depth:"500"},ask:{price:50005,vwap:50005,depth:"500"}});
const archive={modelDigest:model.source,start:h,end:h+270*period,missed:0};
function history(st,count=0){
 for(let j=-24;j<=count;j++){
  const t=h+j*H,b=[t-H,"50000","50100","49900",String(50000+j),"5"];
  const ref={t:t-H,volume:"10",trades:18,takerBuy:"4",close:"50010"};
  const obs=data=>({ingestedAt:t+900000,data});
  const sources={market:obs(b),mark:obs([...b]),reference:obs(ref)};
  if(!j){sources.book=obs(book(at));sources.contract=obs({...i});}
  const r={h:t,scheduled:t+900000,recordedAt:t+900000,modelDigest:model.source,sources};
  st.put({["btc-net-v2:hour:"+String(t).padStart(14,"0")]:r});
 }
 st.put({"btc-net-v2:state":{...archive,last:h+count*H}});
}
test("same-side calibration, tie, depth excess and finite-number barriers",()=>{
 const evidence={fills:30,blocks:12,withoutBestBp:2,lowerBp:3};
 const fit={calibration:{long:evidence,short:{...evidence,fills:29}}};
 assert.ok(calibrated(evidence));assert.ok(!calibrated({...evidence,blocks:11}));
 assert.equal(classify(fit,[4,1]).reason,"RESEARCH_ONLY");
 assert.equal(classify(fit,[1,4]).reason,"UNPROVEN_SIDE");
 assert.equal(classify(fit,[3,3]).reason,"TIE");
 assert.equal(classify(fit,[4,1],40).reason,"COST_BUFFER");
 assert.equal(classify(fit,[4,1],41).reason,"NONPOSITIVE_NET");
 assert.equal(classify(fit,[4,1],39).netBp,2);
 assert.throws(()=>classify(fit,[NaN,0]));assert.throws(()=>classify(fit,[1,0],36));
 assert.throws(()=>predict(model,[1,2]));
 assert.equal(admission.entries,false);assert.equal(admission.live,false);assert.equal(admission.champion,null);
});
test("fresh book never reduces the floor, malformed evidence is rejected",()=>{
 assert.equal(depthCost(book(at),at,at,"0.0006").costBp,37);
 const wide=book(at);wide.bid.vwap=49895;wide.ask.vwap=50105;wide.sweep100Bps=42;
 assert.equal(depthCost(wide,at,at,"0.0006").costBp,57);
 for(const bad of [b=>b.at++,b=>b.at-=15001,b=>b.bid.depth="99",b=>b.ask.price=49000,b=>b.ask.vwap=50006,b=>b.sweep100Bps=0]){
  const b=book(at);bad(b);assert.throws(()=>depthCost(b,at,at,"0.0006"));
 }
 assert.throws(()=>checkContract({...i,takerFeeRate:"0.0002"},i));
 assert.throws(()=>vector([],h));
});
test("serial scheduler stores one pre-entry forecast, one four-hour result and paired books",async()=>{
 const st=memory();history(st);
 await recordPayoff(st,at,()=>at);
 const first=await payoffStatus(st,archive,at);
 assert.equal(first.issued,1);assert.equal(first.settled,0);
 assert.equal(first.last.decision,"NO TRADE");assert.ok(first.last.issuedAt<first.last.entryAt);
 await recordPayoff(st,at,()=>at);
 assert.deepEqual(await payoffStatus(st,archive,at),first);
 history(st,5);
 for(const t of [h+H,h+5*H]){
  const slot=t/900000;
  st.put({["btc-v1:"+String(slot).padStart(12,"0")]:{slot,scheduled:t,recordedAt:t+1,sources:{book:{ingestedAt:t,data:book(t)}}}});
 }
 const now=at+5*H;
 for(let j=0;j<2;j++)await recordPayoff(st,now,()=>now);
 const status=await payoffStatus(st,archive,now);
 assert.equal(status.issued,1);assert.equal(status.settled,1);assert.equal(status.meanSweepBp,2);
 assert.ok(status.meanQuotedBp< -13&&status.meanQuotedBp> -15);
 assert.equal(status.positivePairs,0);
 assert.equal(status.pairedBooks,1);assert.equal(Math.abs(status.matured.moveBp),1);
 assert.equal(st.get(study+":state").last.issuedAt,at);
 const page=await withReceipts(st,{state:archive,rows:[{h},{h:h+H}]});
 assert.deepEqual(page.rows[0].payoff,first.last);assert.ok(page.rows[0].markout);
 assert.ok(!("payoff" in page.rows[1]));
 assert.equal((await payoffStatus(st,archive,h+period+H)).status,"GAP");
 assert.equal((await payoffStatus(st,{...archive,modelDigest:"old"},now)).status,"VERSION_MISMATCH");
 assert.equal((await payoffStatus(st,null,at)).status,"AWAITING");
});
test("stale capture, missing hour, clock skew and write failure cannot fabricate or backfill evidence",async()=>{
 for(const bad of ["stale","missing","contract","storage","clock"]){
  const st=memory();history(st);
  if(bad==="missing")st.db.delete("btc-net-v2:hour:"+String(h-H).padStart(14,"0"));
  if(bad==="contract")st.db.get("btc-net-v2:hour:"+String(h).padStart(14,"0")).sources.contract.data.fundInterval="4";
  if(bad==="storage")st.put=()=>{throw Error("offline");};
  if(bad==="clock")await recordPayoff(st,at,()=>at-1);
  else await assert.rejects(recordPayoff(st,at,()=>bad==="stale"?at+16000:at));
  assert.equal((await payoffStatus(st,archive,at)).issued,0);
  await recordPayoff(st,at,()=>at+H);
  assert.equal((await payoffStatus(st,archive,at+H)).status,"GAP");
 }
});
test("conditional labels, fixed costs, adverse stops and blocked sides remain distinct",()=>{
 const market=Array.from({length:48},(_,k)=>[h+(k-24)*H,"50000","50010","49990","50000","2"]);
 const rows=[0,1,2].map(j=>({decision:h+j*period,index:25+j*8,atr:.005}));
 const a=asset({instrument:i,market,mark:structuredClone(market)});
 const base=labels(a,rows);
 assert.ok(base.flat().every(x=>x<0));
 a.mark[25][3]="48000";
 assert.ok(labels(a,rows)[0][0]<base[0][0]);
 const signals=rows.map(({decision:h})=>({h,netBp:8,side:"long",costBp:37,reason:"UNPROVEN_SIDE"}));
 const blocked=replay(a,rows,signals,"BASE",true);
 assert.equal(blocked.ledger.length,0);assert.equal(blocked.reasons.UNPROVEN_SIDE,3);
 const r=replay(a,rows,signals,"BASE",false);
 assert.equal(r.ledger.length,3);assert.equal(r.ledger[0].reserve,"0");
 assert.equal(r.ledger[0].reason,"STOP");assert.ok(+r.net<0);
 const wide=replay(a,rows,signals.map(s=>({...s,costBp:42})),"BASE",false);
 assert.ok(+wide.net<+r.net);
 a.market[25][1]="52000";
 assert.deepEqual(labels(a,rows)[0],[null,null]);
 assert.throws(()=>replay(a,rows,signals.reverse(),"BASE",false));
});
test("reconciled fill costs require every quote, preserve signed improvement and never double debit P&L",()=>{
 const input=structuredClone(example);
 assert.equal(reconcile(input).executionEvidence[0].execution,null);
 input.orders.push({positionId:"p1",orderId:"o2",symbol:"BTCUSDT",side:"sell",quoteAt:1780290014000,
  sentAt:1780290014100,bid:"51001",ask:"51011"});
 const result=reconcile(input),e=result.executionEvidence[0].execution;
 assert.equal(result.netUSDT,"1.6888");assert.equal(e.slippageUSDT,"0.002");
 assert.equal(e.spreadUSDT,"0.02");assert.equal(e.netCostUSDT,"0.3332");assert.equal(e.midGrossUSDT,"2.022");
 assert.equal(e.weightedBp,"33.320000");assert.equal(e.p90Bp,e.medianBp);
 input.orders[1].quoteAt-=20000;assert.throws(()=>reconcile(input));
});
