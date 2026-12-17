import test from "node:test";
import assert from "node:assert/strict";
import {ensembleStatus,ensembleReview,modelVector,modelScores,scanCoverage} from "../apps/worker/demo-ensemble.mjs";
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

test("normalized market-signal artifacts ignore capital but not symbol, style or schema",()=>{
 const a=structuredClone(artifact);delete a.budget;
 Object.assign(a,{selection:"walk-forward-unit-return-v7",trainingScope:"MARKET_SIGNAL",returnBasis:"ENTRY_NOTIONAL",evaluation:"QUOTE_ANCHORED_FOK_V4",strategyRevision:"QUOTE_ANCHORED_RISK_V2"});
 assert.equal(ensembleStatus(a,now).capitalIndependent,true);
 const revised={...features,strategyRevision:"QUOTE_ANCHORED_RISK_V2"};
 assert.equal(ensembleReview(features,a,now,25).reason,"STRATEGY_NOT_VALIDATED");
 assert.equal(ensembleReview(revised,artifact,now,1).reason,"STRATEGY_NOT_VALIDATED");
 for(const budget of [1.26,25,100,1000])assert.equal(ensembleReview(revised,a,now,budget).decision,"APPROVE");
 assert.equal(ensembleReview({...revised,symbol:"PIUSDT"},a,now,25).reason,"SYMBOL_NOT_VALIDATED");
 assert.equal(ensembleReview({...revised,style:"DAY"},a,now,25).decision,"WAIT");
 assert.equal(ensembleStatus(a,now,"tm-spot-features-v1").state,"INVALID_OR_STALE");
 assert.equal(ensembleStatus({...a,budget:1},now).state,"INVALID_OR_STALE");
});

test("previous normalized selection that dropped nonfills cannot authorize new strategy",()=>{const a=structuredClone(artifact);delete a.budget;Object.assign(a,{selection:"walk-forward-unit-return-v3",trainingScope:"MARKET_SIGNAL",returnBasis:"ENTRY_NOTIONAL"});assert.equal(ensembleStatus(a,now).state,"INVALID_OR_STALE");});

test("scan coverage excludes legacy stale and unrelated models",()=>{
 assert.deepEqual(scanCoverage(1,artifact,now),{});
 const a=structuredClone(artifact);delete a.budget;Object.assign(a,{selection:"walk-forward-unit-return-v7",trainingScope:"MARKET_SIGNAL",returnBasis:"ENTRY_NOTIONAL",evaluation:"QUOTE_ANCHORED_FOK_V4",strategyRevision:"QUOTE_ANCHORED_RISK_V2"});
 assert.deepEqual(scanCoverage(10,a,now),{ETHUSDT:["SCALPING"]});
 assert.deepEqual(scanCoverage(10,a,now+91*86400000),{});
});
