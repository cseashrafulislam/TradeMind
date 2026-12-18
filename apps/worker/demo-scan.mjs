import Decimal from "decimal.js";
import {profitProjection} from "./demo-profit.mjs";
import {ema,rsi,atr,aggregateClosed,isEntryWindow} from "../../packages/strategy/src/index.ts";
const D=x=>new Decimal(x),cat="USDT-FUTURES";
const pos=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x))&&Number(x)>0;
const num=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x));
export const validFuture=s=>typeof s==="string"&&/^[A-Z0-9]{2,24}USDT$/.test(s);
export function coinSettings(mode,fixed){
 if(mode==="AUTO"&&(fixed==null||fixed===""))return {coinMode:"AUTO",fixedSymbol:null};
 if(mode==="FIXED"&&validFuture(fixed))return {coinMode:"FIXED",fixedSymbol:fixed};
 return null;
}
export const safeConfig=(configs,symbol)=>configs.some(c=>c.category===cat&&c.symbol===symbol&&c.marginMode==="isolated"&&Number(c.leverage)===1);
const round=(n,step,up=false)=>D(n).div(step)[up?"ceil":"floor"]().times(step);
const signalEligible=i=>i&&validFuture(i.symbol)&&i.category===cat&&i.status==="online"&&i.type==="perpetual"&&i.quoteCoin==="USDT"&&i.instrumentType==="crypto"&&pos(i.priceMultiplier)&&num(i.takerFeeRate)&&Number(i.takerFeeRate)>=0&&Number(i.takerFeeRate)<=.01;
const eligible=i=>signalEligible(i)&&[i.minOrderQty,i.minOrderAmount,i.quantityMultiplier,i.maxOrderQty,i.maxMarketOrderQty].every(pos);
export const strategyRevision="QUOTE_ANCHORED_RISK_V2";
// Bound a marketable FOK price to 25 bps beyond the visible quote. Round
// inward so the tick increment cannot silently exceed the allowed tolerance.
export function entryLimit(bid,ask,tick,long){
 const visible=D(long?ask:bid),limit=round(visible.times(long?"1.0025":".9975"),tick,!long);
 return limit.gt(0)&&(long?limit.gte(visible):limit.lte(visible))?limit:null;
}
// Estimate favorable excursion using only fully observed past horizons.
export function favorableReach(bars,period,long){
 if(!Number.isInteger(period)||period<1||bars.length<period*6)return null;
 const moves=[];
 for(let end=period;end<bars.length;end+=Math.max(1,Math.floor(period/2))){
  const start=end-period,anchor=bars[start].open,window=bars.slice(start,end);
  const extreme=long?Math.max(...window.map(b=>b.high)):Math.min(...window.map(b=>b.low));
  moves.push(Math.max(0,(long?extreme-anchor:anchor-extreme)/anchor));
 }
 moves.sort((a,b)=>a-b);
 return moves.length>=10?moves[Math.floor((moves.length-1)*.8)]:null;
}
// Stop is placed beyond the executable exit quote, not inside the entry buffer.
// Round away from the quote; all sizing and target tests use the actual distance.
export function protectiveStop(bid,ask,vol,tick,long,style){
 const exitQuote=D(long?bid:ask),buffer=Decimal.max(D(vol).times(style==="DAY"?2.5:1.5),exitQuote.times(style==="DAY"?".005":".003"),D(tick));
 const stop=round(long?exitQuote.minus(buffer):exitQuote.plus(buffer),tick,!long);
 return stop.gt(0)&&(long?stop.lt(exitQuote):stop.gt(exitQuote))?stop:null;
}
// Minimum cost-qualified geometry, not a forecast. Never invent a target
// beyond observed favorable price movement to force eligibility.
export function costQualifiedTarget(price,stop,distance,tick,long,fee,spread,funding,reach,mid=price){
 if(!Number.isFinite(reach)||reach<=0)return null;
 const p=D(price),anchor=D(mid),cap=anchor.times(long?D(1).plus(reach):D(1).minus(reach));
 for(const multiple of [3,3.5,4,4.5,5]){
  const target=round(long?p.plus(D(distance).times(multiple)):p.minus(D(distance).times(multiple)),tick,long);
  if(!target.gt(0)||(long?target.gt(cap):target.lt(cap)))return null;
  const economics=profitProjection(p,stop,target,fee,spread,funding);
  if(economics.eligible)return {target,economics,multiple};
 }
 return null;
}
function quote(t,now){
 if(!t||t.category!==cat||![t.bid1Price,t.ask1Price,t.bid1Size,t.ask1Size,t.turnover24h].every(pos)||!num(t.fundingRate))return null;
 const bid=Number(t.bid1Price),ask=Number(t.ask1Price),ts=Number(t.ts),volume=Number(t.turnover24h),spread=(ask-bid)/bid;
 if(!Number.isSafeInteger(ts)||ts>now||now-ts>15000||spread<0||spread>.0025||volume<1000000||Math.abs(Number(t.fundingRate))>.001)return null;
 return {bid,ask,volume,spread,depth:Math.min(Number(t.bid1Size)*bid,Number(t.ask1Size)*ask)};
}
export function eligibleMarket(i,t,now){
 if(!eligible(i)||i.symbol!==t?.symbol)return null;
 return quote(t,now);
}
export function scanPool(instruments,tickers,configs,budget,available,now,fixedSymbol=null){
 if(fixedSymbol!==null&&!validFuture(fixedSymbol))throw Error("DEMO_INVALID_FIXED_SYMBOL");
 const cap=Decimal.min(D(budget),D(available)),map=new Map(instruments.map(i=>[i.symbol,i]));
 const market=tickers.filter(t=>fixedSymbol===null||t.symbol===fixedSymbol).flatMap(t=>{
  const i=map.get(t.symbol),q=eligibleMarket(i,t,now);
  if(!q)return [];
  return [{symbol:t.symbol,ticker:t,instrument:i,...q}];
 }).sort((a,b)=>b.volume-a.volume||a.symbol.localeCompare(b.symbol)).slice(0,20);
 const affordable=market.filter(m=>{
  const i=m.instrument,fee=Decimal.max(D(i.takerFeeRate),D(".001")),qty=round(Decimal.max(D(i.minOrderQty),D(i.minOrderAmount).div(m.bid)),i.quantityMultiplier,true);
  return qty.lte(i.maxOrderQty)&&qty.lte(i.maxMarketOrderQty)&&qty.times(m.ask).times(D(1).plus(fee.times(2)).plus(".02")).lte(cap)&&m.depth>=qty.times(m.ask).times(2).toNumber();
 });
 return {market:market.length,affordable:affordable.length,ready:affordable.filter(m=>safeConfig(configs,m.symbol)),needsConfig:affordable.filter(m=>!safeConfig(configs,m.symbol)).map(m=>m.symbol)};
}
export function scanBatch(pool,seen={}){
 return [...pool].sort((a,b)=>(seen[a.symbol]??0)-(seen[b.symbol]??0)||b.volume-a.volume||a.symbol.localeCompare(b.symbol)).slice(0,3);
}
// Market signal is independent of wallet balance; only stylePlan may size an order.
export function styleSignal(t,i,bars,now,style,longOnly=false){
 const wait=reason=>({reason}),step=style==="DAY"?5:1;
 if(!["DAY","SCALPING"].includes(style)||!signalEligible(i)||t?.symbol!==i.symbol)return wait("Instrument not eligible");
 const q=quote(t,now);if(!q)return wait("Quote unavailable");
 const span=step*60000;
 if(bars.length<330||bars.some((b,j)=>!Number.isSafeInteger(b.ts)||b.ts%span||b.ts+span>now||(j&&b.ts-bars[j-1].ts!==span)||![b.open,b.high,b.low,b.close].every(pos)||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)||!num(b.volume)||b.volume<0)||now-bars.at(-1).ts-span>span*2)return wait("Incomplete candle history");
 if(!isEntryWindow(now,120))return wait("Outside entry window");
 // Aggregate real closed candles into larger complete UTC buckets.
 const aggregate=n=>{
  if(step===1)return aggregateClosed(bars,n);
  const out=[],count=n/step;
  for(let j=0;j+count<=bars.length;){if(bars[j].ts%(n*60000)){j++;continue;}const g=bars.slice(j,j+count);out.push({ts:g[0].ts,open:g[0].open,high:Math.max(...g.map(b=>b.high)),low:Math.min(...g.map(b=>b.low)),close:g.at(-1).close,volume:g.reduce((a,b)=>a+b.volume,0)});j+=count;}return out;
 };
 const frames=style==="DAY"?[5,15,60]:[1,3,5],closes=bars.map(b=>b.close),series=frames.map(n=>n===step?closes:aggregate(n).map(b=>b.close));
 if(series.some(v=>v.length<22))return wait("Insufficient timeframe history");
 const slopes=series.map(v=>ema(v,9)/ema(v,21)-1),strength=rsi(closes),vol=atr(bars),recent=atr(bars.slice(-60));
 if(!pos(vol)||recent>vol*2.5||recent/closes.at(-1)>.015)return wait("High volatility");
 // Confirm higher frames, allow a bounded short-frame pullback only after
 // momentum turns back toward the trend. No countertrend spot buys or shorts.
 const up=slopes[1]>.0002&&slopes[2]>.0002,down=slopes[1]<-.0002&&slopes[2]<-.0002;
 const slow=ema(closes,21),trend=ema(closes,50),last=closes.at(-1),previous=closes.at(-2);
 const long=up&&slow>trend&&strength>=48&&strength<=70&&(slopes[0]>.0002||(slopes[0]>=-.001&&last>slow&&last>previous));
 const short=down&&slow<trend&&strength>=30&&strength<=52&&(slopes[0]<-.0002||(slopes[0]<=.001&&last<slow&&last<previous));
 if(!long&&(!short||longOnly))return wait("No aligned eligible trend");
 const fee=Decimal.max(D(i.takerFeeRate),D(".001")),price=entryLimit(q.bid,q.ask,i.priceMultiplier,long);
 if(!price)return wait("No marketable price within entry tolerance");
 const stop=protectiveStop(q.bid,q.ask,vol,i.priceMultiplier,long,style);
 if(!stop)return wait("Invalid protective prices");
 const distance=price.minus(stop).abs();
 const period=style==="DAY"?Math.max(1,Math.floor((closeDeadline(style,now)-now)/span)):15;
 const reach=favorableReach(bars,period,long);
 const setup=costQualifiedTarget(price,stop,distance,i.priceMultiplier,long,fee,q.spread,t.fundingRate,reach,(q.bid+q.ask)/2);
 if(!setup)return wait("No historically reachable target meeting net cost thresholds");
 const {target,economics}=setup,{loss,reward}=economics.base;
 return {symbol:i.symbol,side:long?"buy":"sell",style,price:price.toFixed(),stopLoss:stop.toFixed(),takeProfit:target.toFixed(),score:reward.div(loss).toNumber(),features:{strategyRevision,symbol:i.symbol,style,proposedSide:long?"LONG":"SHORT",timeframes:frames,emaSlopes:slopes,rsi:strength,atrPct:vol/price.toNumber()*100,spreadPct:q.spread*100,fundingRate:Number(t.fundingRate),netRewardRisk:reward.div(loss).toNumber()},reason:style+" setup"};
}
export function stylePlan(t,i,bars,budget,available,now,style,longOnly=false){
 if(!eligible(i))return {reason:"Instrument order limits invalid"};
 const signal=styleSignal(t,i,bars,now,style,longOnly);
 if(!signal.side)return signal;
 const q=quote(t,now),cap=Decimal.min(D(budget),D(available)),fee=Decimal.max(D(i.takerFeeRate),D(".001")),price=D(signal.price),stop=D(signal.stopLoss),target=D(signal.takeProfit);
 const economics=profitProjection(price,stop,target,fee,q.spread,t.fundingRate),{loss,reward}=economics.base;
 const qty=round(Decimal.min(cap.div(price.times(D(1).plus(fee.times(2)).plus(".02"))),cap.times(".01").div(loss),D(i.maxOrderQty),D(i.maxMarketOrderQty),D(q.depth).div(price).div(2)),i.quantityMultiplier);
 if(!qty.gt(0)||qty.lt(i.minOrderQty)||qty.times(Decimal.min(price,stop)).lt(i.minOrderAmount))return {reason:"Risk-sized order below minimum"};
 return {...signal,qty:qty.toFixed(),economics:{estimatedCost:economics.base.cost.times(qty).toFixed(),netTarget:reward.times(qty).toFixed(),maxModeledLoss:loss.times(qty).toFixed(),stressNetTarget:economics.stress.reward.times(qty).toFixed(),stressRR:economics.stress.reward.div(economics.stress.loss).toNumber(),costShare:economics.base.cost.div(economics.base.gross).toNumber()}};
}
export function styleChoices(budget,singlePhase=false){return singlePhase||D(budget).gte(5)?["SCALPING","DAY"]:["SCALPING"];}
export function closeDeadline(style,confirmedAt){
 if(style==="INTRADAY")return confirmedAt+4*3600000;
 if(style==="SCALPING")return confirmedAt+15*60000;
 if(style==="DAY"){const dhaka=new Date(confirmedAt+21600000);dhaka.setUTCHours(24,0,0,0);return Math.min(confirmedAt+4*3600000,dhaka.getTime()-21600000);}
 return null;
}
