// Fixed, historical research only; never imported by runtime order paths.
import fs from "node:fs";
import {aggregateClosed,ema,atr} from "../packages/strategy/src/index.ts";
import {downloadSwingHistory,FORWARD_START} from "./swing-history.mjs";
const minute=60000,span=240*minute,day=86400000;
const pos=x=>typeof x==="number"&&Number.isFinite(x)&&x>0;
const POLICY=Object.freeze({timeframeMinutes:240,emaPeriod:50,breakoutBars:20,exitEmaPeriod:20,stopAtr:2.5,maxHoldBars:18,riskFraction:.01,maxExposureFraction:.25,minimumHistoryDays:180,minimumTrades:30,minimumBlockTrades:5,minimumProfitFactor:1.2,maximumDrawdownFraction:.10,regimeEmaPeriod:200,regimeSlopeBars:6,minimumForwardDays:90,minimumForwardTrades:10});
const entryPrice=(mid,c)=>mid*(1+c.spreadBps/20000)*(1+c.slippageBps/10000);
const exitPrice=(mid,c)=>mid*(1-c.spreadBps/20000)*(1-c.slippageBps/10000);
function indicators(history){
 const c=history.map(b=>b.close),last=c.at(-1),vol=atr(history,14);
 const slow=ema(c,50),previous=ema(c.slice(0,-1),50);
 return {last,vol,exit:ema(c,20),entry:pos(vol)&&slow>previous&&last>slow&&last>Math.max(...history.slice(-21,-1).map(b=>b.high))};
}
// Values are dimensionless multiples of initial equity, not actual wallet amounts.
// The next candle open is used only as an execution price, never to select a signal.
// Candidate is frozen before new data arrives. Legacy no-filter comparator is
// retained only for diagnostics, not for selection.
export function risingRegime(history){
 if(history.length<POLICY.regimeEmaPeriod+POLICY.regimeSlopeBars)return false;
 const values=history.map(b=>b.close);
 const slow=ema(values,POLICY.regimeEmaPeriod),previous=ema(values.slice(0,-POLICY.regimeSlopeBars),POLICY.regimeEmaPeriod);
 return values.at(-1)>slow&&slow>previous;
}
export function evaluateSwing(bars,start,end,c,regime=false,options={}){
 const fee=c.feeBps/10000,first=Math.max(start,regime?POLICY.regimeEmaPeriod+POLICY.regimeSlopeBars:51);
 let cash=1,position=null,peak=1,maxDrawdown=0,fees=0,nextAt=0,regimeSkipped=0;
 const closed=[];const delay=options.entryDelayBars??0;
 if(![0,1].includes(delay))throw Error("Invalid entry delay");
 let intrabarDrawdown=0;
 function mark(value){peak=Math.max(peak,value);maxDrawdown=Math.max(maxDrawdown,(peak-value)/peak);intrabarDrawdown=Math.max(intrabarDrawdown,maxDrawdown);}
 function markLow(mid){if(position){const value=cash+position.qty*exitPrice(mid,c)*(1-fee);intrabarDrawdown=Math.max(intrabarDrawdown,(peak-value)/peak);}}
 function stopMid(b){return options.worstStopFill?b.low:position.stop/(1-c.spreadBps/20000);}
 function sell(mid,at,reason){
  const p=position,price=exitPrice(mid,c),gross=p.qty*price,exitFee=gross*fee;
  cash+=gross-exitFee;fees+=exitFee;
  const net=gross-exitFee-p.cost;
  closed.push({entryAt:p.at,exitAt:at,reason,net,...(options.audit?{entryPrice:p.price,exitPrice:price,qty:p.qty,entryCost:p.cost,exitFee,entryFee:p.entryFee}: {})});
  nextAt=at+(net<0?day:span);position=null;mark(cash);
 }
 for(let j=first;j<end;j++){
  const b=bars[j],signal=indicators(bars.slice(Math.max(0,j-120),j));
  if(position){
   // Gap-through stops receive the worse open; stop price is set before this bar.
   const openBid=b.open*(1-c.spreadBps/20000);
   if(openBid<=position.stop){
    sell(b.open,b.ts,"STOP_GAP");
   }else if(signal.last<signal.exit||j-position.index>=POLICY.maxHoldBars){
    sell(b.open,b.ts,"TREND_OR_TIME");
   }else if(b.low*(1-c.spreadBps/20000)<=position.stop){
    markLow(b.low);sell(stopMid(b),b.ts+span,"STOP");
   }
  }else if(b.ts>=nextAt&&j<end-1){
   const k=j-delay;
   if(k<first)continue;
   const entrySignal=delay?indicators(bars.slice(Math.max(0,k-120),k)):signal;
   if(!entrySignal.entry)continue;
   if(regime&&!risingRegime(bars.slice(Math.max(0,k-400),k))){regimeSkipped++;continue;}
   const price=entryPrice(b.open,c),stop=entrySignal.last-POLICY.stopAtr*entrySignal.vol;
   const stopFill=stop*(1-c.slippageBps/10000);
   const unitCost=price*(1+fee),unitLoss=unitCost-stopFill*(1-fee);
   // Reject excessively gapped entry; no forced trade or assumed beneficial fill.
   if(pos(stop)&&pos(unitLoss)&&b.open<=entrySignal.last+.5*entrySignal.vol&&b.open*(1-c.spreadBps/20000)>stop){
    const qty=Math.min(cash*POLICY.riskFraction/unitLoss,cash*POLICY.maxExposureFraction/unitCost);
    if(pos(qty)){
     const cost=qty*unitCost;cash-=cost;fees+=qty*price*fee;
     position={qty,cost,stop,at:b.ts,index:j,price,entryFee:qty*price*fee};
     if(b.low*(1-c.spreadBps/20000)<=stop){markLow(b.low);sell(stopMid(b),b.ts+span,"STOP");}
    }
   }
  }
  if(position){
   markLow(b.low);
   // Mark conservatively at executable close after both exit costs.
   mark(cash+position.qty*exitPrice(b.close,c)*(1-fee));
   // Only tighten after a completed bar; the change affects subsequent bars.
   const full=indicators(bars.slice(Math.max(0,j-119),j+1));
   position.stop=Math.max(position.stop,full.last-POLICY.stopAtr*full.vol);
  }else mark(cash);
 }
 if(position)sell(bars[end-1].close,bars[end-1].ts+span,"PERIOD_END");
 const gains=closed.reduce((s,t)=>s+Math.max(t.net,0),0),losses=closed.reduce((s,t)=>s+Math.max(-t.net,0),0);
 const buyHold=first<end?exitPrice(bars[end-1].close,c)*(1-fee)/(entryPrice(bars[first].open,c)*(1+fee))-1:null;
 return {regimeSkipped,trades:closed.length,wins:closed.filter(t=>t.net>0).length,losses:closed.filter(t=>t.net<0).length,netReturn:cash-1,profitFactor:losses>0?gains/losses:null,maxDrawdown,fees,buyHoldReturn:buyHold,firstEntryAt:closed[0]?.entryAt??null,lastExitAt:closed.at(-1)?.exitAt??null,...(options.audit?{intrabarMaxDrawdown:intrabarDrawdown,tradeLog:closed}: {})};
}
const meets=(v,min)=>v.trades>=min&&v.netReturn>0&&v.profitFactor!==null&&v.profitFactor>=POLICY.minimumProfitFactor&&v.maxDrawdown<=POLICY.maximumDrawdownFraction;
export function swingResearch(input,now=Date.now()){
 const b=input.candles,i=input.instrument,feeRaw=i?.takerFeeRate,fee=Math.max(20,Number(feeRaw)*10000),tf=input.timeframeMinutes??1,interval=tf*minute;
 if(input.category!=="SPOT"||!(/^[A-Z0-9]{2,24}USDT$/).test(input.symbol)||i?.symbol!==input.symbol||i.quoteCoin!=="USDT"||i.status!=="online"||feeRaw==null||feeRaw===""||!Number.isFinite(fee)||Number(feeRaw)<0||fee>100||![1,240].includes(tf)||!Array.isArray(b)||b.length<(tf===1?240:1)||b.length>(tf===1?525600:6576)||b.some((x,j)=>!Number.isSafeInteger(x.ts)||x.ts%interval||j&&x.ts-b[j-1].ts!==interval||![x.open,x.high,x.low,x.close].every(pos)||x.high<Math.max(x.open,x.close)||x.low>Math.min(x.open,x.close)||!Number.isFinite(x.volume)||x.volume<0)||b.at(-1).ts+interval>now)throw Error("Invalid contiguous Spot history or instrument");
 const bars=tf===240?b:aggregateClosed(b,240),scenarios={base:{spreadBps:10,slippageBps:10,feeBps:fee},stress:{spreadBps:25,slippageBps:25,feeBps:fee*2}};
 const start=bars[0]?.ts??b[0].ts,end=bars.length?bars.at(-1).ts+span:start;
 const hEnd=bars.filter(b=>b.ts<FORWARD_START).length,historyEnd=hEnd?bars[hEnd-1].ts+span:start,days=(historyEnd-start)/day;
 const forwardDays=Math.max(0,end-FORWARD_START)/day;
 const result={symbol:input.symbol,policy:POLICY,costs:scenarios,historyDays:days,source:input.source??null,forwardStart:FORWARD_START,forwardDays,scenarios:{},decision:"WAIT_INSUFFICIENT_HISTORY",prospectiveRequired:true,notice:"Fixed long-only Spot strategy, 200-bar rising regime filter, normalized equity; current fee and synthetic execution costs, no actual fills or order permission. Only pre-cutoff data is historical; post-cutoff results are separate."};
 if(hEnd<60)return result;
 const boundaries=[0,40,60,80,100].map(x=>Math.floor(x*hEnd/100));
 for(const [name,c] of Object.entries(scenarios)){
  const total=evaluateSwing(bars,0,hEnd,c,true);
  const blocks=boundaries.slice(1).map((e,n)=>evaluateSwing(bars,boundaries[n],e,c,true));
  // A fixed broad-regime filter is the candidate; the old unfiltered strategy is
  // shown as a baseline only, never selected from the final reserved slice.
  const legacy=evaluateSwing(bars,0,hEnd,c);
  const forward=hEnd<bars.length&&bars[hEnd].ts===FORWARD_START?evaluateSwing(bars,hEnd,bars.length,c,true):null;
  result.scenarios[name]={total,development:blocks.slice(0,3),reserved:blocks[3],legacy,forward};
 }
 if(days<POLICY.minimumHistoryDays)return result;
 const historical=Object.values(result.scenarios).every(x=>meets(x.total,POLICY.minimumTrades)&&x.development.every(v=>meets(v,POLICY.minimumBlockTrades))&&meets(x.reserved,POLICY.minimumBlockTrades));
 if(!historical){result.decision="WAIT_NO_EVIDENCE";return result;}
 result.decision="HISTORICAL_PASS_FORWARD_TEST_REQUIRED";
 if(forwardDays<POLICY.minimumForwardDays)return result;
 const forward=Object.values(result.scenarios).map(x=>x.forward);
 if(forward.some(v=>!v||v.trades<POLICY.minimumForwardTrades)){result.decision="WAIT_INSUFFICIENT_FORWARD_TRADES";return result;}
 result.decision=forward.every(v=>meets(v,POLICY.minimumForwardTrades))?"FORWARD_PASS_MANUAL_REVIEW_REQUIRED":"WAIT_FORWARD_FAILED";
 return result;
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href){
 const input=JSON.parse(fs.readFileSync(process.argv[2],"utf8"));
 // Request longer history at the evaluation timeframe, without touching the
 // existing private minute archives. A denial or gap is an explicit failure.
 console.log(JSON.stringify(swingResearch(process.argv.includes("--extended")?await downloadSwingHistory(input):input)));
}
