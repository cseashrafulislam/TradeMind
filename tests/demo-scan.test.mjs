import test from "node:test";
import assert from "node:assert/strict";
import {scanPool,scanBatch,styleChoices,closeDeadline,safeConfig,coinSettings} from "../apps/worker/demo-scan.mjs";
const category="USDT-FUTURES",now=Date.UTC(2026,0,2,12);
const i=symbol=>({symbol,category,status:"online",type:"perpetual",quoteCoin:"USDT",instrumentType:"crypto",minOrderQty:".01",minOrderAmount:"5",quantityMultiplier:".01",priceMultiplier:".01",maxOrderQty:"100",maxMarketOrderQty:"100",takerFeeRate:".001"});
const t=(symbol,turnover24h)=>({symbol,category,bid1Price:"10",ask1Price:"10.01",bid1Size:"1000",ask1Size:"1000",turnover24h,fundingRate:"0",ts:now});
test("coin pool enforces cost and per-symbol margin rules, not low unit price",()=>{
 const symbols=["BTCUSDT","ETHUSDT","SOLUSDT"],instruments=symbols.map(i),tickers=symbols.map((s,n)=>t(s,3000000-n*500000)),configs=[{symbol:"ETHUSDT",category,marginMode:"isolated",leverage:"1"}];
 const pool=scanPool(instruments,tickers,configs,"10","100",now);
 assert.equal(pool.market,3);assert.equal(pool.affordable,3);assert.deepEqual(pool.ready.map(x=>x.symbol),["ETHUSDT"]);
 assert.equal(scanPool(instruments,tickers,configs,"1","100",now).affordable,0);
 assert.equal(safeConfig(configs,"BTCUSDT"),false);
});
test("rotates oldest scans and chooses bounded holding deadlines",()=>{
 const pool=Array.from({length:5},(_,n)=>({symbol:"C"+n+"USDT",volume:10-n}));
 assert.deepEqual(scanBatch(pool,{C0USDT:100,C1USDT:100}).map(m=>m.symbol),["C2USDT","C3USDT","C4USDT"]);
 assert.deepEqual(styleChoices("1"),["SCALPING"]);assert.deepEqual(styleChoices("5"),["SCALPING","DAY"]);
 assert.equal(closeDeadline("SCALPING",now),now+900000);
 const late=Date.UTC(2026,0,2,17,55);assert.equal(closeDeadline("DAY",late),Date.UTC(2026,0,2,18));
});

test("fixed coin is exclusive even when outside the top 20; never falls back",()=>{
 const symbols=[...Array.from({length:25},(_,n)=>"COIN"+n+"USDT"),"PIUSDT"],instruments=symbols.map(i),tickers=symbols.map((s,n)=>t(s,5000000-n*100000)),configs=symbols.map(symbol=>({symbol,category,marginMode:"isolated",leverage:"1"}));
 assert.equal(scanPool(instruments,tickers,configs,"10","100",now).ready.some(m=>m.symbol==="PIUSDT"),false);
 assert.deepEqual(scanPool(instruments,tickers,configs,"10","100",now,"PIUSDT").ready.map(m=>m.symbol),["PIUSDT"]);
 assert.equal(scanPool(instruments,tickers,configs,"1","100",now,"PIUSDT").ready.length,0);
 assert.equal(coinSettings("FIXED","PI/USDT"),null);assert.equal(coinSettings("AUTO","PIUSDT"),null);
 assert.deepEqual(styleChoices("1",true),["SCALPING","DAY"]);
});
