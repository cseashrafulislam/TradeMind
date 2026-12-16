import fs from "node:fs";
import {demoPlan} from "../apps/worker/demo.mjs";
import {reviewFeatures} from "../apps/worker/demo-ai.mjs";
const minute=60000,horizon=60;
const valid=b=>b&&Number.isSafeInteger(b.ts)&&b.ts%minute===0&&[b.open,b.high,b.low,b.close].every(x=>typeof x==="number"&&Number.isFinite(x)&&x>0)&&b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)&&Number.isFinite(b.volume)&&b.volume>=0;
export function simulate(plan,future,{spreadBps,slippageBps,feeBps,fundingBps}){
 const sign=plan.side==="buy"?1:-1,limit=Number(plan.price),stop=Number(plan.stopLoss),target=Number(plan.takeProfit),qty=Number(plan.qty),spread=spreadBps/20000,slip=slippageBps/10000;
 const first=future[0],entry=first.open*(1+sign*(spread+slip));
 // Only the next opening executable quote can fill a FOK limit; no assumed intrabar limit fills.
 if(sign*(entry-limit)>0||sign*(entry-stop)<=0||sign*(target-entry)<=0)return null;
 let exit,reason="TIME_LIMIT",end=future.at(-1).ts+minute;
 for(const b of future){
  // OHLC is not tick data: when both exits touch, stop takes priority.
  const hitStop=sign===1?b.low<=stop:b.high>=stop,hitTarget=sign===1?b.high>=target:b.low<=target;
  if(hitStop){exit=(sign===1?Math.min(b.open,stop):Math.max(b.open,stop))*(1-sign*(spread+slip));reason="STOP";end=b.ts+minute;break;}
  if(hitTarget){exit=target*(1-sign*(spread+slip));reason="TARGET";end=b.ts+minute;break;}
 }
 if(exit===undefined)exit=future.at(-1).close*(1-sign*(spread+slip));
 const fees=qty*(entry+exit)*feeBps/10000,funding=qty*entry*fundingBps/10000,netPnl=sign*(exit-entry)*qty-fees-funding;
 return {entry,exit,reason,end,fees,funding,netPnl};
}
export function observations(input){
 if(input?.symbol!=="BTCUSDT"||input?.category!=="USDT-FUTURES"||!Array.isArray(input.candles)||!input.instrument)throw Error("Provide BTCUSDT USDT-FUTURES candles and instrument metadata");
 const bars=input.candles,i=input.instrument;
 if(i.symbol!=="BTCUSDT"||i.category!=="USDT-FUTURES"||!Number.isFinite(Number(i.takerFeeRate))||Number(i.takerFeeRate)<0||Number(i.takerFeeRate)>.01)throw Error("Invalid futures instrument");
 if(bars.length<420||bars.length>550000||bars.some((b,j)=>!valid(b)||(j&&b.ts-bars[j-1].ts!==minute)))throw Error("Require 420–550000 consecutive closed 1-minute candles; no gaps or duplicates");
 if(bars.at(-1).ts+minute>Date.now())throw Error("Dataset includes unclosed candles");
 const budget=Number(input.budget??100);
 if(!Number.isFinite(budget)||budget<1||budget>100)throw Error("Invalid virtual budget");
 const feeBps=Math.max(10,Number(i.takerFeeRate)*10000),normal={spreadBps:10,slippageBps:10,feeBps,fundingBps:5},stress={spreadBps:25,slippageBps:25,feeBps:feeBps*2,fundingBps:10},rows=[];
 let qualifying=0,unfilled=0;
 for(let j=360;j+horizon<=bars.length;j++){
  const history=bars.slice(j-360,j),now=bars[j].ts,mid=history.at(-1).close,ticker={symbol:"BTCUSDT",category:"USDT-FUTURES",bid1Price:mid*(1-normal.spreadBps/20000),ask1Price:mid*(1+normal.spreadBps/20000),ts:now};
  const p=demoPlan(ticker,i,history,budget,budget,now);
  if(!p.side)continue;
  qualifying++;
  const future=bars.slice(j,j+horizon),base=simulate(p,future,normal),worst=simulate(p,future,stress);
  if(!base){unfilled++;continue;}
  rows.push({ts:now,labelEnd:future.at(-1).ts+minute,features:reviewFeatures(ticker,history,p),base,stress:worst});
  // Fixed non-overlapping outcome horizons. Not the exact production activation/exit policy.
  j+=horizon-1;
 }
 return {version:"demo-research-v1",symbol:input.symbol,category:input.category,budget,normal,stress,qualifying,unfilled,rows,limitations:["Research only; current instrument constraints applied to historical data","Synthetic spread/slippage; no depth, mark-price or exchange queue data","60-minute maximum simulated holding time differs from demo strategy","No AI approval replay, no compounding, fixed funding stress; not actual fill history"]};
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href){
 const file=process.argv[2];if(!file)throw Error("Usage: npm run demo:research -- futures-candles.json");
 console.log(JSON.stringify(observations(JSON.parse(fs.readFileSync(file,"utf8")))));
}
