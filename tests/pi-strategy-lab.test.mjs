import test from "node:test";
import assert from "node:assert/strict";
import {quoteLimit,simulateLab,detect,researchLab,families} from "../scripts/pi-strategy-lab.mjs";
const costs={spreadBps:25,slippageBps:25,feeBps:20,fundingBps:10};
test("stress FOK policy permits unchanged mid but rejects adverse opening gap",()=>{
 const limit=quoteLimit(100,25,".01",true);
 assert.ok(limit.lte(100.125*1.004));
 const p={side:"buy",price:"100.45",stressPrice:limit.toFixed(),stopLoss:"98",takeProfit:"105"};
 const b={ts:0,open:100,high:101,low:99,close:100};
 const filled=simulateLab(p,[b],costs,true);
 assert.ok(filled);assert.ok(filled.netPnl<0);
 assert.equal(simulateLab(p,[{...b,open:101,high:102}],costs,true),null);
});
test("quote-triggered stop takes precedence over target",()=>{
 const p={side:"buy",price:"101",stressPrice:"101",stopLoss:"99",takeProfit:"103"};
 const x=simulateLab(p,[{ts:0,open:100,high:104,low:98,close:102}],costs,true);
 assert.equal(x.reason,"STOP");assert.ok(x.netPnl<0);
});
test("spot family research produces separate datasets and rejects gaps",()=>{
 const start=Date.UTC(2026,0,1,0,1),symbol="PIUSDT";
 const candles=Array.from({length:2100},(_,j)=>({ts:start+j*60000,open:1,high:1.001,low:.999,close:1,volume:100}));
 const i={symbol,status:"online",quoteCoin:"USDT",pricePrecision:"6",takerFeeRate:".001"};
 const d=researchLab({symbol,category:"SPOT",instrument:i,candles},"DAY");
 assert.deepEqual(Object.keys(d.results),families);
 assert.ok(Object.values(d.results).every(v=>v.rows.length===0));
 candles[1].ts+=60000;assert.throws(()=>researchLab({symbol,category:"SPOT",instrument:i,candles},"DAY"),/Invalid closed lab history/);
});
