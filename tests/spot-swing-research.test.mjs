import test from "node:test";
import assert from "node:assert/strict";
import {evaluateSwing,swingResearch} from "../scripts/spot-swing-research.mjs";
const span=240*60000,start=Date.UTC(2025,0,1),base={spreadBps:10,slippageBps:10,feeBps:10},stress={spreadBps:25,slippageBps:25,feeBps:20};
const bars=Array.from({length:100},(_,j)=>{
 const open=100*Math.pow(1.003,j),close=open*1.003;
 return {ts:start+j*span,open,high:close*1.001,low:open*.999,close,volume:100};
});
test("flat market never forces a trade or fake profit",()=>{
 const flat=bars.map(b=>({...b,open:100,high:100.1,low:99.9,close:100}));
 const result=evaluateSwing(flat,0,flat.length,base);
 assert.equal(result.trades,0);assert.equal(result.netReturn,0);assert.equal(result.profitFactor,null);assert.ok(result.buyHoldReturn<0);
});
test("synthetic sustained trend enters following open and accounts for costs",()=>{
 const b=bars.map(x=>({...x,high:x.close,low:x.open*.999}));
 const r=evaluateSwing(b,0,b.length,base),s=evaluateSwing(b,0,b.length,stress);
 assert.ok(r.trades>0);assert.equal(r.firstEntryAt,b[51].ts);assert.ok(r.fees>0);assert.ok(r.netReturn>0);
 assert.ok(s.netReturn<r.netReturn);assert.ok(s.fees>0);
});
test("adverse opening gap books a loss and cannot change earlier entry",()=>{
 const b=bars.map(x=>({...x,high:x.close,low:x.open*.999}));
 const shocked=b.slice(0,55).map(x=>({...x}));
 shocked[52]={...shocked[52],open:50,high:51,low:49,close:50};
 for(let j=53;j<shocked.length;j++)shocked[j]={...shocked[j],open:50,high:51,low:49,close:50};
 const r=evaluateSwing(shocked,0,shocked.length,base);
 assert.equal(r.firstEntryAt,shocked[51].ts);assert.equal(r.trades,1);assert.equal(r.losses,1);assert.ok(r.netReturn<-.01);assert.ok(r.maxDrawdown>0);
});
test("reject gaps, wrong market and future bars; insufficient history cannot pass",()=>{
 const candles=Array.from({length:480},(_,j)=>({ts:start+j*60000,open:1,high:1.001,low:.999,close:1,volume:100}));
 const input={category:"SPOT",symbol:"BTCUSDT",instrument:{symbol:"BTCUSDT",quoteCoin:"USDT",status:"online",takerFeeRate:".001"},candles};
 assert.equal(swingResearch(input).decision,"WAIT_INSUFFICIENT_HISTORY");
 assert.throws(()=>swingResearch({...input,category:"USDT-FUTURES"}),/Invalid/);
 assert.throws(()=>swingResearch(input,start),/Invalid/);
 candles[1].ts+=60000;assert.throws(()=>swingResearch(input),/Invalid/);
});
