import Decimal from "decimal.js";
const D=x=>new Decimal(x),num=x=>typeof x==="string"&&/^-?\d+(\.\d+)?$/.test(x)&&x.length<=80;
export function costModel(price,stop,target,fee,spread,funding,stress=false){
 const p=D(price),exit=Decimal.max(D(stop),D(target)),total=p.plus(exit),rate=D(fee),sp=D(spread),fund=D(funding).abs();
 // Conservative round-trip cost: worst exit notional; spread/slippage reserves,
 // and adverse funding even when no funding settlement occurs.
 const tradingFee=total.times(rate).times(stress?2:1),execution=total.times(stress?".0025":".001").plus(p.times(sp).times(stress?2:1)),fundingFee=p.times(fund).times(stress?2:1);
 const cost=tradingFee.plus(execution).plus(fundingFee),gross=p.minus(target).abs(),risk=p.minus(stop).abs();
 return {cost,reward:gross.minus(cost),loss:risk.plus(cost),gross,tradingFee,execution,fundingFee};
}
export function profitProjection(price,stop,target,fee,spread,funding){
 const base=costModel(price,stop,target,fee,spread,funding),stress=costModel(price,stop,target,fee,spread,funding,true);
 const eligible=base.reward.gte(base.loss.times(2))&&stress.reward.gte(stress.loss)&&base.gross.gt(0);
 return {eligible,base,stress};
}
export function costRank(a,b){
 const x=a.plan.economics,y=b.plan.economics;
 return y.stressRR-x.stressRR||x.costShare-y.costShare||b.plan.score-a.plan.score||a.plan.symbol.localeCompare(b.plan.symbol);
}
// Current-position API does not always expose positionId; bind exact exchange
// creation time, symbol, side, amount, entry price, and closing time window.
export function reconcileProfit(position,history,flatAt,priorIds=[]){
 if(!position||!Array.isArray(history?.list)||history.list.length>=100||!Number.isSafeInteger(flatAt)||!Number.isSafeInteger(position.exchangeCreatedAt)||!Number.isSafeInteger(position.submittedAt)||position.exchangeCreatedAt<position.submittedAt-5000||position.exchangeCreatedAt>position.confirmedAt+5000)return null;
 const side=position.side==="buy"?"long":"short";
 const matches=history.list.filter(p=>p&&p.category==="USDT-FUTURES"&&p.symbol===position.symbol&&p.marginCoin==="USDT"&&p.marginMode==="isolated"&&p.holdMode==="one_way_mode"&&p.posSide===side&&Number(p.createdTime)===position.exchangeCreatedAt&&Number.isSafeInteger(Number(p.updatedTime))&&Number(p.updatedTime)>=position.exchangeCreatedAt&&Number(p.updatedTime)<=flatAt+5000&&[p.openTotalPos,p.closeTotalPos,p.openPriceAvg].every(num)&&D(p.openTotalPos).eq(position.qty)&&D(p.closeTotalPos).eq(position.qty)&&D(p.openPriceAvg).eq(position.entryPrice));
 if(matches.length!==1)return null;
 const p=matches[0],id=p.positionId;
 if(typeof id!=="string"||!id||priorIds.includes(id)||![p.cumRealisedPnl,p.netProfit,p.openFeeTotal,p.closeFeeTotal,p.totalFunding,p.closePriceAvg,p.cashDividend].every(num)||!D(p.closePriceAvg).gt(0)||!D(p.cashDividend).eq(0))return null;
 const gross=D(p.cumRealisedPnl),entryFee=D(p.openFeeTotal),exitFee=D(p.closeFeeTotal),funding=D(p.totalFunding),net=D(p.netProfit);
 // Reject unexpected fee sign and inconsistencies, instead of inventing a net figure.
 if(entryFee.gt(0)||exitFee.gt(0)||gross.plus(entryFee).plus(exitFee).plus(funding).minus(net).abs().gt(".00000001"))return null;
 return {positionId:id,symbol:p.symbol,style:position.style,side:position.side,qty:position.qty,entryPrice:position.entryPrice,avgPrice:p.closePriceAvg,gross:gross.toFixed(),fee:entryFee.plus(exitFee).neg().toFixed(),funding:funding.toFixed(),net:net.toFixed(),at:Number(p.updatedTime)};
}
export function addProfit(summary,trade){
 const s=summary||{trades:0,net:"0",gross:"0",fee:"0",funding:"0",wins:0,losses:0,peak:"0",drawdown:"0",lossStreak:0};
 const net=D(s.net).plus(trade.net),peak=Decimal.max(D(s.peak),net);
 return {trades:s.trades+1,net:net.toFixed(),gross:D(s.gross).plus(trade.gross).toFixed(),fee:D(s.fee).plus(trade.fee).toFixed(),funding:D(s.funding).plus(trade.funding).toFixed(),wins:s.wins+Number(D(trade.net).gt(0)),losses:s.losses+Number(D(trade.net).lt(0)),peak:peak.toFixed(),drawdown:Decimal.max(D(s.drawdown),peak.minus(net)).toFixed(),lossStreak:D(trade.net).lt(0)?s.lossStreak+1:0};
}

export function dailyProfit(prior,now,trade=null){
 const day=new Date(now).toISOString().slice(0,10),s=prior?.day===day?prior:{day,net:"0",lossStreak:0,trades:0};
 return trade?{day,net:D(s.net).plus(trade.net).toFixed(),lossStreak:D(trade.net).lt(0)?s.lossStreak+1:0,trades:s.trades+1}:s;
}
export function profitLocked(s,budget){return s.lossStreak>=2||D(s.net).lte(D(budget).times("-.02"));}

// Only closed, reconciled trades contribute. Return is relative to session capital.
export function sessionStats(summary,budget){
 if(!summary?.trades||!D(budget).gt(0))return null;
 return {returnPct:D(summary.net).times(100).div(budget).toDecimalPlaces(8,Decimal.ROUND_HALF_UP).toFixed(),
  winPct:D(summary.wins).times(100).div(summary.trades).toFixed(2),
  drawdownPct:D(summary.drawdown).times(100).div(budget).toDecimalPlaces(8,Decimal.ROUND_HALF_UP).toFixed()};
}
