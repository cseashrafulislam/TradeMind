import test from "node:test";
import assert from "node:assert/strict";
import {netMovement,costDiagnostic} from "../scripts/market-cost-diagnostic.mjs";
test("flat prices lose fees and friction; stress costs more in either direction",()=>{
 const normal={spreadBps:10,slippageBps:10,feeBps:10,fundingBps:0},stress={spreadBps:25,slippageBps:25,feeBps:20,fundingBps:0};
 for(const side of [1,-1]){assert.ok(netMovement(100,100,side,normal)<0);assert.ok(netMovement(100,100,side,stress)<netMovement(100,100,side,normal));}
 assert.ok(netMovement(100,102,1,stress)>0);
});
test("fixed time windows never infer profitable fills or spot shorts",()=>{
 const start=Date.UTC(2026,0,1),symbol="PIUSDT",candles=Array.from({length:1440},(_,j)=>({ts:start+j*60000,open:1,close:1}));
 const data={symbol,category:"SPOT",instrument:{symbol,takerFeeRate:".001"},candles},d=costDiagnostic(data);
 for(const [h,v] of Object.entries(d.results)){assert.ok(v.samples>0);assert.ok(v.samples<=1440/Number(h));assert.equal(v.scenarios.base.long.positiveWindows,0);assert.equal(v.scenarios.stress.short,undefined);}
 candles[1].ts+=60000;assert.throws(()=>costDiagnostic(data),/Invalid cost diagnostic/);
});
