import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {dailySeries,signal,targetWeights,evaluatePortfolio,COSTS,END,START} from "../scripts/portfolio-research.mjs";
import {AS_OF,UNIVERSE} from "../scripts/swing-robustness.mjs";
const day=86400000,span=4*3600000;
function series(symbol="BTCUSDT",rate=1){
 const bars=new Map();
 for(let j=-120;j<32;j++){
  const open=100*Math.pow(rate,j+120),close=open*rate;
  bars.set(START+j*day,{ts:START+j*day,open,close,high:Math.max(open,close),low:Math.min(open,close)});
 }
 return {symbol,feeBps:20,bars};
}
test("raw input cryptographic verification, no partial UTC day",()=>{
 const candles=Array.from({length:14},(_,j)=>({ts:AS_OF-(14-j)*span,open:1,high:1.1,low:.9,close:1,volume:1}));
 const data={symbol:"BTCUSDT",category:"SPOT",timeframeMinutes:240,instrument:{symbol:"BTCUSDT",quoteCoin:"USDT",status:"online",takerFeeRate:".002"},candles};
 const digest=createHash("sha256").update(JSON.stringify(candles)).digest("hex");
 assert.throws(()=>dailySeries(data,"bad"),/SHA-256/);
 const s=dailySeries(data,digest);
 assert.equal(s.bars.size,2);assert.equal(Math.max(...s.bars.keys()),END-day);
});
test("current and future bars cannot influence entry targets; missing warmup rejects",()=>{
 const s=series("BTCUSDT",1.002),a=signal(s,START);
 s.bars.set(START,{open:1,close:999999,high:999999,low:1});assert.deepEqual(signal(s,START),a);
 s.bars.delete(START-100*day);assert.equal(signal(s,START),null);
});
test("portfolio weights respect per-asset and total allocation caps",()=>{
 const ss=Object.fromEntries(UNIVERSE.map((s,n)=>[s,series(s,1.001+n*.0001)]));
 for(const strategy of ["DIVERSIFIED_TREND","MOMENTUM_TOP3","PULLBACK_TOP3","BTC_TREND"]){
  const w=Object.values(targetWeights(ss,START,strategy));assert.ok(w.every(x=>x<=.2));assert.ok(w.reduce((a,b)=>a+b,0)<=.600000000000001);
 }
 assert.equal(Object.keys(targetWeights(ss,START,"MOMENTUM_TOP3")).length,3);
 assert.equal(Object.keys(targetWeights(ss,START,"PULLBACK_TOP3")).length,0);
});
test("flat benchmark loses only costs, cash benchmark is zero and all trades reconcile",()=>{
 const ss={BTCUSDT:series()};
 const args={start:START,end:START+30*day,cost:COSTS.BASE};
 const hold=evaluatePortfolio(ss,{...args,strategy:"BTC_20_HOLD"}),cash=evaluatePortfolio(ss,{...args,strategy:"CASH"});
 assert.equal(cash.netReturn,0);assert.equal(cash.buyOrders,0);assert.equal(hold.buyOrders,1);assert.equal(hold.sellOrders,1);
 assert.ok(hold.netReturn<0);assert.ok(hold.ledger.every(x=>x.cashAfter>=0));
 assert.ok(Math.abs(hold.ledger.reduce((a,x)=>a+x.fee,0)-hold.fees)<1e-12);
 assert.ok(Math.abs(hold.ledger.at(-1).cashAfter-1-hold.netReturn)<1e-12);
 const stress=evaluatePortfolio(ss,{...args,strategy:"BTC_20_HOLD",cost:COSTS.STRESS});assert.ok(stress.netReturn<hold.netReturn);
});
test("a missing held price fails instead of silently dropping an asset",()=>{
 const s=series();s.bars.delete(START+day);
 assert.throws(()=>evaluatePortfolio({BTCUSDT:s},{strategy:"BTC_20_HOLD",start:START,end:START+3*day,cost:COSTS.BASE}),/Missing held/);
});
