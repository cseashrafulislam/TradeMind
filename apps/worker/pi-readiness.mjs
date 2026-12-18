import {validCapital} from "../../packages/strategy/src/capital.mjs";
import Decimal from "decimal.js";
import {getMarket,quote} from "./market.mjs";
import {spotInputs,spotPool,spotCoverage} from "./demo-spot.mjs";
import {scanPool} from "./demo-scan.mjs";
import {modelCoverage} from "./demo-ensemble.mjs";
const D=x=>new Decimal(x),symbol="PIUSDT",category="USDT-FUTURES";
export const validPiBudget=validCapital;
const positive=x=>x!=null&&x!==""&&Number.isFinite(Number(x))&&Number(x)>0;
const fresh=(t,now)=>Number.isSafeInteger(Number(t?.ts))&&Number(t.ts)<=now&&now-Number(t.ts)<=15000;
export function piMarketCheck(m,i,t,budget,now){
 const model=m==="SPOT"?spotCoverage(symbol,budget,now):modelCoverage(symbol,budget,undefined,now);
 const base={market:m,modelState:model.state,validatedStyles:model.validatedStyles,publicOnly:true};
 if(!i||!t||i.symbol!==symbol||t.symbol!==symbol||!fresh(t,now))return {...base,status:"UNAVAILABLE",reason:"No fresh exact-pair market response"};
 const spot=m==="SPOT",normalized=spot?spotInputs(t,i,now):null,q=spot?normalized?.ticker:t,rule=spot?normalized?.instrument:i;
 if(!q||!rule||(!spot&&(i.category!==category||t.category!==category||i.status!=="online"||i.type!=="perpetual"||i.quoteCoin!=="USDT"||i.instrumentType!=="crypto"))||![q.bid1Price,q.ask1Price,rule.minOrderQty,rule.minOrderAmount,rule.quantityMultiplier,rule.maxOrderQty,rule.maxMarketOrderQty].every(positive)||Number(q.ask1Price)<Number(q.bid1Price)||rule.takerFeeRate==null||rule.takerFeeRate===""||!Number.isFinite(Number(rule.takerFeeRate))||Number(rule.takerFeeRate)<0||Number(rule.takerFeeRate)>.01)return {...base,status:"UNAVAILABLE",reason:"Incomplete or unsupported instrument rules"};
 const bid=D(q.bid1Price),ask=D(q.ask1Price),step=D(rule.quantityMultiplier),fee=Decimal.max(D(rule.takerFeeRate),D(".001")),qty=Decimal.max(D(rule.minOrderQty),D(rule.minOrderAmount).div(bid)).div(step).ceil().times(step),minimum=qty.times(ask).times(D(1).plus(fee.times(2)).plus(".02"));
 const pool=spot?spotPool([i],[t],budget,now,symbol):scanPool([i],[t],[{category,symbol,marginMode:"isolated",leverage:"1"}],budget,budget,now,symbol).ready;
 const status=minimum.gt(budget)?"BELOW_MINIMUM":!pool.length?"MARKET_FILTER_WAIT":!model.validatedStyles.length?"MODEL_WAIT":"SCAN_ELIGIBLE";
 return {...base,status,bid:bid.toFixed(),ask:ask.toFixed(),exchangeMinimum: D(rule.minOrderAmount).toFixed(),minimumQuantity:qty.toFixed(),minimumBudget:minimum.toFixed(),feeRate:String(rule.takerFeeRate),spreadPct:ask.minus(bid).div(bid).times(100).toFixed(4),value25Pi:spot?bid.times(25).toFixed():null,net25PiEstimate:spot?bid.times(25).times(D(1).minus(fee)).toFixed():null,reason:status==="BELOW_MINIMUM"?"Virtual budget below modeled 1x order minimum and reserve":status==="MARKET_FILTER_WAIT"?"Market liquidity, spread, depth or instrument limit failed":status==="MODEL_WAIT"?"PIUSDT needs a validated market/style model (legacy weights also require exact budget)":"Public scan eligible only; risk-sized order and account checks still required",quoteAt:Number(t.ts)};
}
export async function piReadiness(budget,market=getMarket,clock=Date.now){
 if(!validPiBudget(budget))return {error:"Invalid virtual budget (positive exact USDT amount)",statusCode:400};
 const checks=await Promise.all(["SPOT","FUTURES"].map(async m=>{
  const spot=m==="SPOT",p=spot?{symbol}:{category,symbol};
  try{
   const i=await market(spot?"/api/v2/spot/public/symbols":"/api/v3/market/instruments",p);
   const t=await market(spot?"/api/v2/spot/market/tickers":"/api/v3/market/tickers",p);
   return piMarketCheck(m,i.find(x=>x.symbol===symbol),t.find(x=>x.symbol===symbol),budget,clock());
  }catch{return {market:m,status:"UNAVAILABLE",reason:"Public market data unavailable",publicOnly:true};}
 }));
 return {symbol,budget,checkedAt:clock(),checks,notice:"Public data only. 25 PI is a reference quantity, not a verified wallet balance. No transfer, order, or account access."};
}
