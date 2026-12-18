// Fixed exploratory Spot portfolio research; never used by runtime or orders.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {UNIVERSE,AS_OF} from "./swing-robustness.mjs";
const DAY=86400000,SPAN=4*3600000;
export const END=Math.floor(AS_OF/DAY)*DAY,START=END-600*DAY;
export const POLICY=Object.freeze({lookback:100,momentumDays:60,pullbackDays:7,pullbackLimit:-.03,maximumExposure:.6,maximumAsset:.2,minimumActiveWeeks:26,minimumBlockActiveWeeks:5,maximumDrawdown:.1,minimumProfitFactor:1.2});
export const STRATEGIES=Object.freeze(["DIVERSIFIED_TREND","MOMENTUM_TOP3","PULLBACK_TOP3","BTC_TREND","BTC_60_HOLD","BTC_20_HOLD","CASH"]);
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const pos=x=>Number.isFinite(x)&&x>0;
export function dailySeries(raw,expectedHash){
 const b=raw.candles??[],i=raw.instrument,f=Number(i?.takerFeeRate);
 if(!UNIVERSE.includes(raw.symbol)||raw.category!=="SPOT"||raw.timeframeMinutes!==240||i?.symbol!==raw.symbol||i?.quoteCoin!=="USDT"||i?.status!=="online"||i.takerFeeRate==null||i.takerFeeRate===""||!Number.isFinite(f)||f<0||f>.01||!b.length||b.at(-1).ts+SPAN!==AS_OF||b.some((x,j)=>!Number.isSafeInteger(x.ts)||x.ts%SPAN||j&&x.ts-b[j-1].ts!==SPAN||![x.open,x.high,x.low,x.close].every(pos)||x.high<Math.max(x.open,x.close)||x.low>Math.min(x.open,x.close)||!Number.isFinite(x.volume)||x.volume<0))throw Error("Invalid archived source for "+raw.symbol);
 const digest=hash(b);
 if(expectedHash!==digest)throw Error("Research source SHA-256 mismatch for "+raw.symbol);
 const complete=new Map();
 for(let j=0;j+6<=b.length;j++){
  if(b[j].ts%DAY||b[j].ts+DAY>END)continue;
  const group=b.slice(j,j+6);
  complete.set(group[0].ts,{ts:group[0].ts,open:group[0].open,high:Math.max(...group.map(x=>x.high)),low:Math.min(...group.map(x=>x.low)),close:group.at(-1).close});
  j+=5;
 }
 if(!complete.size||!complete.has(END-DAY))throw Error("Missing final full daily candle");
 return {symbol:raw.symbol,digest,feeBps:Math.max(20,f*10000),bars:complete};
}
// All selection features end before the execution day, including delayed mode.
export function signal(series,at){
 const last=series.bars.get(at-DAY);
 if(!last)return null;
 const values=[];
 for(let n=POLICY.lookback;n>=1;n--){
  const row=series.bars.get(at-n*DAY);if(!row)return null;values.push(row.close);
 }
 const sma=values.reduce((a,b)=>a+b,0)/values.length,prior=series.bars.get(at-(POLICY.momentumDays+1)*DAY);
 if(!prior)return null;
 const pullback=series.bars.get(at-(POLICY.pullbackDays+1)*DAY);
 if(!pullback)return null;
 return {rising:last.close>sma,momentum:last.close/prior.close-1,pullback:last.close/pullback.close-1};
}
export function targetWeights(series,at,strategy){
 if(strategy==="CASH")return {};
 if(strategy==="BTC_60_HOLD")return {BTCUSDT:POLICY.maximumExposure};
 if(strategy==="BTC_20_HOLD")return {BTCUSDT:POLICY.maximumAsset};
 const all=Object.values(series).map(s=>({symbol:s.symbol,signal:signal(s,at)})).filter(x=>x.signal);
 if(strategy==="BTC_TREND") {
  const btc=all.find(x=>x.symbol==="BTCUSDT");
  return btc?.signal.rising&&btc.signal.momentum>0?{BTCUSDT:POLICY.maximumAsset}:{};
 }
 let eligible=all.filter(x=>x.signal.rising&&x.signal.momentum>0);
 if(strategy==="MOMENTUM_TOP3")eligible=eligible.sort((a,b)=>b.signal.momentum-a.signal.momentum||a.symbol.localeCompare(b.symbol)).slice(0,3);
 else if(strategy==="PULLBACK_TOP3")eligible=eligible.filter(x=>x.signal.pullback<=POLICY.pullbackLimit).sort((a,b)=>a.signal.pullback-b.signal.pullback||a.symbol.localeCompare(b.symbol)).slice(0,3);
 else if(strategy!=="DIVERSIFIED_TREND")throw Error("Unknown policy");
 const weight=Math.min(POLICY.maximumAsset,POLICY.maximumExposure/Math.max(1,eligible.length));
 return Object.fromEntries(eligible.map(x=>[x.symbol,weight]));
}
const execution=(mid,side,c)=>mid*(1+side*c.spreadBps/20000)*(1+side*c.slippageBps/10000);
const monday=ts=>new Date(ts).getUTCDay()===1;
export function evaluatePortfolio(series,{strategy,start,end,cost}){
 if(!STRATEGIES.includes(strategy)||start%DAY||end%DAY||end<=start||![0,1].includes(cost.delayDays)||![cost.feeMultiplier,cost.spreadBps,cost.slippageBps].every(x=>Number.isFinite(x)&&x>=0)||cost.feeMultiplier>3||cost.spreadBps>50||cost.slippageBps>50)throw Error("Invalid fixed portfolio run");
 let cash=1,qty={},peak=1,drawdown=0,lowDrawdown=0,fees=0,turnover=0,exposureSum=0,buyOrders=0,sellOrders=0,rebalanceDays=0,weeklyStart=1;
 const weekly=[],ledger=[];
 const row=(symbol,ts)=>{const v=series[symbol]?.bars.get(ts);if(!v)throw Error("Missing held/traded daily bar: "+symbol);return v;};
 const marketValue=(ts,key)=>Object.entries(qty).reduce((s,[symbol,q])=>s+q*row(symbol,ts)[key],0);
 const mark=(v,low=v)=>{peak=Math.max(peak,v);drawdown=Math.max(drawdown,(peak-v)/peak);lowDrawdown=Math.max(lowDrawdown,(peak-low)/peak,drawdown);};
 function order(symbol,amount,ts,mid,side){
  if(!(amount>1e-12))return;
  const price=execution(mid,side,cost),fee=amount*price*series[symbol].feeBps*cost.feeMultiplier/10000;
  cash-=side*amount*price+fee;qty[symbol]=(qty[symbol]??0)+side*amount;
  if(qty[symbol]<1e-12)delete qty[symbol];
  fees+=fee;turnover+=amount*mid;
  if(side===1)buyOrders++;else sellOrders++;
  ledger.push({ts,symbol,side:side===1?"BUY":"SELL",qty:amount,price,fee,cashAfter:cash});
 }
 for(let ts=start;ts<end;ts+=DAY){
  const openEquity=cash+marketValue(ts,"open");
  if(ts!==start&&monday(ts)){weekly.push(openEquity/weeklyStart-1);weeklyStart=openEquity;}
  // Rebalance only after the reference candle has closed. Hold benchmark enters once.
  if(ts===start||monday(ts)&&!["BTC_60_HOLD","BTC_20_HOLD"].includes(strategy)){
   const weights=targetWeights(series,ts-cost.delayDays*DAY,strategy);
   const symbols=new Set([...Object.keys(qty),...Object.keys(weights)]);
   const desired={};for(const s of symbols)desired[s]=openEquity*(weights[s]??0)/row(s,ts).open;
   const before=buyOrders+sellOrders;
   for(const s of symbols){const reduce=(qty[s]??0)-desired[s];if(reduce>1e-12)order(s,reduce,ts,row(s,ts).open,-1);}
   // Derive all buys from the same pretrade portfolio equity; scale orders
   // together if adverse costs somehow exceed available cash.
   const buys=[...symbols].map(s=>({s,amount:Math.max(0,desired[s]-(qty[s]??0)),mid:row(s,ts).open}));
   const required=buys.reduce((a,x)=>a+x.amount*execution(x.mid,1,cost)*(1+series[x.s].feeBps*cost.feeMultiplier/10000),0);
   const factor=required>0?Math.min(1,Math.max(0,cash)/required):1;
   for(const b of buys)order(b.s,b.amount*factor,ts,b.mid,1);
   if(buyOrders+sellOrders>before)rebalanceDays++;
  }
  if(cash< -1e-10||Object.values(qty).some(x=>x<0))throw Error("Portfolio cash or position invariant");
  const close=cash+marketValue(ts,"close"),low=cash+marketValue(ts,"low");
  // Low prices across assets may occur at different times: worst-case envelope,
  // not observed intraday portfolio drawdown. The prior close peak is causal.
  lowDrawdown=Math.max(lowDrawdown,(peak-low)/peak);
  mark(close);
  exposureSum+=marketValue(ts,"close")/close;
 }
 // Liquidate at the last observed close with adverse costs; not free marks.
 const last=end-DAY;
 for(const [s,q] of Object.entries(qty))order(s,q,last+DAY,row(s,last).close,-1);
 mark(cash);weekly.push(cash/weeklyStart-1);
 const gains=weekly.reduce((a,x)=>a+Math.max(x,0),0),losses=weekly.reduce((a,x)=>a+Math.max(-x,0),0);
 return {netReturn:cash-1,maxDrawdown:drawdown,lowEnvelopeDrawdown:lowDrawdown,weeklyProfitFactor:losses>0?gains/losses:null,positiveWeeks:weekly.filter(x=>x>0).length,negativeWeeks:weekly.filter(x=>x<0).length,weeks:weekly.length,rebalanceDays,buyOrders,sellOrders,fees,turnover,meanExposure:exposureSum/((end-start)/DAY),ledger};
}
export const COSTS=Object.freeze({
 BASE:{feeMultiplier:1,spreadBps:10,slippageBps:10,delayDays:0},
 STRESS:{feeMultiplier:2,spreadBps:25,slippageBps:25,delayDays:0},
 SEVERE:{feeMultiplier:3,spreadBps:50,slippageBps:50,delayDays:0},
 DELAYED_STRESS:{feeMultiplier:2,spreadBps:25,slippageBps:25,delayDays:1}
});
export function researchPortfolio(series){
 if(Object.keys(series).length!==UNIVERSE.length||UNIVERSE.some(s=>!series[s]))throw Error("All fixed universe members required");
 const windows=[{window:"FULL_600D",start:START,end:END},...Array.from({length:4},(_,j)=>({window:"BLOCK_"+(j+1),start:START+j*150*DAY,end:START+(j+1)*150*DAY})),{window:"LAST_90D",start:END-90*DAY,end:END},{window:"LAST_365D",start:END-365*DAY,end:END}];
 const cases=[],fullLedgers={};
 for(const strategy of STRATEGIES)for(const [scenario,cost] of Object.entries(COSTS))for(const w of windows){
  const {ledger,...v}=evaluatePortfolio(series,{...w,strategy,cost});
  cases.push({strategy,scenario,...w,...v});if(w.window==="FULL_600D")fullLedgers[strategy+":"+scenario]=ledger;
 }
 const candidates=STRATEGIES.filter(s=>!["BTC_60_HOLD","BTC_20_HOLD","CASH"].includes(s)).map(strategy=>{
  const full=cases.filter(c=>c.strategy===strategy&&c.window==="FULL_600D"),blocks=cases.filter(c=>c.strategy===strategy&&c.window.startsWith("BLOCK_"));
  const pass=(c,minWeeks)=>c.positiveWeeks+c.negativeWeeks>=minWeeks&&c.netReturn>0&&c.weeklyProfitFactor!==null&&c.weeklyProfitFactor>=POLICY.minimumProfitFactor&&c.lowEnvelopeDrawdown<=POLICY.maximumDrawdown;
  return {strategy,diagnosticPass:full.every(x=>pass(x,POLICY.minimumActiveWeeks))&&blocks.every(x=>pass(x,POLICY.minimumBlockActiveWeeks)),decision:"RESEARCH_ONLY_FUTURE_VALIDATION_REQUIRED"};
 });
 return {revision:"DAILY_PORTFOLIO_V1",asOf:END,historyStart:START,universe:UNIVERSE,sourceHashes:Object.fromEntries(Object.entries(series).map(([s,v])=>[s,v.digest])),policy:POLICY,costs:COSTS,candidates,cases,fullLedgers,notice:"Exploratory retrospective simulation on already inspected historical data, not independent holdout or realized P&L. This fixed universe has survivorship bias. Daily order prices, current fees and costs are modeled; weeklyProfitFactor is the ratio of positive to negative weekly percentage returns; exposure caps apply at rebalance only; no account access, order book, minimum trade sizes, actual fills or orders."};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===path.resolve(process.argv[1])){
 const directory=process.argv[2],out=process.argv[3];
 if(!directory||!out)throw Error("Usage: node scripts/portfolio-research.mjs DATA_DIRECTORY OUTPUT_JSON");
 const summary=JSON.parse(fs.readFileSync(path.join(directory,"github-verified-summary.json"),"utf8"));
 if(summary.asOf!==AS_OF||summary.coins.length!==UNIVERSE.length||summary.coins.some(c=>c.status!=="COMPLETE"))throw Error("Previous verified audit required");
 const series=Object.fromEntries(UNIVERSE.map(s=>[s,dailySeries(JSON.parse(fs.readFileSync(path.join(directory,s+"-candles.json"),"utf8")),summary.coins.find(c=>c.symbol===s)?.historySha256)]));
 const result=researchPortfolio(series);fs.writeFileSync(out,JSON.stringify(result,null,2));console.log(JSON.stringify({cases:result.cases.length,candidates:result.candidates,full:result.cases.filter(c=>c.window==="FULL_600D")},null,2));
}
