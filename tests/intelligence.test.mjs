import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import fs from "node:fs";
import {validSymbol,marketRows,indicators,analytics,watchlist,changeWatchlist} from "../apps/worker/intelligence.mjs";
import {replayBatch} from "../packages/strategy/src/replay.mjs";
const now=Date.UTC(2026,0,2,12);
const bars=Array.from({length:361},(_,i)=>({ts:now-(361-i)*60000,open:10,high:10.1,low:9.9,close:10,volume:1}));
test("market rows validate symbol, quote freshness and spread",()=>{
 const t={symbol:"BTCUSDT",ts:now,bidPr:"10",askPr:"10.01",bidSz:"1",askSz:"1",quoteVolume:"2000000",change24h:"0.02"};
 const s={symbol:"BTCUSDT",status:"online",quoteCoin:"USDT"};
 assert.equal(marketRows([t],[s],now).length,1);
 assert.equal(marketRows([{...t,ts:now-16000}],[s],now).length,0);
 assert.equal(validSymbol("BTCUSDT"),true);assert.equal(validSymbol("BTC;USDT"),false);
});
test("indicator rejects gaps, invalid or stale data",()=>{
 assert.equal(indicators(bars,now).rsi,50);
 assert.equal(indicators(bars.filter((_,i)=>i!==5),now),null);
 assert.equal(indicators(bars,now+600000),null);
 assert.equal(indicators(bars.map((b,i)=>i===10?{...b,high:0}:b),now),null);
});
test("batch replay is isolated and rejects duplicate and invalid datasets",()=>{
 const a={symbol:"BTCUSDT",candles:bars},b={symbol:"ETHUSDT",candles:bars};
 assert.equal(replayBatch([a,b]).length,2);
 assert.equal(replayBatch([a,b])[0].endingCashUsd,10);
 assert.throws(()=>replayBatch([a,a]));
 assert.throws(()=>replayBatch([{...a,candles:bars.slice(1)}]));
});
test("analytics uses Dhaka dates, excludes open trades and counts net outcomes",async()=>{
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE trades(symbol TEXT,closed_at INTEGER,cost_micro INTEGER,proceeds_micro INTEGER,entry_fee_micro INTEGER,exit_fee_micro INTEGER,reason TEXT);");
 const insert=db.prepare("INSERT INTO trades VALUES(?,?,?,?,?,?,?)");
 insert.run("BTCUSDT",Date.UTC(2026,0,1,18),1000000,1100000,1000,2000,"TAKE_PROFIT");
 insert.run("ETHUSDT",now,1000000,900000,1000,1000,"STOP_LOSS");
 insert.run("BTCUSDT",null,1000000,null,1000,null,null);
 const adapter={prepare(sql){return {bind(...args){return {sql,args};}};},async batch(stmts){return stmts.map(s=>({results:db.prepare(s.sql).all(...s.args)}));}};
 const r=await analytics(adapter,new URLSearchParams("days=7"),now);
 assert.equal(r.total.trades,2);assert.equal(r.total.wins,1);assert.equal(r.total.pnl_micro,0);assert.equal(r.total.fees_micro,5000);assert.equal(r.daily.length,1);assert.equal(r.daily[0].day,"2026-01-02");
 assert.ok((await analytics(adapter,new URLSearchParams("days=8"),now)).error);
 db.close();
});
test("watchlist migration enforces valid symbols and idempotent removal",async()=>{
 const db=new DatabaseSync(":memory:");
 db.exec(fs.readFileSync(new URL("../migrations/0005_watchlist.sql",import.meta.url),"utf8"));
 db.prepare("INSERT INTO watchlist VALUES(?,?)").run("BTCUSDT",now);
 assert.throws(()=>db.prepare("INSERT INTO watchlist VALUES(?,?)").run("bad!",now));
 const adapter={prepare(sql){return {async all(){return {results:db.prepare(sql).all()};},bind(...args){return {async run(){return db.prepare(sql).run(...args);}};}};}};
 assert.equal((await watchlist(adapter)).length,1);
 assert.equal((await changeWatchlist(adapter,"BTCUSDT","remove")).items.length,0);
 assert.equal((await changeWatchlist(adapter,"BTCUSDT","remove")).items.length,0);
 db.close();
});
