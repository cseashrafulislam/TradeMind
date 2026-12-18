import Decimal from "decimal.js";
import {atr,ema} from "../../packages/strategy/src/index.ts";
import {entryLimit,eligibleMarket} from "./demo-scan.mjs";
import {profitProjection} from "./demo-profit.mjs";

export const HOUR=3600000,INTRADAY="INTRADAY",WINDOW=5*60000,HISTORY=72;
export const hourStart=at=>Math.floor(at/HOUR)*HOUR;
const D=x=>new Decimal(x);
const round=(v,step,up=false)=>v.div(step)[up?"ceil":"floor"]().times(step);

// A signal uses exactly the 72 completed UTC hours preceding this decision.
// Duplicate, delayed or missing rows must never be silently repaired.
export function hourBars(rows,now){
 const end=hourStart(now),start=end-HISTORY*HOUR,byTime=new Map();
 if(!Array.isArray(rows))return [];
 for(const row of rows){
  if(!Array.isArray(row)||row.length<6)return [];
  const [ts,open,high,low,close,volume]=row.slice(0,6).map(Number);
  if(!Number.isSafeInteger(ts)||ts%HOUR!==0)return [];
  if(ts<start||ts>=end)continue;
  if(byTime.has(ts)||![open,high,low,close,volume].every(v=>Number.isFinite(v)&&v>0)||
     high<Math.max(open,close)||low>Math.min(open,close))return [];
  byTime.set(ts,{ts,open,high,low,close,volume});
 }
 return byTime.size===HISTORY?[...byTime.values()].sort((a,b)=>a.ts-b.ts):[];
}

export function intradayPlan(t,i,rows,budget,available,now){
 const wait=reason=>({reason});
 if(!Number.isSafeInteger(now)||now-hourStart(now)>=WINDOW)return wait("Hourly entry window closed");
 if(!eligibleMarket(i,t,now))
  return wait("Ineligible quote, instrument or budget");
 const bars=hourBars(rows,now);
 if(!bars.length)return wait("Missing, duplicate or invalid hourly candles");
 const closes=bars.map(b=>b.close),last=bars.at(-1),prior=bars.slice(-13,-1);
 const fast=ema(closes,12),slow=ema(closes,48),vol=atr(bars);
 const long=fast>slow&&last.close>Math.max(...prior.map(b=>b.high));
 const short=fast<slow&&last.close<Math.min(...prior.map(b=>b.low));
 if((!long&&!short)||last.volume<prior.reduce((s,b)=>s+b.volume,0)/prior.length||
    vol<=0||vol/last.close>.035)return wait("No volume-confirmed trend breakout");
 const bid=D(t.bid1Price),ask=D(t.ask1Price),mid=bid.plus(ask).div(2),spread=ask.minus(bid).div(bid);
 if(mid.div(last.close).minus(1).abs().gt(".005")||spread.gt(".0015"))return wait("Spread or move since close too large");
 const tick=D(i.priceMultiplier),price=entryLimit(bid,ask,tick,long);
 if(!price)return wait("No valid price tick");
 const buffer=Decimal.max(D(vol).times("1.5"),price.times(".01"));
 const stop=round(long?bid.minus(buffer):ask.plus(buffer),tick,!long),distance=price.minus(stop).abs();
 const target=round(long?price.plus(distance.times("3.5")):price.minus(distance.times("3.5")),tick,long);
 if(stop.lte(0)||target.lte(0))return wait("Invalid protective prices");
 const fee=Decimal.max(D(i.takerFeeRate),D(".001"));
 const {eligible,base,stress}=profitProjection(price,stop,target,fee,spread,t.fundingRate);
 if(!eligible)return wait("Net reward too small after modeled costs");
 const cap=Decimal.min(D(budget),D(available));
 const qty=round(Decimal.min(cap.times(".005").div(stress.loss),cap.times(".8").div(price),
  D(i.maxOrderQty),D(i.maxMarketOrderQty),D(t.bid1Size).div(2),D(t.ask1Size).div(2)),i.quantityMultiplier);
 if(!qty.gt(0)||qty.lt(i.minOrderQty)||qty.times(Decimal.min(price,stop,target)).lt(i.minOrderAmount))
  return wait("Risk-sized quantity below exchange minimum");
 return {symbol:i.symbol,side:long?"buy":"sell",style:INTRADAY,signalAt:hourStart(now),
  qty:qty.toFixed(),price:price.toFixed(),stopLoss:stop.toFixed(),takeProfit:target.toFixed(),
  score:Math.abs(fast/slow-1),economics:{estimatedCost:base.cost.times(qty).toFixed(),
   netTarget:base.reward.times(qty).toFixed(),maxModeledLoss:stress.loss.times(qty).toFixed(),
   stressNetTarget:stress.reward.times(qty).toFixed(),stressRR:stress.reward.div(stress.loss).toNumber(),
   costShare:base.cost.div(base.gross).toNumber()}};
}
