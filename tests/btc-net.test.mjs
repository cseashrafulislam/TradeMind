import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {captureHour,netStatus,netPage,hourBar} from "../apps/worker/btc-net.mjs";
import {asset,attempt,label,decision,evaluate} from "../scripts/btc-net.mjs";
import {authResponse} from "../apps/worker/auth.mjs";
import report from "../docs/research/btc-net-v2.json" with {type:"json"};

const H=3600000,start=Date.UTC(2026,11,21),symbol="BTCUSDT";
const instrument={symbol,symbolType:"perpetual",symbolStatus:"normal",quoteCoin:"USDT",fundInterval:"8",pricePlace:"1",
 minTradeNum:"0.0001",minTradeUSDT:"5",sizeMultiplier:"0.0001",priceEndStep:"1",maxOrderQty:"1200",maxMarketOrderQty:"220",takerFeeRate:"0.0006"};
const row={decision:start+24*H,index:25,atr:.005};
function data(){
 const market=Array.from({length:48},(_,j)=>[start+j*H,"50000","50010","49990","50000","2"]);
 return {instrument,market,mark:structuredClone(market)};
}
test("net label uses stopped outcome, original veto and complete non-settlement window",()=>{
 const d=data();d.mark[25][3]="49000";d.market[25][3]="49000";d.market[28][2]="53000";d.market[28][4]="52000";
 const a=asset(d),v=label(a,row,1);
 assert.equal(v.reason,"STOP");assert.ok(+v.netUSDT<0);
 assert.equal(attempt(a,row,1,"BASE","10"),null);
 assert.ok(attempt(a,row,1,"DELAY","100").entryAt===row.decision+2*H);
 assert.ok(+attempt(a,row,1,"STRESS","100").net<+v.netUSDT);
 d.market[25][1]="49000";assert.equal(label(asset(d),row,1).filled,false);
 assert.throws(()=>attempt(a,{...row,decision:row.decision+H},1,"BASE",100));
});
test("data gaps and changed funding interval abort instead of making zero labels",()=>{
 for(const fn of [d=>d.mark.pop(),d=>d.market[2][0]++,d=>d.mark[8][4]="0",d=>d.instrument={...instrument,fundInterval:"4"}]){
  const x=data();fn(x);assert.throws(()=>asset(x));
 }
 const x=data();x.market.length=x.mark.length=26;
 assert.throws(()=>label(asset(x),row,1));
});
test("net veto cannot reverse a signal or discount the gross hurdle",()=>{
 const s={gross:-40,hurdle:37,longNet:12,shortNet:-.01};
 assert.equal(decision(s,true),"NET_VETO");assert.equal(decision(s,false),"ELIGIBLE");
 assert.equal(decision({...s,gross:37},true),"GROSS_HURDLE");
 assert.equal(decision({...s,gross:40,hurdle:41},true),"GROSS_HURDLE");
 assert.throws(()=>decision({...s,hurdle:20},true));assert.throws(()=>decision({...s,gross:NaN},true));
 const rows=[0,1,2].map(i=>({...row,decision:row.decision+i*8*H,index:row.index+i*8}));
 const signals=rows.map(r=>({...s,decision:r.decision}));
 const v=evaluate(asset(data()),rows,signals,"BASE",true);
 assert.equal(v.ledger.length,0);assert.equal(v.reasons.NET_VETO,3);assert.equal(v.net,"0");
 assert.throws(()=>evaluate(asset(data()),rows,signals.reverse(),"BASE",true));
});
function memory(){
 const m=new Map();
 return {get:k=>m.get(k),put:obj=>Object.entries(obj).forEach(([k,v])=>m.set(k,v)),
 list:({prefix,end,limit})=>new Map([...m].filter(([k])=>k.startsWith(prefix)&&(!end||k<end)).reverse().slice(0,limit))};
}
function slot(storage,h,offset=900000,fail=false){
 const now=h+offset,t=h-H;
 const fetcher=async(url,options)=>{
  assert.equal(options.method,undefined);
  assert.ok(!url.includes("account")&&!url.includes("place-order"));
  const b=[String(t),"100","102","99","101","12"];
  if(url.includes("binance"))return Response.json([[t,...b.slice(1),h-1,"0",4,"5"]]);
  if(fail&&url.includes("mark-candles"))return new Response(null,{status:429});
  const res=url.includes("contracts")?[instrument]:url.includes("orderbook")?
   {ts:String(now),b:[["100","2"],["99","2"]],a:[["101","2"],["102","2"]]}:[b];
  return Response.json({code:"00000",data:res});
 };
 return captureHour(storage,now,{slot:Math.floor(now/900000)},fetcher,()=>now);
}
test("hourly archive keeps gaps visible, deduplicates slots and retries missing data within the hour",async()=>{
 const st=memory();
 await slot(st,start);
 await slot(st,start+H,900000,true);
 assert.equal((await netStatus(st,start+H+900001)).status,"SOURCE_BLOCK");
 await slot(st,start+H,1800000);
 await slot(st,start+H,2700000);await slot(st,start+H,2700000);
 const page=await netPage(st,null,start+H+2700000);
 assert.equal(page.state.count,1);assert.equal(page.state.failures,1);
 assert.equal(page.rows[0].sources.reference.data.t,start);
 assert.equal(page.decision,"NO TRADE");assert.equal(await netPage(st,"12"),null);
 await slot(st,start+3*H);
 assert.equal((await netStatus(st,start+4*H)).status,"GAP");
});
test("decision quote is captured before the next hour, without any mutable trade permission",async()=>{
 const st=memory();await slot(st,start);
 const h=start+8*24*H;await slot(st,h);
 const {sources,recordedAt}= (await netPage(st,null,h+900000)).rows[0];
 assert.equal(sources.contract.data.symbol,"BTCUSDT");assert.ok(sources.book.data.sweep100Bps>0);
 assert.ok(recordedAt<h+H);
 assert.equal((await authResponse(new Request("https://example.org/api/research/btc-net"),
  {OWNER_USERNAME:"owner",OWNER_PASSWORD:"test-only-password"},h)).status,401);
 assert.throws(()=>hourBar([],h,"mark"));
});
test("fixed development replay is rejected and no workflow has an automatic trigger",()=>{
 assert.equal(report.status,"REJECTED");assert.equal(report.decision,"NO TRADE");
 assert.equal(report.paperTradesCredited,0);assert.equal(report.approved,false);
 assert.equal(report.comparison.control.BASE.netUSDT,report.comparison.veto.BASE.netUSDT);
 for(const f of ["ci","pi-research","market-research","swing-robustness"]){
  const yaml=readFileSync(new URL("../.github/workflows/"+f+".yml",import.meta.url),"utf8");
  assert.match(yaml,/on:\n  workflow_dispatch:/);assert.doesNotMatch(yaml,/^  (push|schedule|pull_request):/m);
 }
});
test("only the excess book cost is added to net and the conservative control keeps its hurdle",()=>{
 const rows=[0,1,2].map(i=>({...row,decision:row.decision+i*8*H,index:row.index+i*8}));
 const inputs=rows.map(r=>({decision:r.decision,gross:50,longNet:1,shortNet:1,hurdle:37}));
 const frozen=evaluate(asset(data()),rows,inputs,"BASE",true);
 const adverse=evaluate(asset(data()),rows,inputs.map(r=>({...r,hurdle:42})),"BASE",true);
 assert.ok(frozen.ledger.length>0);
 assert.equal(frozen.ledger[0].excessBookReserve,"0");
 const f=adverse.ledger[0];
 assert.ok(Math.abs(Number(f.excessBookReserve)-50000*Number(f.qty)*.0005)<1e-10);
 assert.ok(+adverse.net<+frozen.net);
 assert.ok(Math.abs(+f.net-(+f.raw- +f.execution- +f.excessBookReserve- +f.fee+ +f.funding))<1e-10);
});
