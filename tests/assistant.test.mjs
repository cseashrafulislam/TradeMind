import test from "node:test";
import assert from "node:assert/strict";
import Decimal from "decimal.js";
import {DatabaseSync} from "node:sqlite";
import fs from "node:fs";
import {decimal,plan,mark,change,state,manualWindow,capacity,remainingRisk,allocateSetups,workPlan,selectedTickers,selection,manualDiscoveryEnabled} from "../apps/worker/assistant.mjs";
test("manual decimal plan includes fees and validates input",()=>{
 assert.equal(decimal("1e2"),null);assert.equal(decimal("0"),null);assert.equal(decimal("0",true).toFixed(),"0");
 const p=plan(new Decimal(10),new Decimal(1),new Decimal(".01"),10,null);
 assert.equal(p.stop_bid,"9.9");assert.ok(Number(p.target_bid)>10.2);
});
test("manual position never auto-closes, detects target, trailing and stale quotes",()=>{
 const p={bought_at:100,entry_price:"10",quantity:"1",stop_bid:"9.9",target_bid:"10.3",quote_ts:110};
 assert.equal(mark(p,{ts:109,bid:11,bidSize:2}),null);
 assert.equal(mark(p,{ts:120,bid:10.4,bidSize:2}).state,"TARGET");
 assert.equal(mark(p,{ts:120,bid:10.4,bidSize:.5}).state,"LOW_DEPTH");
 assert.equal(mark(p,{ts:120,bid:9.8,bidSize:2}).state,"STOP");
 assert.equal(mark({...p,peak_bid:"10.3"},{ts:120,bid:10.1,bidSize:2}).state,"TRAIL");
});
test("actual buy/sell retry safety and daily realized result",async()=>{
 const db=new DatabaseSync(":memory:");db.exec(fs.readFileSync(new URL("../migrations/0007_manual_assistant.sql",import.meta.url),"utf8"));db.exec(fs.readFileSync(new URL("../migrations/0008_analysis_mode.sql",import.meta.url),"utf8"));db.exec(fs.readFileSync(new URL("../migrations/0009_manual_controls.sql",import.meta.url),"utf8"));
 const adapter={prepare(sql){const st=db.prepare(sql);const make=args=>({async first(){return st.get(...args)||null;},async all(){return {results:st.all(...args)};},async run(){return {meta:{changes:Number(st.run(...args).changes)}};}});return {...make([]),bind(...args){return make(args);}};}};
 const now=Date.UTC(2026,0,2,12),id="11111111-1111-4111-8111-111111111111",b={action:"buy",id,symbol:"BTCUSDT",price:"10",quantity:"1",fee:".01"};
 b.fee="0.01";assert.ok((await change(adapter,b,now)).ok);assert.ok((await change(adapter,b,now)).ok);
 assert.equal((await change(adapter,{...b,id:"22222222-2222-4222-8222-222222222222"},now)).status,409);
 const sale={action:"sell",id,price:"11",fee:"0.01"};assert.ok((await change(adapter,sale,now+1)).ok);assert.ok((await change(adapter,sale,now+2)).ok);
 assert.equal((await change(adapter,{...sale,price:"12"},now+2)).status,409);
 assert.equal((await change(adapter,{action:"mode",mode:"SELL_ONLY",revision:1})).ok,true);
 assert.equal((await change(adapter,{action:"mode",mode:"AUTO",revision:1})).status,409);
 assert.equal((await change(adapter,{action:"mode",mode:"bad",revision:2})).status,400);
 const v=await state({DB:adapter},new URLSearchParams(),now+3);assert.equal(v.config.analysis_mode,"SELL_ONLY");assert.equal(v.work.mode,"IDLE");assert.equal(v.dailyNet,"0.98");assert.equal(v.positions.length,0);assert.equal(v.history.length,1);
 assert.equal((await change(adapter,{action:"manual-mode",auto:false,buy:false,sell:false,revision:2})).ok,true);
 const off=await state({DB:adapter},new URLSearchParams(),now+4);assert.equal(off.config.manual_flags,0);assert.equal(off.work.mode,"IDLE");
 assert.equal((await change(adapter,{action:"manual-mode",auto:false,buy:"true",sell:false,revision:3})).status,400);
 assert.equal((await change(adapter,{action:"manual-mode",auto:true,revision:3})).ok,true);
 assert.equal((await state({DB:adapter},new URLSearchParams(),now+5)).config.manual_flags,null);db.close();
});

test("manual session closes at 02:00 Dhaka without changing legacy hours",()=>{
 assert.equal(manualWindow(Date.parse("2026-12-13T03:59:00Z")),false);
 assert.equal(manualWindow(Date.parse("2026-12-13T04:00:00Z")),true);
 assert.equal(manualWindow(Date.parse("2026-12-13T19:59:00Z")),true);
 assert.equal(manualWindow(Date.parse("2026-12-13T20:00:00Z")),false);
});
test("three suggestions share capital and loss budget; sale releases capacity",()=>{
 const rows=["BTCUSDT","ETHUSDT","SOLUSDT"].map(symbol=>({symbol,action:"BUY_SETUP",entryHigh:1,stopBid:.99,minimum:1,precision:4,feeBps:10,notional:10,worstLoss:.015}));
 const out=allocateSetups(rows,new Decimal(10),new Decimal(".2"),3).filter(a=>a.action==="BUY_SETUP");
 assert.equal(out.length,3);assert.ok(out.reduce((n,a)=>n+a.notional,0)<=10);assert.ok(out.reduce((n,a)=>n+a.notional*a.worstLoss,0)<=.2);
 const p={entry_price:"3",quantity:"1",entry_fee:"0.003",stop_bid:"2.97",fee_bps:10};
 assert.equal(capacity({capital:"10"},[p],0).toFixed(),"6.997");
 assert.equal(capacity({capital:"10"},[],0).toFixed(),"10");
 assert.equal(capacity({capital:"10"},[],"-.1").toFixed(),"9.9");
 assert.ok(remainingRisk({capital:"10"},[p],0).lt(".2"));
});

test("analysis mode switches by capacity, time and held risk; sell protection stays on",()=>{
 const now=Date.UTC(2026,0,2,12),c={capital:"10",paused:0,analysis_mode:"AUTO"},day={net:new Decimal(0),lossStreak:false},p={symbol:"BTCUSDT",entry_price:"3",quantity:"1",entry_fee:"0.003",stop_bid:"2.97",fee_bps:10};
 assert.equal(workPlan(c,[],now,day).mode,"BUY_ONLY");
 assert.equal(workPlan(c,[p],now,day).mode,"ALL");
 assert.equal(workPlan(c,[{...p,entry_price:"10",stop_bid:"9.9"}],now,day).mode,"SELL_ONLY");
 assert.equal(workPlan({...c,analysis_mode:"SELL_ONLY"},[p],now,day).mode,"SELL_ONLY");
 assert.equal(workPlan({...c,analysis_mode:"SELL_ONLY"},[],now,day).mode,"IDLE");
 assert.equal(workPlan({...c,analysis_mode:"BUY_ONLY"},[p],now,day).sell,true);
 assert.equal(workPlan(c,[p],Date.UTC(2026,0,2,23),day).mode,"SELL_ONLY");
 assert.equal(workPlan(c,[],now,{net:new Decimal("-.2"),lossStreak:false}).mode,"IDLE");
});
test("sell-only fetches held coins only; idle fetches nothing; buy uses universe",async()=>{
 const calls=[],fetcher=async symbol=>{calls.push(symbol);if(symbol==="BADUSDT")throw Error("network");return [{symbol:symbol||"BTCUSDT"},{symbol:"UNRELATEDUSDT"}];};
 const held=[{symbol:"BTCUSDT"},{symbol:"ETHUSDT"},{symbol:"BADUSDT"}];
 const result=await selectedTickers({buy:false,sell:true},held,fetcher);
 assert.deepEqual(calls,["BTCUSDT","ETHUSDT","BADUSDT"]);assert.deepEqual(result.map(t=>t.symbol),["BTCUSDT","ETHUSDT"]);
 calls.length=0;assert.deepEqual(await selectedTickers({buy:false,sell:false},[],fetcher),[]);assert.equal(calls.length,0);
 await selectedTickers({buy:true,sell:true},held,fetcher);assert.deepEqual(calls,[undefined]);
});

test("manual switches independently govern work and preserve protective exits",()=>{
 const now=Date.UTC(2026,0,2,12),c={capital:"10",paused:0,analysis_mode:"AUTO"},p={symbol:"BTCUSDT",bought_at:100,entry_price:"3",quantity:"1",entry_fee:"0.003",stop_bid:"2.97",target_bid:"3.1",fee_bps:10};
 assert.deepEqual(selection({...c,manual_flags:null}),{auto:true,buy:true,sell:true});
 assert.equal(workPlan({...c,manual_flags:0},[],now).mode,"IDLE");
 const guarded=workPlan({...c,manual_flags:0},[p],now);
 assert.equal(guarded.mode,"PROTECTION_ONLY");assert.equal(guarded.buy,false);assert.equal(guarded.sell,true);assert.equal(guarded.sellAnalysis,false);
 assert.equal(workPlan({...c,manual_flags:1},[p],now).mode,"BUY_ONLY");
 assert.equal(workPlan({...c,manual_flags:2},[p],now).mode,"SELL_ONLY");
 assert.equal(workPlan({...c,manual_flags:3},[p],now).mode,"ALL");
 assert.equal(mark(p,{ts:120,bid:3.2,bidSize:2},false).state,"HOLD");
 assert.equal(mark(p,{ts:120,bid:2.9,bidSize:2},false).state,"STOP");
 assert.equal(mark({...p,peak_bid:"3.3"},{ts:120,bid:3.2,bidSize:2},false).state,"TRAIL");
 assert.equal(mark(p,{ts:120,bid:3.2,bidSize:2},true).state,"TARGET");
});

test("demo-first deployment suppresses manual discovery without disabling old holdings protection",async()=>{
 const now=Date.UTC(2026,0,2,12),c={capital:"10",paused:0,analysis_mode:"AUTO"},p={symbol:"BTCUSDT",entry_price:"3",quantity:"1",entry_fee:"0.003",stop_bid:"2.97",fee_bps:10};
 assert.equal(manualDiscoveryEnabled({}),false);
 assert.equal(manualDiscoveryEnabled({MANUAL_ASSISTANT_ENABLED:"true"}),true);
 const idle=workPlan(c,[],now,null,false);assert.equal(idle.buy,false);assert.equal(idle.sell,false);
 let calls=0;assert.deepEqual(await selectedTickers(idle,[],async()=>{calls++;return [];}),[]);assert.equal(calls,0);
 const held=workPlan(c,[p],now,null,false);assert.equal(held.buy,false);assert.equal(held.sell,true);
 await selectedTickers(held,[p],async symbol=>{calls++;assert.equal(symbol,"BTCUSDT");return [{symbol}];});
 assert.equal(calls,1);
});

test("allocated manual setup reports consistent cash, modeled target and modeled loss",()=>{
 const rows=[{symbol:"BTCUSDT",action:"BUY_SETUP",entryLow:1,entryHigh:1.001,stopBid:.99,minimum:1,precision:4,feeBps:10,notional:10,worstLoss:.02,net:.04}];
 const [a]=allocateSetups(rows,new Decimal(10),new Decimal(".2"),3);
 assert.equal(a.action,"BUY_SETUP");assert.ok(Number(a.notional)<=10);
 assert.ok(Math.abs(Number(a.modeledProfit)-a.notional*.04)<1e-10);
 assert.ok(Math.abs(Number(a.modeledLoss)-a.notional*.02)<1e-10);
 assert.ok(Number(a.quantity)*.99*.999>=1);
});
