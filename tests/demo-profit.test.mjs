import test from "node:test";
import assert from "node:assert/strict";
import {profitProjection,reconcileProfit,addProfit,costRank,dailyProfit,profitLocked} from "../apps/worker/demo-profit.mjs";
test("cost model vetoes thin targets and stress losses",()=>{
 assert.equal(profitProjection("100","99.7","100.9",".001",".001",".0005").eligible,false);
 const p=profitProjection("100","98","106",".001",".001",".0005");
 assert.equal(p.eligible,true);assert.ok(p.stress.cost.gt(p.base.cost));assert.ok(p.base.reward.lt(p.base.gross));
});
const start=1767355200000,p={symbol:"ETHUSDT",side:"buy",style:"SCALPING",qty:"2",entryPrice:"100",submittedAt:start,confirmedAt:start+60000,exchangeCreatedAt:start+1000};
const h={positionId:"123",category:"USDT-FUTURES",symbol:"ETHUSDT",marginCoin:"USDT",marginMode:"isolated",holdMode:"one_way_mode",posSide:"long",createdTime:String(start+1000),updatedTime:String(start+120000),openTotalPos:"2",closeTotalPos:"2",openPriceAvg:"100",closePriceAvg:"101",cumRealisedPnl:"2",openFeeTotal:"-0.2",closeFeeTotal:"-0.202",totalFunding:"-0.01",cashDividend:"0",netProfit:"1.588"};
test("actual net profit uses unique matched history and signed fees; no fabricated reconciliation",()=>{
 const t=reconcileProfit(p,{list:[h]},start+180000);
 assert.equal(t.net,"1.588");assert.equal(t.fee,"0.402");assert.equal(addProfit(null,t).net,"1.588");
 assert.equal(reconcileProfit(p,{list:[h,h]},start+180000),null);
 assert.equal(reconcileProfit(p,{list:[{...h,netProfit:"2"}]},start+180000),null);
 assert.equal(reconcileProfit(p,{list:[h]},start+180000,["123"]),null);
 assert.equal(reconcileProfit({...p,exchangeCreatedAt:null},{list:[h]},start+180000),null);
 assert.equal(reconcileProfit(p,{list:[{...h,openTotalPos:"3"}]},start+180000),null);
});
test("profit aggregation uses decimal exact totals and drawdown",()=>{
 const s=addProfit(null,{gross:"1",fee:".1",funding:"0",net:".9"});
 const x=addProfit(s,{gross:"-.2",fee:".1",funding:"0",net:"-.3"});
 assert.equal(x.net,"0.6");assert.equal(x.drawdown,"0.3");assert.equal(x.lossStreak,1);
});

test("realized loss guard survives rearming within UTC day",()=>{const now=Date.UTC(2026,0,2,12);let s=dailyProfit(null,now,{net:"-.004"});s=dailyProfit(s,now,{net:"-.005"});assert.equal(profitLocked(dailyProfit(s,now+60000),"1"),true);assert.equal(profitLocked(dailyProfit(s,now+86400000),"1"),false);});
