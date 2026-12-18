import test from "node:test";
import assert from "node:assert/strict";
import {features,marketState,evaluateChallenger,SCENARIOS} from "../scripts/regime-challenger.mjs";
const DAY=86400000,start=Date.UTC(2025,0,1),end=start+12*DAY;
const names=["BTCUSDT","ETHUSDT","SOLUSDT","XRPUSDT","PIUSDT","ADAUSDT","DOGEUSDT","BNBUSDT"];
function fixture({fall=false,stop=false}={}){
 return Object.fromEntries(names.map(symbol=>{
  const bars=new Map();
  for(let i=-130;i<12;i++){
   const close=100*Math.pow(fall?.99:1.01,i+130),open=close/(fall?.99:1.01),low=Math.min(open,close)*.997,high=Math.max(open,close)*1.002;
   bars.set(start+i*DAY,{ts:start+i*DAY,open,close,low:stop&&i===0?low*.5:low,high});
  }
  return [symbol,{symbol,bars,feeBps:20,digest:symbol}];
 }));
}
test("features never read current or future candles and check true SMA slope",()=>{
 const series=fixture(),before=features(series.BTCUSDT,start);
 assert.equal(before.trend,true);
 assert.equal(before.breakout,true);
 const today=series.BTCUSDT.bars.get(start);
 today.close*=5;today.high*=5;today.low*=.1;
 assert.deepEqual(features(series.BTCUSDT,start),before);
 assert.equal(features(fixture({fall:true}).BTCUSDT,start).trend,false);
});
test("risk-on requires BTC and at least eight available members",()=>{
 const all=Object.fromEntries(names.map(n=>[n,{trend:true}]));
 assert.equal(marketState(all).riskOn,true);
 assert.equal(marketState({...all,BTCUSDT:{trend:false}}).riskOn,false);
 assert.equal(marketState({...all,ETHUSDT:null}).riskOn,false);
 assert.equal(marketState(Object.fromEntries(names.map((n,i)=>[n,{trend:i<3}]))).riskOn,false);
});
test("risk-off market does not open positions or incur fees",()=>{
 const r=evaluateChallenger(fixture({fall:true}),{start,end,cost:SCENARIOS.BASE});
 assert.equal(r.trades,0);assert.equal(r.netReturn,0);assert.equal(r.fees,0);assert.equal(r.riskOnDays,0);
});
test("all fills reconcile and final positions liquidate; never exceed three positions",()=>{
 const r=evaluateChallenger(fixture(),{start,end,cost:SCENARIOS.BASE});
 assert.equal(r.trades,3);assert.equal(r.riskOnDays,12);
 assert.ok(r.netReturn>0);assert.ok(r.fees>0);
 assert.ok(r.ledger.every(t=>t.reason==="PERIOD_END"&&t.exitAt===end&&t.entryAt===start));
 assert.ok(Math.abs(r.netReturn-r.ledger.reduce((s,t)=>s+t.net,0))<1e-10);
 assert.ok(Math.abs(r.fees-r.ledger.reduce((s,t)=>s+t.entryFee+t.exitFee,0))<1e-10);
 assert.ok(r.ledger.every(t=>t.entryCost<=.2));
});
test("adverse stop fills worsen the same triggered stop and ledger stays reconciled",()=>{
 const series=fixture({stop:true}),options={start,end:start+2*DAY};
 const base=evaluateChallenger(series,{...options,cost:SCENARIOS.BASE});
 const worst=evaluateChallenger(series,{...options,cost:{...SCENARIOS.BASE,worstStopFill:true}});
 assert.equal(base.trades,3);assert.equal(worst.trades,3);
 assert.ok(base.ledger.every(t=>t.reason==="STOP"));
 assert.ok(worst.netReturn<base.netReturn);
 assert.ok(worst.lowEnvelopeDrawdown>=worst.maxDrawdown);
});
test("invalid window or cost is rejected",()=>{
 assert.throws(()=>evaluateChallenger(fixture(),{start,end:start,cost:SCENARIOS.BASE}));
 assert.throws(()=>evaluateChallenger(fixture(),{start,end,cost:{...SCENARIOS.BASE,feeMultiplier:-1}}));
});
