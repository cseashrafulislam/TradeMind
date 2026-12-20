import test from "node:test";
import assert from "node:assert/strict";
import Decimal from "decimal.js";
import {sessionView} from "../apps/web/pnl-view.mjs";
import {observerHealth} from "../apps/worker/btc.mjs";
import audit from "../docs/research/btc-attribution.json" with {type:"json"};
import report from "../docs/research/btc-net-v2.json" with {type:"json"};
test("archived costs and eight independent ledger lines reconcile to the frozen control",()=>{
 const base=report.comparison.control.BASE;
 assert.equal(audit.detail.length,base.trades);
 assert.equal(new Set(audit.detail.map(x=>x.entryUTC)).size,base.trades);
 for(const r of audit.detail)assert.ok(new Decimal(r.raw).minus(r.cost).eq(r.net));
 assert.ok(Decimal.sum(...audit.detail.map(x=>x.cost)).eq(Decimal.sum(...Object.values(audit.costs))));
 assert.ok(Decimal.sum(...audit.detail.map(x=>x.net)).eq(base.netUSDT));
});
test("empty demo and unresolved balances do not report net",()=>{
 const d={execution:"EXCHANGE_DEMO",profitSummary:{net:"-1",trades:0}};
 assert.equal(sessionView(d,1).net,null);assert.match(sessionView(d,1).note,/No closed/);
 d.profitSummary.trades=1;
 assert.equal(sessionView(d,1).net,"-1");assert.equal(sessionView(d,1,true).net,null);
 assert.equal(sessionView({...d,profitUnresolved:true},1).net,null);
 assert.equal(sessionView(null,1).net,null);
});
test("open snapshot has bounded lifetime",()=>{
 const d={execution:"PAPER",status:"MONITORING",position:{},markAt:1,equity:"10",unrealized:"2"};
 assert.equal(sessionView(d,15).open,"2");
 for(const t of [0,90002])assert.equal(sessionView(d,t).equity,null);
});
test("quote expiry is independent of collector lateness",()=>{
 const s={start:2,slot:4,count:2},r={slot:4,missing:[],recordedAt:3600000};
 assert.deepEqual(observerHealth(s,r,3700000),{status:"ON_TIME",missingSlots:1});
 assert.equal(observerHealth(s,r,4700000).status,"LATE");
 assert.equal(observerHealth(s,{...r,missing:["book"]},3700000).status,"PARTIAL");
});
