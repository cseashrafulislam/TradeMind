import test from "node:test";
import assert from "node:assert/strict";
import {AS_OF,fixedWindows,runRobustness,UNIVERSE} from "../scripts/swing-robustness.mjs";
import {evaluateSwing} from "../scripts/spot-swing-research.mjs";
const span=14400000;
const sample=(count,rate)=>Array.from({length:count},(_,j)=>{
 const open=100*Math.pow(rate,j),close=open*rate;
 return {ts:AS_OF-(count-j)*span,open,high:Math.max(open,close),low:Math.min(open,close)*.999,close,volume:100};
});
const costs={feeBps:20,spreadBps:10,slippageBps:10};
test("audit preserves frozen strategy metrics and reconciles the ledger",()=>{
 const bars=sample(400,1.003),normal=evaluateSwing(bars,0,bars.length,costs,true);
 const {tradeLog,intrabarMaxDrawdown,...audit}=evaluateSwing(bars,0,bars.length,costs,true,{audit:true});
 assert.deepEqual(normal,audit);
 assert.equal(tradeLog.length,normal.trades);
 assert.ok(Math.abs(tradeLog.reduce((s,t)=>s+t.net,0)-normal.netReturn)<1e-12);
 assert.ok(Math.abs(tradeLog.reduce((s,t)=>s+t.entryFee+t.exitFee,0)-normal.fees)<1e-12);
 assert.ok(intrabarMaxDrawdown>=normal.maxDrawdown);
});
test("delay cannot enter before the original eligible candle and worst-stop cannot improve that same stop",()=>{
 const bars=sample(260,1.003);
 const a=evaluateSwing(bars,0,bars.length,costs,true,{audit:true}),b=evaluateSwing(bars,0,bars.length,costs,true,{audit:true,entryDelayBars:1});
 assert.ok(a.trades>0);assert.ok(b.trades===0||b.firstEntryAt>=a.firstEntryAt+span);
 const idx=bars.findIndex(x=>x.ts===a.firstEntryAt);
 const shock=bars.slice(0,idx+2).map(x=>({...x}));
 shock[idx].low=shock[idx].open*.5;
 const base=evaluateSwing(shock,0,shock.length,costs,true,{audit:true}),worst=evaluateSwing(shock,0,shock.length,costs,true,{audit:true,worstStopFill:true});
 assert.equal(base.tradeLog[0].reason,"STOP");
 assert.ok(worst.tradeLog[0].net<base.tradeLog[0].net);
});
test("fixed calendar windows expose incomplete coverage; no flat-market profit",()=>{
 const bars=sample(600,1),d={symbol:UNIVERSE[0],category:"SPOT",instrument:{symbol:UNIVERSE[0],quoteCoin:"USDT",status:"online",takerFeeRate:".002"},timeframeMinutes:240,candles:bars};
 const windows=fixedWindows(bars);
 assert.equal(windows.find(x=>x.label==="180D_4").complete,false);
 assert.equal(windows.find(x=>x.label==="TRAILING_90D").complete,true);
 const r=runRobustness(d);
 assert.equal(r.positiveFull,0);assert.equal(r.robustPass,false);
 assert.equal(r.historySha256.length,64);
 assert.ok(r.cases.every(x=>x.netReturn===0&&x.trades===0));
 assert.throws(()=>runRobustness({...d,candles:bars.slice(0,-1)}),/scope/);
});
