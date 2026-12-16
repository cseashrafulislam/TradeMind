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
