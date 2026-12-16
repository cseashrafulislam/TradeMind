import {ema,rsi,atr,aggregateClosed} from "../../packages/strategy/src/index.ts";
const defaultModel="@cf/google/gemma-4-26b-a4b-it";
export const aiModel=env=>typeof env.AI_MODEL==="string"&&/^@cf\/[a-zA-Z0-9._/-]{1,100}$/.test(env.AI_MODEL)?env.AI_MODEL:defaultModel;
const round=x=>Number.isFinite(x)?Number(x.toFixed(5)):null;
export function reviewFeatures(ticker,bars,plan){
 const closes=bars.map(b=>b.close),mid=(Number(ticker.bid1Price)+Number(ticker.ask1Price))/2,last=closes.at(-1);
 const relative=(n,d)=>round(100*(n/d-1));
 const trends=[1,5,15].map(minutes=>{
  const values=minutes===1?closes:aggregateClosed(bars,minutes).map(b=>b.close);
  return {minutes,ema9vs21Pct:relative(ema(values,9),ema(values,21)),rsi:round(rsi(values))};
 });
 const price=Number(plan.price),stop=Number(plan.stopLoss),target=Number(plan.takeProfit);
 return {symbol:"BTCUSDT",market:"USDT perpetual DEMO",proposedSide:plan.side==="buy"?"LONG":"SHORT",trend:trends,ema21vs50Pct:relative(ema(closes,21),ema(closes,50)),atrPct:round(100*atr(bars)/last),spreadPct:round(100*(Number(ticker.ask1Price)-Number(ticker.bid1Price))/mid),stopDistancePct:round(100*Math.abs(price-stop)/price),targetDistancePct:round(100*Math.abs(target-price)/price),grossRewardRisk:round(Math.abs(target-price)/Math.abs(price-stop)),recentReturnsPct:[1,5,15,30].map(n=>relative(last,closes.at(-1-n))),lastClosedCandle:bars.at(-1).ts};
}
const decisions=new Set(["APPROVE","WAIT_TREND","WAIT_MOMENTUM","WAIT_VOLATILITY","WAIT_COST","WAIT_UNCERTAIN"]);
export function parseReview(response){
 const raw=response?.choices?.[0]?.message?.content??response?.response;
 if(typeof raw!=="string"||!decisions.has(raw.trim()))return "INVALID_RESPONSE";
 return raw.trim();
}
export async function reviewDemoSetup(env,features,now=Date.now()){
 const model=aiModel(env),base={model,checkedAt:now};
 if(!env.AI||typeof env.AI.run!=="function"||!env.DB)return {...base,decision:"UNAVAILABLE"};
 const requested=Number(env.AI_DAILY_LIMIT??5),limit=Number.isInteger(requested)&&requested>=0&&requested<=10?requested:5;
 if(!limit)return {...base,decision:"QUOTA_EXHAUSTED"};
 // Share the existing D1 daily quota with the legacy on-demand explanation endpoint.
 try{
  const day=new Date(now).toISOString().slice(0,10);
  const reserved=await env.DB.prepare("INSERT INTO ai_daily VALUES(?,1) ON CONFLICT(utc_day) DO UPDATE SET used=used+1 WHERE used<?").bind(day,limit).run();
  if(!reserved.meta.changes)return {...base,decision:"QUOTA_EXHAUSTED"};
  const result=await env.AI.run(model,{messages:[{role:"system",content:"You are an experimental DEMO trading setup reviewer. Evaluate only the supplied numeric indicators. Approve only if the proposed direction, multi-timeframe trend, momentum and volatility are coherent and no obvious cost/risk concern exists. Do not invent market data, forecast returns, change quantities, prices, risk rules, or issue orders. Output EXACTLY one token: APPROVE, WAIT_TREND, WAIT_MOMENTUM, WAIT_VOLATILITY, WAIT_COST, or WAIT_UNCERTAIN. If unsure, WAIT_UNCERTAIN."},{role:"user",content:JSON.stringify(features)}],max_completion_tokens:64,temperature:0,chat_template_kwargs:{enable_thinking:false}});
  return {...base,decision:parseReview(result)};
 }catch{return {...base,decision:"UNAVAILABLE"};}
}
