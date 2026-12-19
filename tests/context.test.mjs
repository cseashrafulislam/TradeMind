import test from "node:test";
import assert from "node:assert/strict";
import {headlines,resolve,mergeEvents,calendar} from "../apps/worker/events.mjs";
import {book,trades,requests,readSource} from "../apps/worker/context-sources.mjs";
import {marketInput,review,contextTick,contextPage} from "../apps/worker/context.mjs";
import {compare} from "../scripts/context-forward.mjs";
import {crossIndex,carryOK,pairedInterval} from "../scripts/context-study.mjs";
const now=Date.UTC(2026,11,19,12),url="https://www.bitget.com/en/support/articles/1",H=3600000;
const notice=(title="Bitcoin mainnet upgrade",at=now-500)=>({annTitle:title,annUrl:url,cTime:at});
const data={a:[[101,1],[102,1],[103,1]],b:[[100,1],[99,1],[98,1]],ts:now};
const fill={ts:now-100,price:"101",size:"1",execId:"1",side:"buy"};
const snapshot={market:"SPOT",checkedAt:now,items:[{symbol:"BTCUSDT",quoteAt:now-250,bid:100,ask:101,feeBps:10}]};
const input=marketInput(snapshot,[{symbol:"BTCUSDT",ts:now,lastPr:"100",change24h:".1"}]);
function memory(){
 const db=new Map();
 return {get:async k=>structuredClone(db.get(k)),put:async rows=>Object.entries(structuredClone(rows)).forEach(([k,v])=>db.set(k,v)),
  list:async o=>new Map([...db.entries()].filter(([k])=>k.startsWith(o.prefix)&&(!o.end||o.end>k)).sort(([a],[b])=>b.localeCompare(a)).slice(0,o.limit))};
}
test("resolve explicit assets without ticker substring or Bitcoin Cash collisions",()=>{
 assert.deepEqual(resolve("Bitcoin Cash partners with Pi Network"),["bitcoin-cash","pi-network"]);
 assert.deepEqual(resolve("PI day with a LINK and DOT"),[]);
 assert.deepEqual(resolve("SOL/USDT and $LINK upgrade"),["chainlink","solana"]);
});
test("publisher, date and rumor controls precede event classification",()=>{
 const [r]=headlines("bitget",[notice("Rumor of ETH hack"),notice("BTC ETF",now+1),{...notice(),annUrl:"https://www.bitget.com.fake.org"}],now);
 assert.equal(r.kind,"SECURITY");assert.equal(r.confidence,"RUMOR");assert.equal(r.sentiment,"NEUTRAL");
 assert.throws(()=>headlines("bitget",[{...notice(),annUrl:"javascript:alert(1)"}],now));
 const rss='<item><title><![CDATA[ETH ETF approved]]></title><pubDate>'+new Date(now).toUTCString()+'</pubDate><link>https://www.coindesk.com/a</link></item>';
 assert.equal(headlines("press",rss,now)[0].confidence,"REPORTED");
});
test("URL and story duplicates cannot double count, revisions never backdate",()=>{
 const e=headlines("bitget",[notice()],now)[0],old=mergeEvents([],[e,e,{...e,url:url+"2"}],now);
 assert.equal(old.active.length,1);assert.equal(old.changes.length,2);
 const next=mergeEvents(old.known,headlines("bitget",[notice("Bitcoin upgrade delayed")],now+10),now+10);
 assert.equal(next.changes[0].revision,2);assert.equal(next.changes[0].ingestedAt,now+10);
 assert.equal(old.active[0].title,e.title);assert.equal(mergeEvents(next.known,[],now+12*H).active.length,0);
});
test("official calendars use Eastern time, summer and winter, no guessed release timestamp",()=>{
 for(const [m,h] of [["01",13],["07",12]]){
  const c=calendar("bls","BEGIN:VEVENT\nDTSTART;TZID=US-Eastern:2026"+m+"10T083000\nSUMMARY:Consumer Price Index\nEND:VEVENT",Date.UTC(2026,+m-1,1));
  assert.equal(c.windows[0].at,Date.UTC(2026,+m-1,10,h,30));
 }
 const x=calendar("fomc",'2027 FOMC Meetings <div class="fomc-meeting__month"><strong>January</strong></div><div class="fomc-meeting__date">26-27*</div>',now);
 assert.equal(x.windows[0].from,Date.UTC(2027,0,27,5));assert.throws(()=>calendar("bls","bad",now));
});
test("book depth, price order, empty sweeps and signed duplicate prints",()=>{
 const r=book(data,now);
 assert.equal(r.bid.depth,"297");assert.equal(r.ask.depth,"306");assert.ok(r.sweep100Bps>0);
 assert.throws(()=>book({...data,ts:now+1},now));assert.throws(()=>book({...data,b:[[101,1],[100,1]]},now));
 assert.equal(book({...data,b:[[100,.1],[99,.1]]},now).sweep100Bps,null);
 assert.equal(trades([fill,fill],now).count,1);
 assert.equal(trades([fill,{...fill,execId:"2",side:"sell"}],now).imbalance,0);
 assert.throws(()=>trades([fill,{...fill,side:"sell"}],now));
 assert.throws(()=>trades([{...fill,ts:now-20000}],now));
});
test("bounded public requests, no redirects, rate-limit and malformed body fail closed",async()=>{
 const jobs=requests("FUTURES",["BTCUSDT","ETHUSDT","SOLUSDT","PIUSDT"],4);
 assert.ok(jobs.length<40);assert.equal(jobs.filter(j=>j.key.startsWith("ratio:")).length,1);
 assert.throws(()=>requests("SPOT",["../secret"],0));
 await assert.rejects(readSource(jobs[0],async(url,opts)=>{
  assert.equal(opts.redirect,"error");assert.equal(opts.method,undefined);
  return new Response(null,{status:429});
 }),/HTTP_429/);
 await assert.rejects(readSource(jobs[0],async()=>new Response("x".repeat(600001))),/OVERSIZE/);
});
test("missing asset data, future quotes and absent feeds remain unknown, not clean",()=>{
 const q={...input.items[0],assetId:null,quoteAt:now+1};
 const {record:r}=review(input,q,{},[],[],now,false);
 assert.equal(r.decision,"NO TRADE");assert.equal(r.researchRank,null);assert.equal(r.ablations.COMBINED,null);
 assert.ok(r.rejectedBy.includes("UNMAPPED_ASSET"));assert.ok(r.rejectedBy.includes("STALE_OR_INCOMPLETE_FLOW"));
});
test("cron cursor, partial outage, TTL reuse, gap accounting, expiry and pagination",async()=>{
 const db=memory();let calls=0,slow=0,t=now;
 const fetcher=async u=>{
  calls++;
  if(u.includes("v2/chains")){slow++;return Response.json(["Ethereum","Solana","Bitcoin"].map(name=>({name,tvl:1})));}
  if(u.includes("annoucements"))return Response.json({code:"00000",data:[notice()]});
  return new Response(null,{status:503});
 };
 const run=()=>contextTick(db,input,fetcher,()=>t);
 assert.ok((await run()).failures>0);
 const first=calls;assert.ok((await run()).skipped);assert.equal(calls,first);
 t+=H;await run();
 const p=await contextPage(db,null,t),[latest,old]=p.observations;
 assert.equal(p.state.missing,3);assert.equal(old.changes.length,1);assert.equal(latest.changes.length,0);
 assert.equal(slow,1);assert.ok(old.nextRefresh.tvl);assert.ok(!old.sources.tvl);assert.ok(latest.sources.tvl);
 assert.equal((await contextPage(db,String(latest.slot),t)).observations.length,1);
 t=now+90*24*H;assert.ok((await run()).skipped);assert.ok((await contextPage(db,null,t)).ended);
});
test("atomic write failure leaves slot available for a clean retry",async()=>{
 const db=memory(),fail=async()=>new Response(null,{status:503});
 await assert.rejects(contextTick({...db,put:async()=>{throw Error("storage");}},input,fail,()=>now),/storage/);
 assert.equal((await contextPage(db,null)).state,null);
 assert.equal((await contextTick(db,input,fail,()=>now)).items,1);
});
test("cross filter excludes self and future bars, requires both other benchmarks and peer breadth",()=>{
 const names=["BTC","ETH","SOL","XRP","ADA","LTC","LINK"];
 const markets=names.map(n=>({symbol:n+"USDT",market:[[-28*H,0,0,0,1],[-4*H,0,0,0,n==="SOL"?.1:2],[0,0,0,0,.01]]}));
 assert.ok(crossIndex({markets})(0,"SOLUSDT",1,24*H));
 assert.ok(!crossIndex({markets:markets.slice(1)})(0,"SOLUSDT",1,24*H));
 assert.deepEqual(pairedInterval([.01,.02],[.01,.02]),[0,0]);
});
test("same-side funding and premium use only the previous closed hour",()=>{
 const row={a:{mark:[[0,0,0,0,100]],market:[[0,0,0,0,101]]},c:{signalAt:H,side:1},j:1,q:{fundingRate:.001}};
 assert.equal(carryOK(row),false);row.c.side=-1;assert.equal(carryOK(row),true);
 row.c.signalAt++;assert.equal(carryOK(row),false);
});
test("forward ablation requires exact decision, quote and digest, counts missing and rejects late news",()=>{
 const d={decisionAt:now,entryAt:now+H,observedAt:now-500,market:"SPOT",symbol:"BTCUSDT",policy:"SLOW_BREAKOUT",side:1,signalAt:now,modelDigest:"a"};
 const forward={version:"forward-4h-v1",state:{market:"SPOT"},events:[{lane:"ADAPTIVE",kind:"DECISION",candidate:d},
  {...d,kind:"CLOSE",lane:"ADAPTIVE",at:now+2*H,net:"-1",stressNet:"-2"}]};
 const r={technical:d,quoteAt:d.observedAt,symbol:d.symbol,observedAt:now+5,events:[],ablations:{NEWS:false,FLOW:true}};
 const page={version:"context-v1",observations:[{version:"context-v1",market:"SPOT",marketData:{modelDigest:"a"},observedAt:r.observedAt,sources:{},items:[r]}]};
 const lane=()=>compare([page,forward,forward]).lanes["SPOT:ADAPTIVE"];
 assert.equal(lane().technical.trades,1);assert.equal(lane().groups.NEWS.retained.trades,0);
 assert.equal(lane().groups.FLOW.retained.net,"-1");assert.equal(lane().groups.COMBINED.unknown,1);
 page.observations[0].marketData.modelDigest="b";assert.equal(lane().matched,0);
 r.events=[{publishedAt:now-1,ingestedAt:now+6}];assert.throws(lane,/Late event/);
});
test("descriptive holding horizon and downside require historical support before signal",async()=>{
 const {exitEstimate}=await import("../apps/worker/context.mjs");
 const c={policy:"RANGE_RECLAIM",side:-1,signalAt:now,cost:{totalBps:40}};
 const r=exitEstimate("FUTURES",c);
 assert.ok(r.asOf<now&&r.medianHours<=24&&r.p10NetBps<0);
 assert.equal(exitEstimate("FUTURES",{...c,signalAt:r.asOf-1}),null);
 assert.equal(exitEstimate("FUTURES",{...c,signalAt:now+100*24*H}),null);
 assert.equal(exitEstimate("FUTURES",{...c,side:1}),null);
});
