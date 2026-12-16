import test from "node:test";
import assert from "node:assert/strict";
import {parseReview,reviewDemoSetup,reviewFeatures} from "../apps/worker/demo-ai.mjs";
const now=Date.UTC(2026,0,2,12);
test("AI approval requires exactly the allowlisted token",()=>{
 assert.equal(parseReview({response:" APPROVE "}),"APPROVE");
 assert.equal(parseReview({choices:[{message:{content:"WAIT_VOLATILITY"}}]}),"WAIT_VOLATILITY");
 for(const raw of ["APPROVE and buy", '{"decision":"APPROVE"}',"BUY","",null])assert.equal(parseReview({response:raw}),"INVALID_RESPONSE");
});
test("AI review shares atomic daily quota and never treats failure as approval",async()=>{
 let count=0,calls=0;
 const DB={prepare(sql){
  assert.match(sql,/WHERE used<\?/);
  return {bind(day,limit){
   assert.equal(day,"2026-01-02");
   return {async run(){return {meta:{changes:count<limit?(count++,1):0}};}};
  }};
 }};
 const env={DB,AI_DAILY_LIMIT:"1",AI:{async run(model,opts){calls++;assert.equal(model,"@cf/google/gemma-4-26b-a4b-it");assert.equal(opts.max_completion_tokens,64);return {response:"APPROVE"};}}};
 assert.equal((await reviewDemoSetup(env,{proposedSide:"LONG"},now)).decision,"APPROVE");
 assert.equal((await reviewDemoSetup(env,{},now)).decision,"QUOTA_EXHAUSTED");assert.equal(calls,1);
 assert.equal((await reviewDemoSetup({}, {},now)).decision,"UNAVAILABLE");
 count=0;env.AI.run=async()=>{throw Error("private");};assert.equal((await reviewDemoSetup(env,{},now)).decision,"UNAVAILABLE");
});
test("review features are numeric market indicators with no account secrets or order powers",()=>{
 const bars=Array.from({length:360},(_,i)=>({ts:now-(360-i)*60000,open:100+i*.01,high:101+i*.01,low:99+i*.01,close:100+i*.01,volume:100}));
 const features=reviewFeatures({bid1Price:"103.59",ask1Price:"103.60"},bars,{side:"buy",price:"103.6",stopLoss:"102",takeProfit:"108"});
 assert.equal(features.proposedSide,"LONG");assert.equal(features.trend.length,3);assert.equal(features.qty,undefined);
 assert.equal(features.lastClosedCandle,now-60000);
});
