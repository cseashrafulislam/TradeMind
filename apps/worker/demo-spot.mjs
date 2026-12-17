import Decimal from "decimal.js";
import {quote,closedCandles,getMarket} from "./market.mjs";
import {validFuture,stylePlan,styleSignal} from "./demo-scan.mjs";
import {ensembleStatus,ensembleReview,modelCoverage,scanCoverage} from "./demo-ensemble.mjs";
import spotArtifact from "./spot-models.mjs";
const D=x=>new Decimal(x),positive=x=>x!=null&&x!==""&&Number.isFinite(Number(x))&&Number(x)>0,prec=x=>x!=null&&x!==""&&Number.isInteger(Number(x))&&Number(x)>=0&&Number(x)<=18;
export const spotSchema="tm-spot-features-v1";
export const spotStatus=(now=Date.now())=>ensembleStatus(spotArtifact,now,spotSchema);
export const spotReview=(f,now,budget)=>f?.market==="SPOT"&&f.proposedSide==="LONG"?ensembleReview(f,spotArtifact,now,budget,spotSchema):{decision:"WAIT",reason:"SPOT_LONG_ONLY"};
const excluded=new Set(["USDC","USDT","DAI","FDUSD","TUSD","USDP","USDD","USD1","USDG","USDGO","PYUSD","USDE","USDS","RLUSD","EURC","EURT","EURS"]);
// Normalize public spot metadata only for the shared numerical planner. Never
// pass these synthetic adapter objects to any authenticated order endpoint.
// Market research requires price precision and fee, not order capacity or
// exchange execution eligibility. Missing limits remain a hard execution veto.
export function spotInputCheck(t,i,now,signalOnly=false){
 const q=t&&quote(t,now),base=i?.baseCoin,fail=reason=>({reason});
 if(!i||!t||!validFuture(i.symbol)||i.symbol!==t.symbol||i.symbol!==base+"USDT"||i.quoteCoin!=="USDT"||i.status!=="online")return fail("Spot instrument identity/status invalid");
 if(excluded.has(base)||/(2L|2S|3L|3S|5L|5S|BULL|BEAR)$/.test(base))return fail("Spot asset type excluded");
 if(!prec(i.pricePrecision)||i.takerFeeRate==null||i.takerFeeRate===""||!Number.isFinite(Number(i.takerFeeRate))||Number(i.takerFeeRate)<0||Number(i.takerFeeRate)>.01)return fail("Spot price precision or fee invalid");
 if(!q||!positive(t.quoteVolume))return fail("Spot quote invalid");
 const ticker={symbol:i.symbol,category:"USDT-FUTURES",bid1Price:q.bid,ask1Price:q.ask,bid1Size:q.bidSize,ask1Size:q.askSize,turnover24h:t.quoteVolume,fundingRate:0,ts:q.ts};
 const instrument={symbol:i.symbol,category:"USDT-FUTURES",status:"online",type:"perpetual",quoteCoin:"USDT",instrumentType:"crypto",priceMultiplier:D(10).pow(-Number(i.pricePrecision)).toFixed(),takerFeeRate:i.takerFeeRate};
 if(signalOnly)return {ticker,instrument};
 // This adapter serves paper only; documented area flag yes/no is not an
 // order-capacity field. Unknown flags or missing numeric limits fail closed.
 if(!["yes","no"].includes(i.areaSymbol))return fail("Spot area flag unknown");
 if(!positive(i.minTradeUSDT)||!positive(i.maxMarketOrderValue)||!positive(i.maxLimitOrderValue)||!prec(i.quantityPrecision))return fail("Spot order capacity or quantity precision invalid");
 const step=D(10).pow(-Number(i.quantityPrecision)),max=Decimal.min(D(i.maxMarketOrderValue),D(i.maxLimitOrderValue)).div(q.ask);
 return {ticker,instrument:{...instrument,minOrderQty:step.toFixed(),minOrderAmount:i.minTradeUSDT,quantityMultiplier:step.toFixed(),maxOrderQty:max.toFixed(),maxMarketOrderQty:max.toFixed()}};
}
export function spotInputs(t,i,now){const n=spotInputCheck(t,i,now);return n.reason?null:n;}
export function spotSignal(t,i,bars,now,style){
 const n=spotInputCheck(t,i,now,true);if(n.reason)return {reason:n.reason};
 const p=styleSignal(n.ticker,n.instrument,bars,now,style,true);
 return p.side?{...p,market:"SPOT",features:{...p.features,market:"SPOT"}}:p;
}
export function spotPlan(t,i,bars,budget,available,now,style){
 const n=spotInputCheck(t,i,now);if(n.reason)return {reason:n.reason};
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

export const spotScanCoverage=(budget,now=Date.now())=>scanCoverage(budget,spotArtifact,now,spotSchema);
