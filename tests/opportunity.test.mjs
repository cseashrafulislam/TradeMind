import test from "node:test";
import assert from "node:assert/strict";
import {rankOpportunities,opportunityView,snapshotMaxAge} from "../apps/worker/opportunity.mjs";
import {researchCohort} from "../scripts/market-opportunity-research.mjs";
const now=Date.UTC(2026,0,2,12),category="USDT-FUTURES";
const instrument=symbol=>({symbol,category,status:"online",type:"perpetual",instrumentType:"crypto",quoteCoin:"USDT",takerFeeRate:".0006",minOrderQty:"1",quantityMultiplier:"1",minOrderAmount:"5",maxOrderQty:"10000",maxMarketOrderQty:"10000",priceMultiplier:".00001"});
const ticker=(symbol,changes={})=>({symbol,category,ts:now,bid1Price:"1",ask1Price:"1.001",bid1Size:"10000",ask1Size:"10000",turnover24h:"2000000",fundingRate:"0",highPrice24h:"1.1",lowPrice24h:".9",...changes});
test("screen exact markets and reject stale, wide spread, stablecoins and missing order rules",()=>{
 const symbols=["AAAUSDT","BBBUSDT","CCCUSDT","USDCUSDT","DDDUSDT"];
 const i=symbols.map(instrument);delete i[4].minOrderQty;
 const t=[ticker(symbols[0]),ticker(symbols[1],{ts:now-20000}),ticker(symbols[2],{ask1Price:"1.1"}),ticker(symbols[3]),ticker(symbols[4])];
 const rows=rankOpportunities("FUTURES",i,t,now);
 assert.deepEqual(rows.map(x=>x.symbol),["AAAUSDT"]);
 assert.ok(Number(rows[0].minimumBudget)>5);
 const view=opportunityView({checkedAt:now,items:rows},"1",now);
 assert.equal(view.items[0].status,"BELOW_MINIMUM");
 assert.equal(opportunityView({checkedAt:now,items:rows},"100",now).items[0].status,"MODEL_WAIT");
 assert.equal(opportunityView({checkedAt:now,items:rows},"100",now+snapshotMaxAge+1).items.length,0);
});
test("bounded cohort does not evict stored history or select fixed PI",()=>{
 assert.deepEqual(researchCohort([],[{symbol:"PIUSDT"},{symbol:"ETHUSDT"},{symbol:"SOLUSDT"}]),["ETHUSDT"]);
 assert.deepEqual(researchCohort(["ETHUSDT"],[{symbol:"SOLUSDT"}]),["ETHUSDT","SOLUSDT"]);
 assert.deepEqual(researchCohort(["ETHUSDT","SOLUSDT"],[{symbol:"BTCUSDT"}]),["ETHUSDT","SOLUSDT"]);
});
