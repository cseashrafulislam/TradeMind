import test from "node:test";
import assert from "node:assert/strict";
import {validateControls,riskBudget,riskOptions} from "../apps/worker/controls.mjs";
import {portfolioValue} from "../apps/worker/reports.mjs";
test("bounded controls",()=>{
 const c={paused:false,risk_bps:100,daily_loss_bps:200,min_score:80,revision:1};
 assert.equal(validateControls(c).paused,0);
 for(const v of [{...c,risk_bps:101},{...c,daily_loss_bps:99},{...c,paused:"false"},{...c,min_score:79},{...c,revision:0}])assert.equal(validateControls(v),null);
 assert.equal(riskOptions(c).maxRiskPct,1);
 assert.equal(riskBudget({available_micro:10000000,session_start_micro:10000000,session_pnl:-150000},c),0.05);
});
test("marked equity after costs and stale protection",()=>{
 const a={available_micro:5000000,open:{id:"x",opened_at:1000,quantity:"0.5",cost_micro:5000000,fee_bps:10,slip_bps:10}};
 const m={trade_id:"x",quote_ts:2000,bid:"10"};
 assert.deepEqual(portfolioValue(a,m,2000),{equity_micro:9990005,unrealized_micro:-9995,stale:false});
 assert.equal(portfolioValue(a,m,33000).equity_micro,null);
 assert.equal(portfolioValue(a,{...m,trade_id:"old"},2000).stale,true);
});
