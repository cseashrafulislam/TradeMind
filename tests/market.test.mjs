import test from "node:test";
import assert from "node:assert/strict";
import {getMarket,marketFailure,fetchCandles,retryMarket,rankMarkets,shortlist,assistantPool,rotationBatch} from "../apps/worker/market.mjs";
import {sendTelegram} from "../apps/worker/notify.mjs";
test("market errors expose only safe status and endpoint, not response bodies",async()=>{
 const path="/api/v2/spot/market/tickers";
 for(const [response,code] of [[new Response("private upstream body",{status:403}),"BITGET_HTTP_403"],[Response.json({code:"40017",msg:"private detail"}),"BITGET_API_40017"],[new Response("not json"),"BITGET_INVALID_JSON"],[Response.json({code:"00000",data:[]}),"BITGET_EMPTY_DATA"]]){
  await assert.rejects(getMarket(path,{},async()=>response),e=>marketFailure(e).includes(code)&&!marketFailure(e).includes("private"));
 }
 await assert.rejects(getMarket(path,{},async()=>{throw new Error("secret body");}),e=>marketFailure(e).includes("BITGET_NETWORK")&&!marketFailure(e).includes("secret"));
});
test("candles use documented limit and only completed minute data",async()=>{
 const now=600000;
 const bars=await fetchCandles("BTCUSDT",now,async url=>{
  assert.equal(url.searchParams.get("limit"),"360");
  return Response.json({code:"00000",data:[[600000,1,2,1,2,1],[540000,1,2,1,2,1]]});
 });
 assert.equal(bars.length,1);assert.equal(bars[0].ts,540000);
});
test("Telegram test and delivery use the same transport without logging bot credentials",async()=>{
 const env={TELEGRAM_TOKEN:"test-only",TELEGRAM_CHAT_ID:"1"};
 await sendTelegram(env,"test",async(url,options)=>{
  assert.equal(JSON.parse(options.body).text,"test");
  return Response.json({ok:true});
 });
 await assert.rejects(sendTelegram(env,"test",async()=>Response.json({ok:false},{status:400})),/Telegram delivery failed/);
});

const marketNow=Date.UTC(2026,0,2,12);
function fixtures(n=25){
 const symbols=Array.from({length:n},(_,i)=>({symbol:"COIN"+i+"USDT",baseCoin:"COIN"+i,quoteCoin:"USDT",status:"online",minTradeUSDT:"1",quantityPrecision:"6",maxMarketOrderValue:"200",takerFeeRate:"0.001"}));
 const tickers=symbols.map((s,i)=>({symbol:s.symbol,ts:marketNow,bidPr:"1",askPr:"1.001",bidSz:"100",askSz:"100",quoteVolume:String(10000000-i*100000),change24h:".04"}));
 return {symbols,tickers};
}
test("expanded assistant pool excludes held and unaffordable instruments before ranking; legacy stays five",()=>{
 const {symbols,tickers}=fixtures();
 symbols[0].minTradeUSDT="100";symbols[1].takerFeeRate=".02";
 const pool=assistantPool(tickers,symbols,marketNow,10,10,new Set([symbols[2].symbol]));
 assert.equal(rankMarkets(tickers,symbols,marketNow).length,25);
 assert.equal(shortlist(tickers,symbols,marketNow,20).length,5);
 assert.equal(pool.length,20);
 assert.ok(!pool.some(m=>symbols.slice(0,3).some(s=>s.symbol===m.symbol)));
 assert.equal(assistantPool(tickers,symbols,marketNow,.5,10).length,0);
});
test("rotation covers stable twenty-candidate pool in five scans with at most five fresh requests each",()=>{
 const {symbols,tickers}=fixtures(),pool=assistantPool(tickers,symbols,marketNow,10,10),cache={},visited=new Set();
 for(let i=0;i<5;i++){
  const batch=rotationBatch(pool,cache,marketNow+i*60000);
  assert.equal(batch.length,5);assert.equal(new Set(batch.map(m=>m.symbol)).size,5);
  assert.equal(batch[0].symbol,pool[0].symbol);
  batch.forEach(m=>visited.add(m.symbol));
 }
 assert.equal(visited.size,20);assert.equal(cache.rotationSeen.size,20);
 cache.preferredSymbol=pool[8].symbol;
 assert.equal(rotationBatch(pool,cache,marketNow+300000)[0].symbol,pool[8].symbol);
 assert.deepEqual(rotationBatch([],cache,marketNow+360000),[]);assert.equal(cache.rotationSeen.size,0);
});

test("ticker/symbol retry recovers transient errors but never retries permission denial",async()=>{
 let calls=0;
 const rows=await retryMarket("/ticker",{},async()=>++calls===1?new Response("error",{status:503}):Response.json({code:"00000",data:[{symbol:"BTCUSDT"}]}));
 assert.equal(calls,2);assert.equal(rows[0].symbol,"BTCUSDT");
 calls=0;
 await assert.rejects(retryMarket("/ticker",{},async()=>{calls++;return new Response("denied",{status:403});}),/BITGET_HTTP_403/);
 assert.equal(calls,1);
});
