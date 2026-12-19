import test from "node:test";
import assert from "node:assert/strict";
import {H4,history,revision,closed4h,aggregate4h,setups,costBps,predict,evaluate} from "../packages/strategy/src/adaptive.mjs";
import {adaptiveScan,adaptiveView,adaptiveWrites,adaptivePage,modelState,capacity} from "../apps/worker/adaptive.mjs";
import {train} from "../scripts/adaptive-study.mjs";
const DAY=86400000,cutoff=Date.UTC(2026,11,19),now=cutoff+1000;
function bars(end=cutoff){
 const rows=Array.from({length:history},(_,j)=>[end-(history-j)*H4,100,100.2,99.8,100,10000]);
 rows.at(-1).splice(1,4,100,100.4,99.9,100.3);return rows;
}
const quote={symbol:"ETHUSDT",market:"SPOT",quoteAt:now,bid:100.29,ask:100.31,depth:100000,feeBps:10,spreadBps:2,
 orderRules:{step:".001",priceTick:".01",minQty:".001",minAmount:"1",maxQty:"1000"}};
const model={mean:Array(7).fill(0),scale:Array(7).fill(1),weights:Array(7).fill(0),min:Array(7).fill(-100),max:Array(7).fill(100),
 intercept:300,residuals:Array(40).fill(0),errorMargin:10};
const artifact={revision,status:"RESEARCH_ONLY",digest:"a".repeat(64),markets:{SPOT:{dataEnd:cutoff-H4,models:{SLOW_BREAKOUT:model}}}};
test("closed history invariant and causal 20-day breakout",()=>{
 const b=bars(),setup=setups(b,"SPOT",cutoff);
 assert.equal(setup.candidates[0].policy,"SLOW_BREAKOUT");
 assert.deepEqual(setups([...b,[cutoff,100,200,1,150,100000]],"SPOT",cutoff),setup);
 assert.equal(closed4h([...b,[...b[0].slice(0,4),99.9,10000]],cutoff),null);
 assert.equal(closed4h(b.slice(1),cutoff),null);
 const short=bars();short.at(-1).splice(1,4,100,100.1,99.6,99.7);
 assert.ok(setups(short,"FUTURES",cutoff).candidates.some(x=>x.side===-1));
 assert.ok(setups(short,"SPOT",cutoff).candidates.every(x=>x.side===1));
 const rows=Array.from({length:5},(_,j)=>[cutoff+j*H4/4,100,101,99,100,1]);
 assert.equal(aggregate4h(rows,H4/4).length,1);
});
test("cost calculation includes both legs, conservative fee floor and no funding credit",()=>{
 assert.equal(costBps("SPOT",quote,24).totalBps,70);
 const q={feeBps:6,spreadBps:5,fundingRate:-.0001,fundInterval:8};
 assert.equal(costBps("FUTURES",q,24).totalBps,41);
 assert.equal(costBps("FUTURES",q,24,true).totalBps,82);
 assert.equal(costBps("FUTURES",{...q,fundInterval:null},24),null);
 assert.equal(costBps("SPOT",{...quote,spreadBps:30},24),null);
});
test("meta model rejects out-of-distribution, uncertain and stressed edge",()=>{
 const c=setups(bars(),"SPOT",cutoff).candidates[0];
 assert.equal(evaluate(c,"SPOT",quote,null).reason,"MODEL_UNAVAILABLE_OR_OUT_OF_RANGE");
 assert.equal(evaluate(c,"SPOT",quote,{...model,intercept:60}).reason,"UNCERTAIN_NET_EDGE");
 assert.equal(evaluate(c,"SPOT",quote,{...model,intercept:100}).reason,"STRESS_COST_VETO");
 assert.equal(evaluate(c,"SPOT",quote,model).reason,"RESEARCH_EDGE");
 assert.equal(predict(model,Array(7).fill(101),costBps("SPOT",quote,24)),null);
 assert.equal(modelState("SPOT",cutoff+91*DAY,artifact).status,"MODEL_STALE_OR_MISSING");
 assert.equal(modelState("FUTURES",now,artifact).status,"MODEL_STALE_OR_MISSING");
});
test("bounded incremental scans, quote expiration, missing candles and research-only ranking",async()=>{
 const snapshot={market:"SPOT",checkedAt:now,items:[quote]},calls=[];
 const request=async(p,q)=>{calls.push(q);return bars(Math.floor((q.endTime+1)/H4)*H4).slice(-q.limit);};
 const first=await adaptiveScan(snapshot,{},request,()=>now,artifact);
 assert.equal(calls.length,1);assert.equal(first.result.items.ETHUSDT.reason,"RESEARCH_EDGE");
 assert.equal(adaptiveView(first.result,quote,"100",now).decision,"NO TRADE");
 assert.equal(adaptiveView(first.result,quote,"1",now).reason,"CAPACITY_VETO");
 assert.equal(adaptiveView(first.result,quote,"100",now+16000).reason,"QUOTE_EXPIRED");
 await adaptiveScan(snapshot,first.cache,request,()=>now,artifact);
 assert.equal(calls.length,1);
 const next={...snapshot,checkedAt:now+H4,items:[{...quote,quoteAt:now+H4}]};
 // The rolling fixture changes the old signal bar: conflict must be rejected.
 const failed=await adaptiveScan(next,first.cache,request,()=>now+H4,artifact);
 assert.equal(calls.at(-1).limit,3);assert.equal(failed.result.items.ETHUSDT.reason,"INCOMPLETE_CLOSED_CANDLES");
 assert.equal(failed.cache.ETHUSDT,undefined);
 const clean=await adaptiveScan(next,first.cache,async()=>[[cutoff,100.3,100.5,100.2,100.4,10000]],()=>now+H4,artifact);
 assert.equal(clean.cache.ETHUSDT.cutoff,cutoff+H4);
 const cap=capacity(quote,first.result.items.ETHUSDT.detail,"100");assert.ok(+cap.notional<=20);
});
test("prospective slots remain immutable and paginated with no order decision",async()=>{
 const storage=new Map(),db={get:k=>storage.get(k),list:({prefix,end,limit})=>new Map([...storage].filter(([k])=>k.startsWith(prefix)&&(!end||k<end)).sort((a,b)=>b[0].localeCompare(a[0])).slice(0,limit))};
 const snap={market:"SPOT",checkedAt:now,items:[quote]},result=(await adaptiveScan(snap,{},async()=>bars(),()=>now,artifact)).result;
 const write=async(s,r)=>{const o=await adaptiveWrites(db,s,r);Object.entries(o).forEach(([k,v])=>storage.set(k,v));return o;};
 await write(snap,result);assert.deepEqual(await write(snap,result),{});
 assert.deepEqual(await write(snap,{...result,cutoff:cutoff+H4,modelDigest:"b".repeat(64)}),{});
 await write({...snap,checkedAt:now+2*H4},{...result,cutoff:cutoff+2*H4});
 const view=await adaptivePage(db,"SPOT",null);
 assert.equal(view.state.missingSlots,1);assert.equal(view.observations.length,2);
 assert.equal((await adaptivePage(db,"SPOT",view.observations[0].slot)).observations.length,1);
 assert.deepEqual(await write(snap,{...result,cutoff:cutoff+90*DAY}),{});
});
test("training uses only fully resolved past labels and rejects insufficient histories",()=>{
 const base=Date.UTC(2025,0,1),rows=Array.from({length:200},(_,j)=>({c:{signalAt:base+j*DAY,features:[1,Math.sin(j),0,1,0,0,0]},label:{gross:j%2?200:-100,at:base+(j+1)*DAY}}));
 const at=base+180*DAY,m=train(rows,at,90);
 assert.ok(m);assert.ok(m.fitEnd<at-90*DAY&&m.calEnd<at);
 const changed=rows.map(r=>r.c.signalAt>=at?{...r,label:{gross:1e9,at:r.label.at}}:r);
 assert.deepEqual(train(changed,at,90),m);
 assert.equal(train(rows.slice(0,12),at,90),null);
});
