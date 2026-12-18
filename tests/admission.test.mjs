import test from "node:test";
import assert from "node:assert/strict";
import {guardedControl,guardedTick,demoStatus,demoOrder,demoRequest} from "../apps/worker/demo.mjs";
import {closedCandles} from "../apps/worker/market.mjs";
import {marketRegime} from "../apps/worker/demo-regime.mjs";
import {performance,portfolioBlock} from "../apps/worker/demo-risk.mjs";
const now=Date.UTC(2026,11,18,12),minute=60000;
const storage=value=>({get:async()=>structuredClone(value),put:async(k,v)=>{value=structuredClone(v);}});
test("release veto covers concurrent starts and smoke tests without touching storage or the exchange",async()=>{
 const actions=["SPOT","FUTURES","AUTO"].flatMap(marketType=>["start","start-test"].map(action=>
  guardedControl({},null,{action,marketType,confirm:"DEMO_ONLY",budget:"100",entries:true,technicalTest:true})));
 for(const r of await Promise.all(actions))assert.equal(r.statusCode,409);
});
test("existing armed bots stop on first tick and duplicate scheduled ticks cannot open positions",async()=>{
 for(const state of [{enabled:true,mode:"INTRADAY"},{enabled:true,mode:"EXECUTION_TEST"},{runMarket:"SPOT",paper:{enabled:true}}]){
  const st=storage(state);
  for(let i=0;i<2;i++)await guardedTick({},st,()=>assert.fail("attempted entry"));
  const status=await demoStatus({},st);
  assert.equal(status.enabled,false);assert.equal(status.admission.entries,false);
 }
});
test("pending intent survives unavailable credentials and admission lock",async()=>{
 const pending={symbol:"ETHUSDT",clientOid:"prior"};
 const st=storage({enabled:true,pending});
 await guardedTick({},st);
 const after=await demoStatus({},st);
 assert.equal(after.status,"RECONCILING");assert.deepEqual(after.pending,pending);assert.equal(after.enabled,false);
});
test("reject extra order fields, query overrides and inverted protective prices before signing",async()=>{
 const env={BITGET_DEMO_KEY:"x",BITGET_DEMO_SECRET:"y",BITGET_DEMO_PASSPHRASE:"z"};
 const order=demoOrder({qty:"1",side:"sell",price:"100",takeProfit:"90",stopLoss:"110"},"d1");
 for(const [params,body] of [[{}, {...order,unknown:"1"}],[{qty:"10"},order],[{},{...order,takeProfit:"120"}],[{},{...order,slTriggerBy:"last"}]])
  await assert.rejects(demoRequest(env,"/api/v3/trade/place-order",params,body,()=>assert.fail()),/DEMO_ORDER_NOT_ALLOWED/);
});
test("closed bars deduplicate only identical rows, enforce interval, gaps and OHLCV",()=>{
 const a=[now-3*minute,1,2,.7,1,3],b=[now-2*minute,...a.slice(1)],c=[now-minute,...a.slice(1)];
 assert.equal(closedCandles([a,b,c,b,[now,1,2,1,2,1]],now).length,3);
 for(const rows of [[a,c],[b,[...b.slice(0,5),2]],[a,[b[0],1,2,1,3,4]],[[now-minute,1,2,1,1,null]]])
  assert.deepEqual(closedCandles(rows,now),[]);
 assert.deepEqual(closedCandles([c],now,300000),[]);
});
test("recent range spike uses an independent historical reference",()=>{
 const rows=Array.from({length:360},(_,j)=>{
  const width=j>=300?.4:.1;
  return {ts:now-(360-j)*minute,open:100,high:100+width,low:100-width,close:100,volume:10};
 });
 assert.equal(marketRegime(rows,now).name,"HIGH_VOLATILITY");
});
test("weekly realized losses persist across sessions, curves reconcile and incomplete totals fail closed",()=>{
 const day=86400000,trades=[{positionId:"a",net:"-4",at:now-day},{positionId:"b",net:".1",at:now}];
 const view=performance(trades,{trades:1,net:".1"},"100",now);
 assert.deepEqual(view.periods,{day:"0.1",week:"-3.9",month:"-3.9"});
 assert.equal(view.curve.at(-1).equity,"100.1");
 assert.equal(performance(trades,{trades:1,net:"4"},"100",now).curve.length,0);
 assert.equal(portfolioBlock(trades,null,"100",now),"WEEKLY_LOSS");
 assert.equal(portfolioBlock(trades,null,"100",now+3*day),null);
 assert.equal(portfolioBlock([],{drawdown:"5"},"100",now),"SESSION_DRAWDOWN");
 assert.equal(portfolioBlock(Array.from({length:100},(_,i)=>({positionId:String(i),net:"1",at:now-i})),null,"100",now),"INCOMPLETE_HISTORY");
});
