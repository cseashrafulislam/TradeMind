// Bounded, retrospective comparisons only. No exchange client or promotion.
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import {gunzipSync} from "node:zlib";
import Decimal from "decimal.js";
import {dailySeries} from "./portfolio-research.mjs";
import {dataset,exitTrade,costs,replay} from "./intraday-replay.mjs";
import {validCapital} from "../packages/strategy/src/capital.mjs";
const H=3600000,DAY=24*H,D=x=>new Decimal(x),iso=t=>new Date(t).toISOString();
const round=n=>Number(Number(n).toFixed(6)),sum=a=>a.reduce((s,x)=>s+x,0);
const prefixDigest="dc106ac70b816f87d40bdbf60c6e05dfedcfa63f92ced8e8fcccb9306b530c4f";
const policies=["TREND","BREAK","RECLAIM","RECLAIM_TREND","RECLAIM_12","RECLAIM_TIME","SLOW","SLOW_VOLUME"];
const priorDigest="3d4180b180f3488ca48dbe1cd65e9399861719008e4e3c8ca460102104b36d7e";
// Only use the extra bars for signals once the settlement history is complete.
function earlierFutures(root){
 const {m,markets}=dataset(path.join(root,"hourly"));
 const raw=gunzipSync(fs.readFileSync(new URL("../docs/research/inputs/futures-prefix.json.gz",import.meta.url)));
 if(createHash("sha256").update(raw).digest("hex")!==priorDigest)throw Error("Changed Futures prefix");
 const rows=JSON.parse(raw),start=m.start-9*DAY;
 for(const a of markets){
  const x=rows.find(r=>r.symbol===a.symbol);
  if(!x||x.successor!==m.hashes[a.symbol])throw Error("Mismatched hourly lineage");
  for(const k of ["market","mark"]){
   if(x[k].length!==29*24||x[k].some((r,j)=>r[0]!==m.start-29*DAY+j*H))throw Error("Hourly prefix gap");
   a[k]=x[k].concat(a[k].slice(0,20*24));
  }
  a.funding=new Map([...x.funding,...a.funding]);
  for(let t=(Math.floor(start/a.interval)+1)*a.interval;t<=m.evaluationStart;t+=a.interval)
   if(!a.funding.has(t)||!D(a.funding.get(t)).isFinite()||D(a.funding.get(t)).abs().gt(".1"))throw Error("Funding gap");
 }
 return {name:"FUTURES_EARLY",markets,start,end:m.evaluationStart,span:H};
}
function inputs(root){
 const read=name=>JSON.parse(fs.readFileSync(path.join(root,"spot",name+".json")));
 const info=read("github-verified-summary");
 const raw=gunzipSync(fs.readFileSync(new URL("../docs/research/inputs/spot-prefix.json.gz",import.meta.url)));
 if(createHash("sha256").update(raw).digest("hex")!==prefixDigest)throw Error("Changed spot prefix");
 const older=JSON.parse(raw);
 const spot=info.coins.map(({symbol,historySha256})=>{
  const data=read(symbol+"-candles"),i=data.instrument;
  dailySeries(data,historySha256);
  const market=(older[symbol]??[]).map(r=>r.map(Number)).concat(data.candles.map(x=>[x.ts,x.open,x.high,x.low,x.close,x.volume]));
  if(market.some(([t,o,h,l,c,v],j)=>t!==info.asOf-(market.length-j)*4*H||![o,h,l,c,v].every(Number.isFinite)||
   l<=0||v<0||h<Math.max(o,c)||l>Math.min(o,c)))throw Error("Discontinuous spot data");
  return {symbol,span:4*H,market,mark:market,funding:new Map(),instrument:{
   minOrderAmount:i.minTradeUSDT,minOrderQty:i.minTradeAmount,quantityMultiplier:D(10).pow(-i.quantityPrecision),
   priceMultiplier:D(10).pow(-i.pricePrecision),takerFeeRate:Decimal.max(".002",i.takerFeeRate),
   maxOrderQty:i.maxTradeAmount,maxValue:Decimal.min(i.maxLimitOrderValue,i.maxMarketOrderValue)}};
 });
 const {m,markets}=dataset(path.join(root,"extension"));
 const split=Date.UTC(2024,11,19),established=spot.filter(x=>older[x.symbol]);
 return [
  {name:"SPOT_EARLY",markets:established,start:Date.UTC(2023,11,19)+49*4*H,end:split,span:4*H},
  {name:"SPOT",markets:spot,start:split,end:info.asOf,span:4*H},
  {name:"FUTURES",markets,start:m.evaluationStart,end:m.end,span:H},
  {name:"SPOT_MATCHED",markets:established,start:split,end:info.asOf,span:4*H},
  earlierFutures(root)
 ];
}
// j is the first unobserved bar. Compare the last completed candle to a
// preceding 20-bar channel, excluding the signal candle from range and ATR.
export function event(rows,j){
 if(j<49)return null;
 const prior=rows.slice(j-49,j-1),last=rows[j-1],c=Number(last[4]);
 const near=prior.slice(-20),hi=Math.max(...near.map(r=>+r[2])),lo=Math.min(...near.map(r=>+r[3]));
 const atr=sum(near.map((r,k)=>Math.max(+r[2],+prior[27+k][4])-Math.min(+r[3],+prior[27+k][4])))/20;
 const base=sum(prior.map(r=>+r[4]))/48,fast=sum(prior.slice(-12).map(r=>+r[4]))/12;
 const crossed=fast<=base&&fast+(c-prior[36][4])/12>base+(c-prior[0][4])/48?1:
  fast>=base&&fast+(c-prior[36][4])/12<base+(c-prior[0][4])/48?-1:0;
 if(!(atr>0)||Math.min(...near.map(r=>+r[5]),+last[5])<=0)return null;
 const up=last[2]>hi,down=last[3]<lo;
 const reclaim=c>lo&&c<hi&&up!==down?(down?1:-1):0;
 const trend=Math.abs(c-base)<atr?0:Math.sign(c-base);
 return {c,atr,trend,regime:(trend>0?"UP":trend<0?"DOWN":"RANGE")+(atr/c>.02?"_HIGH":"_NORMAL"),
  capacity:Math.min(...near.map(r=>+r[5]),+last[5]),volume:sum(near.map(r=>r[5]*r[4])),
  TREND:crossed,BREAK:c>hi?1:c<lo?-1:0,RECLAIM:reclaim,RECLAIM_TREND:reclaim===trend?reclaim:0};
}
function prepare(d){
 const events=[];
 for(const a of d.markets){
  for(let j=49;j<a.market.length;j++){
   const t=a.market[j][0];
   if(t<d.start||t>=d.end)continue;
   const e=event(a.market,j);
   if(!e||!(e.TREND||e.BREAK||e.RECLAIM))continue;
   // Follow-up hypothesis: infrequent 20-day extremes, with one volume ablation.
   const bars=20*DAY/d.span;
   if(e.BREAK&&j>bars){
    const prior=a.market.slice(j-bars-1,j-1);
    const high=Math.max(...prior.map(r=>+r[2])),low=Math.min(...prior.map(r=>+r[3]));
    e.SLOW=e.c>high?1:e.c<low?-1:0;
    e.SLOW_VOLUME=a.market[j-1][5]>sum(prior.map(r=>+r[5]))/bars?e.SLOW:0;
   }
   events.push({...e,a,t,j});
  }
 }
 return events.sort((x,y)=>x.t-y.t||y.volume-x.volume||x.a.symbol.localeCompare(y.a.symbol));
}
export function simulate(d,events,policy,scenario,budget){
 const futures=d.name.startsWith("FUTURES"),stress=scenario==="STRESS",delay=scenario==="DELAY"?1:0;
 const slow=policy.startsWith("SLOW"),bars=slow?10*DAY/d.span:policy==="RECLAIM_12"?12:6,rule=policy==="RECLAIM_TIME"||policy==="RECLAIM_12"?"RECLAIM":policy;
 const config=futures?costs[stress?"STRESS":"BASE"]:stress?{halfSpread:".00125",slip:".0025",feeMult:2}:{halfSpread:".0005",slip:".001",feeMult:1};
 const history=[],marks=[];
 let cash=D(budget),peak=cash,dd=0,next=d.start,skips=0,halt=false;
 function mark(time,value){
  peak=Decimal.max(peak,value);
  dd=Math.max(dd,+peak.minus(value).div(peak));
  marks.push([time,+value]);
  if(dd>=.08)halt=true;
 }
 for(const e of events){
  if(halt)break;
  const {a,t}=e,sign=e[rule],j=e.j+delay,at=t+delay*d.span;
  if(!sign||(!futures&&sign<0)||t<next||at+bars*d.span>d.end)continue;
  next=at+d.span;
  const i=a.instrument,tick=D(i.priceMultiplier),step=D(i.quantityMultiplier),fee=D(i.takerFeeRate).times(config.feeMult);
  const snap=x=>D(x).div(tick)[sign>0?"floor":"ceil"]().times(tick);
  const limit=snap(D(e.c).times(sign>0?"1.01":".99")),stop=snap(D(e.c).minus(D(e.atr).times((slow?4:1.5)*sign)));
  const target=slow||policy==="RECLAIM_TIME"?null:snap(D(e.c).plus(D(e.atr).times(3*sign)));
  const open=D(a.market[j][1]),cap=D(e.c).times("1.01");
  // Never resize using an execution candle. Reject favorable gaps through a
  // stop, stale limits and fills already through the target.
  if(stop.lte(0)||open.gt(cap)||open.lt(D(e.c).times(".99"))||target?.lte(0)||
     (target&&limit.minus(target).times(sign).gte(0))){skips++;continue;}
  const friction=D(config.halfSpread).plus(config.slip);
  const risk=limit.minus(stop).abs().plus(cap.times(fee.plus(friction)).times(2)).plus(tick.times(2));
  const q=Decimal.min(cash.times(".005").div(risk),cash.times(".2").div(cap.times(fee.plus(1))),
   D(e.capacity).times(".001"),i.maxOrderQty,i.maxMarketOrderQty??i.maxOrderQty,D(i.maxValue??"1e50").div(cap)).div(step).floor().times(step);
  if(q.lte(0)||q.lt(i.minOrderQty)||q.times(Decimal.min(stop,limit)).lt(i.minOrderAmount)){skips++;continue;}
  const plan={side:sign===1?"buy":"sell",signalAt:at,qty:q.toFixed(),price:limit,stopLoss:stop,takeProfit:target??(sign>0?"1e50":"0")};
  const fill=exitTrade(a,j,plan,{...config,tickRounding:true,holdHours:bars*d.span/H,worstStop:stress,
   trace:(time,entry,price,funding)=>mark(time,cash.plus(price.minus(entry).times(sign).times(q)).minus(entry.times(q).times(fee)).plus(funding))},d.end);
  if(!fill){skips++;continue;}
  if(!D(fill.net).isFinite()||D(fill.exit).lte(0))throw Error("Invalid fill");
  if(q.times(fill.entry).times(fee.plus(1)).gt(cash.times(".2")))throw Error("Exposure breach");
  const raw=D(fill.reference).minus(open).times(sign).times(q),execution=raw.minus(fill.gross);
  const turnover=open.plus(fill.reference).times(q);
  const spread=turnover.times(config.halfSpread),slippage=turnover.times(config.slip);
  if(execution.lt(0)||!raw.minus(execution).minus(fill.fee).plus(fill.funding).eq(fill.net))throw Error("P&L mismatch");
  cash=cash.plus(fill.net);mark(fill.at,cash);next=fill.at+d.span;
  history.push({...fill,raw:+raw,spread:+spread,slippage:+slippage,rounding:+execution.minus(spread).minus(slippage),
   net:+fill.net,regime:e.regime,signal:t});
 }
 return {history,marks,dd,skips,halt,net:+cash.minus(budget)};
}
// Paired daily equity records, including idle days. Confidence limits are
// descriptive. Calendar blocks preserve clusters of same-day outcomes.
export function statistics(d,r,budget){
 const h=r.history,n=h.length,days=Math.ceil((d.end-d.start)/DAY);
 const closes=Array(days).fill(0).map(()=>[0,0]);
 for(const x of h){const bin=closes[Math.ceil((x.at-d.start)/DAY)-1];bin[0]+=x.net;bin[1]++;}
 let state=6182026,index=0,prev=+budget;
 const daily=[];
 for(let i=1;i<=days;i++){
  let value=prev;
  while(index<r.marks.length&&r.marks[index][0]<=d.start+i*DAY)value=r.marks[index++][1];
  daily.push(value/prev-1);prev=value;
 }
 const mean=sum(daily)/days,sd=Math.sqrt(sum(daily.map(v=>(v-mean)**2))/(days-1));
 const samples=[];
 for(let i=0;n&&i<10000;i++){
  let count=0,net=0;
  for(let j=0;j<days;j+=7){
   state=(Math.imul(state,1664525)+1013904223)>>>0;
   const start=Math.floor(state/4294967296*days);
   for(let k=0;k<7&&k+j<days;k++){
    const row=closes[(start+k)%days];net+=row[0];count+=row[1];
   }
  }
  if(count)samples.push(net/count);
 }
 samples.sort((a,b)=>a-b);
 const amount=f=>round(sum(h.map(f))),wins=h.filter(x=>x.net>0).length;
 const losses=amount(x=>Math.min(0,x.net)),subsets={};
 for(const key of ["side","regime","symbol","reason"]){
  subsets[key]={};
  for(const value of new Set(h.map(x=>x[key]))){
   const trades=h.filter(x=>x[key]===value);
   subsets[key][value]=[trades.length,round(sum(trades.map(x=>x.raw))),round(sum(trades.map(x=>x.net)))];
  }
 }
 const folds=Array.from({length:4},(_,k)=>round(100*(daily.slice(Math.floor(days*k/4),Math.floor(days*(k+1)/4)).reduce((v,x)=>v*(1+x),1)-1)));
 return {trades:n,winPct:n?round(100*wins/n):null,gains:amount(x=>Math.max(x.raw,0)),losses:amount(x=>Math.min(x.raw,0)),
  spread:amount(x=>x.spread),slippage:amount(x=>x.slippage),rounding:amount(x=>x.rounding),fees:amount(x=>+x.fee),funding:amount(x=>+x.funding),
  costs:amount(x=>x.raw-x.net),net:round(r.net),returnPct:round(r.net/budget*100),pf:losses?round(-amount(x=>Math.max(0,x.net))/losses):null,
  ddPct:round(100*r.dd),sharpe:sd&&days>=30?round(Math.sqrt(365)*mean/sd):null,
  expectancy:n?round(r.net/n):null,ci95:samples.length>=9500?[.025,.975].map(q=>round(samples[Math.floor(q*samples.length)])):null,
  adjustedLower:samples.length>=9500?round(samples[Math.floor(samples.length*.025/(policies.length*5*3))]):null,
  firstEntry:n?iso(h[0].entryAt):null,lastExit:n?iso(h.at(-1).at):null,
  withoutBest:n?round(r.net-Math.max(...h.map(x=>x.net))):null,folds,halt:r.halt,skips:r.skips,subsets};
}
export function reject(b,stress,delay){
 const reasons=[];
 if(!(b.net>0))reasons.push("NET");
 if(!(b.pf>=1.5))reasons.push("PF");
 if(!(b.sharpe>=1.5))reasons.push("SHARPE");
 if(b.ddPct>8||b.halt)reasons.push("DRAWDOWN");
 if(!(b.adjustedLower>0))reasons.push("UNCERTAIN");
 if(!(stress.net>0)||stress.halt)reasons.push("STRESS");
 if(!(delay.net>0)||delay.halt)reasons.push("DELAY");
 if(b.folds.some(x=>x<=0)||!(b.withoutBest>0))reasons.push("UNSTABLE");
 if(b.trades<50)reasons.push("SPARSE");
 return [...reasons,"RETROSPECTIVE_ONLY","NO_FORWARD_ACCEPTANCE"];
}
// A trailing carry screen, no borrowing, no short Spot. Observations overlap.
export function carryScreen(spot,futures){
 const rows=[];
 for(const a of futures.markets){
  const s=spot.markets.find(x=>x.symbol===a.symbol);
  if(!s)continue;
  const floor=2*(+s.instrument.takerFeeRate+.0015+Number(a.instrument.takerFeeRate)+.00125);
  const closes=new Map(a.market.map(r=>[r[0]+H,+r[4]]));
  let eligible=0,best=-Infinity,observations=0;
  for(const bar of s.market){
   const t=bar[0]+spot.span;
   if(t<futures.start||t>futures.end||!closes.has(t))continue;
   let carry=closes.get(t)/bar[4]-1;
   for(const [ts,rate] of a.funding)if(ts>=t-7*DAY&&ts<t)carry+=Number(rate);
   best=Math.max(best,carry);observations++;
   if(carry>floor)eligible++;
  }
  if(!observations)throw Error("No aligned quotes");
  rows.push({symbol:a.symbol,observations,maxProxyBps:round(best*10000),costBps:round(floor*10000),eligible});
 }
 return rows;
}
function study(d,budget){
 const events=prepare(d);
 const runs=policies.map(policy=>{
  const base=statistics(d,simulate(d,events,policy,"BASE",budget),budget);
  const [stress,delay]=["STRESS","DELAY"].map(s=>{
   const r=simulate(d,events,policy,s,budget);
   return {net:round(r.net),returnPct:round(r.net/budget*100),trades:r.history.length,ddPct:round(100*r.dd),halt:r.halt};
  });

  return {policy,base,stress,delay,reject:reject(base,stress,delay)};
 });
 const hold=d.markets.find(a=>a.symbol==="BTCUSDT");
 let holdPct=null;
 if(hold){
  const open=hold.market.find(r=>r[0]===d.start)[1],close=hold.market.find(r=>r[0]===d.end-d.span)[4];
  const fee=+hold.instrument.takerFeeRate;
  holdPct=round(20*(close*.9985*(1-fee)/(open*1.0015*(1+fee))-1));
 }
 return {market:d.name,start:iso(d.start),endExclusive:iso(d.end),symbols:d.markets.map(a=>a.symbol),
  benchmark:{cashPct:0,approximate20pctBtcSpotHoldPct:holdPct},runs};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [root,out,budget="100"]=process.argv.slice(2);
 if(!validCapital(budget))throw Error("Invalid virtual equity");
 const data=inputs(root),results=data.map(d=>study(d,budget));
 // Capital sensitivity uses identical policies. Keep a compact table for
 // the two reference wallets, and support standalone custom equity runs.
 const capacity=[];
 if(budget==="100")for(const other of ["7.5","100000"]){
  for(const d of data){
   const events=prepare(d);
   for(const policy of policies){
    const row={budget:other,market:d.name,policy};
    for(const scenario of ["BASE","STRESS","DELAY"]){
     const r=simulate(d,events,policy,scenario,other);
     row[scenario]=[r.history.length,round(100*r.net/other),round(100*r.dd)];
    }
    capacity.push(row);
   }
  }
 }
 const basis=carryScreen(data[1],data[2]);
 const hourly=dataset(path.join(root,"extension"));
 const original=["BASE","STRESS"].map(s=>{
  const r=replay(hourly,budget,s);
  return {scenario:s,trades:r.trades,net:r.net,fees:r.fees,funding:r.funding,halt:r.halt?iso(r.halt):null};
 });
 fs.writeFileSync(out,JSON.stringify({budget,prefixDigest,priorDigest,decision:"NO APPROVED STRATEGY",basis,original,capacity,results},null,2)+"\n");
 for(const d of results)for(const {policy,base:b,stress,delay} of d.runs)
  console.log(d.market,policy,b.trades,b.net,b.pf,b.ddPct,stress.returnPct,delay.returnPct,b.ci95);
}
