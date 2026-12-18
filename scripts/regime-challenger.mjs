// Fixed research-only challenger. No runtime import, no account data or orders.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {dailySeries,evaluatePortfolio,START,END,COSTS} from "./portfolio-research.mjs";
import {AS_OF} from "./swing-robustness.mjs";

const DAY=86400000;
export const REVISION="REGIME_BREAKOUT_V1";
export const POLICY=Object.freeze({trendDays:100,slopeDays:20,exitDays:50,momentumDays:60,breakoutDays:20,atrDays:14,minimumBreadthMembers:8,minimumBreadth:.5,stopAtr:3,maxGapAtr:.5,riskFraction:.005,maxPositions:3,maxAsset:.2,maxExposure:.6,minTrades:30,minBlockTrades:5,minProfitFactor:1.2,maxDrawdown:.1});
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
const positive=n=>Number.isFinite(n)&&n>0;
const prices=(mid,side,c)=>mid*(1+side*c.spreadBps/20000)*(1+side*c.slippageBps/10000);
const noCosts={feeMultiplier:0,spreadBps:0,slippageBps:0,delayDays:0};
export const SCENARIOS=Object.freeze({...COSTS,DELAYED_STRESS:{...COSTS.DELAYED_STRESS,worstStopFill:true}});
const baselineNames=["DIVERSIFIED_TREND","MOMENTUM_TOP3","PULLBACK_TOP3","BTC_TREND"];

export function features(s,decisionAt){
 const rows=[];
 for(let i=POLICY.trendDays+POLICY.slopeDays;i>=1;i--){
  const b=s.bars.get(decisionAt-i*DAY);
  if(!b)return null;
  rows.push(b);
 }
 const last=rows.at(-1),close=last.close;
 const sma=mean(rows.slice(-POLICY.trendDays).map(b=>b.close));
 const oldSma=mean(rows.slice(0,POLICY.trendDays).map(b=>b.close));
 const exitAverage=mean(rows.slice(-POLICY.exitDays).map(b=>b.close));
 const momentum=close/rows.at(-POLICY.momentumDays-1).close-1;
 const breakout=close>Math.max(...rows.slice(-POLICY.breakoutDays-1,-1).map(b=>b.high));
 const recent=rows.slice(-POLICY.atrDays-1);
 const volatility=mean(recent.slice(1).map((b,i)=>Math.max(b.high-b.low,Math.abs(b.high-recent[i].close),Math.abs(b.low-recent[i].close))));
 if(!positive(volatility))return null;
 return {close,sma,oldSma,exitAverage,momentum,breakout,atr:volatility,trend:close>sma&&sma>oldSma&&momentum>0};
}
export function marketState(all){
 const available=Object.values(all).filter(Boolean);
 const rising=available.filter(f=>f.trend).length;
 const breadth=available.length?rising/available.length:0;
 const riskOn=available.length>=POLICY.minimumBreadthMembers&&Boolean(all.BTCUSDT?.trend)&&breadth>=POLICY.minimumBreadth;
 return {available:available.length,breadth,riskOn};
}

export function evaluateChallenger(series,{start,end,cost}){
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start%DAY||end%DAY||end<=start||![0,1].includes(cost.delayDays)||![cost.feeMultiplier,cost.spreadBps,cost.slippageBps].every(x=>Number.isFinite(x)&&x>=0)||cost.feeMultiplier>3||cost.spreadBps>50||cost.slippageBps>50||!series.BTCUSDT)throw Error("Invalid regime research run");
 let cash=1,peak=1,markedDD=0,lowEnvelopeDD=0,fees=0,riskOnDays=0,coverageDays=0,entriesRejectedGap=0,exposureSum=0;
 const held=new Map(),trades=[],diagnostics={};
 const row=(sym,ts)=>{const b=series[sym]?.bars.get(ts);if(!b)throw Error("Missing executable daily bar: "+sym);return b;};
 const feeRate=sym=>series[sym].feeBps*cost.feeMultiplier/10000;
 const liquidation=(sym,q,mid)=>q*prices(mid,-1,cost)*(1-feeRate(sym));
 const marketValue=(ts,k)=>[...held].reduce((sum,[sym,p])=>sum+p.qty*row(sym,ts)[k],0);
 const equity=(ts,k)=>cash+[...held].reduce((sum,[sym,p])=>sum+liquidation(sym,p.qty,row(sym,ts)[k]),0);
 function mark(v){
  if(!positive(v))throw Error("Nonpositive research equity");
  peak=Math.max(peak,v);markedDD=Math.max(markedDD,(peak-v)/peak);lowEnvelopeDD=Math.max(lowEnvelopeDD,markedDD);
 }
 const markLow=ts=>{lowEnvelopeDD=Math.max(lowEnvelopeDD,(peak-equity(ts,"low"))/peak);};
 function sell(sym,mid,ts,reason){
  const p=held.get(sym),price=prices(mid,-1,cost),fee=p.qty*price*feeRate(sym),proceeds=p.qty*price-fee;
  cash+=proceeds;fees+=fee;held.delete(sym);
  const net=proceeds-p.cost;
  trades.push({symbol:sym,entryAt:p.at,exitAt:ts,reason,net,entryNotional:p.qty*p.price,entryCost:p.cost,exitProceeds:proceeds,entryFee:p.fee,exitFee:fee,entryPrice:p.price,exitPrice:price,qty:p.qty,initialStop:p.initialStop});
  const d=diagnostics[reason]??={count:0,losses:0,net:0,fees:0};d.count++;d.losses+=Number(net<0);d.net+=net;d.fees+=fee+p.fee;
 }
 for(let ts=start;ts<end;ts+=DAY){
  const decisionAt=ts-cost.delayDays*DAY;
  const all=Object.fromEntries(Object.entries(series).map(([sym,s])=>[sym,features(s,decisionAt)]));
  const state=marketState(all);coverageDays+=Number(state.available>=POLICY.minimumBreadthMembers);riskOnDays+=Number(state.riskOn);
  const blocked=new Set();
  // Exit at the open if a prior stop gapped or a prior closed signal went risk-off.
  for(const [sym,p] of held){
   const f=all[sym],b=row(sym,ts);
   if(f)p.stop=Math.max(p.stop,f.close-POLICY.stopAtr*f.atr);
   const reason=b.open<=p.stop?"STOP_GAP":!state.riskOn?"MARKET_RISK_OFF":!f||f.close<f.exitAverage?"TREND_EXIT":null;
   if(reason){sell(sym,b.open,ts,reason);blocked.add(sym);}
  }
  // Frozen rules: own trend, previous close above the last 20 highs, no large gap.
  // Rank by past-only momentum, maintain holdings without tiny periodic rebalances.
  if(state.riskOn&&ts<end-DAY){
   const candidates=Object.entries(all).filter(([sym,f])=>f?.trend&&f.breakout&&!held.has(sym)&&!blocked.has(sym)).sort(([a,x],[b,y])=>y.momentum-x.momentum||a.localeCompare(b));
   for(const [sym,f] of candidates){
    if(held.size>=POLICY.maxPositions)break;
    const b=row(sym,ts),stop=f.close-POLICY.stopAtr*f.atr;
    if(b.open>f.close+POLICY.maxGapAtr*f.atr||b.open<=stop||!positive(stop)){entriesRejectedGap++;continue;}
    const px=prices(b.open,1,cost),fee=feeRate(sym),unitCost=px*(1+fee),unitRisk=unitCost-liquidation(sym,1,stop);
    const e=equity(ts,"open"),remaining=Math.max(0,e*POLICY.maxExposure-marketValue(ts,"open"));
    const qty=Math.min(cash/unitCost,remaining/b.open,e*POLICY.maxAsset/unitCost,e*POLICY.riskFraction/unitRisk);
    if(!positive(unitRisk)||!positive(qty)||qty*unitCost<1e-10)continue;
    const paidFee=qty*px*fee,amount=qty*unitCost;
    cash-=amount;fees+=paidFee;
    held.set(sym,{qty,price:px,cost:amount,fee:paidFee,at:ts,initialStop:stop,stop});
   }
  }
  // Low envelope deliberately includes unsynchronized lows (even after a modeled
  // stop). It is conservative, not a measured portfolio intraday drawdown.
  markLow(ts);
  for(const [sym,p] of held){
   const b=row(sym,ts);
   if(b.low<=p.stop)sell(sym,cost.worstStopFill?b.low:p.stop,ts+DAY,"STOP");
  }
  const close=equity(ts,"close");mark(close);exposureSum+=marketValue(ts,"close")/close;
  if(cash< -1e-10||[...held.values()].some(p=>!positive(p.qty)))throw Error("Research cash/position invariant");
 }
 // Final observations are explicitly liquidated with costs, not silently marked.
 for(const [sym] of held)sell(sym,row(sym,end-DAY).close,end,"PERIOD_END");
 mark(cash);
 const gain=trades.reduce((s,t)=>s+Math.max(0,t.net),0),loss=trades.reduce((s,t)=>s+Math.max(0,-t.net),0);
 const expected=trades.length?trades.reduce((s,t)=>s+t.net/t.entryNotional,0)/trades.length:null;
 if(Math.abs((cash-1)-trades.reduce((s,t)=>s+t.net,0))>1e-9)throw Error("Research ledger reconciliation failed");
 return {netReturn:cash-1,trades:trades.length,wins:trades.filter(t=>t.net>0).length,losses:trades.filter(t=>t.net<0).length,profitFactor:loss>0?gain/loss:null,meanNetReturnPerEntryNotional:expected,maxDrawdown:markedDD,lowEnvelopeDrawdown:lowEnvelopeDD,fees,coverageDays,riskOnDays,entriesRejectedGap,meanExposure:exposureSum/((end-start)/DAY),exitAttribution:diagnostics,ledger:trades};
}

export function compare(series){
 const windows=[{window:"FULL_600D",start:START,end:END},...Array.from({length:4},(_,i)=>({window:"BLOCK_"+(i+1),start:START+i*150*DAY,end:START+(i+1)*150*DAY}))];
 const results=[],baselines=[],ledgers={};
 for(const w of windows)for(const [scenario,cost] of Object.entries(SCENARIOS)){
  const {ledger,...metrics}=evaluateChallenger(series,{...w,cost});
  results.push({...w,scenario,...metrics});
  if(w.window==="FULL_600D")ledgers[scenario]=ledger;
 }
 for(const strategy of baselineNames){
  const options={strategy,start:START,end:END};
  const raw=evaluatePortfolio(series,{...options,cost:noCosts});
  const base=evaluatePortfolio(series,{...options,cost:COSTS.BASE});
  const stress=evaluatePortfolio(series,{...options,cost:COSTS.STRESS});
  baselines.push({strategy,noCostReturn:raw.netReturn,baseReturn:base.netReturn,stressReturn:stress.netReturn,baseFees:base.fees,baseOrders:base.buyOrders+base.sellOrders});
 }
 const {ledger:zeroLedger,...noCost}=evaluateChallenger(series,{start:START,end:END,cost:noCosts});
 const pass=x=>x.coverageDays===(x.end-x.start)/DAY&&x.trades>=(x.window==="FULL_600D"?POLICY.minTrades:POLICY.minBlockTrades)&&x.netReturn>0&&x.profitFactor!==null&&x.profitFactor>=POLICY.minProfitFactor&&x.lowEnvelopeDrawdown<=POLICY.maxDrawdown;
 return {revision:REVISION,policy:POLICY,historyStart:START,asOf:END,provenance:Object.fromEntries(Object.entries(series).map(([sym,s])=>[sym,s.digest])),scenarios:SCENARIOS,baselines,noCost,results,ledgers,diagnosticPass:results.every(pass),decision:"WAIT_FUTURE_VALIDATION_REQUIRED",limitations:"Research only. Previously inspected fixed universe with survivorship bias; no independent holdout, actual fills, fee history, exchange order book, minimum order or funding. Historical caps apply at entry and can drift. Delay/worst stop is a synthetic adverse scenario. No weights or order authorization. No-cost policies can take different position sizes and signals; not an exact friction decomposition."};
}
export function loadSeries(directory){
 const summary=JSON.parse(fs.readFileSync(path.join(directory,"github-verified-summary.json"),"utf8"));
 if(summary.asOf!==AS_OF||!Array.isArray(summary.coins)||summary.coins.length!==12||summary.coins.some(c=>c.status!=="COMPLETE")||new Set(summary.coins.map(c=>c.symbol)).size!==12)throw Error("Complete verified fixed universe required");
 return Object.fromEntries(summary.coins.map(c=>[c.symbol,dailySeries(JSON.parse(fs.readFileSync(path.join(directory,c.symbol+"-candles.json"),"utf8")),c.historySha256)]));
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===path.resolve(process.argv[1])){
 const [, ,directory,output]=process.argv;
 if(!directory||!output)throw Error("Usage: node --experimental-strip-types scripts/regime-challenger.mjs DATA_DIR REPORT_JSON");
 const report=compare(loadSeries(directory));fs.writeFileSync(output,JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({policy:report.revision,diagnosticPass:report.diagnosticPass,decision:report.decision,noCost:report.noCost.netReturn,baselines:report.baselines,full:report.results.filter(r=>r.window==="FULL_600D").map(({scenario,netReturn,trades,wins,losses,profitFactor,maxDrawdown,lowEnvelopeDrawdown,riskOnDays,coverageDays,fees,exitAttribution})=>({scenario,netReturn,trades,wins,losses,profitFactor,maxDrawdown,lowEnvelopeDrawdown,riskOnDays,coverageDays,fees,exitAttribution}))},null,2));
}
