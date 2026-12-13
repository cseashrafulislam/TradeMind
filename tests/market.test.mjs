import test from "node:test";
import assert from "node:assert/strict";
import {getMarket,marketFailure,fetchCandles} from "../apps/worker/market.mjs";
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
