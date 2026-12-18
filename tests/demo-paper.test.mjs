import test from "node:test";
import assert from "node:assert/strict";
import {paperStart,paperEntry,paperMark,paperStop,paperTick} from "../apps/worker/demo-paper.mjs";
import {spotInputs,spotInputCheck,spotPool,spotStatus} from "../apps/worker/demo-spot.mjs";
const now=Date.UTC(2026,0,2,12),settings={marketType:"SPOT",coinMode:"FIXED",fixedSymbol:"PIUSDT",budget:"10"};
const t={symbol:"PIUSDT",bidPr:"1",askPr:"1.001",bidSz:"100",askSz:"100",quoteVolume:"2000000",ts:now};
const i={symbol:"PIUSDT",baseCoin:"PI",quoteCoin:"USDT",status:"online",areaSymbol:"no",minTradeUSDT:"1",maxMarketOrderValue:"1000",maxLimitOrderValue:"1000",quantityPrecision:"2",pricePrecision:"3",takerFeeRate:".001"};
test("spot rules use exact pair, current quote and actual minimum",()=>{
 assert.ok(spotInputs(t,i,now));assert.equal(spotPool([i],[t],"10",now,"PIUSDT").length,1);
 assert.equal(spotPool([i],[t],"10",now,"BTCUSDT").length,0);assert.equal(spotPool([i],[t],"1",now,"PIUSDT").length,0);assert.equal(spotStatus(now).state,"UNTRAINED");
});
test("paper spot forbids short and debits entry exactly once; stop still monitors exit",()=>{
 const p=paperStart(null,settings,now),plan={market:"SPOT",symbol:"PIUSDT",style:"SCALPING",side:"buy",qty:"2",price:"1.003",stopLoss:".9",takeProfit:"1.1"};
 assert.equal(paperEntry(p,{...plan,side:"sell"},t,".001",now,"x"),null);
 const a=paperEntry(p,plan,t,".001",now,"x");assert.ok(Number(a.cash)<8);assert.equal(paperEntry(a,plan,t,".001",now,"y"),null);
 const closed=paperMark(paperStop(a,now),{...t,bidPr:"1.2",askPr:"1.201",ts:now+60000},now+60000);
 assert.equal(closed.position,null);assert.equal(closed.enabled,false);assert.equal(closed.trades.length,1);assert.ok(Number(closed.summary.net)>0);assert.equal(closed.trades[0].funding,"0");
 assert.equal(paperMark(closed,t,now).trades.length,1);
});
test("paper auto untrained does not call market or AI",async()=>{
 let p=paperStart(null,{...settings,marketType:"AUTO"},now),calls=[];
 await paperTick({},p,async n=>{p=n;},()=>now,async(m,k,s)=>{calls.push([m,k,s]);return [];});
 assert.equal(p.position,null);assert.match(p.reason,/independently validated/);assert.equal(calls.length,0);
});

test("PI spot research metadata is not coupled to order capacity; actual paper capacity fails closed",()=>{
 const {maxMarketOrderValue,maxLimitOrderValue,areaSymbol,...minimal}=i;
 assert.ok(spotInputCheck(t,minimal,now,true).instrument);
 assert.equal(spotInputs(t,minimal,now),null);
 assert.ok(spotInputs(t,{...i,areaSymbol:"yes"},now));
 assert.equal(spotInputCheck(t,{...minimal,pricePrecision:""},now,true).reason,"Spot price precision or fee invalid");
});
test("paper fill cannot exceed bounded limit",()=>{
 const p=paperStart(null,settings,now),plan={market:"SPOT",symbol:"PIUSDT",style:"SCALPING",side:"buy",qty:"2",price:"1.001",stopLoss:".9",takeProfit:"1.1"};
 assert.equal(paperEntry(p,plan,t,".001",now,"x"),null);
});

test("untrained model never prevents monitoring an existing paper position",async()=>{
 const p=paperStart(null,settings,now),plan={market:"SPOT",symbol:"PIUSDT",style:"SCALPING",side:"buy",qty:"2",price:"1.003",stopLoss:".9",takeProfit:"1.1"};
 let state=paperEntry(p,plan,t,".001",now,"x"),calls=[];
 await paperTick({},state,async n=>{state=n;},()=>now+60000,async(m,k,s)=>{calls.push([m,k,s]);return [{...t,bidPr:"1.2",askPr:"1.201",ts:now+60000}];});
 assert.deepEqual(calls,[["SPOT","tickers","PIUSDT"]]);assert.equal(state.position,null);
});


test("explicit rule-based Spot paper test scans public data without a model or AI",async()=>{
 let state=paperStart(null,{...settings,technicalTest:true},now),calls=[];
 await paperTick({},state,async n=>{state=n;},()=>now,async(m,k,s)=>{calls.push([m,k,s]);return k==="instruments"?[i]:k==="tickers"?[t]:[];},()=>assert.fail("No AI in rules-only paper test"));
 assert.deepEqual(calls.slice(0,2),[["SPOT","instruments","PIUSDT"],["SPOT","tickers","PIUSDT"]]);
 assert.ok(calls.some(c=>c[1]==="candles"));
 assert.equal(state.position,null);assert.match(state.reason,/no affordable qualifying setup/);
});
test("rule-test simulated fill guards and exit record policy",()=>{
 const p=paperStart(null,{...settings,technicalTest:true},now),plan={market:"SPOT",symbol:"PIUSDT",style:"SCALPING",side:"buy",qty:"2",price:"1.003",stopLoss:".9",takeProfit:"1.1"};
 assert.equal(paperEntry(p,plan,{...t,ts:now-15001},".001",now,"x"),null);
 assert.equal(paperEntry(p,plan,{...t,symbol:"BTCUSDT"},".001",now,"x"),null);
 const bought=paperEntry(p,plan,t,".001",now,"x");
 assert.equal(bought.position.policy,"RULE_TEST");
 const stopped=paperStop(bought,now);
 assert.ok(paperMark(stopped,{...t,bidPr:"1.2",askPr:"1.201",ts:now-1},now).position);
 const sold=paperMark(stopped,{...t,bidPr:".8",askPr:".801",ts:now+60000},now+60000);
 assert.equal(sold.position,null);assert.equal(sold.enabled,false);assert.equal(sold.trades[0].policy,"RULE_TEST");assert.ok(Number(sold.summary.net)<0);assert.equal(sold.trades[0].simulation,true);
 assert.equal(paperMark(sold,t,now).trades.length,1);
});
