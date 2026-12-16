import test from "node:test";
import assert from "node:assert/strict";
import {fetchV3Tickers,fetchV3Symbols,fetchV3Candles,normalizeInstruments} from "../apps/worker/market-v3.mjs";
import {quote,assistantPool} from "../apps/worker/market.mjs";
import {secondaryResearch} from "../apps/worker/secondary-market.mjs";
const now=Date.UTC(2026,0,2,12);
const ok=data=>Response.json({code:"00000",data});
const instrument={category:"SPOT",symbol:"BTCUSDT",baseCoin:"BTC",quoteCoin:"USDT",status:"online",instrumentType:"crypto",quantityPrecision:"6",minOrderAmount:"1",maxMarketOrderAmount:"1000000"};
test("V3 official fields mapped and qualified without invented exchange fee",async()=>{
 const tickers=await fetchV3Tickers(undefined,async url=>{
  assert.equal(url.pathname,"/api/v3/market/tickers");assert.equal(url.searchParams.get("category"),"SPOT");
  return ok([{category:"SPOT",symbol:"BTCUSDT",ts:String(now),lastPrice:"1.01",bid1Price:"1",ask1Price:"1.001",bid1Size:"100",ask1Size:"100",turnover24h:"10000000",price24hPcnt:".04"}]);
 });
 const symbols=await fetchV3Symbols(10,async url=>{assert.equal(url.pathname,"/api/v3/market/instruments");return ok([instrument]);});
 assert.equal(quote(tickers[0],now).bid,1);assert.equal(symbols[0].takerFeeRate,"0.002");assert.equal(symbols[0].feeEstimated,true);
 assert.equal(assistantPool(tickers,symbols,now,10,10).length,1);
 assert.deepEqual(normalizeInstruments([{...instrument,instrumentType:"stock"},{...instrument,maxMarketOrderAmount:undefined}]),[]);
});
test("V3 candle request uses documented interval and only closed bars",async()=>{
 const bars=await fetchV3Candles("BTCUSDT",now,async url=>{assert.equal(url.searchParams.get("interval"),"1m");assert.equal(url.searchParams.get("limit"),"360");return ok([[now,1,2,1,2,1],[now-60000,1,2,1,2,1]]);});
 assert.equal(bars.length,1);
});
test("V3 denial is not retried or substituted with Binance quotes",async()=>{
 let calls=0;await assert.rejects(fetchV3Tickers(undefined,async()=>{calls++;return new Response("denied",{status:403});}),/BITGET_HTTP_403/);assert.equal(calls,1);
});
test("secondary data remains research only, never creates actionable prices or signals",async()=>{
 const research=await secondaryResearch(new Set(),async url=>{
  assert.equal(url.hostname,"data-api.binance.vision");
  if(url.pathname.endsWith("24hr"))return Response.json([{symbol:"BTCUSDT",priceChangePercent:"3",quoteVolume:"10000000",closeTime:now,lastPrice:"10"}]);
  return Response.json(Array.from({length:120},(_,i)=>[now-(120-i)*60000,10,10.1,9.9,10,100]));
 },()=>now);
 assert.equal(research.status,"RESEARCH_ONLY");assert.equal(research.source,"BINANCE");assert.equal(research.candidates.length,1);assert.equal(research.candidates[0].action,undefined);assert.equal(research.candidates[0].entryLow,undefined);
});
