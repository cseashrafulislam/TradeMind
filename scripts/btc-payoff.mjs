// Offline only. Reuse the frozen v2 fill and risk engine. No order or exchange client.
import fs from "node:fs";
import {pathToFileURL} from "node:url";
import Decimal from "decimal.js";
import {asset,attempt,evaluate} from "./btc-net.mjs";
import {predict,classify,requireData,H,period} from "../packages/strategy/src/btc-payoff.mjs";

const D=Decimal.clone({precision:40}),n=v=>new D(v);
export function labels(a,rows){
 return rows.map(r=>[1,-1].map(side=>{
  const f=attempt(a,r,side,"BASE","100");
  if(!f)return null;
  const notional=n(a.market[r.index][1]).mul(f.qty);
  const net=n(f.gross).sub(f.fee).add(f.funding);
  requireData(n(f.funding).isZero()&&net.minus(f.net).abs().lt("1e-8"),"LABEL_MISMATCH");
  return net.mul(10000).div(notional).toNumber();
 }));
}
export function replay(a,rows,signals,scenario,guarded){
 requireData(rows.length&&rows.length%3===0&&rows.length===signals.length&&rows[0].decision%(24*H)===0,"INVALID_SERIES");
 const ledger=[],daily=[],reasons={};
 let equity=n(100),prior=equity,peak=equity,drawdown=n(0),pause=false,halt=false;
 function mark(value){
  peak=D.max(peak,value);drawdown=D.max(drawdown,peak.sub(value).div(peak));
  if(drawdown.gte(".08"))halt=true;
  if(value.lte(prior.mul(".98")))pause=true;
 }
 for(const [j,r] of rows.entries()){
  const s=signals[j];
  requireData(r.decision===rows[0].decision+j*period&&s.h===r.decision&&["long","short"].includes(s.side)&&
   [s.netBp,s.costBp].every(Number.isFinite)&&s.costBp>=37&&
   ["NONPOSITIVE_NET","TIE","COST_BUFFER","UNPROVEN_SIDE","RESEARCH_ONLY"].includes(s.reason),"SHIFTED_FORECAST");
  let skip=halt?"DRAWDOWN":pause?"DAILY_LIMIT":null;
  if(!skip&&(s.reason==="TIE"||s.netBp<=0||guarded&&s.reason!=="RESEARCH_ONLY"))skip=s.reason;
  if(!skip){
   const side=s.side==="long"?1:-1;
   // Reserve excess costs on the full 20% exposure ceiling before sizing.
   // Budget <= (0.5% equity - extra cash risk) / 0.5%. Debit only the actual reserve.
   const extra=n(s.costBp).sub(37).mul(scenario==="STRESS"?2:1);
   const sizeBudget=equity.mul(D.max(0,n(1).sub(extra.div(250))));
   const f=attempt(a,r,side,scenario,sizeBudget.toFixed(),(_,change)=>mark(equity.add(change.toFixed())));
   if(!f)skip="SIZE_OR_PRICE_VETO";
   else{
    const ref=n(a.market[r.index+(scenario==="DELAY"?1:0)][1]),size=ref.mul(f.qty);
    const reserve=extra.mul(size).div(10000),gross=n(f.reference).sub(ref).mul(f.qty).mul(side);
    const net=n(f.gross).sub(f.fee).add(f.funding).sub(reserve);
    requireData(n(f.funding).isZero()&&net.add(reserve).sub(f.net).abs().lt("1e-8")&&reserve.gte(0),"UNRECONCILED");
    equity=equity.add(net);mark(equity);
    ledger.push({decision:r.decision,entryAt:f.entryAt,exitAt:f.at,side:s.side,qty:f.qty,entry:f.entry,exit:f.exit,
     reason:f.reason,estimateBp:s.netBp,gross:gross.toFixed(),execution:gross.sub(f.gross).toFixed(),fee:f.fee,
     funding:f.funding,reserve:reserve.toFixed(),net:net.toFixed(),equity:equity.toFixed()});
   }
  }
  if(skip)reasons[skip]=(reasons[skip]??0)+1;
  if(j%3===2){daily.push(equity.sub(prior).toFixed());prior=equity;pause=false;}
 }
 return {ledger,daily,reasons,net:equity.sub(100).toFixed(),drawdown:drawdown.toNumber()};
}
export function experiment(input){
 const a=asset(input),{rows,mode}=input;
 if(mode==="labels")return labels(a,rows);
 requireData(mode==="replay"&&rows.length===input.signals.length,"BAD_INPUT");
 const signals=rows.map(({decision},j)=>{
  const {fold,x,h,costBp}=input.signals[j],model=input.models[fold];
  requireData(model&&model.cutoff+30*H<h&&decision===h,"UNSEALED_FIT");
  return {h,...classify(model,predict(model,x),costBp)};
 });
 const out={control:{},raw:{},filtered:{}};
 for(const scenario of ["BASE","STRESS","DELAY"]){
  out.control[scenario]=evaluate(a,rows,input.control,scenario,false);
  out.raw[scenario]=replay(a,rows,signals,scenario,false);
  out.filtered[scenario]=replay(a,rows,signals,scenario,true);
 }
 return {signals,out};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 process.stdout.write(JSON.stringify(experiment(JSON.parse(fs.readFileSync(0,"utf8")))));
