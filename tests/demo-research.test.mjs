import test from "node:test";
import assert from "node:assert/strict";
import {normalizeReturn} from "../scripts/demo-research-v2.mjs";
import {simulate,observations} from "../scripts/demo-research.mjs";
const plan={side:"buy",qty:"1",price:"101",stopLoss:"95",takeProfit:"110"};
const costs={spreadBps:10,slippageBps:10,feeBps:10,fundingBps:5};
test("same-bar target and stop collision uses adverse outcome and charges costs",()=>{
 const res=simulate(plan,[{ts:0,open:100,high:111,low:94,close:105}],costs);
 assert.equal(res.reason,"STOP");assert.ok(res.netPnl<-5);assert.ok(res.fees>0);assert.ok(res.funding>0);
 assert.equal(simulate(plan,[{ts:0,open:105,high:111,low:94,close:105}],costs),null);
});
test("short stop and gaps use conservative prices",()=>{
 const res=simulate({side:"sell",qty:"1",price:"99",stopLoss:"105",takeProfit:"90"},[{ts:0,open:100,high:101,low:99,close:100},{ts:60000,open:108,high:109,low:89,close:90}],costs);
 assert.equal(res.reason,"STOP");assert.ok(res.exit>108);assert.ok(res.netPnl<0);
});
test("research rejects spot datasets and inadequate history",()=>{
 assert.throws(()=>observations({symbol:"BTCUSDT",category:"SPOT",candles:[]}),/USDT-FUTURES/);
 assert.throws(()=>observations({symbol:"BTCUSDT",category:"USDT-FUTURES",instrument:{symbol:"BTCUSDT",category:"USDT-FUTURES",takerFeeRate:".001"},candles:[]}),/consecutive/);
});

test("normalized return is invariant under quantity scaling",()=>{
 const bars=[{ts:0,open:100,high:111,low:98,close:105}];
 const small=normalizeReturn(simulate({...plan,qty:"1"},bars,costs),1),large=normalizeReturn(simulate({...plan,qty:"250"},bars,costs),250);
 for(const field of ["netPnl","fees","funding"])assert.ok(Math.abs(small[field]-large[field])<1e-12);
 assert.equal(normalizeReturn(null,1),null);
});
