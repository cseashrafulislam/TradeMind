import test from "node:test";
import assert from "node:assert/strict";
import {observeBTC,btcPage} from "../apps/worker/btc.mjs";
import {authResponse} from "../apps/worker/auth.mjs";
import {replay} from "../scripts/btc-study.mjs";
import {readFileSync} from "node:fs";
const now=1797606000000;
function memory(){
 const db=new Map();
 return {get:k=>db.get(k),put:obj=>Object.entries(obj).forEach(e=>db.set(...e)),
  list:({prefix,end,limit})=>new Map([...db].filter(([k])=>k.startsWith(prefix)&&(!end||k<end)).reverse().slice(0,limit))};
}
test("BTC observer is read only, deduplicates slots, expires and reports outages",async()=>{
 const store=memory();let calls=0;
 const fetcher=async(url,opts)=>{
  calls++;
  assert.equal(opts.method,undefined);
  if(!url.includes("/tickers?"))return new Response(null,{status:503});
  return Response.json({code:"00000",data:[{symbol:"BTCUSDT",category:"USDT-FUTURES",ts:String(now),lastPrice:"50000",markPrice:"50001",indexPrice:"50000"}]});
 };
 for(let i=0;i<2;i++)await observeBTC(store,now,fetcher,()=>now);
 assert.equal(calls,5);
 const page=await btcPage(store,null,now);
 assert.equal(page.state.count,1);
 assert.equal(page.status,"PARTIAL");
 assert.equal(page.decision,"NO TRADE");
 assert.equal(page.quantity,"0");
 assert.equal((await btcPage(store,null,now+15001)).status,"STALE");
 assert.equal((await btcPage(store,String(page.before),now)).rows.length,0);
 assert.equal(await btcPage(store,"bad",now),null);
});
test("anonymous BTC read is denied",async()=>{
 const r=await authResponse(new Request("https://example.org/api/research/btc"),{OWNER_USERNAME:"owner",OWNER_PASSWORD:"test-only-secret"},now);
 assert.equal(r.status,401);
});
test("BTC replay rejects shifted data and invalid scores",()=>{
 const a={market:[[0]]},r=Array(3).fill({decision:0,index:0});
 assert.throws(()=>replay(a,r,[40,40,40],100,"BASE"),/Timing/);
 assert.throws(()=>replay(a,r,[],100,"BASE"),/Incomplete/);
});
test("BTC evidence is purged, reconciled and grants no entries",()=>{
 const d=JSON.parse(readFileSync(new URL("../docs/research/btc-v1.json",import.meta.url)));
 assert.equal(d.decision,"NO TRADE");
 assert.equal(d.models.length,33);
 for(const m of d.models)assert.ok(m.lastTrain+30*3600000<m.firstTest);
 for(const model of Object.values(d.runs))for(const [b,r] of Object.entries(model)){
  assert.equal(r.BASE.budget,+b);
  for(const m of Object.values(r)){
   assert.ok(Math.abs(m.net-m.gross+m.fees+m.friction-m.funding)<1e-6);
   assert.equal(m.trades+Object.values(m.reasons).reduce((x,y)=>x+y,0),3288);
  }
 }
});
