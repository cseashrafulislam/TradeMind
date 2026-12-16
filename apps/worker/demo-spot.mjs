import Decimal from "decimal.js";
import {quote,closedCandles,getMarket} from "./market.mjs";
import {validFuture,stylePlan,styleSignal} from "./demo-scan.mjs";
import {ensembleStatus,ensembleReview,modelCoverage} from "./demo-ensemble.mjs";
import spotArtifact from "./spot-models.mjs";
const D=x=>new Decimal(x),positive=x=>x!=null&&x!==""&&Number.isFinite(Number(x))&&Number(x)>0,prec=x=>x!=null&&x!==""&&Number.isInteger(Number(x))&&Number(x)>=0&&Number(x)<=18;
export const spotSchema="tm-spot-features-v1";
export const spotStatus=(now=Date.now())=>ensembleStatus(spotArtifact,now,spotSchema);
export const spotReview=(f,now,budget)=>f?.market==="SPOT"&&f.proposedSide==="LONG"?ensembleReview(f,spotArtifact,now,budget,spotSchema):{decision:"WAIT",reason:"SPOT_LONG_ONLY"};
const excluded=new Set(["USDC","USDT","DAI","FDUSD","TUSD","USDP","USDD","USD1","USDG","USDGO","PYUSD","USDE","USDS","RLUSD","EURC","EURT","EURS"]);
// Normalize public spot metadata only for the shared numerical planner. Never
// pass these synthetic adapter objects to any authenticated order endpoint.
export function spotInputs(t,i,now){
 const q=t&&quote(t,now),base=i?.baseCoin;
 if(!q||!i||!validFuture(i.symbol)||i.symbol!==t.symbol||i.symbol!==base+"USDT"||i.quoteCoin!=="USDT"||i.status!=="online"||i.areaSymbol!=="no"||excluded.has(base)||/(2L|2S|3L|3S|5L|5S|BULL|BEAR)$/.test(base)||!positive(i.minTradeUSDT)||!positive(i.maxMarketOrderValue)||!positive(i.maxLimitOrderValue)||!prec(i.pricePrecision)||!prec(i.quantityPrecision)||i.takerFeeRate==null||i.takerFeeRate===""||!Number.isFinite(Number(i.takerFeeRate))||Number(i.takerFeeRate)<0||Number(i.takerFeeRate)>.01||!positive(t.quoteVolume))return null;
 const step=D(10).pow(-Number(i.quantityPrecision)),max=Decimal.min(D(i.maxMarketOrderValue),D(i.maxLimitOrderValue)).div(q.ask);
 return {ticker:{symbol:i.symbol,category:"USDT-FUTURES",bid1Price:q.bid,ask1Price:q.ask,bid1Size:q.bidSize,ask1Size:q.askSize,turnover24h:t.quoteVolume,fundingRate:0,ts:q.ts},instrument:{symbol:i.symbol,category:"USDT-FUTURES",status:"online",type:"perpetual",quoteCoin:"USDT",instrumentType:"crypto",minOrderQty:step.toFixed(),minOrderAmount:i.minTradeUSDT,quantityMultiplier:step.toFixed(),priceMultiplier:D(10).pow(-Number(i.pricePrecision)).toFixed(),maxOrderQty:max.toFixed(),maxMarketOrderQty:max.toFixed(),takerFeeRate:i.takerFeeRate}};
}
export function spotSignal(t,i,bars,now,style){
 const n=spotInputs(t,i,now);if(!n)return {reason:"Spot rules or quote invalid"};
 const p=styleSignal(n.ticker,n.instrument,bars,now,style,true);
 return p.side?{...p,market:"SPOT",features:{...p.features,market:"SPOT"}}:p;
}
export function spotPlan(t,i,bars,budget,available,now,style){
 const n=spotInputs(t,i,now);if(!n)return {reason:"Spot rules or quote invalid"};
 const p=stylePlan(n.ticker,n.instrument,bars,budget,available,now,style,true);
 if(!p.side)return p;
 if(p.side!=="buy"||D(p.qty).times(p.takeProfit).gt(i.maxMarketOrderValue)||D(p.qty).times(p.takeProfit).gt(i.maxLimitOrderValue))return {reason:"Spot order limit"};
 return {...p,market:"SPOT",features:{...p.features,market:"SPOT"}};
}
export function spotPool(instruments,tickers,budget,now,fixed=null){
 const map=new Map(instruments.map(i=>[i.symbol,i]));
 return tickers.filter(t=>!fixed||t.symbol===fixed).flatMap(t=>{
  const i=map.get(t.symbol),n=spotInputs(t,i,now);if(!n)return [];
  const q=n.ticker,fee=Decimal.max(D(i.takerFeeRate),D(".001")),qty=D(i.minTradeUSDT).div(q.bid1Price).div(n.instrument.quantityMultiplier).ceil().times(n.instrument.quantityMultiplier);
  if(Number(q.turnover24h)<1000000||(q.ask1Price-q.bid1Price)/q.bid1Price>.0025||qty.times(q.ask1Price).times(D(1).plus(fee.times(2)).plus(".02")).gt(budget)||qty.gt(n.instrument.maxOrderQty)||Math.min(q.bid1Size*q.bid1Price,q.ask1Size*q.ask1Price)<qty.times(q.ask1Price).times(2).toNumber())return [];
  return [{market:"SPOT",symbol:t.symbol,instrument:i,volume:Number(q.turnover24h)}];
 }).sort((a,b)=>b.volume-a.volume||a.symbol.localeCompare(b.symbol)).slice(0,20);
}
export async function spotMarket(kind,symbol,style){
 const p=symbol?{symbol}:{};
 if(kind==="instruments")return getMarket("/api/v2/spot/public/symbols",p);
 if(kind==="tickers")return getMarket("/api/v2/spot/market/tickers",p);
 if(kind==="candles")return getMarket("/api/v2/spot/market/candles",{...p,granularity:style==="DAY"?"5min":"1min",limit:360});
 throw Error("SPOT_PUBLIC_ENDPOINT_NOT_ALLOWED");
}
export const spotBars=(raw,now,style)=>closedCandles(raw,now).filter(b=>b.ts+(style==="DAY"?300000:60000)<=now);

export const spotCoverage=(symbol,budget,now=Date.now())=>modelCoverage(symbol,budget,spotArtifact,now,spotSchema);
