// Retrospective diagnostics. Every strategy, including failures, is reported.
// Use the existing hourly simulator and the same persistent loss stops in each run.
import fs from "node:fs";
import {pathToFileURL} from "node:url";
import Decimal from "decimal.js";
import {dataset,replay,costs} from "./intraday-replay.mjs";
import {HOUR} from "../apps/worker/intraday.mjs";
const D=x=>new Decimal(x),day=24*HOUR;
const policies={REFERENCE:null,PRIOR_CLOSE:{breadth:false,holdHours:4},BREADTH:{breadth:true,holdHours:4},EARLY_EXIT:{breadth:false,holdHours:2},BOTH:{breadth:true,holdHours:2}};
const scenarios=["BASE","STRESS","LATE_EXIT_STRESS"];
const sum=values=>values.reduce((acc,x)=>acc.plus(x),D(0));
const ratio=(x,y)=>D(y).isZero()?null:D(x).div(y).toNumber();
export function metrics(run){
 const {ledger,budget}=run,net=ledger.map(t=>D(t.net)),wins=net.filter(x=>x.gt(0)),losses=net.filter(x=>x.lt(0));
 const gross=sum(ledger.map(t=>t.gross)),fees=sum(ledger.map(t=>t.fee)),funding=sum(ledger.map(t=>t.funding));
 if(!sum(net).eq(run.net)||!gross.minus(fees).plus(funding).eq(run.net)||!D(run.ending).minus(budget).eq(run.net))
  throw Error("Portfolio reconciliation failed");
 let peak=D(budget),cash=peak,dd=D(0),last=0,streak=0,maxStreak=0,hours=0;
 const exits={};
 for(const t of ledger){
  if(t.entryAt<last||t.at<=t.entryAt||!D(t.gross).minus(t.fee).plus(t.funding).eq(t.net))throw Error("Invalid close or overlapping exposure");
  last=t.at;hours+=(t.at-t.entryAt)/HOUR;cash=cash.plus(t.net);peak=Decimal.max(peak,cash);
  dd=Decimal.max(dd,peak.minus(cash).div(peak));
  streak=D(t.net).lt(0)?streak+1:0;maxStreak=Math.max(maxStreak,streak);
  exits[t.reason]=(exits[t.reason]||0)+1;
 }
 const avgWin=ratio(sum(wins),wins.length),avgLoss=ratio(sum(losses),losses.length);
 return {trades:net.length,gross:gross.toFixed(),fees:fees.toFixed(),funding:funding.toFixed(),net:run.net,
  returnPct:ratio(D(run.net).times(100),budget),expectancy:ratio(run.net,net.length),profitFactor:ratio(sum(wins),sum(losses).neg()),
  closedMaxDrawdownPct:dd.times(100).toNumber(),winRate:ratio(wins.length,net.length),avgWin,avgLoss,
  payoff:avgLoss&&avgWin?avgWin/-avgLoss:null,maxStreak,hours,exits,halt:run.halt,missed:run.skips.unfilled||0};
}
// Circular two-block resampling preserves adjacent 5-day dependence. Intervals
// concern the mean reset-window return and never represent continuous equity.
export function diagnose(blocks,familySize){
 if(blocks.length<4||blocks.some(x=>!Number.isFinite(x.returnPct))||!Number.isInteger(familySize)||familySize<1)throw Error("Invalid blocks");
 let seed=49731;
 const means=[];
 for(let i=0;i<10000;i++){
  let value=0;
  for(let j=0;j<blocks.length;j+=2){
   seed=(Math.imul(1664525,seed)+1013904223)>>>0;
   const k=Math.floor(seed/4294967296*blocks.length);
   value+=blocks[k].returnPct+(j+1<blocks.length?blocks[(k+1)%blocks.length].returnPct:0);
  }
  means.push(value/blocks.length);
 }
 means.sort((a,b)=>a-b);
 const tail=Math.floor(means.length*.025/familySize);
 const keys=["trades","gross","fees","funding","net"];
 const totals=Object.fromEntries(keys.map(k=>[k,sum(blocks.map(b=>b[k])).toNumber()]));
 return {windows:blocks.length,positive:blocks.filter(b=>b.returnPct>0).length,negative:blocks.filter(b=>b.returnPct<0).length,
  noTrades:blocks.filter(b=>!b.trades).length,meanPct:sum(blocks.map(b=>b.returnPct)).div(blocks.length).toNumber(),
  adjustedIntervalPct:[means[tail],means.at(-1-tail)],pooledResetDiagnostics:totals};
}
export function evaluate(data,budget){
 const {m}=data,start=m.evaluationStart,end=m.end;
 if((end-start)!==60*day||m.universe.length!==12)throw Error("Expected frozen 60 days and twelve markets");
 const cases=[];
 for(const [name,rule] of Object.entries(policies))for(const scenario of scenarios){
  if(!rule&&scenario==="LATE_EXIT_STRESS")continue;
  const policy=rule&&{...rule,worstStop:scenario==="LATE_EXIT_STRESS",holdHours:rule.holdHours+Number(scenario==="LATE_EXIT_STRESS")};
  const simulate=(lo,hi)=>replay({...data,m:{...m,evaluationStart:lo,end:hi}},budget,scenario==="BASE"?"BASE":"STRESS",3,policy);
  const full=simulate(start,end),blocks=[];
  for(let t=start;t<end;t+=5*day)blocks.push({start:t,...metrics(simulate(t,t+5*day))});
  cases.push({name,scenario,policy,continuous:metrics(full),ledger:full.ledger,reset:diagnose(blocks,14),blocks});
 }
 return {revision:"HOURLY_DIAGNOSTIC_V2",budget,source:m,costs,cases,champion:null,decision:"NO TRADE",
  limitations:"Previously inspected markets. All 14 cases disclosed. Closed equity drawdowns only. Tiny dependent samples, no annualization or ruin estimate. 12 reset windows per case are not a portfolio. Approximate family-adjusted block percentile intervals are descriptive. Mark triggers, synthetic books and current contract rules. No execution or independent holdout."};
}
export function evaluateExtension(previous,current,budget){
 const {m,markets}=current,start=previous.m.end;
 if(m.end<=start||m.evaluationStart>start||m.start>=start-HOUR*72||
    JSON.stringify(previous.m.universe)!==JSON.stringify(m.universe))throw Error("Invalid subsequent window");
 for(const [index,a] of markets.entries()){
  const old=previous.markets[index],offset=(m.start-previous.m.start)/HOUR;
  if(offset<0||JSON.stringify(old.instrument)!==JSON.stringify(a.instrument)||old.interval!==a.interval)
   throw Error("Contract changed");
  for(const key of ["market","mark"]){
   if(JSON.stringify(old[key].slice(offset))!==JSON.stringify(a[key].slice(0,(start-m.start)/HOUR)))
    throw Error("Historical candles changed");
  }
  for(const [t,v] of old.funding)if(t>m.start&&a.funding.get(t)!==v)throw Error("Prior funding changed");
 }
 const cases=[];
 for(const [name,rule] of Object.entries(policies))for(const scenario of ["BASE","STRESS"]){
  const run=replay({m:{...m,evaluationStart:start},markets},budget,scenario,3,rule&&{...rule,worstStop:false});
  cases.push({name,scenario,...metrics(run),ledger:run.ledger});
 }
 return {revision:"HOURLY_INCREMENT_V1",start,end:m.end,budget,source:m,previous:previous.m.hashes,cases,
  decision:"INSUFFICIENT_EVIDENCE",limitations:"Only newly appended hours. Reset flat at cutoff and flatten at end. Shortened holding periods. No independent validation or promotion."};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [directory,out,budget="100",extension]=process.argv.slice(2);
 const report=extension?evaluateExtension(dataset(directory),dataset(extension),budget):evaluate(dataset(directory),budget);
 fs.writeFileSync(out,JSON.stringify(report,null,2)+"\n");
 if(extension)console.table(report.cases.map(({name,scenario,net,trades})=>({name,scenario,net,trades})));
 else console.table(report.cases.map(({name,scenario,continuous:c,reset:r})=>({name,scenario,n:c.trades,net:c.net,pf:c.profitFactor,dd:c.closedMaxDrawdownPct,negative:r.negative,mean:r.meanPct})));
}
