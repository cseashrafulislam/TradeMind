import artifact from "./demo-models.mjs";
import {strategyRevision} from "./demo-scan.mjs";
export const schema="tm-futures-features-v2";
const finite=x=>typeof x==="number"&&Number.isFinite(x);
export function modelVector(f){
 if(!f||!["LONG","SHORT"].includes(f.proposedSide)||!["SCALPING","DAY"].includes(f.style)||!Array.isArray(f.emaSlopes)||f.emaSlopes.length!==3)return null;
 const x=[f.proposedSide==="LONG"?1:-1,...f.emaSlopes,f.rsi,f.atrPct,f.spreadPct,f.fundingRate,f.netRewardRisk];
 return x.every(finite)?x:null;
}
function sigmoid(z){if(!finite(z))throw Error("invalid margin");return 1/(1+Math.exp(-Math.max(-40,Math.min(40,z))));}
function tree(n,x,depth=0){
 if(depth>8||!n||typeof n!=="object")throw Error("invalid tree");
 if(finite(n.leaf))return n.leaf;
 if(!Number.isInteger(n.f)||n.f<0||n.f>=x.length||!finite(n.t)||!["lt","lte"].includes(n.op))throw Error("invalid split");
 return tree((n.op==="lt"?Math.fround(x[n.f])<Math.fround(n.t):x[n.f]<=n.t)?n.left:n.right,x,depth+1);
}
export function modelScores(models,x,policy="consensus"){
 const scores={};
 if(policy==="consensus"||policy==="logistic"){
  const m=models?.logistic;
  if(!m||!Array.isArray(m.w)||m.w.length!==x.length||!m.w.every(finite)||!finite(m.b))throw Error("invalid logistic");
  scores.logistic=sigmoid(m.b+m.w.reduce((a,w,i)=>a+w*x[i],0));
 }
 for(const name of ["xgboost","lightgbm"].filter(n=>policy==="consensus"||policy===n)){
  const b=models[name];if(!b||!finite(b.base)||!Array.isArray(b.trees)||!b.trees.length||b.trees.length>200)throw Error("invalid boosted model");
  scores[name]=sigmoid(b.trees.reduce((a,n)=>a+tree(n,x),b.base));
 }
 return scores;
}
export const signalScope="MARKET_SIGNAL",signalSelection="walk-forward-unit-return-v7",returnBasis="ENTRY_NOTIONAL";
export function ensembleStatus(a=artifact,now=Date.now(),expectedSchema=schema){
 if(!a)return {state:"UNTRAINED",styles:[]};
 const capitalIndependent=a.selection===signalSelection&&a.trainingScope===signalScope&&a.returnBasis===returnBasis&&a.evaluation==="QUOTE_ANCHORED_FOK_V4"&&a.strategyRevision===strategyRevision&&!Object.hasOwn(a,"budget");
 const legacy=a.selection==="walk-forward-cost-v2"&&!Object.hasOwn(a,"trainingScope")&&finite(a.budget)&&a.budget>=1&&a.budget<=100;
 if(a.schema!==expectedSchema||(!capitalIndependent&&!legacy)||a.status!=="VALIDATED_RESEARCH_CANDIDATE"||!Number.isSafeInteger(a.dataEnd)||a.dataEnd>now||now-a.dataEnd>90*86400000||!a.styles)return {state:"INVALID_OR_STALE",styles:[]};
 const styles=["SCALPING","DAY"].filter(k=>a.styles[k]?.passed===true&&["logistic","xgboost","lightgbm","consensus"].includes(a.styles[k].policy)&&Array.isArray(a.styles[k].symbols)&&a.styles[k].symbols.length>0);
 return {state:styles.length?"CANDIDATE":"UNVALIDATED",styles,dataEnd:a.dataEnd,capitalIndependent,...(legacy?{budget:a.budget}:{}),policies:Object.fromEntries(styles.map(k=>[k,a.styles[k].policy]))};
}
export function ensembleReview(f,a=artifact,now=Date.now(),budget=null,expectedSchema=schema){
 const status=ensembleStatus(a,now,expectedSchema),x=modelVector(f);
 if(f?.strategyRevision&&(f.strategyRevision!==strategyRevision||!status.capitalIndependent))return {decision:"WAIT",reason:"STRATEGY_NOT_VALIDATED"};
 if(status.capitalIndependent&&f?.strategyRevision!==strategyRevision)return {decision:"WAIT",reason:"STRATEGY_NOT_VALIDATED"};
 if(!x||!status.styles.includes(f?.style))return {decision:"WAIT",reason:status.state==="CANDIDATE"?"STYLE_UNVALIDATED":status.state};
 if(!status.capitalIndependent&&(budget===null||Number(budget)!==a.budget))return {decision:"WAIT",reason:"BUDGET_NOT_VALIDATED"};
 const candidate=a.styles[f.style],policy=candidate.policy;
 if(!candidate.symbols.includes(f.symbol))return {decision:"WAIT",reason:"SYMBOL_NOT_VALIDATED"};
 try{
  const scores=modelScores(candidate.models,x,policy),values=Object.values(scores),mean=values.reduce((a,b)=>a+b,0)/values.length;
  const approved=policy==="consensus"?values.every(v=>v>=.55)&&mean>=.60&&Math.max(...values)-Math.min(...values)<=.20:mean>=.60;
  return {decision:approved?"APPROVE":"WAIT",reason:approved?"VALIDATED_POLICY":"LOW_OR_DISAGREEING_SCORES",policy,scores,mean};
 }catch{return {decision:"WAIT",reason:"MODEL_INVALID"};}
}

// Legacy models remain exact-budget; market-signal models are symbol/style scoped.
export function modelCoverage(symbol,budget,a=artifact,now=Date.now(),expectedSchema=schema){
 const status=ensembleStatus(a,now,expectedSchema);
 return {...status,validatedStyles:(status.capitalIndependent||status.budget===Number(budget))?status.styles.filter(k=>a.styles[k].symbols.includes(symbol)):[]};
}

// Runtime planners always emit the current strategy revision. Legacy exact-budget
// candidates may remain readable but cannot authorize this planner.
export function scanCoverage(budget,a=artifact,now=Date.now(),expectedSchema=schema){
 const status=ensembleStatus(a,now,expectedSchema);
 if(!status.capitalIndependent||!Number.isFinite(Number(budget))||Number(budget)<=0)return {};
 const out={};
 for(const style of status.styles)for(const symbol of a.styles[style].symbols){
  if(typeof symbol!=="string"||!/^[A-Z0-9]{2,24}USDT$/.test(symbol))continue;
  (out[symbol]??=[]).push(style);
 }
 return out;
}
