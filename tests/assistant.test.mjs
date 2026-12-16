import test from "node:test";
import assert from "node:assert/strict";
import Decimal from "decimal.js";
import {DatabaseSync} from "node:sqlite";
import fs from "node:fs";
import {decimal,plan,mark,change,state} from "../apps/worker/assistant.mjs";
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
 const db=new DatabaseSync(":memory:");db.exec(fs.readFileSync(new URL("../migrations/0007_manual_assistant.sql",import.meta.url),"utf8"));
 const adapter={prepare(sql){const st=db.prepare(sql);const make=args=>({async first(){return st.get(...args)||null;},async all(){return {results:st.all(...args)};},async run(){return {meta:{changes:Number(st.run(...args).changes)}};}});return {...make([]),bind(...args){return make(args);}};}};
 const now=Date.UTC(2026,0,2,12),id="11111111-1111-4111-8111-111111111111",b={action:"buy",id,symbol:"BTCUSDT",price:"10",quantity:"1",fee:".01"};
 b.fee="0.01";assert.ok((await change(adapter,b,now)).ok);assert.ok((await change(adapter,b,now)).ok);
 assert.equal((await change(adapter,{...b,id:"22222222-2222-4222-8222-222222222222"},now)).status,409);
 const sale={action:"sell",id,price:"11",fee:"0.01"};assert.ok((await change(adapter,sale,now+1)).ok);assert.ok((await change(adapter,sale,now+2)).ok);
 assert.equal((await change(adapter,{...sale,price:"12"},now+2)).status,409);
 const v=await state({DB:adapter},new URLSearchParams(),now+3);assert.equal(v.dailyNet,"0.98");assert.equal(v.positions.length,0);assert.equal(v.history.length,1);db.close();
});
