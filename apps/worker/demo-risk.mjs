import Decimal from "decimal.js";
const D=x=>new Decimal(x);
export function dailyRisk(prior,now,equity,budget){
 const day=new Date(now).toISOString().slice(0,10);
 if(prior?.day===day)return {...prior,budget:Decimal.min(D(prior.budget),D(budget)).toFixed()};
 return {day,equity:D(equity).toFixed(),budget:D(budget).toFixed(),attempts:0,locked:false};
}
export function riskBlocked(risk,equity){
 return risk.locked||risk.attempts>=3||D(equity).lte(D(risk.equity).minus(D(risk.budget).times(".02")));
}

// Closed trades only. Keep historical P&L across restarts but never mix the
// exchange-demo ledger with the paper ledger or infer cash from account equity.
export function performance(trades=[],summary,budget,now=Date.now()){
 const date=new Date(now),today=Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate());
 const starts={day:today,week:today-((date.getUTCDay()+6)%7)*86400000,month:Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),1)};
 const ordered=[...trades].sort((a,b)=>a.at-b.at);
 const valid=ordered.every(t=>Number.isSafeInteger(t.at)&&t.at<=now&&t.positionId&&D(t.net).isFinite())&&
  new Set(ordered.map(t=>t.positionId)).size===ordered.length;
 const periods={};
 for(const [name,start] of Object.entries(starts)){
  const complete=valid&&(ordered.length<100||ordered[0].at<start);
  periods[name]=complete?ordered.filter(t=>t.at>=start).reduce((s,t)=>s.plus(t.net),D(0)).toFixed():null;
 }
 const n=summary?.trades||0,curve=[];
 if(valid&&n>0&&n<=trades.length&&D(budget).gt(0)){
  let equity=D(budget),peak=equity;
  curve.push({equity:equity.toFixed(),drawdown:"0"});
  for(const t of trades.slice(-n)){
   equity=equity.plus(t.net);
   peak=Decimal.max(peak,equity);
   curve.push({equity:equity.toFixed(),drawdown:peak.minus(equity).div(peak).times(100).toFixed(6)});
  }
  if(!equity.minus(budget).eq(summary.net))curve.length=0;
 }
 return {periods,curve,asOf:now};
}
export function portfolioBlock(trades,summary,budget,now){
 const {week}=performance(trades,summary,budget,now).periods;
 if(week===null)return "INCOMPLETE_HISTORY";
 if(D(week).lte(D(budget).times("-.03")))return "WEEKLY_LOSS";
 if(summary&&D(summary.drawdown).gte(D(budget).times(".05")))return "SESSION_DRAWDOWN";
 if(summary?.lossStreak>=2)return "LOSS_STREAK";
 return null;
}
