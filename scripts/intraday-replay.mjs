// Offline diagnostic. No environment secrets, network calls, model promotion or order submission.
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import Decimal from "decimal.js";
import {capitalAmount} from "../packages/strategy/src/capital.mjs";
import {intradayPlan,HOUR,HISTORY} from "../apps/worker/intraday.mjs";
import {costRank,addProfit,sessionStats,profitLocked,dailyProfit} from "../apps/worker/demo-profit.mjs";
import {scanPool,closeDeadline} from "../apps/worker/demo-scan.mjs";
Decimal.set({precision:40,rounding:Decimal.ROUND_DOWN});
const D=x=>new Decimal(x),category="USDT-FUTURES";
const day=t=>new Date(t).toISOString().slice(0,10);
const canonical=x=>x&&typeof x==="object"?Array.isArray(x)?x.map(canonical):Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
export const costs={BASE:{halfSpread:"0.00025",slip:"0.001",feeMult:1},STRESS:{halfSpread:"0.0005",slip:"0.002",feeMult:2}};
export function dataset(directory){
 const read=f=>JSON.parse(fs.readFileSync(path.join(directory,f),"utf8")),m=read("manifest.json");
 if(m.schema!=="FUTURES_HOURLY_MANIFEST_V1"||!m.universe?.length||new Set(m.universe).size!==m.universe.length||
    ![m.start,m.evaluationStart,m.end].every(n=>Number.isSafeInteger(n)&&!(n%HOUR))||
    m.end>Date.now()||m.start+HISTORY*HOUR>m.evaluationStart||m.evaluationStart>=m.end)throw Error("Invalid hourly manifest");
 const markets=m.universe.map(symbol=>{
  if(!/^[A-Z0-9]{2,24}USDT$/.test(symbol))throw Error("Invalid symbol");
  const {sha256,...d}=read(symbol+".json"),i=d.instrument;
  const hash=createHash("sha256").update(JSON.stringify(canonical(d))).digest("hex");
  if(hash!==sha256||m.hashes[symbol]!==hash||d.schema!=="FUTURES_HOURLY_V1"||d.start!==m.start||d.end!==m.end||d.symbol!==symbol||
     i.symbol!==symbol||i.symbolStatus!=="normal"||i.quoteCoin!=="USDT"||i.symbolType!=="perpetual"||i.isRwa==="YES"||
     !i.supportMarginCoins?.includes("USDT")||Number(i.minLever)>1||Number(i.maxLever)<1)throw Error("Unverified contract or digest "+symbol);
  for(const series of [d.market,d.mark]){
   if(series.length!==(m.end-m.start)/HOUR||series.some(([t,o,h,l,c,v],j)=>t!==m.start+j*HOUR||
    ![o,h,l,c].every(x=>D(x).isFinite()&&D(x).gt(0))||!D(v).isFinite()||D(v).lt(0)||
    D(h).lt(Decimal.max(o,c))||D(l).gt(Decimal.min(o,c))))throw Error("Invalid bars "+symbol);
  }
  const interval=Number(i.fundInterval)*HOUR,first=Math.floor(m.start/interval)*interval+interval;
  if(![1,2,4,8,24].includes(Number(i.fundInterval))||d.funding.length!==Math.floor((m.end-first)/interval)+1||
     d.funding.some(([ts,r],k)=>ts!==first+k*interval||!D(r).isFinite()||D(r).abs().gt(".1")))throw Error("Invalid funding "+symbol);
  const instrument={symbol,category,status:"online",type:"perpetual",instrumentType:"crypto",quoteCoin:"USDT",takerFeeRate:i.takerFeeRate,
   minOrderQty:i.minTradeNum,minOrderAmount:i.minTradeUSDT,quantityMultiplier:i.sizeMultiplier,
   priceMultiplier:D(i.priceEndStep).times(D(10).pow(-Number(i.pricePlace))).toFixed(),maxOrderQty:i.maxOrderQty,maxMarketOrderQty:i.maxMarketOrderQty};
  return {symbol,instrument,market:d.market,mark:d.mark,funding:new Map(d.funding),interval};
 });
 return {m,markets};
}
// No historical book: prior turnover, synthetic depth, spread and adverse execution.
// Current bar contributes only its open before selection. Funding feature lags settlement.
function snapshot(a,j,now,c,priorOnly){
 const prev=a.market.slice(j-24,j),px=D(priorOnly?prev.at(-1)[4]:a.market[j][1]),volume=prev.reduce((v,r)=>v+Number(r[4])*Number(r[5]),0);
 const depth=D(Math.min(...prev.map(r=>Number(r[5])))).times(".005").toFixed();
 const rate=a.funding.get(Math.floor((now-1)/a.interval)*a.interval);
 return {symbol:a.symbol,category,bid1Price:px.times(D(1).minus(c.halfSpread)).toFixed(),ask1Price:px.times(D(1).plus(c.halfSpread)).toFixed(),
  bid1Size:depth,ask1Size:depth,turnover24h:volume,fundingRate:rate,ts:now};
}
export function exitTrade(a,j,plan,c,endAt=Infinity){
 const long=plan.side==="buy",sign=long?1:-1,q=D(plan.qty),fee=D(a.instrument.takerFeeRate).times(c.feeMult);
 const friction=D(c.halfSpread).plus(c.slip);
 const tick=a.instrument.priceMultiplier;
 const adverse=(p,dir)=>c.tickRounding?D(p).div(tick)[dir>0?"ceil":"floor"]().times(tick):p;
 const entry=adverse(D(a.market[j][1]).times(D(1).plus(friction.times(sign))),sign);
 if(c.tickRounding&&(entry.times(q).lt(a.instrument.minOrderAmount)||
   (long?entry.lte(plan.stopLoss):entry.gte(plan.stopLoss))))return null;
 if(long?entry.gt(plan.price):entry.lt(plan.price))return null;
 const deadline=c.holdHours?plan.signalAt+c.holdHours*HOUR:closeDeadline(plan.style,plan.signalAt);
 let funding=D(0),exit,reason,k,at,reference,stop=D(plan.stopLoss),lockAt=null;
 const audit=c.exitAudit?{heldBars:0,maxNet:null,minNet:null,lockAt:null}:null;
 const initialRisk=entry.minus(stop).abs();
 for(k=j;k<a.market.length;k++){
  const [t,open,high,low,close]=a.mark[k],end=t+(a.span??HOUR);
  const stopped=long?D(low).lte(stop):D(high).gte(stop);
  const target=long?D(high).gte(plan.takeProfit):D(low).lte(plan.takeProfit);
  const due=end>=deadline||end>=endAt||k===a.market.length-1;
  const charge=D(a.funding.get(end)??0).times(q).times(close).times(-sign);
  // Stop wins all ambiguous bars. Do not award a funding credit on uncertain intrabar exits.
  funding=funding.plus(stopped||target?Decimal.min(0,charge):charge);
  if(c.trace&&!stopped&&!target&&!due)c.trace(end,entry,D(close),funding);
  if(!stopped&&!target&&!due){
   // Use only a fully held, completed bar. Exit-bar extrema may follow
   // an actual exit; neither an audit nor adaptive stop may use them.
   const market=a.market[k],marketClose=D(market[4]),markClose=D(close);
   if(audit){
    const favorable=long?Decimal.min(high,market[2]):Decimal.max(low,market[3]);
    const adversePrice=long?Decimal.min(low,market[3]):Decimal.max(high,market[2]);
    const netAt=anchor=>{
     const p=adverse(anchor.times(D(1).minus(friction.times(sign))),-sign);
     return p.minus(entry).times(sign).times(q).minus(entry.plus(p).times(q).times(fee)).plus(funding);
    };
    const best=netAt(favorable),worst=netAt(adversePrice);
    audit.heldBars++;
    audit.maxNet=audit.maxNet===null?best:Decimal.max(audit.maxNet,best);
    audit.minNet=audit.minNet===null?worst:Decimal.min(audit.minNet,worst);
   }
   // One fixed challenger: after a completed close advances at least one
   // initial R, ratchet to a cost-covering anchor. Effective NEXT bar.
   // No future funding credit; adverse gaps still lose money.
   if(c.profitLock&&lockAt===null&&initialRisk.gt(0)){
    const confirmed=long?Decimal.min(marketClose,markClose):Decimal.max(marketClose,markClose);
    if(confirmed.minus(entry).times(sign).gte(initialRisk)){
     const debit=Decimal.max(0,funding.neg()).div(q),one=D(1),priceTick=D(tick);
     const needed=long?entry.times(one.plus(fee)).plus(debit).div(one.minus(fee)):
      entry.times(one.minus(fee)).minus(debit).div(one.plus(fee));
     const anchor=long?needed.plus(priceTick).div(one.minus(friction)):needed.minus(priceTick).div(one.plus(friction));
     const floor=adverse(anchor,sign);
     if(floor.gt(0)&&floor.minus(stop).times(sign).gt(0)&&confirmed.minus(floor).times(sign).gt(0)&&D(plan.takeProfit).minus(floor).times(sign).gt(0)){
      stop=floor;lockAt=end;
     }
    }
   }
   continue;
  }
  const anchor=stopped?(long?Decimal.min(open,stop):Decimal.max(open,stop)):target?D(plan.takeProfit):D(a.market[k][4]);
  const worst=stopped&&c.worstStop?(long?Decimal.min(anchor,a.market[k][3],low):Decimal.max(anchor,a.market[k][2],high)):anchor;
  reference=worst;
  exit=adverse(worst.times(D(1).minus(friction.times(sign))),-sign);at=end;
  reason=stopped?(lockAt===null?"STOP":"LOCKED_STOP"):target?"TARGET":end>=deadline?"TIME":"END";break;
 }
 const gross=exit.minus(entry).times(sign).times(q),fees=entry.plus(exit).times(q).times(fee);
 return {symbol:a.symbol,side:plan.side,qty:plan.qty,entryAt:plan.signalAt,at,reason,entry:entry.toFixed(),exit:exit.toFixed(),
  ...(c.trace?{reference:reference.toFixed()}:{}),
  ...(audit?{exitAudit:{heldBars:audit.heldBars,maxNet:audit.maxNet?.toFixed()??null,minNet:audit.minNet?.toFixed()??null,lockAt}}:{}),
  gross:gross.toFixed(),fee:fees.toFixed(),funding:funding.toFixed(),net:gross.minus(fees).plus(funding).toFixed()};
}
// Breadth compares two already closed UTC hourly candles per instrument.
export function breadthDirection(markets,j){
 if(!markets.length||j<25)throw Error("Insufficient breadth history");
 const counts={buy:0,sell:0};
 for(const a of markets){
  const move=D(a.market[j-1][4]).cmp(a.market[j-25][4]);
  if(move)counts[move>0?"buy":"sell"]++;
 }
 return ["buy","sell"].find(side=>counts[side]*3>=2*markets.length)??null;
}
export function replay({m,markets},budget,scenario,limit=3,policy=null){
 if(!capitalAmount(budget)||!Object.hasOwn(costs,scenario)||![1,2,3].includes(limit))throw Error("Invalid replay parameters");
 if(policy&&(![2,3,4,5].includes(policy.holdHours)||typeof policy.breadth!=="boolean"||typeof policy.worstStop!=="boolean"))throw Error("Unknown replay policy");
 const c=policy?{...costs[scenario],tickRounding:true,holdHours:policy.holdHours,worstStop:policy.worstStop}:costs[scenario],configs=markets.map(a=>({symbol:a.symbol,category,marginMode:"isolated",leverage:"1"}));
 const bySymbol=new Map(markets.map(a=>[a.symbol,a])),ledger=[],attempts={},skips={};
 let cash=D(budget),summary=null,daily=null,nextAt=m.evaluationStart,halt=null;
 for(let now=m.evaluationStart;now<m.end;now+=HOUR){
  if(now<nextAt||(attempts[day(now)]||0)>=limit)continue;
  const j=(now-m.start)/HOUR;
  const side=policy?.breadth?breadthDirection(markets,j):null;
  if(policy?.breadth&&!side){skips.mixed=(skips.mixed||0)+1;continue;}
  const pool=scanPool(markets.map(a=>a.instrument),markets.map(a=>snapshot(a,j,now,c,!!policy)),configs,budget,cash,now);
  const candidates=[];
  for(const row of pool.ready.slice(0,3)){
   const a=bySymbol.get(row.symbol),plan=intradayPlan(row.ticker,row.instrument,a.market.slice(j-HISTORY,j),budget,cash,now);
   if(plan.side&&side&&plan.side!==side)skips.opposed=(skips.opposed||0)+1;
   else if(plan.side)candidates.push({plan,a});
   else skips[plan.reason]=(skips[plan.reason]||0)+1;
  }
  if(!candidates.length)continue;
  const {plan,a}=candidates.sort(costRank)[0];
  attempts[day(now)]=(attempts[day(now)]||0)+1;
  const trade=exitTrade(a,j,plan,c,m.end);
  if(!trade){if(policy)skips.unfilled=(skips.unfilled||0)+1;continue;}
  if(policy&&D(trade.qty).times(trade.entry).times(D(1).plus(D(a.instrument.takerFeeRate).times(c.feeMult))).gt(cash))
   throw Error("Insufficient cash");
  ledger.push(trade);cash=cash.plus(trade.net);summary=addProfit(summary,trade);
  daily=dailyProfit(daily,trade.at,trade);
  if(!cash.minus(budget).eq(summary.net)||!D(summary.gross).minus(summary.fee).plus(summary.funding).eq(summary.net))throw Error("Unbalanced replay");
  if(profitLocked(daily,budget)||profitLocked(summary,budget)){halt=trade.at;break;}
  // Allow a full reconciliation interval before the next hourly scan.
  nextAt=trade.at+HOUR;
 }
 return {budget,scenario,limit,ending:cash.toFixed(),net:summary?.net??"0",trades:ledger.length,wins:summary?.wins??0,
  ...sessionStats(summary,budget),fees:summary?.fee??"0",funding:summary?.funding??"0",
  daysWithMultipleEntries:Object.values(attempts).filter(n=>n>=2).length,halt,skips,ledger};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [dir,out,...amounts]=process.argv.slice(2);
 if(!amounts.length)throw Error("Provide cache directory, output file and one or more exact budgets");
 const data=dataset(dir),runs=amounts.flatMap(b=>Object.keys(costs).map(s=>replay(data,b,s)));
 const windows=[];
 for(const budget of amounts)for(const scenario of Object.keys(costs)){
  for(let t=data.m.evaluationStart;t+120*HOUR<=data.m.end;t+=120*HOUR){
   const end=t+120*HOUR, {ledger,skips,...result}=replay({...data,m:{...data.m,evaluationStart:t,end}},budget,scenario);
   windows.push({start:t,end,...result});
  }
 }
 fs.writeFileSync(out,JSON.stringify({windows,schema:"INTRADAY_DEMO_V1",source:data.m,costs,runs,
  limitations:"Previously observed 60-day period. Three highest prior turnover eligible markets, current contract rules and synthetic depth/quotes. Taker fees and adverse execution on both sides. Historical mark triggers and funding, no actual order book, network delays, exchange capacity or liquidation. One position, 3 daily attempts, continuous stop after two losses or 2% loss. No restart after a halt in each run. Separate 5-day windows reset to the same starting capital, flatten at their boundary and must not be summed as one portfolio. This is a trading diagnostic, not a performance forecast."},null,2)+"\n");
 console.table(runs.map(({budget,scenario,trades,wins,net,returnPct,daysWithMultipleEntries,halt})=>({budget,scenario,trades,wins,net,returnPct,daysWithMultipleEntries,halt})));
}
