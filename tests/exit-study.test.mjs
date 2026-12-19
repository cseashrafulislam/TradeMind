import test from "node:test";
import assert from "node:assert/strict";
import {exitTrade} from "../scripts/intraday-replay.mjs";
import {attribution} from "../scripts/exit-study.mjs";
const H=3600000;
const cfg={tickRounding:true,halfSpread:".0005",slip:".001",feeMult:1,holdHours:4,exitAudit:true};
function fixture(side="buy"){
 const long=side==="buy",rows=long?[[0,100,108,99,107,10],[H,107,108,99,100,10],[2*H,100,104,93,94,10],[3*H,94,97,93,95,10]]:
 [[0,100,101,92,93,10],[H,93,101,92,100,10],[2*H,100,107,96,106,10],[3*H,106,107,103,105,10]];
 const a={symbol:"ETHUSDT",market:structuredClone(rows),mark:structuredClone(rows),instrument:{takerFeeRate:".002",minOrderAmount:"1",priceMultiplier:".01"},funding:new Map()};
 const plan={side,qty:"1",price:long?"101":"99",stopLoss:long?"95":"105",takeProfit:long?"115":"85",signalAt:0};
 return {a,plan};
}
test("long cost-cover stop triggers only after closed one-R confirmation, not inside signal bar",()=>{
 const {a,plan}=fixture(),base=exitTrade(a,0,plan,cfg),lock=exitTrade(a,0,plan,{...cfg,profitLock:true});
 assert.equal(base.reason,"STOP");assert.equal(lock.reason,"LOCKED_STOP");
 assert.equal(lock.exitAudit.lockAt,H);assert.equal(lock.at,2*H);
 assert.equal(lock.exitAudit.heldBars,1);assert.ok(+lock.net>=0);assert.ok(+lock.net>+base.net);
 assert.equal(base.entry,lock.entry);assert.equal(base.qty,lock.qty);
 a.market[0][4]=104;a.mark[0][4]=104;
 assert.equal(exitTrade(a,0,plan,{...cfg,profitLock:true}).reason,"STOP");
});
test("short cost-cover stop includes fees and funding; gaps still lose",()=>{
 const {a,plan}=fixture("sell");a.funding.set(H,"-.001");
 const t=exitTrade(a,0,plan,{...cfg,profitLock:true});
 assert.equal(t.reason,"LOCKED_STOP");assert.equal(t.at,2*H);assert.ok(+t.net>=0);
 a.market[1]=[H,103,104,102,104,10];a.mark[1]=[...a.market[1]];
 const gap=exitTrade(a,0,plan,{...cfg,profitLock:true});
 assert.equal(gap.reason,"LOCKED_STOP");assert.ok(+gap.net<0);
});
test("same-bar stop wins; no exit-bar excursion or future confirmation",()=>{
 const {a,plan}=fixture();a.market[0]=[0,100,120,94,115,10];a.mark[0]=[...a.market[0]];
 const t=exitTrade(a,0,plan,{...cfg,profitLock:true});
 assert.equal(t.reason,"STOP");assert.equal(t.at,H);
 assert.deepEqual(t.exitAudit,{heldBars:0,maxNet:null,minNet:null,lockAt:null});
});
test("cost attribution separates positive-gross net losses and observed giveback",()=>{
 const x={net:-1,raw:.5,cost:1.5,reason:"STOP",exitAudit:{maxNet:"2",lockAt:null}};
 const y={net:-2,raw:-1,cost:1,reason:"TIME",exitAudit:{maxNet:null,lockAt:null}};
 const z={...x,net:0,exitAudit:{maxNet:"2",lockAt:H}};
 const r=attribution([x,y],[{baseline:x,challenger:z}]);
 assert.equal(r.grossPositiveNetLoss,1);assert.equal(r.profitableExcursionThenLoss,1);
 assert.equal(r.paired.delta,1);assert.equal(r.paired.activated,1);assert.equal(r.gross-r.cost,-3);
});
