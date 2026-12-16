import test from "node:test";
import assert from "node:assert/strict";
import {normalizePage,download} from "../scripts/download-futures-history.mjs";
const row=t=>[String(t),"100","101","99","100","1"];
test("historical downloader sorts and filters extra boundary candles; refuses missing and conflicting rows",()=>{
 assert.deepEqual(normalizePage([row(120000),row(60000),row(0),row(60000)],0,120000).map(x=>x.ts),[0,60000]);
 assert.throws(()=>normalizePage([row(0)],0,120000),/Missing/);
 assert.throws(()=>normalizePage([row(0),[...row(0).slice(0,5),"2"]],0,60000),/Conflicting/);
});
test("public historical downloader is read-only and fails closed on denied access",async()=>{
 let n=0;await assert.rejects(download("ETHUSDT",2,1,{fetcher:async(url,opts)=>{n++;assert.equal(url.host,"api.bitget.com");assert.equal(opts.redirect,"error");assert.equal(opts.headers,undefined);return new Response(null,{status:403});}}),/403/);assert.equal(n,1);
});
