import test from "node:test";
import assert from "node:assert/strict";
import {dailyRisk,riskBlocked} from "../apps/worker/demo-risk.mjs";
test("restarting cannot reset baseline, increase daily risk budget or erase lock",()=>{
 const now=Date.UTC(2026,0,2,12);
 const a=dailyRisk(null,now,"1000","100");
 const b=dailyRisk({...a,attempts:2},now+60000,"999","50");
 assert.equal(b.equity,"1000");assert.equal(b.budget,"50");assert.equal(b.attempts,2);
 assert.equal(riskBlocked(b,"999"),true);
 const c=dailyRisk({...b,locked:true},now+120000,"1100","100");
 assert.equal(c.budget,"50");assert.equal(riskBlocked(c,"1100"),true);
 assert.equal(riskBlocked({...a,attempts:3},"1000"),true);
 const next=dailyRisk(c,now+86400000,"1100","100");
 assert.equal(next.attempts,0);assert.equal(next.locked,false);assert.equal(next.equity,"1100");
});
