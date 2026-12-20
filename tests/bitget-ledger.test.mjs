import test from "node:test";
import assert from "node:assert/strict";
import {reconcile} from "../scripts/reconcile-bitget.mjs";
import example from "./fixtures/bitget-demo-synthetic.json" with {type:"json"};
import {paperTick,paperMark} from "../apps/worker/demo-paper.mjs";
import {signedFunding,withSettlements} from "../apps/worker/paper-funding.mjs";

test("synthetic partial fills tie to the position, fee, signed funding and equity exactly",()=>{
 const x=reconcile(example);
 assert.equal(x.netUSDT,"1.6888");assert.equal(x.account,"MATCHED_WITHIN_EXPORT");
 assert.equal(x.rows[0].fees,"0.1212");assert.equal(x.rows[0].costs[0].slippageUSDT,"-0.001");
 assert.equal(x.rows[0].costs[1].slippageUSDT,"0.001");assert.equal(x.missingQuotes,1);
 assert.equal(x.decision,"NO TRADE");assert.equal(x.paperTradesCredited,0);
});
test("incomplete balance proof remains explicit, signed fees cannot be deducted twice",()=>{
 const {opening,closing,transfers,...x}=structuredClone(example);
 x.feeConvention="SIGNED";
 for(const f of x.fills)f.feeDetail[0].fee="-"+f.feeDetail[0].fee;
 assert.equal(reconcile(x).account,"MISSING_BALANCE_BRIDGE");
 assert.equal(reconcile(x).netUSDT,"1.6888");
});
test("reject duplicate, missing, mixed, unsupported, mispriced and unreconciled history",()=>{
 for(const corrupt of [
  d=>d.fills.push(d.fills[0]),d=>d.fills.splice(1,1),d=>d.fills[1].mode="LIVE",
  d=>d.positions[0].totalFunding="0",d=>d.fills[0].tradeSide="flip",d=>d.fills[0].side="sell",
  d=>d.fills[0].feeDetail[0].feeCoin="BGB",d=>d.positions[0].openPriceAvg="40000",
  d=>d.positions[0].netProfit="100",d=>d.closing="200",d=>d.complete=false,
  d=>d.flatAtBothEnds=false,d=>d.fills[2].createdTime="1780291014500",d=>d.orders[0].quoteAt-=18000,
  d=>d.fills[2].positionId="foreign",d=>d.transfers.push(d.transfers[0]),d=>d.fills[1].execQty="NaN"]){
   const x=structuredClone(example);corrupt(x);assert.throws(()=>reconcile(x));
 }
});
const time=Date.UTC(2026,11,20,8);
const o={market:"FUTURES",symbol:"BTCUSDT",side:"buy",qty:"1",fundInterval:8,entryPrice:"100",
 confirmedAt:time-120000,clientOid:"p",style:"INTRADAY",feeRate:"0.001",entryFee:"0.1",margin:"100",
 stopLoss:"95",takeProfit:"110",fundingRate:"0.099"};
const q={symbol:o.symbol,category:"USDT-FUTURES",ts:time+60000,bid1Price:"111",ask1Price:"112",bid1Size:"2",ask1Size:"2"};
const settled={time,rate:"0.001",mark:"104"};
const pos={...o,settlements:[settled]};
test("funding occurs only at settlement, with correct direction and no ambiguous credit",()=>{
 assert.equal(signedFunding(o,time-1).toFixed(),"0");assert.equal(signedFunding(o,time+1),null);
 assert.equal(signedFunding(pos,time+1).toFixed(),"-0.104");
 assert.equal(signedFunding({...pos,side:"sell"},time+1).toFixed(),"0.104");
 assert.equal(signedFunding({...pos,side:"sell"},time).toFixed(),"0");
 assert.equal(signedFunding({...pos,settlements:[settled,settled]},time+1),null);
 assert.equal(signedFunding({...pos,settlements:[{...settled,rate:"-0.001"}]},time+1).toFixed(),"0.104");
});
test("settlement requires public rate and prior mark with no lookahead",async()=>{
 const rate={symbol:o.symbol,fundingTime:String(time),fundingRate:"0.001"};
 const bar=[String(time-60000),"103","105","101","104"];
 const stub=(rates,bars)=>async path=>path.endsWith("candles")?bars:rates;
 const x=await withSettlements(o,time+1,stub([rate],[bar]));
 assert.deepEqual(x.settlements,[settled]);
 await assert.rejects(withSettlements(o,time+1,stub([],[])));
 await assert.rejects(withSettlements(o,time+1,stub([rate,rate],[bar])));
 await assert.rejects(withSettlements(o,time+1,stub([rate],[[String(time),...bar.slice(1)]])));
});
test("triggered paper exit remains priced at original quote through funding outage and retry",async()=>{
 let state={enabled:false,position:o,daily:{day:"2026-12-20",attempts:1,budget:"200",net:"0",trades:0,lossStreak:0},
  settings:{budget:"200"},trades:[],cash:"99.9",equity:"199.9"};
 const save=async v=>{state=v;};
 await paperTick({},state,save,()=>q.ts,async()=>[q],undefined,async()=>{throw Error("missing");});
 assert.equal(state.status,"FUNDING_PENDING");assert.equal(state.trades.length,0);
 await paperTick({},state,save,()=>q.ts+600000,async()=>assert.fail(),undefined,async()=>pos);
 assert.equal(state.position,null);assert.equal(state.trades[0].funding,"-0.104");
 assert.equal(state.trades[0].at,q.ts);assert.equal(state.trades[0].avgPrice,"110.889");
 assert.equal(state.trades[0].net,"10.574111");assert.equal(state.enabled,false);
 assert.equal(paperMark(state,q,q.ts).trades.length,1);
});
test("missing or stale quote invalidates previously displayed paper marks",()=>{
 const p={position:o,equity:"205",unrealized:"5",markAt:time};
 for(const quote of [null,q,{...q,bid1Size:"0"}]){
  const a=paperMark(p,quote,q.ts+16000);
  assert.equal(a.equity,null);assert.equal(a.unrealized,null);assert.equal(a.markAt,null);
 }
});
test("invalid exposure cannot generate a funding credit",()=>{
 for(const bad of [{qty:"0"},{qty:"-1"},{side:"unknown"}])
  assert.equal(signedFunding({...pos,...bad},time+1),null);
});
test("delayed settlement keeps original price and does not charge tomorrow",async()=>{
 let p={enabled:false,position:o,daily:{day:"2026-12-20",attempts:1,budget:"200",net:"0",trades:0,lossStreak:0},
  settings:{budget:"200"},trades:[],cash:"99.9",equity:"199.9"};
 const save=async x=>{p=x;};
 await paperTick({},p,save,()=>q.ts,async()=>[q],undefined,async()=>{throw Error("pending");});
 assert.equal(p.status,"FUNDING_PENDING");
 await paperTick({},p,save,()=>q.ts+86400000,async()=>assert.fail(),undefined,async()=>pos);
 assert.equal(p.daily.day,"2026-12-21");assert.equal(p.daily.net,"0");
 assert.equal(p.trades[0].at,q.ts);assert.equal(p.trades[0].net,"10.574111");
});
