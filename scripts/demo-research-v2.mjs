import fs from "node:fs";
import {stylePlan,styleSignal,validFuture,closeDeadline,strategyRevision} from "../apps/worker/demo-scan.mjs";
import {spotPlan,spotSignal,spotSchema} from "../apps/worker/demo-spot.mjs";
import {simulate} from "./demo-research.mjs";
import {aggregateClosed} from "../packages/strategy/src/index.ts";
const minute=60000,cat="USDT-FUTURES";
const valid=b=>b&&Number.isSafeInteger(b.ts)&&b.ts%minute===0&&[b.open,b.high,b.low,b.close].every(x=>typeof x==="number"&&Number.isFinite(x)&&x>0)&&b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)&&Number.isFinite(b.volume)&&b.volume>=0;
// Unit entry-notional return, not a one-USDT wallet/order. P&L, fees and funding
// are normalized by the simulated entry notional so outcomes are size-independent.
export function normalizeReturn(outcome,qty){
 if(!outcome)return null;
 const notional=outcome.entry*Number(qty);
 if(!Number.isFinite(notional)||notional<=0)throw Error("Invalid simulated entry notional");
 return {...outcome,netPnl:outcome.netPnl/notional,fees:outcome.fees/notional,funding:outcome.funding/notional};
}
export function alignedStart(startTs,step,warmup){
 const span=step*minute,offset=((span-(startTs%span))%span)/minute;
 return warmup+offset;
}
export function researchV2(input,style,marketSignal=false){
 const spot=input?.category==="SPOT";
 if(!["SCALPING","DAY"].includes(style)||!validFuture(input?.symbol)||(!spot&&input.category!==cat)||input.instrument?.symbol!==input.symbol||(!spot&&input.instrument.category!==cat))throw Error("Require SPOT or USDT futures instrument and SCALPING or DAY");
 const bars=input.candles,budget=Number(input.budget??100),i=input.instrument;
 if(!Array.isArray(bars)||bars.length<2000||bars.length>(marketSignal?2000000:550000)||bars.some((b,j)=>!valid(b)||(j&&b.ts-bars[j-1].ts!==minute))||bars.at(-1).ts+minute>Date.now()||(!marketSignal&&(!Number.isFinite(budget)||budget<1||budget>100)))throw Error("Invalid contiguous closed 1m history or budget");
 const fee=Math.max(10,Number(i.takerFeeRate)*10000);
 if(!Number.isFinite(fee)||fee>100)throw Error("Invalid fee");
 const normal={spreadBps:10,slippageBps:10,feeBps:fee,fundingBps:spot?0:5},stress={spreadBps:25,slippageBps:25,feeBps:fee*2,fundingBps:spot?0:10},rows=[];
 const step=style==="DAY"?5:1,horizon=style==="DAY"?240:15;
 let qualifying=0,unfilled=0;const rejections={};
 for(let j=alignedStart(bars[0].ts,step,360*step);j+horizon<=bars.length;j+=step){
  const now=bars[j].ts;if(now%(step*minute))throw Error("Research sample alignment invariant failed");
  const prior=bars.slice(j-360*step,j),history=step===1?prior:aggregateClosed(prior,5),mid=prior.at(-1).close;
  const t={symbol:input.symbol,category:cat,bid1Price:mid*.9995,ask1Price:mid*1.0005,bid1Size:100000/mid,ask1Size:100000/mid,turnover24h:10000000,fundingRate:.0005,ts:now};
  const spotTicker={symbol:input.symbol,bidPr:t.bid1Price,askPr:t.ask1Price,bidSz:t.bid1Size,askSz:t.ask1Size,quoteVolume:t.turnover24h,ts:now};
  const plan=marketSignal?(spot?spotSignal(spotTicker,i,history,now,style):styleSignal(t,i,history,now,style)):(spot?spotPlan(spotTicker,i,history,budget,budget,now,style):stylePlan(t,i,history,budget,budget,now,style));
  if(!plan.side){const reason=plan.reason||"Unknown rejection";rejections[reason]=(rejections[reason]||0)+1;continue;}
  qualifying++;
  const length=Math.min(horizon,Math.max(1,Math.floor((closeDeadline(style,now)-now)/minute))),future=bars.slice(j,j+length),simulation=marketSignal?{...plan,qty:"1"}:plan;
  let base=simulate(simulation,future,normal),worst=simulate(simulation,future,stress);
  if(marketSignal){base=normalizeReturn(base,simulation.qty);worst=normalizeReturn(worst,simulation.qty);}
  if(!base){unfilled++;if(!marketSignal)continue;}
  // In signal research the sample clock must not depend on future fill/outcome.
  // Record every sampled opportunity, even when a FOK limit is not filled.
  // Use a conservative full-horizon block, identical for both cost scenarios.
  rows.push({symbol:input.symbol,style,ts:now,labelEnd:future.at(-1).ts+minute,features:plan.features,base,stress:worst});
  j+=Math.ceil(length/step)*step-step;
 }
 return {version:spot?spotSchema:"tm-futures-features-v2",symbol:input.symbol,style,...(marketSignal?{trainingScope:"MARKET_SIGNAL",returnBasis:"ENTRY_NOTIONAL",evaluation:"QUOTE_ANCHORED_FOK_V4",strategyRevision}:{budget}),qualifying,unfilled,rejections,rows,limitations:[...(marketSignal?["Normalized unit-notional outcomes; wallet size, quantity rounding, minimum order and balance excluded from research labels; execution must enforce them independently"]:[]),"Synthetic quote, depth, volume eligibility and funding; current instrument metadata",marketSignal?"All sampled attempts including FOK nonfills; UTC-aligned timeframes; bounded 25 bps FOK limit for signal planner; quote-anchored stop and actual risk distance; cost-qualified historically reachable targets; next-open executable quote; conservative stop-first OHLC":"Only base-filled observations; next-open FOK assumption; conservative stop-first OHLC","No exchange queue, mark-price, actual fee/funding or AI replay; not realized profits"]};
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href){
 if(process.argv.length!==4&&(process.argv.length!==5||process.argv[4]!=="--signal"))throw Error("Usage: node --experimental-strip-types scripts/demo-research-v2.mjs candles.json SCALPING|DAY [--signal]");
 console.log(JSON.stringify(researchV2(JSON.parse(fs.readFileSync(process.argv[2],"utf8")),process.argv[3],process.argv[4]==="--signal")));
}
