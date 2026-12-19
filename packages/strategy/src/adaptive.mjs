// Shared, causal research features and scoring. No exchange or order dependency.
import {event} from "./channel.mjs";
export const H4=14400000,history=121,revision="adaptive-4h-v1";
export const policies=Object.freeze({
 SLOW_BREAKOUT:{bars:60,stop:4,target:null},
 TREND_PULLBACK:{bars:6,stop:2,target:4},
 RANGE_RECLAIM:{bars:6,stop:1.5,target:3}
});
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),finite=x=>typeof x==="number"&&Number.isFinite(x);
export function closed4h(raw,cutoff){
 if(!Array.isArray(raw)||!Number.isSafeInteger(cutoff)||cutoff%H4)return null;
 const map=new Map();
 for(const r of raw){
  if(!Array.isArray(r)||r.length<6||r.slice(0,6).some(x=>!["string","number"].includes(typeof x)||String(x).trim()===""))return null;
  const b=r.slice(0,6).map(Number),[t,o,h,l,c,v]=b;
  if(!Number.isSafeInteger(t)||t<=0||t%H4||!b.every(finite)||l<=0||h<Math.max(o,c)||l>Math.min(o,c)||v<0)return null;
  if(t>=cutoff)continue;
  if(map.has(t)&&map.get(t).some((x,j)=>x!==b[j]))return null;
  map.set(t,b);
 }
 const bars=[];
 for(let t=cutoff-history*H4;t<cutoff;t+=H4){
  const b=map.get(t);if(!b)return null;bars.push(b);
 }
 return bars;
}
export function aggregate4h(rows,span){
 if(span===H4)return rows.map(r=>r.map(Number));
 if(!Number.isSafeInteger(span)||span<=0||H4%span)throw Error("Invalid candle interval");
 const out=[],n=H4/span;
 for(let j=0;j+n<=rows.length;j++){
  const t=Number(rows[j][0]);
  if(t%H4)continue;
  const g=rows.slice(j,j+n).map(r=>r.map(Number));
  if(g.some((r,k)=>r[0]!==t+k*span))continue;
  out.push([t,g[0][1],Math.max(...g.map(r=>r[2])),Math.min(...g.map(r=>r[3])),g.at(-1)[4],g.reduce((a,r)=>a+r[5],0)]);
  j+=n-1;
 }
 return out;
}
export function setups(bars,market,cutoff){
 const b=closed4h(bars,cutoff);
 if(!b||!["SPOT","FUTURES"].includes(market))return {regime:"DATA_UNAVAILABLE",candidates:[]};
 const e=event(b,b.length);
 if(!e)return {regime:"DATA_UNAVAILABLE",candidates:[]};
 const last=b.at(-1),prev=b.at(-2),p3=b.at(-3),prior=b.slice(0,-1),c=e.c,atr=e.atr;
 const avg=mean(prior.slice(-48).map(r=>r[4])),vol=mean(prior.slice(-20).map(r=>r[5]));
 const high=Math.max(...prior.map(r=>r[2])),low=Math.min(...prior.map(r=>r[3]));
 const shock=(last[2]-last[3])>3*atr||atr/c>.04;
 const regime=shock?"VOLATILITY_STRESS":e.trend>0?"BULLISH":e.trend<0?"BEARISH":"SIDEWAYS";
 const slow=c>high?1:c<low?-1:0;
 const momentum=c-b.at(-13)[4];
 const pull=e.trend===1&&momentum>atr&&prev[4]<p3[4]&&c>prev[2]?1:
  e.trend===-1&&momentum<-atr&&prev[4]>p3[4]&&c<prev[3]?-1:0;
 const signals={SLOW_BREAKOUT:slow,TREND_PULLBACK:pull,RANGE_RECLAIM:e.trend===0?e.RECLAIM:0};
 const candidates=[];
 if(!shock&&vol>0)for(const [policy,side] of Object.entries(signals)){
  if(!side||market==="SPOT"&&side<0)continue;
  const rule=policies[policy],stop=c-side*rule.stop*atr,target=rule.target==null?null:c+side*rule.target*atr;
  if(stop<=0||target!==null&&target<=0)continue;
  const features=[side,clamp(side*(c-avg)/atr,-12,12),clamp(side*momentum/atr,-12,12),
   clamp(atr/c*100,0,4),clamp(Math.log(Math.max(.001,last[5]/vol)),-4,4),clamp((high-low)/atr,0,80),
   clamp(side*(c-last[1])/atr,-3,3)];
  candidates.push({policy,side,signalAt:cutoff,reference:c,regime,features,stop,target,holdHours:rule.bars*4,
   riskBps:Math.abs(c-stop)/c*10000,priorTurnover:e.volume,volumeCapacity:e.capacity*.001});
 }
 return {regime,candidates};
}
// Explicit conservative cost assumptions per entry notional. Funding never earns
// an advance credit. Fee/spread/slippage are per round trip; future funding varies.
export function costBps(market,q,holdHours,stress=false){
 if(!["SPOT","FUTURES"].includes(market)||!finite(holdHours)||holdHours<=0||holdHours>240||
    !finite(q?.feeBps)||q.feeBps<0||q.feeBps>100||!finite(q.spreadBps)||q.spreadBps<0||q.spreadBps>25)return null;
 const fee=2*Math.max(market==="SPOT"?20:6,q.feeBps),spread=Math.max(market==="SPOT"?10:5,q.spreadBps);
 let funding=0;
 if(market==="FUTURES"){
  if(!finite(q.fundingRate)||Math.abs(q.fundingRate)>.001||![1,2,4,8,24].includes(q.fundInterval))return null;
  funding=(Math.ceil(holdHours/q.fundInterval)+1)*Math.abs(q.fundingRate)*10000;
 }
 const slip=20;
 return {feeBps:fee,spreadBps:spread,slippageBps:slip,fundingBps:funding,totalBps:(fee+spread+slip+funding)*(stress?2:1)};
}
export function predict(model,features,cost){
 if(!model||!cost||!Array.isArray(features)||!features.every(finite)||features.length!==7||
  !["mean","scale","weights","min","max"].every(k=>Array.isArray(model[k])&&model[k].length===7&&model[k].every(finite))||
  !finite(model.intercept)||!finite(model.errorMargin)||model.errorMargin<0||!Array.isArray(model.residuals)||model.residuals.length<30||model.residuals.length>2048||!model.residuals.every(finite)||
  model.scale.some(v=>v<=0)||features.some((v,j)=>v<model.min[j]-1e-8||v>model.max[j]+1e-8))return null;
 const gross=model.intercept+features.reduce((s,x,j)=>s+(x-model.mean[j])/model.scale[j]*model.weights[j],0);
 const residual=mean(model.residuals),net=gross+residual-cost.totalBps,lower=net-model.errorMargin;
 const probability=model.residuals.filter(r=>gross+r>cost.totalBps).length/model.residuals.length;
 if(![gross,net,lower,probability].every(finite))return null;
 return {grossBps:gross+residual,netBps:net,lowerBps:lower,probability};
}
export function evaluate(candidate,market,q,model){
 const base=costBps(market,q,candidate.holdHours),stress=costBps(market,q,candidate.holdHours,true);
 const p=predict(model,candidate.features,base);
 let reason=!base?"COST_DATA_UNAVAILABLE":!p?"MODEL_UNAVAILABLE_OR_OUT_OF_RANGE":p.lowerBps<=0?"UNCERTAIN_NET_EDGE":
  p.grossBps-stress.totalBps-model.errorMargin<=0?"STRESS_COST_VETO":p.probability<=.5?"LOW_PROFIT_PROBABILITY":"RESEARCH_EDGE";
 return {...candidate,cost:base,stressCostBps:stress?.totalBps??null,prediction:p,reason,
  score:reason==="RESEARCH_EDGE"?p.lowerBps/candidate.riskBps:null};
}
