import {signedFunding,validInterval,withSettlements} from "./paper-funding.mjs";
import Decimal from "decimal.js";
import {getMarket,closedCandles} from "./market.mjs";
import {scanPool,stylePlan,closeDeadline,validFuture,styleChoices} from "./demo-scan.mjs";
import {spotPool,spotPlan,spotMarket,spotBars,spotReview,spotStatus,spotScanCoverage} from "./demo-spot.mjs";
import {ensembleStatus,ensembleReview,scanCoverage} from "./demo-ensemble.mjs";
import {costRank,addProfit,dailyProfit,profitLocked} from "./demo-profit.mjs";
import {reviewDemoSetup} from "./demo-ai.mjs";
import {portfolioBlock} from "./demo-risk.mjs";
import {isEntryWindow} from "../../packages/strategy/src/index.ts";
const D=x=>new Decimal(x),cat="USDT-FUTURES",minute=60000;
export const paperModes=["SPOT","AUTO"];
export const paperActive=p=>!!(p?.enabled||p?.position);
export const paperModels=(mode,now=Date.now())=>mode==="SPOT"?spotStatus(now):{state:spotStatus(now).state==="CANDIDATE"&&ensembleStatus(undefined,now).state==="CANDIDATE"?"CANDIDATE":"WAIT_MARKET_VALIDATION",spot:spotStatus(now),futures:ensembleStatus(undefined,now)};
export function paperStart(previous,settings,now){
 const day=new Date(now).toISOString().slice(0,10),daily=previous?.daily?.day===day?{...previous.daily,budget:Decimal.min(D(previous.daily.budget),D(settings.budget)).toFixed()}:{...dailyProfit(null,now),budget:settings.budget,attempts:0};
 if(portfolioBlock(previous?.trades,null,settings.budget,now)||daily.attempts>=3||profitLocked(daily,daily.budget))throw Error("DEMO_PAPER_DAILY_RISK_LOCKED");
 return {enabled:true,settings,status:"WAIT",reason:"Public market paper simulation; no exchange orders",cash:settings.budget,equity:settings.budget,position:null,daily,summary:null,trades:previous?.trades||[],seen:{},cooldownUntil:0,lastAIAt:previous?.lastAIAt||0,updatedAt:now};
}
export function paperStop(p,now){return {...p,enabled:false,status:p.position?"MONITOR_ONLY":"OFF",reason:p.position?"New entries stopped; paper position remains monitored":"Paper bot stopped",updatedAt:now};}
export function paperEntry(p,plan,t,fee,now,id,fundInterval=null){
 const isSpot=plan.market==="SPOT",long=plan.side==="buy",q=D(plan.qty),ts=Number(t?.ts);
 if(!["SPOT","FUTURES"].includes(plan.market)||!validFuture(plan.symbol)||!["buy","sell"].includes(plan.side)||isSpot&&!long||p.position||!p.enabled||!q.isFinite()||!q.gt(0)||t?.symbol!==plan.symbol||(!isSpot&&t.category!==cat)||!Number.isSafeInteger(ts)||ts>now||now-ts>15000)return null;
 const bid=D(isSpot?t.bidPr:t.bid1Price),ask=D(isSpot?t.askPr:t.ask1Price),depth=D(isSpot?(long?t.askSz:t.bidSz):(long?t.ask1Size:t.bid1Size)),px=(long?ask:bid).times(long?"1.001":".999"),rate=Decimal.max(D(fee),D(".001")),notional=q.times(px),entryFee=notional.times(rate);
 if(![bid,ask,depth,px,rate].every(v=>v.isFinite())||!bid.gt(0)||ask.lt(bid)||depth.lt(q)||!px.gt(0)||(long?px.gt(plan.price):px.lt(plan.price))||rate.gt(".01")||notional.plus(entryFee).gt(p.cash)||long&&(px.gte(plan.takeProfit)||px.lte(plan.stopLoss))||!long&&(px.lte(plan.takeProfit)||px.gte(plan.stopLoss)))return null;
 if(!isSpot&&!validInterval(fundInterval))return null;
 const position={...plan,policy:p.settings.marketType==="SPOT"&&p.settings.technicalTest===true?"RULE_TEST":"RESEARCH",clientOid:id,entryPrice:px.toFixed(),entryFee:entryFee.toFixed(),margin:notional.toFixed(),feeRate:rate.toFixed(),fundInterval:isSpot?null:fundInterval,settlements:[],confirmedAt:now};
 return {...p,position,cash:D(p.cash).minus(notional).minus(entryFee).toFixed(),equity:D(p.cash).minus(entryFee).toFixed(),daily:{...p.daily,attempts:p.daily.attempts+1},status:"MONITORING",reason:"Simulated entry at public quote plus slippage",updatedAt:now};
}
export function paperMark(p,t,now){
 const o=p.position;if(!o)return p;
 if(o.pendingExit){t=o.pendingExit.quote;now=o.pendingExit.at;}
 const unavailable={...p,equity:null,markAt:null,unrealized:null,status:"WAIT",updatedAt:now};
 if(t?.symbol!==o.symbol)return {...unavailable,reason:"Missing matching paper quote"};
 const spot=o.market==="SPOT",long=o.side==="buy";
 if(!spot&&t.category!==cat)return {...unavailable,reason:"Paper futures quote category mismatch",updatedAt:now};
 const bid=Number(spot?t.bidPr:t.bid1Price),ask=Number(spot?t.askPr:t.ask1Price),ts=Number(t.ts),depth=Number(spot?(long?t.bidSz:t.askSz):(long?t.bid1Size:t.ask1Size));
 if(!Number.isSafeInteger(ts)||ts<o.confirmedAt||ts>now||now-ts>15000||!Number.isFinite(bid)||!Number.isFinite(ask)||bid<=0||ask<bid||!Number.isFinite(depth)||depth<Number(o.qty))return {...unavailable,reason:"Paper position: fresh executable exit quote unavailable",updatedAt:now};
 if(D(spot?(long?t.bidSz:t.askSz):(long?t.bid1Size:t.ask1Size)).lt(o.qty))return {...unavailable,reason:"Insufficient exit depth",updatedAt:now};
 const px=D(spot?(long?t.bidPr:t.askPr):(long?t.bid1Price:t.ask1Price)).times(long?".999":"1.001"),q=D(o.qty);
 const gross=px.minus(o.entryPrice).times(q).times(long?1:-1),exitFee=px.times(q).times(o.feeRate);
 const due=closeDeadline(o.style,o.confirmedAt),trigger=long?px.lte(o.stopLoss)||px.gte(o.takeProfit):px.gte(o.stopLoss)||px.lte(o.takeProfit);
 const funding=signedFunding(o,now);
 if(funding===null){
  const snapshot={symbol:t.symbol,category:t.category,ts:t.ts,bid1Price:t.bid1Price,ask1Price:t.ask1Price,bid1Size:t.bid1Size,ask1Size:t.ask1Size};
  const position=trigger||now>=due?{...o,pendingExit:{at:now,quote:snapshot}}:o;
  return {...unavailable,position,status:"FUNDING_PENDING",reason:"Settlement evidence required before recognizing paper P&L",updatedAt:now};
 }
 const net=gross.minus(o.entryFee).minus(exitFee).plus(funding),equity=D(p.cash).plus(o.margin).plus(gross).minus(exitFee).plus(funding);
 if(!trigger&&now<due&&equity.gt(0))return {...p,equity:equity.toFixed(),markAt:ts,unrealized:net.toFixed(),status:"MONITORING",reason:"Paper position; software exit checks, not exchange TP/SL",updatedAt:now};
 const trade={positionId:o.clientOid,policy:o.policy||"RESEARCH",market:o.market,symbol:o.symbol,style:o.style,side:o.side,qty:o.qty,entryPrice:o.entryPrice,avgPrice:px.toFixed(),gross:gross.toFixed(),fee:D(o.entryFee).plus(exitFee).toFixed(),funding:funding.toFixed(),net:net.toFixed(),at:now,simulation:true,fundingSource:spot?"NONE":"SIGNED_RATE_PREVIOUS_MINUTE_MARK",fundingEvents:o.settlements??[],scheduleSource:o.scheduleSource??"ENTRY"};
 const daily={...p.daily,...dailyProfit(p.daily,now,trade)},summary=addProfit(p.summary,trade),enabled=p.enabled&&!profitLocked(daily,daily.budget)&&daily.attempts<3&&equity.gt(0);
 return {...p,enabled,position:null,markAt:null,cash:equity.toFixed(),equity:equity.toFixed(),unrealized:null,daily,summary,trades:[...p.trades,trade].slice(-100),cooldownUntil:now+(net.lt(0)?600000:180000),status:enabled?"WAIT":"STOPPED",reason:"Simulated exit; fees and adverse funding modeled, no exchange fill",updatedAt:now};
}
const publicMarket=(market,kind,symbol,style)=>market==="SPOT"?spotMarket(kind,symbol,style):getMarket("/api/v3/market/"+kind,{category:cat,...(symbol?{symbol}:{}),...(kind==="candles"?{interval:style==="DAY"?"5m":"1m",type:"market",limit:360}:{})});
const review=(plan,now,budget)=>plan.market==="SPOT"?spotReview(plan.features,now,budget):ensembleReview(plan.features,undefined,now,budget);
export async function paperTick(env,p,persist,clock=Date.now,market=publicMarket,ai=reviewDemoSetup,settle=withSettlements){
 if(!paperActive(p))return;
 const update=async patch=>{p={...p,...patch,updatedAt:clock()};await persist(p);};
 try{
  const now=clock(),day=new Date(now).toISOString().slice(0,10);
  if(!p.position?.pendingExit&&p.daily.day!==day)await update({daily:{...dailyProfit(null,now),attempts:0,budget:p.settings.budget}});
  if(p.position){
   const pending=p.position.pendingExit;
   const quote=pending?.quote??(await market(p.position.market,"tickers",p.position.symbol)).find(x=>x.symbol===p.position.symbol);
   const at=pending?.at??clock();
   const marked=paperMark(p,quote,at);
   if(marked.status!=="FUNDING_PENDING"||!quote||quote.symbol!==p.position.symbol){await persist(marked);return;}
   // Save a triggered exit quote before any public request. Never reprice a pending close.
   await persist(marked);
   let position;
   try{position=await settle(marked.position,at);}catch{return;}
   const closed=paperMark({...marked,position},quote,at);
   if(!closed.position&&closed.daily.day!==day)
    closed.daily={...dailyProfit(null,now),attempts:0,budget:p.settings.budget};
   await persist(closed);return;
  }
  if(portfolioBlock(p.trades,p.summary,p.settings.budget,now)||p.daily.attempts>=3||profitLocked(p.daily,p.daily.budget)||D(p.cash).lte(0)){await update({enabled:false,status:"STOPPED",reason:"Paper portfolio or daily risk limit"});return;}
  if(p.cooldownUntil>now){await update({status:"WAIT",reason:"Paper post-trade cooldown"});return;}
  const technical=p.settings.marketType==="SPOT"&&p.settings.technicalTest===true;
  const fixed=p.settings.fixedSymbol,markets=p.settings.marketType==="SPOT"?["SPOT"]:["SPOT","FUTURES"],candidates=[],seen={...p.seen},scan={};
  const covered=technical?{}:Object.fromEntries(markets.map(m=>[m,m==="SPOT"?spotScanCoverage(p.settings.budget,now):scanCoverage(p.settings.budget,undefined,now)]));
  const usable=m=>Object.keys(covered[m]).some(symbol=>!fixed||symbol===fixed);
  if(!technical&&!markets.every(usable)){await update({status:"WAIT",scan:{},candidateCount:0,selectedSymbol:null,selectedStyle:null,economics:null,mlReview:null,reason:p.settings.marketType==="AUTO"?"Auto requires independently validated current-revision Spot and Futures coverage for the selected scope":"No validated current-revision model for selected Spot scope"});return;}
  if(!isEntryWindow(now,120)){await update({status:"WAIT",reason:"Outside entry window"});return;}
  if(!technical&&now-p.lastAIAt<300000){await update({status:"WAIT",reason:"AI review cooldown"});return;}
  for(const m of markets){
   const i=(await market(m,"instruments",fixed)).filter(x=>technical||Object.hasOwn(covered[m],x.symbol)),t=(await market(m,"tickers",fixed)).filter(x=>technical||Object.hasOwn(covered[m],x.symbol)),at=clock(),cap=Decimal.min(D(p.cash),D(p.settings.budget)).toFixed();
   // Paper futures assumes isolated 1x, never touches account configuration.
   const pool=m==="SPOT"?spotPool(i,t,cap,at,fixed):scanPool(i,t,i.map(x=>({category:cat,symbol:x.symbol,marginMode:"isolated",leverage:"1"})),cap,cap,at,fixed).ready.map(x=>({...x,market:m}));
   scan[m]=pool.length;
   const batch=[...pool].sort((a,b)=>(seen[m+":"+a.symbol]||0)-(seen[m+":"+b.symbol]||0)||b.volume-a.volume).slice(0,2);
   for(const item of batch){
    seen[m+":"+item.symbol]=clock();
    for(const style of technical?styleChoices(p.settings.budget):covered[m][item.symbol]){
     const raw=await market(m,"candles",item.symbol,style),ticks=await market(m,"tickers",item.symbol),fresh=clock(),t=ticks.find(x=>x.symbol===item.symbol),bars=spotBars(raw,fresh,style),plan=m==="SPOT"?spotPlan(t,item.instrument,bars,p.settings.budget,cap,fresh,style):{...stylePlan(t,item.instrument,bars,p.settings.budget,cap,fresh,style),market:m};
     if(plan.side)candidates.push({plan,instrument:item.instrument,bars,ml:technical?null:review(plan,fresh,p.settings.budget)});
    }
   }
  }
  candidates.sort(costRank);
  await update({seen:Object.fromEntries(Object.entries(seen).sort((a,b)=>b[1]-a[1]).slice(0,40)),scan,candidateCount:candidates.length,selectedSymbol:null,selectedStyle:null,economics:null,mlReview:null});
  if(p.settings.marketType==="AUTO"){const models=paperModels("AUTO",clock());if(models.state!=="CANDIDATE"||(!models.spot.capitalIndependent&&models.spot.budget!==Number(p.settings.budget))||(!models.futures.capitalIndependent&&models.futures.budget!==Number(p.settings.budget))){await update({status:"WAIT",reason:"Auto requires independently validated Spot and Futures models covering the selected market and legacy budget scope"});return;}}
  const selected=candidates.find(x=>technical||x.ml.decision==="APPROVE");
  if(!selected){await update({status:"WAIT",mlReview:candidates[0]?.ml||null,reason:technical?"Rule-based Spot test: no affordable qualifying setup":candidates.length?"Market-specific model not approved":"No affordable qualifying paper setup"});return;}
  const {plan,instrument,bars,ml}=selected,reviewAt=clock();
  await update({selectedSymbol:plan.symbol,selectedStyle:plan.style,selectedMarket:plan.market,economics:plan.economics,mlReview:ml});
  if(!technical){
   if(reviewAt-p.lastAIAt<300000){await update({status:"WAIT",reason:"AI review cooldown"});return;}
   await update({lastAIAt:reviewAt,status:"AI_REVIEW"});
   const verdict=await ai(env,{...plan.features,market:plan.market,economics:plan.economics,ensemble:ml.scores},reviewAt);
   await update({lastAI:verdict});
   if(verdict.decision!=="APPROVE"){await update({status:"WAIT",reason:"AI: "+verdict.decision});return;}
  }
  const fresh=await market(plan.market,"tickers",plan.symbol),checked=clock(),t=fresh.find(x=>x.symbol===plan.symbol),cap=Decimal.min(D(p.cash),D(p.settings.budget)).toFixed();
  const next=plan.market==="SPOT"?spotPlan(t,instrument,bars,p.settings.budget,cap,checked,plan.style):{...stylePlan(t,instrument,bars,p.settings.budget,cap,checked,plan.style),market:"FUTURES"};
  if(checked-reviewAt>60000||next.side!==plan.side||next.symbol!==plan.symbol||D(next.qty).gt(plan.qty)||Math.abs(Number(next.price)/Number(plan.price)-1)>.001||(!technical&&review(next,checked,p.settings.budget).decision!=="APPROVE")){await update({status:"WAIT",reason:"Paper setup changed during recheck"});return;}
  if(new Date(checked).toISOString().slice(0,10)!==p.daily.day||p.daily.attempts>=3||profitLocked(p.daily,p.daily.budget)){await update({status:"WAIT",reason:"Paper daily risk changed during scan"});return;}
  const opened=paperEntry(p,next,t,instrument.takerFeeRate,checked,"p"+crypto.randomUUID(),Number(instrument.fundInterval));
  if(!opened){await update({status:"WAIT",reason:"Paper fill constraints not met"});return;}
  await persist(opened);
 }catch{await update({...(p.position?{unrealized:null,markAt:null,equity:null}:{}),status:"WAIT",reason:"Public market data or paper validation unavailable; no new entry"});}
}

