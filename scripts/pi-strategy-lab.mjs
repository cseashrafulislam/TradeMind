// Research only. Never imported by order paths or approved by model coverage.
import fs from "node:fs";
import Decimal from "decimal.js";
import {ema,rsi,atr,aggregateClosed,isEntryWindow} from "../packages/strategy/src/index.ts";
import {profitProjection} from "../apps/worker/demo-profit.mjs";
import {protectiveStop,costQualifiedTarget,favorableReach,closeDeadline} from "../apps/worker/demo-scan.mjs";
import {normalizeReturn,alignedStart} from "./demo-research-v2.mjs";
const D=x=>new Decimal(x),minute=60000;
export const labRevision="PI_LAB_V1",families=["TREND","BREAKOUT","PULLBACK","RANGE_REVERSION"];
export const styles=["SCALPING","DAY"];
const finitePositive=x=>typeof x==="number"&&Number.isFinite(x)&&x>0;
const round=(x,tick,up)=>D(x).div(tick)[up?"ceil":"floor"]().times(tick);
// Independent signals. Every input is an already closed candle.
export function detect(history){
 const c=history.map(b=>b.close),last=c.at(-1),prev=c.at(-2),fast=ema(c,9),slow=ema(c,21),trend=ema(c,50),strength=rsi(c),vol=atr(history),recent=atr(history.slice(-60));
 if(!finitePositive(vol)||recent>vol*2.5||recent/last>.015)return {reason:"VOLATILITY"};
 const prior=history.slice(-21,-1),high=Math.max(...prior.map(b=>b.high)),low=Math.min(...prior.map(b=>b.low));
 const before=c.slice(0,-1),oldFast=ema(before,9),oldSlow=ema(before,21),oldRsi=rsi(before);
 const trendDir=slow>trend?1:slow<trend?-1:0;
 const mean=c.slice(-20).reduce((a,b)=>a+b,0)/20,sd=Math.sqrt(c.slice(-20).reduce((a,b)=>a+(b-mean)**2,0)/20);
 const z=sd?(last-mean)/sd:0;
 const signals={
  TREND:trendDir===1&&fast>slow&&strength>=52&&strength<=70?1:trendDir===-1&&fast<slow&&strength>=30&&strength<=48?-1:0,
  BREAKOUT:last>high&&strength>=55&&strength<=85?1:last<low&&strength>=15&&strength<=45?-1:0,
  PULLBACK:trendDir===1&&oldFast<=oldSlow&&fast>slow&&last>prev?1:trendDir===-1&&oldFast>=oldSlow&&fast<slow&&last<prev?-1:0,
  RANGE_REVERSION:Math.abs(slow/trend-1)<=.002&&z<=-1.5&&oldRsi<35&&strength>oldRsi&&last>prev?1:Math.abs(slow/trend-1)<=.002&&z>=1.5&&oldRsi>65&&strength<oldRsi&&last<prev?-1:0
 };
 return {signals,vol,mean,high,low};
}
// The visible quote changes with the assumed spread. Use the same bounded
// quote-relative policy in both scenarios; never change limits using next open.
export function quoteLimit(mid,spreadBps,tick,long){
 const half=D(spreadBps).div(20000),quote=D(mid).times(long?D(1).plus(half):D(1).minus(half));
 const limit=round(quote.times(long?"1.004":".996"),tick,!long);
 return limit.gt(0)&&(long?limit.gte(quote):limit.lte(quote))?limit:null;
}
export function scenarioPlan(mid,vol,tick,long,style,fee,funding,reach,mean,family){
 const bid=D(mid).times(".99875"),ask=D(mid).times("1.00125"),price=quoteLimit(mid,25,tick,long);
 if(!price)return null;
 const stop=protectiveStop(bid,ask,vol,tick,long,style);
 if(!stop)return null;
 const distance=price.minus(stop).abs();
 // Geometry uses worst permitted stress entry and spread, not a favorable fill.
 // The mean-reversion target cannot go beyond the pre-entry rolling mean.
 const bound=family==="RANGE_REVERSION"?Math.min(reach,long?(mean-mid)/mid:(mid-mean)/mid):reach;
 const target=costQualifiedTarget(price,stop,distance,tick,long,fee,.0025,funding,bound,mid);
 if(!target)return null;
 const baseLimit=quoteLimit(mid,10,tick,long);
 if(!baseLimit)return null;
 return {side:long?"buy":"sell",qty:"1",price:baseLimit.toFixed(),stressPrice:price.toFixed(),stopLoss:stop.toFixed(),takeProfit:target.target.toFixed()};
}
// Conservative OHLC execution. Quote-relative triggers (not raw mid-price),
// stop first on ambiguous bars, no favorable gap improvement at target.
// FOK may fail at next open; no intrabar fill invention.
export function simulateLab(plan,future,cost,stress=false){
 const sign=plan.side==="buy"?1:-1,limit=Number(stress?plan.stressPrice:plan.price),stop=Number(plan.stopLoss),target=Number(plan.takeProfit);
 const spread=cost.spreadBps/20000,slip=cost.slippageBps/10000,first=future[0];
 const entry=first.open*(1+sign*spread)*(1+sign*slip),exitQuote=x=>x*(1-sign*spread),executable=x=>x*(1-sign*slip);
 if(sign*(entry-limit)>0||sign*(exitQuote(first.open)-stop)<=0||sign*(target-entry)<=0)return null;
 let exit,reason="TIME_LIMIT",end=future.at(-1).ts+minute;
 for(const b of future){
  const low=exitQuote(b.low),high=exitQuote(b.high),open=exitQuote(b.open);
  const hitStop=sign===1?low<=stop:high>=stop,hitTarget=sign===1?high>=target:low<=target;
  if(hitStop){exit=executable(sign===1?Math.min(open,stop):Math.max(open,stop));reason="STOP";end=b.ts+minute;break;}
  if(hitTarget){exit=executable(target);reason="TARGET";end=b.ts+minute;break;}
 }
 if(exit===undefined)exit=executable(exitQuote(future.at(-1).close));
 const fees=(entry+exit)*cost.feeBps/10000,funding=entry*cost.fundingBps/10000;
 return normalizeReturn({entry,exit,reason,end,fees,funding,netPnl:sign*(exit-entry)-fees-funding},1);
}
export function researchLab(input,style){
 const spot=input.category==="SPOT",i=input.instrument,bars=input.candles;
 if(!styles.includes(style)||!(/^[A-Z0-9]{2,24}USDT$/.test(input.symbol))||(!spot&&input.category!=="USDT-FUTURES")||i?.symbol!==input.symbol||i.status!=="online"||i.quoteCoin!=="USDT")throw Error("Invalid lab market");
 const tick=spot?D(10).pow(-Number(i.pricePrecision)):D(i.priceMultiplier),fee=Math.max(.001,Number(i.takerFeeRate));
 if(!tick.isFinite()||!tick.gt(0)||!Number.isFinite(fee)||fee>.01||!Array.isArray(bars)||bars.length<2050||bars.length>525600||bars.some((b,j)=>!Number.isSafeInteger(b.ts)||b.ts%minute||j&&b.ts-bars[j-1].ts!==minute||![b.open,b.high,b.low,b.close].every(finitePositive)||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)||!Number.isFinite(b.volume)||b.volume<0)||bars.at(-1).ts+minute>Date.now())throw Error("Invalid closed lab history or instrument");
 const normal={spreadBps:10,slippageBps:10,feeBps:fee*10000,fundingBps:spot?0:5},stress={spreadBps:25,slippageBps:25,feeBps:fee*20000,fundingBps:spot?0:10};
 const step=style==="DAY"?5:1,horizon=style==="DAY"?240:15;
 const results=Object.fromEntries(families.map(k=>[k,{rows:[],rejections:{},next:0}]));
 const reject=(v,k)=>v.rejections[k]=(v.rejections[k]||0)+1;
 for(let j=alignedStart(bars[0].ts,step,360*step);j+horizon<=bars.length;j+=step){
  const now=bars[j].ts;if(!isEntryWindow(now,120))continue;
  const prior=bars.slice(j-360*step,j),history=step===1?prior:aggregateClosed(prior,5),mid=prior.at(-1).close,det=detect(history);
  const length=Math.min(horizon,Math.max(1,Math.floor((closeDeadline(style,now)-now)/minute)));
  const reachCache={};
  for(const family of families){
   const v=results[family];if(j<v.next)continue;
   const direction=det.signals?.[family];
   if(!direction||spot&&direction<0){reject(v,det.reason||"NO_SIGNAL");continue;}
   const long=direction>0,period=Math.max(1,Math.floor(length/step));
   const key=String(direction);
   if(!Object.hasOwn(reachCache,key))reachCache[key]=favorableReach(history,period,long);
   const plan=scenarioPlan(mid,det.vol,tick,long,style,fee,spot?0:.0005,reachCache[key],det.mean,family);
   if(!plan){reject(v,"COST_OR_REACH");continue;}
   const future=bars.slice(j,j+length),base=simulateLab(plan,future,normal),worst=simulateLab(plan,future,stress,true);
   v.rows.push({ts:now,labelEnd:future.at(-1).ts+minute,symbol:input.symbol,style,family,base,stress:worst});
   v.next=j+Math.ceil(length/step)*step;
  }
 }
 return {revision:labRevision,symbol:input.symbol,market:spot?"SPOT":"FUTURES",style,start:bars[0].ts,end:bars.at(-1).ts+minute,results:Object.fromEntries(families.map(k=>[k,{rows:results[k].rows,rejections:results[k].rejections}]))};
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href){
 const [file,style]=process.argv.slice(2);
 console.log(JSON.stringify(researchLab(JSON.parse(fs.readFileSync(file,"utf8")),style)));
}
