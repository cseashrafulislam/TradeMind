import test from "node:test";
import assert from "node:assert/strict";
import Decimal from "decimal.js";
import {H,selectForward,hourlyRows,settlements,forwardTick,forwardPage,advanceForward} from "../apps/worker/forward.mjs";
import {H4,revision,costBps} from "../packages/strategy/src/adaptive.mjs";
import {admission} from "../apps/worker/admission.mjs";
const base=Date.UTC(2026,11,19),now=base+1000;
const quote=(market,t=now,symbol="BTCUSDT")=>({market,symbol,quoteAt:t,bid:99.99,ask:100.01,depth:100000,feeBps:6,spreadBps:2,
 fundingRate:market==="FUTURES"?.0001:null,fundInterval:market==="FUTURES"?8:null,orderRules:{step:".001",priceTick:".01",minQty:".001",minAmount:"1",maxQty:"100"}});
function setup(market="SPOT",t=now,policy="SLOW_BREAKOUT",side=1,reason="RESEARCH_EDGE"){
 const q=quote(market,t),cutoff=Math.floor(t/H4)*H4;
 const c={policy,side,signalAt:cutoff,reference:100,stop:100-side*4,target:policy==="SLOW_BREAKOUT"?null:100+side*4,holdHours:policy==="SLOW_BREAKOUT"?240:24,
  regime:"SIDEWAYS",volumeCapacity:100,priorTurnover:1e7,cost:costBps(market,q,policy==="SLOW_BREAKOUT"?240:24),reason,score:1};
 return [{market,checkedAt:t,items:[q]},{revision,checkedAt:t,cutoff,modelDigest:"a".repeat(64),items:{BTCUSDT:{candidates:[c]}}}];
}
function db(){
 const map=new Map();return {get:async k=>structuredClone(map.get(k)),put:async writes=>{for(const [k,v] of Object.entries(writes))map.set(k,structuredClone(v));},
 list:async ({prefix,end,limit})=>new Map([...map].filter(([k])=>k.startsWith(prefix)&&(!end||k<end)).sort((a,b)=>b[0].localeCompare(a[0])).slice(0,limit).map(([k,v])=>[k,structuredClone(v)]))};
}
const candle=(t,o=100,h=101,l=99,c=100)=>[t,o,h,l,c,1];
const unexpected=async()=>{throw Error("Unexpected network call");};
test("future entry timestamp, bounded risk, rejected AI differs from fixed rules",()=>{
 const [s,r]=setup("FUTURES",now,"RANGE_RECLAIM",1,"UNCERTAIN_NET_EDGE"),a={equity:"100.00000000"};
 assert.equal(selectForward("FUTURES","ADAPTIVE",a,s,r,now),null);
 const p=selectForward("FUTURES","RANGE_RECLAIM",a,s,r,now);
 assert.equal(p.entryAt,base+H);assert.equal(p.entry,null);assert.ok(+p.quantity>0);
 assert.equal(selectForward("FUTURES","RANGE_RECLAIM",a,s,r,now+16000),null);
 assert.equal(selectForward("FUTURES","RANGE_RECLAIM",{equity:"1"},s,r,now),null);
 assert.equal(admission.entries,false);assert.equal(admission.live,false);
});
test("exact closed hour and funding coverage, no conflicting duplicates or nonfinite prices",()=>{
 const t=base,b=candle(t);
 assert.deepEqual(hourlyRows([candle(t+H),b,b],t,t+H),[b.slice(0,5)]);
 assert.throws(()=>hourlyRows([b,candle(t,100,102)],t,t+H),/CONFLICTING/);
 assert.throws(()=>hourlyRows([b],t,t+2*H),/MISSING/);
 assert.throws(()=>hourlyRows([[t,100,90,99,100]],t,t+H),/INVALID/);
 const rate=(time,fundingRate=".0001")=>({symbol:"BTCUSDT",fundingTime:String(time),fundingRate});
 assert.equal(settlements([rate(t),rate(t+8*H)],"BTCUSDT",t,t+8*H,8).size,2);
 assert.throws(()=>settlements([rate(t)],"BTCUSDT",t,t+8*H,8),/MISSING_FUNDING/);
 assert.throws(()=>settlements([rate(t),rate(t+4*H)],"BTCUSDT",t,t+8*H,8),/SCHEDULE_CHANGED/);
});
test("prospective decision freezes, no download before first candle closes, duplicate tick idempotent, conservative gap stop and costs",async()=>{
 const storage=db(),[s,r]=setup(),clock=()=>now;
 await forwardTick(storage,"SPOT",s,r,unexpected,clock);
 await forwardTick(storage,"SPOT",s,r,unexpected,clock);
 let page=await forwardPage(storage,"SPOT",null);
 assert.equal(page.events.length,2);assert.equal(page.state.lanes.ADAPTIVE.trades,0);
 assert.equal(page.state.lanes.ADAPTIVE.position.entry,null);
 const calls=[];
 const fetch=async(path,params)=>{calls.push(params);return [candle(base+H,100,110,93,99)];};
 const later=()=>base+2*H+60000;
 await forwardTick(storage,"SPOT",null,null,fetch,later);
 page=await forwardPage(storage,"SPOT",null);
 assert.equal(calls.length,1); // same market/range reused across lanes
 assert.equal(page.state.lanes.ADAPTIVE.trades,1);
 const trade=page.events.find(x=>x.kind==="CLOSE"&&x.lane==="ADAPTIVE");
 assert.equal(trade.reason,"STOP");assert.ok(new Decimal(trade.exit).lte(93));assert.ok(+trade.net<0);assert.ok(+trade.stressNet<+trade.net);
 assert.ok(new Decimal(trade.gross).sub(trade.fees).sub(trade.execution).sub(trade.funding).sub(trade.net).abs().lte(".00000003"));
 await forwardTick(storage,"SPOT",null,null,unexpected,later);
 assert.equal((await forwardPage(storage,"SPOT",null)).state.seq,page.state.seq);
 assert.equal((await forwardPage(storage,"SPOT",String(page.events[0].seq))).events[0].seq,page.events[0].seq-1);
});
test("unavailable future bars do not create a fill, data retry recovers once, collar rejects late gap",async()=>{
 const storage=db(),[s,r]=setup();
 await forwardTick(storage,"SPOT",s,r,unexpected,()=>now);
 const later=()=>base+2*H+60000;
 await forwardTick(storage,"SPOT",null,null,async()=>[],later);
 let page=await forwardPage(storage,"SPOT",null);
 assert.equal(page.state.lanes.ADAPTIVE.position.entry,null);assert.equal(page.state.lanes.ADAPTIVE.lastReason,"MISSING_CANDLE");
 const n=page.state.seq;
 await forwardTick(storage,"SPOT",null,null,async()=>[],later);
 assert.equal((await forwardPage(storage,"SPOT",null)).state.seq,n);
 await forwardTick(storage,"SPOT",null,null,async()=>[candle(base+H,103,104,102,103)],later);
 page=await forwardPage(storage,"SPOT",null);assert.equal(page.state.lanes.ADAPTIVE.position,null);assert.equal(page.state.lanes.ADAPTIVE.trades,0);
 assert.ok(page.events.some(e=>e.kind==="ENTRY_VETO"));
});
test("futures target/stop ambiguity, signed funding coverage and debit",async()=>{
 const storage=db(),t=base+7*H+1000,[s,r]=setup("FUTURES",t,"RANGE_RECLAIM",-1);
 await forwardTick(storage,"FUTURES",s,r,unexpected,()=>t);
 const later=()=>base+9*H+60000,start=base+8*H;
 const fetch=async(path,params)=>path.includes("fund-rate")?[{symbol:"BTCUSDT",fundingTime:String(start),fundingRate:"-.001"}]:
  params.type==="mark"?[candle(start,100,105,95,100)]:[candle(start,100,104,95,100)];
 await forwardTick(storage,"FUTURES",null,null,fetch,later);
 const page=await forwardPage(storage,"FUTURES",null),trade=page.events.find(x=>x.kind==="CLOSE"&&x.lane==="RANGE_RECLAIM");
 assert.ok(trade);assert.equal(trade.reason,"STOP");assert.ok(+trade.funding>0);assert.ok(+trade.net<0);
});
test("funding credit only for full holding interval and mark gap breaker",async()=>{
 const storage=db(),[s,r]=setup("FUTURES",base+6*H+1000,"RANGE_RECLAIM",1);
 await forwardTick(storage,"FUTURES",s,r,unexpected,()=>base+6*H+1000);
 const fetch=async(path,params)=>path.includes("fund-rate")?[{symbol:"BTCUSDT",fundingTime:String(base+8*H),fundingRate:"-.001"}]:
 [candle(base+7*H)];
 await forwardTick(storage,"FUTURES",null,null,fetch,()=>base+8*H+60000);
 const a=(await forwardPage(storage,"FUTURES",null)).state.lanes.RANGE_RECLAIM;
 assert.ok(+a.position.funding<0);assert.equal(a.position.cursor,base+8*H);
 // Artificial mark shock is a test fixture, not a research result.
 const events=advanceForward(a,candle(base+8*H),candle(base+8*H,100,101,1,100),new Map());
 assert.ok(events.some(e=>e.kind==="CLOSE"));assert.equal(events.at(-1).reason,"STOP");
 assert.equal(a.halted,true);
});
test("frozen model cannot switch and fixed strategy window records no trade",async()=>{
 const storage=db(),[s,r]=setup();
 await forwardTick(storage,"SPOT",s,r,unexpected,()=>now);
 const t=now+H4,[s2,r2]=setup("SPOT",t);
 r2.modelDigest="b".repeat(64);
 // Settled first candidates are vetoed by an adverse entry gap.
 await forwardTick(storage,"SPOT",s2,r2,async(_,p)=>Array.from({length:3},(_,i)=>candle(base+(1+i)*H,103,104,102,103)),()=>t+60000);
 const view=await forwardPage(storage,"SPOT",null);
 assert.equal(view.state.modelDigest,r.modelDigest);
 assert.equal(view.state.lastSlot,base+H4);
 assert.ok(view.events.some(e=>e.kind==="NO_TRADE"&&e.reason==="POSITION_BUSY")); // no hindsight re-entry on close slot
 const t3=now+2*H4,[s3,r3]=setup("SPOT",t3);r3.modelDigest=r2.modelDigest;
 await forwardTick(storage,"SPOT",s3,r3,unexpected,()=>t3);
 assert.ok((await forwardPage(storage,"SPOT",null)).events.some(e=>e.kind==="NO_TRADE"&&e.lane==="ADAPTIVE"&&e.reason==="FROZEN_MODEL_CHANGED"));
});
test("credible target exit logs net, unambiguous held-hour excursion and mark-to-market metrics",async()=>{
 const storage=db(),[s,r]=setup("FUTURES",now,"RANGE_RECLAIM",1);
 await forwardTick(storage,"FUTURES",s,r,unexpected,()=>now);
 const t=base+H,fetch=async(path)=>path.includes("fund-rate")?[]:[candle(t,100,103,99,102),candle(t+H,102,105,101,104)];
 await forwardTick(storage,"FUTURES",null,null,fetch,()=>base+3*H+60000);
 const page=await forwardPage(storage,"FUTURES",null),trade=page.events.find(e=>e.kind==="CLOSE"&&e.lane==="RANGE_RECLAIM");
 assert.equal(trade.reason,"TARGET");assert.ok(+trade.net>0);assert.ok(+trade.stressNet<+trade.net);
 assert.equal(trade.fullHours,1);assert.ok(Math.abs(trade.heldHourMfeBps-300)<1e-8);assert.ok(Math.abs(trade.heldHourMaeBps-100)<1e-8);
 assert.equal(page.state.lanes.RANGE_RECLAIM.profitFactor,null);
 assert.equal(page.state.lanes.RANGE_RECLAIM.approval,"RESEARCH_ONLY");
});
test("90 day enrollment cutoff does not retroactively create decisions and records skipped slots",async()=>{
 const storage=db(),[s,r]=setup();r.items.BTCUSDT.candidates=[];
 await forwardTick(storage,"SPOT",s,r,unexpected,()=>now);
 const t=now+3*H4,[s2,r2]=setup("SPOT",t);r2.items.BTCUSDT.candidates=[];
 await forwardTick(storage,"SPOT",s2,r2,unexpected,()=>t);
 const view=await forwardPage(storage,"SPOT",null);assert.equal(view.state.missingSlots,2);
 const late=now+90*24*H,[s3,r3]=setup("SPOT",late);
 await forwardTick(storage,"SPOT",s3,r3,unexpected,()=>late);
 assert.equal((await forwardPage(storage,"SPOT",null)).state.seq,view.state.seq);
});
test("decision skipped before the hour if storage publication is late",async()=>{
 const storage=db(),t=base+H-120000,[s,r]=setup("SPOT",t);
 let calls=0;const clock=()=>++calls<=2?t:base+H-30000;
 await forwardTick(storage,"SPOT",s,r,unexpected,clock);
 const page=await forwardPage(storage,"SPOT",null);
 assert.ok(page.events.every(e=>e.kind==="NO_TRADE"&&e.reason==="DECISION_TOO_LATE"));
 assert.ok(Object.values(page.state.lanes).every(a=>a.position===null));
 assert.equal(selectForward("SPOT","ADAPTIVE",{equity:"100"},...setup("SPOT",base+H-30000),base+H-30000),null);
});
