import test from "node:test";
import assert from "node:assert/strict";
import {breadthDirection,exitTrade} from "../scripts/intraday-replay.mjs";
import {metrics,diagnose} from "../scripts/hourly-validation.mjs";
import {HOUR,INTRADAY} from "../apps/worker/intraday.mjs";
test("breadth ignores all data from the execution candle onward",()=>{
 const markets=[1,1,-1].map(move=>({market:Array.from({length:30},(_,j)=>[j*HOUR,0,0,0,100+j*move])}));
 assert.equal(breadthDirection(markets,25),"buy");
 for(const a of markets)a.market[25][4]=0;
 assert.equal(breadthDirection(markets,25),"buy");
 assert.throws(()=>breadthDirection(markets,24));
});
test("prior-close FOK rejects gaps, tick rounding is adverse and stressed stops cannot improve fills",()=>{
 const ts=Date.UTC(2026,0,1),bar=[ts,"100","111","80","100",1],a={market:[bar],mark:[bar],funding:new Map(),instrument:{priceMultiplier:".1",minOrderAmount:"5",takerFeeRate:".001"}};
 const plan={signalAt:ts,style:INTRADAY,side:"buy",qty:"1",price:"101",stopLoss:"95",takeProfit:"110"};
 const c={tickRounding:true,slip:".001",halfSpread:".00025",feeMult:1,holdHours:4};
 const t=exitTrade(a,0,plan,c);
 assert.equal(t.entry,"100.2");assert.equal(t.reason,"STOP");assert.equal(t.exit,"94.8");
 assert.ok(Number(exitTrade(a,0,plan,{...c,worstStop:true}).net)<Number(t.net));
 bar[1]="108";assert.equal(exitTrade(a,0,plan,c),null);
 bar[1]="92";assert.equal(exitTrade(a,0,plan,c),null);
});
test("no trades imply no profit factor or expectancy, resampling is deterministic and reconciles balances",()=>{
 const run={ledger:[],net:"0",ending:"100",budget:"100",skips:{}},v=metrics(run);
 assert.equal(v.profitFactor,null);assert.equal(v.expectancy,null);
 assert.deepEqual(diagnose([v,v,v,v],14).adjustedIntervalPct,[0,0]);
 assert.throws(()=>metrics({...run,net:"1"}));
});
