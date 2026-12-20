// Public observations only. Settlement price is an explicit mark-close proxy.
import Decimal from "decimal.js";
import {settlements} from "./forward.mjs";
import {getMarket} from "./market.mjs";
const D=Decimal.clone({precision:40}),H=3600000;
const valid=(x)=>typeof x==="string"&&/^-?\d+(\.\d+)?$/.test(x)&&x.length<=50;
export const validInterval=n=>[1,2,4,8,24].includes(n);
function due(o,until){
 if(!validInterval(o.fundInterval)||!Number.isSafeInteger(o.confirmedAt)||!Number.isSafeInteger(until)||until<o.confirmedAt)return null;
 const step=o.fundInterval*H,first=Math.ceil(o.confirmedAt/step)*step;
 if(until-first>=24*step)return null;
 const times=[];
 for(let t=first;t<=until;t+=step)times.push(t);
 return times;
}
export function signedFunding(o,until){
 if(o.market==="SPOT")return new D(0);
 if(o.market!=="FUTURES"||!["buy","sell"].includes(o.side)||!valid(o.qty)||!new D(o.qty).gt(0))return null;
 const times=due(o,until),events=o.settlements??[];
 if(!times||!Array.isArray(events)||events.length!==times.length)return null;
 let total=new D(0);
 for(const [j,t] of times.entries()){
  const v=events[j];
  if(v?.time!==t||!valid(v.rate)||!valid(v.mark)||new D(v.rate).abs().gt(".1")||!new D(v.mark).gt(0))return null;
  const amount=new D(v.rate).mul(o.qty).mul(v.mark).mul(o.side==="buy"?-1:1);
  // Exact-boundary exposure is uncertain. Never credit a favorable ambiguous settlement.
  total=total.add(t===o.confirmedAt||t===until?D.min(0,amount):amount);
 }
 return total;
}
export async function withSettlements(pos,until,request=getMarket){
 if(pos.market!=="FUTURES")throw Error("Wrong settlement market");
 const o={...pos},symbol=o.symbol,productType="USDT-FUTURES";
 if(o.fundInterval==null){
  const rows=await request("/api/v2/mix/market/contracts",{symbol,productType});
  const items=rows.filter(i=>i.symbol===symbol);
  if(items.length!==1)throw Error("Missing funding schedule");
  o.fundInterval=Number(items[0].fundInterval);
  o.scheduleSource="LEGACY_CURRENT_CONTRACT";
 }
 const times=due(o,until);
 if(!times)throw Error("Funding schedule unresolved");
 if(!times.length)return {...o,settlements:[]};
 const history=await request("/api/v2/mix/market/history-fund-rate",{symbol,productType,pageSize:100,pageNo:1});
 const rates=settlements(history,symbol,o.confirmedAt,until,o.fundInterval);
 const events=[];
 for(const time of times){
  const found=history.filter(r=>Number(r.fundingTime)===time);
  if(found.length!==1||!rates.has(time)||!valid(found[0].fundingRate))throw Error("Ambiguous settlement");
  const rate=found[0].fundingRate;
  const matches=(o.settlements??[]).filter(x=>x.time===time);
  if(matches.length>1)throw Error("Duplicate stored settlement");
  const prior=matches[0];
  if(prior){
   if(!new D(prior.rate).eq(rate))throw Error("Changed settlement");
   events.push(prior);continue;
  }
  // Limit per pass. Long gaps require owner review, never unbounded fan-out.
  if(times.length>8)throw Error("Settlement gap");
  const candles=await request("/api/v3/market/candles",{category:productType,symbol,interval:"1m",type:"mark",endTime:time-1,limit:3});
  const bar=candles.filter(r=>Number(r[0])===time-60000);
  if(bar.length!==1||bar[0].length<5||!bar[0].slice(1,5).every(v=>valid(v)&&new D(v).gt(0)))throw Error("Missing mark");
  const [,open,hi,lo,mark]=bar[0];
  if(new D(lo).gt(D.min(open,mark))||new D(hi).lt(D.max(open,mark)))throw Error("Invalid mark");
  events.push({time,rate,mark});
 }
 const result={...o,settlements:events};
 if(signedFunding(result,until)===null)throw Error("Funding validation");
 return result;
}
