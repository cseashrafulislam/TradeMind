import test from "node:test";
import assert from "node:assert/strict";
import {piMarketCheck,piReadiness} from "../apps/worker/pi-readiness.mjs";
import {downloadPi} from "../scripts/download-pi-history.mjs";
const now=Date.UTC(2026,0,2,12),symbol="PIUSDT",category="USDT-FUTURES";
const i={symbol,category,status:"online",type:"perpetual",quoteCoin:"USDT",instrumentType:"crypto",minOrderQty:"1",minOrderAmount:"5",quantityMultiplier:"1",priceMultiplier:".00001",maxOrderQty:"100000",maxMarketOrderQty:"100000",takerFeeRate:".001"};
const t={symbol,category,bid1Price:".05",ask1Price:".05001",bid1Size:"100000",ask1Size:"100000",turnover24h:"2000000",fundingRate:"0",ts:now};
test("PI readiness never mistakes low unit price for affordable futures minimum",()=>{
 const result=piMarketCheck("FUTURES",i,t,"1.26",now);
 assert.equal(result.status,"BELOW_MINIMUM");assert.equal(result.exchangeMinimum,"5");assert.ok(Number(result.minimumBudget)>5);assert.deepEqual(result.validatedStyles,[]);
 assert.equal(piMarketCheck("FUTURES",i,{...t,symbol:"BTCUSDT"},"10",now).status,"UNAVAILABLE");
 assert.equal(piMarketCheck("FUTURES",i,t,"10",now).status,"MODEL_WAIT");
});
test("PI public check handles market failures independently; invalid budget makes no requests",async()=>{
 let calls=0;const get=async path=>{calls++;if(path.includes("/spot/"))throw Error("offline");return path.endsWith("instruments")?[i]:[t];};
 assert.equal((await piReadiness("0",get,()=>now)).statusCode,400);assert.equal(calls,0);
 const result=await piReadiness("1.26",get,()=>now);
 assert.equal(result.checks[0].status,"UNAVAILABLE");assert.equal(result.checks[1].status,"BELOW_MINIMUM");
});
test("PI history uses documented 100-row pages and rejects gaps",async()=>{
 const minute=60000;let calls=0;
 const fetcher=async url=>{const p=url.searchParams;assert.equal(p.get("symbol"),symbol);if(url.pathname.endsWith("instruments"))return Response.json({code:"00000",data:[i]});assert.equal(url.pathname,"/api/v3/market/history-candles");assert.equal(p.get("category"),category);assert.equal(p.get("limit"),"100");calls++;
 const a=Number(p.get("startTime"))+1,b=Number(p.get("endTime")),data=[];for(let at=a;at<b;at+=minute)data.push([at,".05",".051",".049",".05","100"]);return Response.json({code:"00000",data});};
 const result=await downloadPi("FUTURES",2,1.26,{fetcher,now,pause:async()=>{}});assert.equal(result.candles.length,2880);assert.ok(calls>20);
 await assert.rejects(downloadPi("FUTURES",2,1.26,{now,pause:async()=>{},fetcher:async url=>url.pathname.endsWith("instruments")?Response.json({code:"00000",data:[i]}):Response.json({code:"00000",data:[]})}),/Missing candle/);
});

test("auto history walks to reported listing without fixed days",async()=>{
 const minute=60000,end=now,launch=end-231*minute;let calls=0;
 const fetcher=async url=>{const p=url.searchParams;if(url.pathname.endsWith("instruments"))return Response.json({code:"00000",data:[{...i,launchTime:String(launch)}]});
  calls++;const a=Number(p.get("startTime"))+1,b=Number(p.get("endTime")),data=[];
  for(let at=a;at<b;at+=minute)data.push([at,".05",".051",".049",".05","100"]);
  return Response.json({code:"00000",data});};
 const result=await downloadPi("FUTURES",null,null,{fetcher,now,pause:async()=>{}});
 assert.equal(result.candles.length,231);assert.equal(result.source.start,launch);assert.equal(result.source.boundary,"REPORTED_LISTING_REACHED");assert.equal(calls,3);assert.equal(result.budget,undefined);
});
test("auto history cannot bridge an empty page within reported listing",async()=>{
 await assert.rejects(downloadPi("FUTURES",null,null,{now,pause:async()=>{},fetcher:async url=>url.pathname.endsWith("instruments")?Response.json({code:"00000",data:[{...i,launchTime:String(now-200*60000)}]}):Response.json({code:"00000",data:[]})}),/Empty history page/);
});
