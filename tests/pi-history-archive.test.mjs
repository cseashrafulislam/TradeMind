import test from "node:test";
import assert from "node:assert/strict";
import {gzipSync} from "node:zlib";
import {syncHistory,archiveName,readSnapshot} from "../scripts/pi-history-archive.mjs";
const minute=60000,day=86400000,now=Date.UTC(2026,0,2,12),symbol="PIUSDT",category="USDT-FUTURES";
const instrument={symbol,category,status:"online",type:"perpetual",quoteCoin:"USDT",instrumentType:"crypto",launchTime:String(now-2*day)};
const row=ts=>({ts,open:1,high:1.1,low:.9,close:1,volume:100});
const prior={symbol,category,instrument,source:{start:now-100*minute,end:now,boundary:"ROLLING_BOOTSTRAP_REACHED"},candles:Array.from({length:100},(_,j)=>row(now-(100-j)*minute))};
function mock(calls,gap=false){
 return async url=>{
  if(url.pathname.endsWith("instruments"))return Response.json({code:"00000",data:[instrument]});
  const start=Number(url.searchParams.get("startTime"))+1,end=Number(url.searchParams.get("endTime"));calls.push([start,end]);
  const data=[];for(let ts=start;ts<end;ts+=minute)if(!gap||ts!==start)data.push([ts,1,1.1,.9,1,100]);
  return Response.json({code:"00000",data});
 };
}
test("incremental sync downloads only minutes after saved history",async()=>{
 const calls=[],d=await syncHistory("FUTURES",prior,{fetcher:mock(calls),now:now+5*minute,pause:async()=>{}});
 assert.deepEqual(calls,[[now,now+5*minute]]);
 assert.equal(d.candles.length,105);assert.equal(d.source.reusedCandles,100);assert.equal(d.source.newCandles,5);
 const unchanged=[];await syncHistory("FUTURES",d,{fetcher:mock(unchanged),now:now+5*minute,pause:async()=>{}});assert.deepEqual(unchanged,[]);
});
test("archive rejects gaps and tampered checksums",async()=>{
 await assert.rejects(syncHistory("FUTURES",prior,{fetcher:mock([],true),now:now+5*minute,pause:async()=>{}}),/Missing candle/);
 const bytes=gzipSync(JSON.stringify(prior)),name=archiveName("FUTURES",prior,bytes);
 assert.equal(readSnapshot("FUTURES",name,bytes).candles.length,100);
 await assert.rejects(async()=>readSnapshot("FUTURES",name,Buffer.from("bad")),/checksum/);
});
test("bootstrap is rolling, not entire listing",async()=>{
 const calls=[],d=await syncHistory("FUTURES",null,{fetcher:mock(calls),now,bootstrapDays:1,keepDays:2,pause:async()=>{}});
 assert.equal(d.candles.length,1440);assert.equal(d.source.start,now-day);assert.equal(d.source.boundary,"ROLLING_BOOTSTRAP_REACHED");
});
