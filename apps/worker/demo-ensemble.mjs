import artifact from "./demo-models.mjs";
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
export function modelScores(models,x){
 const m=models?.logistic;
 if(!m||!Array.isArray(m.w)||m.w.length!==x.length||!m.w.every(finite)||!finite(m.b))throw Error("invalid logistic");
 const scores={logistic:sigmoid(m.b+m.w.reduce((a,w,i)=>a+w*x[i],0))};
 for(const name of ["xgboost","lightgbm"]){
  const b=models[name];if(!b||!finite(b.base)||!Array.isArray(b.trees)||!b.trees.length||b.trees.length>200)throw Error("invalid boosted model");
  scores[name]=sigmoid(b.trees.reduce((a,n)=>a+tree(n,x),b.base));
 }
 return scores;
}
export function ensembleStatus(a=artifact,now=Date.now()){
 if(!a)return {state:"UNTRAINED",styles:[]};
 if(a.schema!==schema||a.status!=="VALIDATED_RESEARCH_CANDIDATE"||!Number.isSafeInteger(a.dataEnd)||a.dataEnd>now||now-a.dataEnd>90*86400000||!finite(a.budget)||a.budget<1||a.budget>100||!a.styles)return {state:"INVALID_OR_STALE",styles:[]};
 const styles=["SCALPING","DAY"].filter(k=>a.styles[k]?.passed===true);
 return {state:styles.length?"CANDIDATE":"UNVALIDATED",styles,dataEnd:a.dataEnd,budget:a.budget};
}
export function ensembleReview(f,a=artifact,now=Date.now(),budget=null){
 const status=ensembleStatus(a,now),x=modelVector(f);
 if(!x||!status.styles.includes(f?.style))return {decision:"WAIT",reason:status.state==="CANDIDATE"?"STYLE_UNVALIDATED":status.state};
 if(budget===null||Number(budget)!==a.budget)return {decision:"WAIT",reason:"BUDGET_NOT_VALIDATED"};
 try{
  const scores=modelScores(a.styles[f.style].models,x),values=Object.values(scores),mean=values.reduce((a,b)=>a+b,0)/values.length;
  const approved=values.every(v=>v>=.55)&&mean>=.60&&Math.max(...values)-Math.min(...values)<=.20;
  return {decision:approved?"APPROVE":"WAIT",reason:approved?"CONSENSUS":"LOW_OR_DISAGREEING_SCORES",scores,mean};
 }catch{return {decision:"WAIT",reason:"MODEL_INVALID"};}
}
