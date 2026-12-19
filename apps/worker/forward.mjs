// Prospective, read-only candle settlement. No private exchange API or order path.
import Decimal from "decimal.js";
import {capacity} from "./adaptive.mjs";
import {H4,revision,policies,costBps} from "../../packages/strategy/src/adaptive.mjs";
import {getMarket} from "./market.mjs";
const D=Decimal.clone({precision:40}),d=x=>new D(x),money=x=>d(x).toFixed(8,Decimal.ROUND_HALF_EVEN);
export const H=3600000;
const DAY=24*H,version="forward-4h-v1",prefix=m=>version+":"+m+":",scope=m=>["SPOT","FUTURES"].includes(m);
const lanes=m=>m==="SPOT"?["ADAPTIVE","SLOW_BREAKOUT"]:["ADAPTIVE","RANGE_RECLAIM","SLOW_BREAKOUT"];
const eventKey=(m,n)=>prefix(m)+"event:"+String(n).padStart(9,"0");
const number=x=>typeof x==="number"||typeof x==="string"&&x.trim()!==""?Number(x):NaN;
const finite=x=>Number.isFinite(x),positive=x=>finite(x)&&x>0;
const fresh=(q,now)=>Number.isSafeInteger(q?.quoteAt)&&q.quoteAt<=now&&now-q.quoteAt<=15000;
const newLane=()=>({equity:"100.00000000",peak:"100.00000000",gross:"0.00000000",fees:"0.00000000",execution:"0.00000000",funding:"0.00000000",stressNet:"0.00000000",
 wins:0,losses:0,flat:0,profit:"0.00000000",loss:"0.00000000",maxDrawdown:0,day:null,dayStart:"100.00000000",pausedDay:null,halted:false,position:null,lastReason:null});
function slotStart(t){return Math.floor(t/H4)*H4;}
function validSetup(c,q,market,cutoff){
 const r=policies[c?.policy];
 return r&&c.signalAt===cutoff&&c.holdHours===r.bars*4&&[1,-1].includes(c.side)&&(market!=="SPOT"||c.side===1)&&
  positive(c.reference)&&positive(c.stop)&&positive(c.volumeCapacity)&&positive(c.priorTurnover)&&
  c.side*(c.reference-c.stop)>0&&(r.target===null?c.target===null:positive(c.target)&&c.side*(c.target-c.reference)>0)&&
  positive(q.bid)&&positive(q.ask)&&q.ask>=q.bid&&Math.abs((q.bid+q.ask)/2/c.reference-1)<=.01&&
  c.reason!=="PRICE_MOVED_FROM_SETUP"&&costBps(market,q,c.holdHours);
}
// Freeze one decision per lane per observed four-hour slot. Even NO_SETUP is final.
export function selectForward(market,lane,account,snapshot,result,now){
 const cutoff=slotStart(now);
 if((Math.floor(now/H)+1)*H-now<=60000)return null;
 if(!snapshot||snapshot.market!==market||result?.revision!==revision||result.cutoff!==cutoff||
    result.checkedAt!==snapshot.checkedAt||!Number.isSafeInteger(snapshot.checkedAt)||now<snapshot.checkedAt||now-snapshot.checkedAt>15000)return null;
 const eligible=[];
 for(const q of snapshot.items.slice(0,4)){
  if(q.market!==market||!fresh(q,now))continue;
  for(const c of result.items?.[q.symbol]?.candidates??[]){
   if(!validSetup(c,q,market,cutoff)||lane==="ADAPTIVE"&&(c.reason!=="RESEARCH_EDGE"||!positive(c.score)||!result.modelDigest)||lane!=="ADAPTIVE"&&lane!==c.policy)continue;
   const cost=costBps(market,q,c.holdHours),cap=capacity(q,{...c,cost},account.equity);
   if(cap?.state!=="MODELED_ONLY")continue;
   eligible.push({symbol:q.symbol,market,policy:c.policy,side:c.side,reference:c.reference,stop:c.stop,target:c.target,holdHours:c.holdHours,
    decisionAt:now,observedAt:q.quoteAt,signalAt:cutoff,entryAt:(Math.floor(now/H)+1)*H,cursor:(Math.floor(now/H)+1)*H,
    regime:c.regime,features:c.features??null,modelDigest:result.modelDigest??null,modelDataEnd:result.modelDataEnd??null,score:c.score??null,prediction:c.prediction??null,quantity:cap.quantity,cost,
    fundInterval:q.fundInterval??null,fundingRate:q.fundingRate??null,orderRules:q.orderRules,priorTurnover:c.priorTurnover,volumeCapacity:c.volumeCapacity,depth:q.depth,bid:q.bid,ask:q.ask,entry:null});
  }
 }
 return eligible.sort((a,b)=>(lane==="ADAPTIVE"?b.score-a.score:b.priorTurnover-a.priorTurnover)||a.symbol.localeCompare(b.symbol)||a.policy.localeCompare(b.policy))[0]??null;
}
// Strictly complete closed candles in the requested interval. Never fill holes.
export function hourlyRows(raw,start,end){
 if(!Array.isArray(raw)||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start%H||end%H||start>=end||end-start>24*H)throw Error("INVALID_INTERVAL");
 const seen=new Map();
 for(const r of raw){
  if(!Array.isArray(r)||r.length<5)throw Error("INVALID_CANDLE");
  const b=r.slice(0,5).map(number),[t,o,h,l,c]=b;
  if(!Number.isSafeInteger(t)||t%H||t<=0)throw Error("INVALID_CANDLE");
  if(t<start||t>=end)continue;
  if(![o,h,l,c].every(positive)||h<Math.max(o,c)||l>Math.min(o,c))throw Error("INVALID_CANDLE");
  if(seen.has(t)&&seen.get(t).some((v,i)=>v!==b[i]))throw Error("CONFLICTING_CANDLE");
  seen.set(t,b);
 }
 const rows=[];
 for(let t=start;t<end;t+=H){if(!seen.has(t))throw Error("MISSING_CANDLE");rows.push(seen.get(t));}
 return rows;
}
export function settlements(raw,symbol,start,end,interval){
 if(!Array.isArray(raw)||![1,2,4,8,24].includes(interval))throw Error("FUNDING_UNAVAILABLE");
 const map=new Map(),step=interval*H;
 for(const r of raw){
  const time=number(r?.fundingTime),rate=number(r?.fundingRate);
  if(r?.symbol!==symbol||!Number.isSafeInteger(time)||!finite(rate)||Math.abs(rate)>.1)throw Error("INVALID_FUNDING");
  if(time<start||time>end)continue;
  if(time%step||map.has(time)&&map.get(time)!==rate)throw Error("FUNDING_SCHEDULE_CHANGED");
  map.set(time,rate);
 }
 for(let t=Math.ceil(start/step)*step;t<=end;t+=step)if(!map.has(t))throw Error("MISSING_FUNDING");
 return map;
}
function fill(p,price,direction){
 const friction=d(p.cost.spreadBps).add(p.cost.slippageBps).div(20000),tick=d(p.orderRules.priceTick);
 const units=d(price).mul(d(1).add(friction.mul(direction))).div(tick);
 return (direction>0?units.ceil():units.floor()).mul(tick);
}
function fee(p,price){return d(price).mul(p.quantity).mul(p.cost.feeBps).div(20000);}
function signed(p,price){return d(price).sub(p.entry).mul(p.side).mul(p.quantity);}
function liquidationValue(a,p,price){
 const exit=fill(p,price,-p.side);
 return d(a.equity).add(signed(p,exit)).sub(p.entryFee).sub(fee(p,exit)).sub(p.funding);
}
function markEquity(a,value,at){
 const day=Math.floor(at/DAY);
 if(a.day!==day){a.day=day;a.dayStart=a.lastMarked??a.equity;}
 a.peak=money(D.max(a.peak,value));
 const dd=d(a.peak).sub(value).div(a.peak).toNumber();
 a.maxDrawdown=Math.max(a.maxDrawdown,dd);
 if(dd>=.08)a.halted=true;
 if(d(value).lte(d(a.dayStart).mul(".98")))a.pausedDay=day;
 a.lastMarked=money(value);
}
function fund(p,rate,mark,uncertain){
 const amount=d(rate??0).mul(mark).mul(p.quantity).mul(p.side);
 p.funding=money(d(p.funding).add(uncertain?D.max(0,amount):amount));
}
function close(a,p,raw,reason,at){
 const exit=fill(p,raw,-p.side),gross=d(raw).sub(p.rawEntry).mul(p.quantity).mul(p.side);
 const exec=d(p.entry).sub(p.rawEntry).mul(p.side).add(d(raw).sub(exit).mul(p.side)).mul(p.quantity);
 const fees=d(p.entryFee).add(fee(p,exit)),net=gross.sub(exec).sub(fees).sub(p.funding);
 a.equity=money(d(a.equity).add(net));a.gross=money(d(a.gross).add(gross));a.execution=money(d(a.execution).add(exec));
 a.fees=money(d(a.fees).add(fees));a.funding=money(d(a.funding).add(p.funding));
 const stress=net.sub(exec).sub(fees).sub(d(p.funding).abs());
 a.stressNet=money(d(a.stressNet).add(stress));
 if(net.gt(0)){a.wins++;a.profit=money(d(a.profit).add(net));}else if(net.lt(0)){a.losses++;a.loss=money(d(a.loss).sub(net));}else a.flat++;
 a.position=null;markEquity(a,a.equity,at-1);a.lastReason=reason;
 return {kind:"CLOSE",at,symbol:p.symbol,policy:p.policy,side:p.side,decisionAt:p.decisionAt,entryAt:p.entryAt,rawEntry:p.rawEntry,entry:p.entry,exit:exit.toFixed(),
 quantity:p.quantity,reason,fullHours:p.fullHours??0,heldHourMfeBps:p.heldHourMfeBps??null,heldHourMaeBps:p.heldHourMaeBps??null,gross:money(gross),execution:money(exec),fees:money(fees),funding:p.funding,net:money(net),stressNet:money(stress),equity:a.equity};
}
// One complete future hourly observation. Intrabar ordering is unknown: stop
// takes precedence and uses the adverse market extreme, not a fictional exact stop fill.
export function advanceForward(a,b,mark,rates){
 const p=a.position,[t,o,h,l,c]=b;
 if(!p||p.cursor!==t||mark[0]!==t)throw Error("CURSOR_MISMATCH");
 const events=[],at=t+H;
 if(p.entry===null){
  const entry=fill(p,o,p.side),ef=fee(p,entry),notional=entry.mul(p.quantity);
  const risk=entry.sub(p.stop).abs().add(entry.mul(p.cost.totalBps).div(10000)).add(d(p.orderRules.priceTick).mul(2)).mul(p.quantity);
  if(a.halted||a.pausedDay===Math.floor(t/DAY)||entry.lte(0)||entry.sub(p.reference).abs().gt(d(p.reference).mul(".01"))||
     entry.sub(p.stop).mul(p.side).lte(0)||p.target!==null&&d(p.target).sub(entry).mul(p.side).lte(0)||
     notional.lt(p.orderRules.minAmount)||notional.add(ef).gt(d(a.equity).mul(".2"))||risk.gt(d(a.equity).mul(".005"))){
   a.position=null;a.lastReason="ENTRY_VETO";return [{kind:"ENTRY_VETO",at,symbol:p.symbol,policy:p.policy,decisionAt:p.decisionAt,rawOpen:o}];
  }
  p.entry=entry.toFixed();p.rawEntry=o;p.entryFee=money(ef);p.funding=money(0);
  if(p.market==="FUTURES"&&rates.has(t))fund(p,rates.get(t),mark[1],true);
  events.push({kind:"ENTRY",at:t,symbol:p.symbol,policy:p.policy,side:p.side,entry:p.entry,quantity:p.quantity,decisionAt:p.decisionAt});
 }
 const adverse=p.side>0?l:h,stop=p.side>0?Math.min(l,mark[3])<=p.stop:Math.max(h,mark[2])>=p.stop;
 const target=p.target!==null&&(p.side>0?Math.min(h,mark[2])>=p.target:Math.max(l,mark[3])<=p.target);
 // Exit at the adverse extreme when stop or portfolio breaker is encountered;
 // this deliberately overstates possible loss on an ambiguous hourly path.
 if(p.market==="FUTURES"&&rates.has(at))fund(p,rates.get(at),mark[4],true);
 const adverseMark=p.side>0?Math.min(adverse,mark[3]):Math.max(adverse,mark[2]);
 markEquity(a,liquidationValue(a,p,adverseMark),t);
 const breaker=a.halted||a.pausedDay===Math.floor(t/DAY);
 if(stop||breaker||target||at>=p.entryAt+p.holdHours*H){
  events.push(close(a,p,stop||breaker?adverse:target?p.target:c,stop?"STOP":breaker?"RISK_BREAKER":target?"TARGET":"TIME_EXIT",at));return events;
 }
 // Excursion attribution uses only fully held hours; the exit hour may
 // contain prices after the exit and cannot prove missed profit.
 const favorable=p.side>0?h:l;
 p.fullHours=(p.fullHours??0)+1;
 p.heldHourMfeBps=Math.max(p.heldHourMfeBps??0,p.side*(favorable/p.rawEntry-1)*10000);
 p.heldHourMaeBps=Math.max(p.heldHourMaeBps??0,-p.side*(adverse/p.rawEntry-1)*10000);
 // Full interval was held, so signed funding credit is now supported.
 if(p.market==="FUTURES"&&rates.has(at)&&d(rates.get(at)).mul(p.side).lt(0))fund(p,rates.get(at),mark[4],false);
 markEquity(a,liquidationValue(a,p,c),at-1);
 p.cursor=at;return events;
}
async function loadBars(p,end,request){
 const start=p.cursor,params={category:p.market==="SPOT"?"SPOT":"USDT-FUTURES",symbol:p.symbol,interval:"1H",limit:(end-start)/H+2,endTime:end-1};
 const fetch=type=>request("/api/v3/market/candles",{...params,type}).then(raw=>hourlyRows(raw,start,end));
 if(p.market==="SPOT"){const b=await fetch("market");return [b,b,new Map()];}
 const [b,m,r]=await Promise.all([fetch("market"),fetch("mark"),request("/api/v2/mix/market/history-fund-rate",{symbol:p.symbol,productType:"USDT-FUTURES",pageSize:100,pageNo:1})]);
 return [b,m,settlements(r,p.symbol,start,end,p.fundInterval)];
}
export async function forwardTick(storage,market,snapshot,result,request=getMarket,clock=Date.now){
 if(!scope(market))throw Error("Invalid market");
 const key=prefix(market)+"state",prior=await storage.get(key),now=clock(),slot=slotStart(now);
 if(!prior&&(!snapshot||!result))return;
 const state=prior??{version,market,startSlot:slot,lastSlot:null,modelDigest:result?.modelDigest??null,seq:0,missingSlots:0,lanes:Object.fromEntries(lanes(market).map(k=>[k,newLane()]))};
 const writes={},record=(lane,event)=>{writes[eventKey(market,++state.seq)]={seq:state.seq,lane,recordedAt:clock(),...event};};
 const decisionAt=clock(),currentSlot=slotStart(decisionAt);
 if(currentSlot>=state.startSlot&&currentSlot<state.startSlot+90*DAY&&(state.lastSlot===null||currentSlot>state.lastSlot)){
  state.missingSlots+=state.lastSlot===null?0:(currentSlot-state.lastSlot)/H4-1;
  for(const [lane,a] of Object.entries(state.lanes)){
   const reason=a.position?"POSITION_BUSY":a.halted?"DRAWDOWN_HALTED":a.pausedDay===Math.floor(decisionAt/DAY)?"DAILY_LOSS_PAUSE":
    (Math.floor(decisionAt/H)+1)*H-decisionAt<=60000?"DECISION_TOO_LATE":
    !snapshot||!result?"SCAN_UNAVAILABLE":result.modelDigest!==state.modelDigest&&lane==="ADAPTIVE"?"FROZEN_MODEL_CHANGED":null;
   const selected=reason?null:selectForward(market,lane,a,snapshot,result,decisionAt);
   if(selected){a.position=selected;a.lastReason="PENDING_MODEL_ENTRY";record(lane,{kind:"DECISION",at:decisionAt,slot:currentSlot,candidate:selected});}
   else {const why=reason??"NO_ELIGIBLE_FRESH_SETUP";if(!a.position)a.lastReason=why;record(lane,{kind:"NO_TRADE",at:decisionAt,slot:currentSlot,reason:why});}
  }
  state.lastSlot=currentSlot;
 }
 // Per-tick reuse identical futures requests across independent lanes.
 const cache=new Map(),cached=(path,params)=>{const k=JSON.stringify([path,params]);if(!cache.has(k))cache.set(k,Promise.resolve().then(()=>request(path,params)));return cache.get(k);};
 for(const [lane,a] of Object.entries(state.lanes)){
  const p=a.position,end=p?Math.min(Math.floor((now-60000)/H)*H,p.cursor+24*H):0;
  if(!p||end<=p.cursor)continue;
  let input;
  try{input=await loadBars(p,end,cached);}catch(e){
   const reason=/^[A-Z_]+$/.test(e?.message??"")?e.message:"OBSERVATION_UNAVAILABLE";
   if(a.lastReason!==reason){a.lastReason=reason;record(lane,{kind:"DATA_BLOCK",at:now,symbol:p.symbol,cursor:p.cursor,reason});}
   continue;
  }
  const [b,m,r]=input;
  for(let i=0;i<b.length&&a.position;i++){
   const active=a.position,events=advanceForward(a,b[i],m[i],r);
   record(lane,{kind:"CANDLE",at:b[i][0]+H,symbol:active.symbol,decisionAt:active.decisionAt,marketBar:b[i],markBar:market==="FUTURES"?m[i]:null,
    fundingAtOpen:r.get(b[i][0])??null,fundingAtClose:r.get(b[i][0]+H)??null,markedEquity:a.lastMarked??a.equity,drawdown:a.maxDrawdown});
   for(const event of events)record(lane,event);
  }
  if(a.position)a.lastReason="OPEN_MODEL";
 }
 // A slow settlement read must not allow an unpersisted forecast to cross
 // its proposed entry boundary. Leave a publication margin before commit.
 state.checkedAt=clock();
 for(const [k,event] of Object.entries(writes)){
  if(event.kind!=="DECISION"||event.candidate.entryAt-state.checkedAt>60000)continue;
  const a=state.lanes[event.lane];
  if(a.position!==event.candidate)throw Error("Unexpected decision state");
  a.position=null;a.lastReason="DECISION_TOO_LATE";
  writes[k]={seq:event.seq,lane:event.lane,recordedAt:state.checkedAt,kind:"NO_TRADE",at:event.at,slot:event.slot,reason:a.lastReason};
 }
 await storage.put({...writes,[key]:state});
}
export async function forwardPage(storage,market,before,includeEvents=true){
 if(!scope(market))throw Error("Invalid market");
 const p=prefix(market),options={prefix:p+"event:",reverse:true,limit:24};
 if(before!==null)options.end=eventKey(market,before);
 const state=await storage.get(p+"state")??null;
 const summaries=state?Object.fromEntries(Object.entries(state.lanes).map(([k,a])=>{
  const n=a.wins+a.losses+a.flat,net=d(a.equity).sub(100);
  return [k,{...a,trades:n,net:money(net),returnPct:net.toNumber(),expectancy:n?money(net.div(n)):null,profitFactor:d(a.loss).gt(0)?d(a.profit).div(a.loss).toNumber():null,
   winRate:n?a.wins/n:null,sharpe:null,approval:"RESEARCH_ONLY"}];
 })):null;
 return {version,status:"RESEARCH_ONLY",notice:"Independent hypothetical 100 USDT lanes; closed hourly candles, modeled fills and costs. Not exchange orders, paper acceptance, or an independent stress replay.",state:state?{...state,lanes:summaries}:null,events:includeEvents?[...(await storage.list(options)).values()]:[]};
}
