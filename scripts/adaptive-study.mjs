// Offline expanding chronological fit and replay. Immutable input snapshots only.
import fs from "node:fs";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import {inputs} from "./channel-study.mjs";
import {exitTrade} from "./intraday-replay.mjs";
import {H4,history,revision,aggregate4h,setups,evaluate,policies} from "../packages/strategy/src/adaptive.mjs";
import Decimal from "decimal.js";
const D=Decimal.clone({precision:32,rounding:Decimal.ROUND_DOWN}),DAY=86400000,HOUR=3600000;
const avg=a=>a.reduce((s,x)=>s+x,0)/a.length,sum=a=>a.reduce((s,x)=>s+x,0),round=x=>Number(x.toFixed(8));
const stamp=t=>new Date(t).toISOString();
function config(market,stress=false){
 return {halfSpread:(market==="SPOT"?.0005:.00025)*(stress?2:1),slip:.001*(stress?2:1),feeMult:stress?2:1,tickRounding:true,worstStop:stress};
}
export function fill(row,scenario,equity=null,trace=null,options={}){
 const {a,c,market,j,end}=row,stress=scenario==="STRESS",cfg=config(market,stress),i=a.instrument,sign=c.side;
 const span=a.span??HOUR,delay=scenario==="DELAY"?H4/span:0,k=j+delay,at=c.signalAt+delay*span;
 if(at+c.holdHours*HOUR>end)return null;
 const tick=new D(i.priceMultiplier),step=new D(i.quantityMultiplier),ref=new D(c.reference);
 const snap=(p,up)=>new D(p).div(tick)[up?"ceil":"floor"]().mul(tick);
 const stop=snap(c.stop,sign<0),target=c.target==null?new D(sign>0?"1e50":0):snap(c.target,sign<0);
 const limit=snap(ref.mul(sign>0?"1.01":".99"),sign<0),cap=ref.mul("1.01"),op=new D(a.market[k][1]);
 const friction=new D(cfg.halfSpread).add(cfg.slip),entry=snap(op.mul(new D(1).add(friction.mul(sign))),sign>0);
 if(stop.lte(0)||entry.lte(0)||op.lt(ref.mul(".99"))||op.gt(cap)||entry.sub(stop).mul(sign).lte(0)||
    entry.sub(target).mul(sign).gte(0)||entry.sub(limit).mul(sign).gt(0))return null;
 const fee=new D(i.takerFeeRate).mul(cfg.feeMult);
 let qty=new D(1);
 if(equity!==null){
  const adverseEntry=sign>0?cap:ref.mul(".99");
  const risk=adverseEntry.sub(stop).abs().add(cap.mul(fee.add(friction)).mul(2)).add(tick.mul(2));
  qty=D.min(new D(equity).mul(".005").div(risk),new D(equity).mul(".2").div(cap.mul(fee.add(1))),
   c.volumeCapacity,i.maxOrderQty,i.maxMarketOrderQty??i.maxOrderQty,new D(i.maxValue??"1e50").div(cap)).div(step).floor().mul(step);
  if(qty.lte(0)||qty.lt(i.minOrderQty)||qty.mul(D.min(entry,stop)).lt(i.minOrderAmount))return null;
 }
 const f=exitTrade(equity===null?{...a,instrument:{...i,minOrderAmount:"0"}}:a,k,
  {side:sign>0?"buy":"sell",qty:qty.toFixed(),signalAt:at,price:limit,stopLoss:stop,takeProfit:target},
  {...cfg,profitLock:!!options.lock,exitAudit:!!options.audit,holdHours:c.holdHours,trace:(t,e,p,funding)=>trace?.(t,new D(p).sub(e).mul(sign).mul(qty).sub(new D(e).mul(qty).mul(fee)).add(funding))},end);
 if(!f)return null;
 const raw=new D(f.reference).sub(op).mul(sign).mul(qty),basis=op.mul(qty),net=new D(f.net);
 if(equity!==null&&new D(f.entry).mul(qty).mul(fee.add(1)).gt(new D(equity).mul(".2")))throw Error("Exposure invariant");
 return {...f,rawBps:+raw.div(basis).mul(10000),netBps:+net.div(basis).mul(10000),raw:+raw,net:+net,cost:+raw.sub(net)};
}
export function rowsFor(sample,market,start=sample.start){
 const result=[];
 for(const source of sample.markets){
  const a={...source,instrument:{...source.instrument,takerFeeRate:String(Math.max(market==="SPOT"?.002:.0006,+source.instrument.takerFeeRate))}},span=a.span??HOUR;
  const bars=aggregate4h(a.market,span),byTime=new Map(a.market.map((r,j)=>[Number(r[0]),j]));
  for(let n=history;n<bars.length;n++){
   const t=bars[n][0],j=byTime.get(t);
   if(t<start||t>=sample.end||j==null)continue;
   const setup=setups(bars.slice(n-history,n),market,t);
   const rate=market==="FUTURES"?a.funding.get(Math.floor((t-1)/a.interval)*a.interval):0;
   const q={feeBps:+a.instrument.takerFeeRate*10000,spreadBps:market==="SPOT"?10:5,fundingRate:rate==null?null:Number(rate),fundInterval:a.interval/HOUR};
   for(const c of setup.candidates){
    if(t+c.holdHours*HOUR>sample.end)continue;
    const row={a,j,c,market,q,end:sample.end},f=fill(row,"BASE");
    row.label=f?{gross:f.rawBps,at:f.at}:null;
    result.push(row);
   }
  }
 }
 return result.sort((x,y)=>x.c.signalAt-y.c.signalAt||y.c.priorTurnover-x.c.priorTurnover||x.a.symbol.localeCompare(y.a.symbol)||x.c.policy.localeCompare(y.c.policy));
}
function solve(matrix,rhs){
 const a=matrix.map((r,j)=>[...r,rhs[j]]),n=a.length;
 for(let j=0;j<n;j++){
  let p=j;for(let k=j+1;k<n;k++)if(Math.abs(a[k][j])>Math.abs(a[p][j]))p=k;
  [a[j],a[p]]=[a[p],a[j]];
  const v=a[j][j];if(Math.abs(v)<1e-10)throw Error("Singular ridge");
  a[j]=a[j].map(x=>x/v);
  for(let k=0;k<n;k++)if(k!==j){const f=a[k][j];a[k]=a[k].map((x,l)=>x-f*a[j][l]);}
 }
 return a.map(r=>r[n]);
}
const dates=rows=>new Set(rows.map(r=>Math.floor(r.c.signalAt/DAY))).size;
export function train(rows,before,calDays){
 const cutoff=before-calDays*DAY;
 const fit=rows.filter(r=>r.label&&r.c.signalAt<cutoff&&r.label.at<cutoff-H4);
 let cal=rows.filter(r=>r.label&&r.c.signalAt>=cutoff&&r.label.at<before-H4);
 if(cal.length>2048)cal=cal.slice(-2048);
 if(fit.length<60||dates(fit)<45||cal.length<30||dates(cal)<20)return null;
 const x=fit.map(r=>r.c.features),y=fit.map(r=>r.label.gross),mean=x[0].map((_,j)=>avg(x.map(v=>v[j]))),
  scale=mean.map((m,j)=>Math.sqrt(avg(x.map(v=>(v[j]-m)**2)))||1),intercept=avg(y),
  z=x.map(v=>v.map((k,j)=>(k-mean[j])/scale[j]));
 const matrix=mean.map((_,j)=>mean.map((_,k)=>avg(z.map(v=>v[j]*v[k]))+(j===k?.10:0)));
 const weights=solve(matrix,mean.map((_,j)=>avg(z.map((v,k)=>v[j]*(y[k]-intercept)))));
 const min=mean.map((_,j)=>Math.min(...x.map(v=>v[j]))),max=mean.map((_,j)=>Math.max(...x.map(v=>v[j])));
 // Calibration is disjoint and purged. Use only interpolation support.
 cal=cal.filter(r=>r.c.features.every((v,j)=>v>=min[j]&&v<=max[j]));
 if(cal.length<30||dates(cal)<20)return null;
 const residuals=cal.map(r=>r.label.gross-intercept-sum(r.c.features.map((v,j)=>(v-mean[j])/scale[j]*weights[j])));
 const blocks=new Map();
 cal.forEach((r,j)=>{const k=Math.floor(r.c.signalAt/(10*DAY));if(!blocks.has(k))blocks.set(k,[]);blocks.get(k).push(residuals[j]);});
 // Require coverage across several holding-horizon blocks; margin is an
 // exploratory conservative error buffer, not a certified confidence bound.
 if(blocks.size<4)return null;
 const mu=avg(residuals),groupMeans=[...blocks.values()].map(avg);
 const errorMargin=2*Math.sqrt(sum(groupMeans.map(v=>(v-mu)**2))/(groupMeans.length*(groupMeans.length-1)));
 return {mean,scale,weights,min,max,intercept,residuals,errorMargin,fitRows:fit.length,fitDates:dates(fit),calRows:cal.length,
  calDates:dates(cal),calBlocks:blocks.size,fitEnd:Math.max(...fit.map(r=>r.label.at)),calEnd:Math.max(...cal.map(r=>r.label.at))};
}
const trainAll=(rows,at,days)=>Object.fromEntries(Object.keys(policies).map(p=>[p,train(rows.filter(r=>r.c.policy===p),at,days)]));
export function portfolio(rows,folds,mode,scenario,start,end,options={}){
 let cash=100,peak=100,dd=0,next=start,halt=false,skips=0,edge=0;
 const ledger=[],marks=[],reasons={},paired=[];
 function mark(t,value){peak=Math.max(peak,value);dd=Math.max(dd,1-value/peak);marks.push([t,value]);if(dd>=.08)halt=true;}
 for(let i=0;i<rows.length;){
  const t=rows[i].c.signalAt,group=[];
  while(i<rows.length&&rows[i].c.signalAt===t)group.push(rows[i++]);
  if(t<next||t<start||t>=end||halt)continue;
  const fold=folds.find(f=>f.start<=t&&t<f.end);if(!fold)continue;
  const choices=[];
  for(const r of group){
   const review=evaluate(r.c,r.market,r.q,fold.models[r.c.policy]);
   reasons[review.reason]=(reasons[review.reason]??0)+1;
   if(mode==="ADAPTIVE"?review.reason==="RESEARCH_EDGE":(mode==="RULES"||mode===r.c.policy)){
    choices.push({r,review});
   }
  }
  if(!choices.length)continue;
  if(mode==="ADAPTIVE")choices.sort((a,b)=>b.review.score-a.review.score||b.r.c.priorTurnover-a.r.c.priorTurnover);
  const {r}=choices[0];edge++;
  next=t+H4*(scenario==="DELAY"?2:1);
  const f=fill(r,scenario,cash,(at,delta)=>mark(at,cash+Number(delta)),options);
  if(!f){skips++;continue;}
  if(options.pair){
   const cf=fill(r,scenario,cash,null,{lock:true,audit:true});
   if(!cf||cf.entry!==f.entry||cf.qty!==f.qty)throw Error("Paired entry mismatch");
   paired.push({baseline:f,challenger:cf,policy:r.c.policy});
  }
  cash+=f.net;mark(f.at,cash);next=f.at+H4;ledger.push(f);
 }
 const days=Math.ceil((end-start)/DAY),daily=[];let pos=0,prior=100;
 for(let j=1;j<=days;j++){let val=prior;while(pos<marks.length&&marks[pos][0]<=start+j*DAY)val=marks[pos++][1];daily.push(val/prior-1);prior=val;}
 if(options.captureDaily)options.captureDaily(daily);
 const m=avg(daily),sd=Math.sqrt(sum(daily.map(x=>(x-m)**2))/Math.max(1,days-1));
 const grossWin=sum(ledger.map(x=>Math.max(x.raw,0))),grossLoss=sum(ledger.map(x=>Math.min(x.raw,0)));
 const profit=sum(ledger.map(x=>Math.max(x.net,0))),loss=-sum(ledger.map(x=>Math.min(x.net,0)));
 const foldReturns=folds.map(f=>{const a=daily.slice(Math.max(0,Math.floor((f.start-start)/DAY)),Math.ceil((f.end-start)/DAY));return round(100*(a.reduce((v,x)=>v*(1+x),1)-1));});
 let seed=7819;const draws=[];
 for(let n=0;ledger.length&&n<2000;n++){
  let v=1;
  for(let j=0;j<days;j+=10){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const z=Math.floor(seed/4294967296*days);
   for(let k=0;k<10&&j+k<days;k++)v*=1+daily[(z+k)%days];}
  draws.push((v-1)*100);
 }
 draws.sort((a,b)=>a-b);
 if(Math.abs(grossWin+grossLoss-sum(ledger.map(x=>x.cost))-(cash-100))>1e-7)throw Error("P&L invariant");
 return {trades:ledger.length,signals:edge,skips,winRate:ledger.length?round(100*ledger.filter(x=>x.net>0).length/ledger.length):null,
  grossWin:round(grossWin),grossLoss:round(grossLoss),cost:round(sum(ledger.map(x=>x.cost))),net:round(cash-100),pf:loss?round(profit/loss):null,
  drawdown:round(dd*100),sharpe:sd&&days>=30?round(Math.sqrt(365)*m/sd):null,bootstrap95:draws.length?[round(draws[50]),round(draws[1949])]:null,
  withoutBest:ledger.length?round(cash-100-Math.max(...ledger.map(x=>x.net))):null,foldReturns,halt,reasons,...(options.audit?{ledger,paired}:{} )};
}
function study(rows,start,end,calDays,foldDays){
 const folds=[];
 for(let at=start;at<end;at+=foldDays*DAY)folds.push({start:at,end:Math.min(end,at+foldDays*DAY),models:trainAll(rows,at,calDays)});
 const result={start:stamp(start),end:stamp(end),observations:rows.length,labeled:rows.filter(r=>r.label).length,folds:folds.map(f=>({start:stamp(f.start),end:stamp(f.end),
  models:Object.fromEntries(Object.entries(f.models).map(([p,m])=>[p,m?{fitRows:m.fitRows,fitDates:m.fitDates,calRows:m.calRows,calDates:m.calDates,calBlocks:m.calBlocks,fitEnd:stamp(m.fitEnd),calEnd:stamp(m.calEnd)}:null]))})),runs:{}};
 for(const mode of ["RULES",...Object.keys(policies),"ADAPTIVE"])result.runs[mode]=Object.fromEntries(["BASE","STRESS","DELAY"].map(s=>[s,portfolio(rows,folds,mode,s,start,end)]));
 return {result,models:trainAll(rows,end,calDays)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [root,report,artifact]=process.argv.slice(2),data=inputs(root),spot=data.find(x=>x.name==="SPOT"),early=data.find(x=>x.name==="SPOT_EARLY"),futures=data.find(x=>x.name==="FUTURES"),earlier=data.find(x=>x.name==="FUTURES_EARLY");
 const sr=rowsFor(spot,"SPOT",early.start),fr=[...rowsFor(earlier,"FUTURES"),...rowsFor(futures,"FUTURES")];
 const s=study(sr,spot.start,spot.end,90,180),f=study(fr,Date.UTC(2026,10,20),futures.end,30,14);
 // No retuning after the final-window result. Same fixed range rule in
 // the two earlier non-overlapping intervals (already inspected history).
 const diagnostic=[];
 for(const [sample,from,to] of [[earlier,earlier.start,earlier.end],[futures,futures.start,Date.UTC(2026,10,20)]]){
  const before=fr.filter(r=>r.c.signalAt>=from&&r.c.signalAt+r.c.holdHours*HOUR<=to).map(r=>({...r,end:Math.min(r.end,to)}));
  const fold=[{start:from,end:to,models:{}}];
  diagnostic.push({start:stamp(from),end:stamp(to),policy:"RANGE_RECLAIM",runs:Object.fromEntries(["BASE","STRESS","DELAY"].map(s=>[s,portfolio(before,fold,"RANGE_RECLAIM",s,from,to)]))});
 }
 const model={revision,status:"RESEARCH_ONLY",markets:{SPOT:{dataEnd:spot.end,models:s.models},FUTURES:{dataEnd:futures.end,models:f.models}}};
 const serialized=JSON.stringify(model),digest=createHash("sha256").update(serialized).digest("hex");
 fs.writeFileSync(artifact,"// Generated by scripts/adaptive-study.mjs. No entry permission.\nexport default "+JSON.stringify({...model,digest},null,2)+";\n");
 fs.writeFileSync(report,JSON.stringify({revision,digest,decision:"NO APPROVED STRATEGY",SPOT:s.result,FUTURES:f.result,rangeEarlierDiagnostic:diagnostic},null,2)+"\n");
 for(const [m,r] of [["SPOT",s.result],["FUTURES",f.result]])for(const [p,v] of Object.entries(r.runs))console.log(m,p,v.BASE.trades,v.BASE.net,v.STRESS.net,v.DELAY.net,v.BASE.pf,v.BASE.drawdown);
}
