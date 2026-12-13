import Decimal from "decimal.js";
Decimal.set({precision:40,rounding:Decimal.ROUND_DOWN});
const D=v=>new Decimal(v);
const micros=(v,round=Decimal.ROUND_DOWN)=>D(v).times(1000000).toDecimalPlaces(0,round).toNumber();
export function sessionKey(ts){
 return new Date(ts+6*3600000-10*3600000).toISOString().slice(0,10);
}
export function scanWindow(ts){
 const d=new Date(ts+6*3600000),m=d.getUTCHours()*60+d.getUTCMinutes();
 return m>=600||m<120;
}
export function paperEntry(assessment,market,rules,settings,availableMicro,now){
 if(assessment.action!=="PAPER_BUY"||!Number.isSafeInteger(availableMicro)||availableMicro<=0)return null;
 try{
 const fee=D(settings.feeBps).div(10000),slip=D(settings.slippageBps).div(10000);
 if(fee.lt(0)||fee.gte(1)||slip.lt(0)||slip.gte(1))return null;
 const ask=D(market.ask),bid=D(market.bid),mid=ask.plus(bid).div(2);
 const entry=ask.times(D(1).plus(slip));
 const budget=Decimal.min(D(assessment.notional),D(availableMicro).div(1000000),D(rules.maxMarketOrderValue));
 const precision=Number(rules.quantityPrecision);
 if(!Number.isInteger(precision)||precision<0||precision>18)return null;
 // Conservative paper model: entry fee is charged in quote currency.
 const qty=budget.div(entry.times(D(1).plus(fee))).toDecimalPlaces(precision,Decimal.ROUND_DOWN);
 const gross=qty.times(entry),cost=micros(gross.times(D(1).plus(fee)),Decimal.ROUND_UP);
 const stop=D(assessment.stopMid).times(bid.div(mid)),target=D(assessment.targetMid).times(bid.div(mid));
 if(!qty.gt(0)||!stop.gt(0)||!target.gt(bid)||!stop.lt(bid)||gross.lt(rules.minTradeUSDT)||
   qty.times(stop).lt(rules.minTradeUSDT)||qty.gt(market.askSize)||qty.gt(market.bidSize)||
   cost>availableMicro||D(cost).gt(D(assessment.notional).times(1000000)))return null;
 return {symbol:assessment.symbol,opened_at:now,session:sessionKey(now),entry_price:entry.toFixed(),quantity:qty.toFixed(),
 cost_micro:cost,entry_fee_micro:micros(gross.times(fee),Decimal.ROUND_UP),stop_bid:stop.toFixed(),target_bid:target.toFixed(),
 fee_bps:settings.feeBps,slip_bps:settings.slippageBps};
 }catch{return null;}
}
export function effectiveStop(trade){
 const stop=D(trade.stop_bid),risk=D(trade.entry_price).minus(stop);
 if(!trade.peak_bid||risk.lte(0))return stop;
 return Decimal.max(stop,D(trade.peak_bid).minus(risk));
}
export function advanceTrail(trade,bid){
 const price=D(bid),entry=D(trade.entry_price),risk=entry.minus(trade.stop_bid);
 if(!price.isFinite()||risk.lte(0)||price.lt(entry.plus(risk)))return null;
 if(trade.peak_bid&&price.lt(D(trade.peak_bid).plus(risk.div(4))))return null;
 return price.toFixed();
}
export function exitReason(trade,bid){
 const p=D(bid);
 if(!p.isFinite()||p.lte(0))return null;
 if(p.lte(effectiveStop(trade)))return effectiveStop(trade).gt(trade.stop_bid)?"TRAILING_STOP":"STOP_LOSS";
 if(p.gte(trade.target_bid))return "TAKE_PROFIT";
 return null;
}
export function paperExit(trade,bid,now,reason){
 const price=D(bid).times(D(1).minus(D(trade.slip_bps).div(10000)));
 const gross=price.times(trade.quantity),fee=gross.times(trade.fee_bps).div(10000);
 if(!price.isFinite()||!price.gt(0)||now<trade.opened_at)throw new Error("Invalid paper exit");
 return {closed_at:now,exit_price:price.toFixed(),proceeds_micro:micros(gross.minus(fee)),exit_fee_micro:micros(fee,Decimal.ROUND_UP),reason};
}
