import fs from "node:fs";
import {stylePlan,validFuture,closeDeadline} from "../apps/worker/demo-scan.mjs";
import {spotPlan,spotSchema} from "../apps/worker/demo-spot.mjs";
import {simulate} from "./demo-research.mjs";
import {aggregateClosed} from "../packages/strategy/src/index.ts";
const minute=60000,cat="USDT-FUTURES";
const valid=b=>b&&Number.isSafeInteger(b.ts)&&b.ts%minute===0&&[b.open,b.high,b.low,b.close].every(x=>typeof x==="number"&&Number.isFinite(x)&&x>0)&&b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)&&Number.isFinite(b.volume)&&b.volume>=0;
export function researchV2(input,style){
 const spot=input?.category==="SPOT";
 if(!["SCALPING","DAY"].includes(style)||!validFuture(input?.symbol)||(!spot&&input.category!==cat)||input.instrument?.symbol!==input.symbol||(!spot&&input.instrument.category!==cat))throw Error("Require SPOT or USDT futures instrument and SCALPING or DAY");
 const bars=input.candles,budget=Number(input.budget??100),i=input.instrument;
 if(!Array.isArray(bars)||bars.length<2000||bars.length>550000||bars.some((b,j)=>!valid(b)||(j&&b.ts-bars[j-1].ts!==minute))||bars.at(-1).ts+minute>Date.now()||!Number.isFinite(budget)||budget<1||budget>100)throw Error("Invalid contiguous closed 1m history or budget");
 const fee=Math.max(10,Number(i.takerFeeRate)*10000);
 if(!Number.isFinite(fee)||fee>100)throw Error("Invalid fee");
 const normal={spreadBps:10,slippageBps:10,feeBps:fee,fundingBps:spot?0:5},stress={spreadBps:25,slippageBps:25,feeBps:fee*2,fundingBps:spot?0:10},rows=[];
 const step=style==="DAY"?5:1,horizon=style==="DAY"?240:15;
 let qualifying=0,unfilled=0;const rejections={};
 for(let j=360*step;j+horizon<=bars.length;j+=step){
  const now=bars[j].ts;if(now%(step*minute))continue;
  const prior=bars.slice(j-360*step,j),history=step===1?prior:aggregateClosed(prior,5),mid=prior.at(-1).close;
  const t={symbol:input.symbol,category:cat,bid1Price:mid*.9995,ask1Price:mid*1.0005,bid1Size:100000/mid,ask1Size:100000/mid,turnover24h:10000000,fundingRate:.0005,ts:now};
  const plan=spot?spotPlan({symbol:input.symbol,bidPr:t.bid1Price,askPr:t.ask1Price,bidSz:t.bid1Size,askSz:t.ask1Size,quoteVolume:t.turnover24h,ts:now},i,history,budget,budget,now,style):stylePlan(t,i,history,budget,budget,now,style);
  if(!plan.side){const reason=plan.reason||"Unknown rejection";rejections[reason]=(rejections[reason]||0)+1;continue;}
  qualifying++;
  const length=Math.min(horizon,Math.max(1,Math.floor((closeDeadline(style,now)-now)/minute))),future=bars.slice(j,j+length),base=simulate(plan,future,normal),worst=simulate(plan,future,stress);
  if(!base){unfilled++;continue;}
  rows.push({symbol:input.symbol,style,ts:now,labelEnd:future.at(-1).ts+minute,features:plan.features,base,stress:worst});
  j+=Math.ceil(length/step)*step-step;
 }
 return {version:spot?spotSchema:"tm-futures-features-v2",symbol:input.symbol,style,budget,qualifying,unfilled,rejections,rows,limitations:["Synthetic quote, depth, volume eligibility and funding; current instrument metadata","Only base-filled observations; next-open FOK assumption; conservative stop-first OHLC","No exchange queue, mark-price, actual fee/funding or AI replay; not realized profits"]};
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href){
 if(process.argv.length!==4)throw Error("Usage: node --experimental-strip-types scripts/demo-research-v2.mjs candles.json SCALPING|DAY");
 console.log(JSON.stringify(researchV2(JSON.parse(fs.readFileSync(process.argv[2],"utf8")),process.argv[3])));
}
