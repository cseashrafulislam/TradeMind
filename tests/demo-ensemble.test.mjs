import test from "node:test";
import assert from "node:assert/strict";
import {ensembleStatus,ensembleReview,modelVector,modelScores} from "../apps/worker/demo-ensemble.mjs";
const now=Date.UTC(2026,0,2),features={symbol:"ETHUSDT",style:"SCALPING",proposedSide:"LONG",emaSlopes:[.01,.02,.03],rsi:60,atrPct:.5,spreadPct:.1,fundingRate:0,netRewardRisk:2.5};
const models={logistic:{b:1,w:Array(9).fill(0)},xgboost:{base:0,trees:[{leaf:1}]},lightgbm:{base:0,trees:[{leaf:1}]}};
const artifact={schema:"tm-futures-features-v2",selection:"walk-forward-cost-v2",status:"VALIDATED_RESEARCH_CANDIDATE",dataEnd:now,budget:1,styles:{SCALPING:{passed:true,policy:"consensus",symbols:["ETHUSDT"],models}}};
test("untrained, stale, different style and malformed features fail closed",()=>{
 assert.equal(ensembleStatus().state,"UNTRAINED");
 assert.equal(ensembleReview(features,null,now).decision,"WAIT");
 assert.equal(ensembleReview(features,artifact,now+91*86400000).decision,"WAIT");
 assert.equal(ensembleReview({...features,style:"DAY"},artifact,now,1).decision,"WAIT");
 assert.equal(modelVector({...features,rsi:null}),null);
});
test("all three models must agree; one weak score or malformed tree blocks",()=>{
 assert.equal(ensembleReview(features,artifact,now,1).decision,"APPROVE");
 const bad=structuredClone(artifact);bad.styles.SCALPING.models.xgboost.trees=[{leaf:-1}];
 assert.equal(ensembleReview(features,bad,now,1).decision,"WAIT");
 bad.styles.SCALPING.models.xgboost.trees=[{f:99,t:0,op:"lt"}];
 assert.equal(ensembleReview(features,bad,now,1).reason,"MODEL_INVALID");
});

test("candidate cannot authorize an unvalidated budget",()=>{assert.equal(ensembleReview(features,artifact,now,5).reason,"BUDGET_NOT_VALIDATED");});

test("validated single model can be champion; unseen symbol and old artifact denied",()=>{
 const a=structuredClone(artifact);a.styles.SCALPING.policy="logistic";a.styles.SCALPING.models={logistic:models.logistic};
 assert.equal(ensembleReview(features,a,now,1).decision,"APPROVE");
 assert.equal(ensembleReview({...features,symbol:"SOLUSDT"},a,now,1).reason,"SYMBOL_NOT_VALIDATED");
 delete a.selection;assert.equal(ensembleReview(features,a,now,1).decision,"WAIT");
});
