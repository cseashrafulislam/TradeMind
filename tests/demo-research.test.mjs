import test from "node:test";
import assert from "node:assert/strict";
import {entryLimit,favorableReach,costQualifiedTarget,protectiveStop} from "../apps/worker/demo-scan.mjs";
import {normalizeReturn,alignedStart,researchV2} from "../scripts/demo-research-v2.mjs";
import {simulate,observations} from "../scripts/demo-research.mjs";
const plan={side:"buy",qty:"1",price:"101",stopLoss:"95",takeProfit:"110"};
const costs={spreadBps:10,slippageBps:10,feeBps:10,fundingBps:5};
test("same-bar target and stop collision uses adverse outcome and charges costs",()=>{
 const res=simulate(plan,[{ts:0,open:100,high:111,low:94,close:105}],costs);
 assert.equal(res.reason,"STOP");assert.ok(res.netPnl<-5);assert.ok(res.fees>0);assert.ok(res.funding>0);
 assert.equal(simulate(plan,[{ts:0,open:105,high:111,low:94,close:105}],costs),null);
});
test("short stop and gaps use conservative prices",()=>{
 const res=simulate({side:"sell",qty:"1",price:"99",stopLoss:"105",takeProfit:"90"},[{ts:0,open:100,high:101,low:99,close:100},{ts:60000,open:108,high:109,low:89,close:90}],costs);
 assert.equal(res.reason,"STOP");assert.ok(res.exit>108);assert.ok(res.netPnl<0);
});
test("research rejects spot datasets and inadequate history",()=>{
 assert.throws(()=>observations({symbol:"BTCUSDT",category:"SPOT",candles:[]}),/USDT-FUTURES/);
 assert.throws(()=>observations({symbol:"BTCUSDT",category:"USDT-FUTURES",instrument:{symbol:"BTCUSDT",category:"USDT-FUTURES",takerFeeRate:".001"},candles:[]}),/consecutive/);
});

test("normalized return is invariant under quantity scaling",()=>{
 const bars=[{ts:0,open:100,high:111,low:98,close:105}];
 const small=normalizeReturn(simulate({...plan,qty:"1"},bars,costs),1),large=normalizeReturn(simulate({...plan,qty:"250"},bars,costs),250);
 for(const field of ["netPnl","fees","funding"])assert.ok(Math.abs(small[field]-large[field])<1e-12);
 assert.equal(normalizeReturn(null,1),null);
});

test("day samples align even if the first historical minute is not a five-minute boundary",()=>{
 const minute=60000,start=Date.UTC(2026,0,2,12,1);
 assert.equal(alignedStart(start,5,1800),1804);
 assert.equal((start+alignedStart(start,5,1800)*minute)%(5*minute),0);
 assert.equal(alignedStart(start,1,360),360);
});
test("bounded marketable limit uses visible quote and inward tick rounding",()=>{
 const ask=100.05,bid=99.95,tick=".01",buy=entryLimit(bid,ask,tick,true),sell=entryLimit(bid,ask,tick,false);
 assert.ok(buy.gte(ask)&&buy.lte(ask*1.0025));assert.ok(sell.lte(bid)&&sell.gte(bid*.9975));
 const candle={ts:0,open:100,high:101,low:99,close:100};
 const p={side:"buy",qty:"1",price:buy.toFixed(),stopLoss:"95",takeProfit:"110"};
 // Normal unchanged quote fits, higher spread/slippage still rejects.
 assert.equal(simulate(p,[candle],{...costs,spreadBps:25,slippageBps:25}),null);
 assert.ok(simulate(p,[candle],costs));
});
test("unaligned PI futures history evaluates day samples instead of skipping all",()=>{
 const start=Date.UTC(2026,0,1,0,1),symbol="PIUSDT",category="USDT-FUTURES";
 const candles=Array.from({length:2100},(_,j)=>({ts:start+j*60000,open:1,high:1.001,low:.999,close:1,volume:100}));
 const instrument={symbol,category,status:"online",type:"perpetual",quoteCoin:"USDT",instrumentType:"crypto",priceMultiplier:".00001",takerFeeRate:".0006"};
 const d=researchV2({symbol,category,instrument,candles},"DAY",true);
 assert.ok(d.qualifying+Object.values(d.rejections).reduce((a,b)=>a+b,0)>0);
});

test("cost target remains inside historical reach and preserves minimum net reward/risk",()=>{
 assert.equal(costQualifiedTarget("100","99","1",".01",true,".001",.001,0,.01,100),null);
 const p=costQualifiedTarget("100","99","1",".01",true,".001",.001,0,.10,100);
 assert.ok(p);assert.ok(p.economics.base.reward.gte(p.economics.base.loss.times(2)));assert.ok(p.economics.stress.reward.gte(p.economics.stress.loss));assert.ok(p.target.lte(110));
 const bars=Array.from({length:360},()=>({open:100,high:102,low:99,close:100}));
 assert.equal(favorableReach(bars,15,true),.02);assert.equal(favorableReach(bars,15,false),.01);
});

test("protective stop stays outside executable quote despite FOK buffer and tick rounding",()=>{
 const bid=99.95,ask=100.05,tick=".01";
 for(const long of [true,false]){
  const price=entryLimit(bid,ask,tick,long),stop=protectiveStop(bid,ask,.01,tick,long,"SCALPING");
  assert.ok(stop);assert.ok(long?stop.lt(bid):stop.gt(ask));
  assert.ok(price.minus(stop).abs().gte(.3));
  const target=costQualifiedTarget(price,stop,price.minus(stop).abs(),tick,long,".001",.001,0,.10,100);
  if(target){assert.ok(target.economics.base.reward.gte(target.economics.base.loss.times(2)));assert.ok(target.economics.stress.reward.gte(target.economics.stress.loss));}
 }
});
