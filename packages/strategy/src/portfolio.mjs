import {assess,defaults} from "./index.ts";
import {paperEntry,paperExit,sessionKey,effectiveStop,advanceTrail,exitReason} from "./paper.mjs";
export function alignedInputs(inputs){
 if(!Array.isArray(inputs)||inputs.length<1||inputs.length>5||new Set(inputs.map(x=>x?.symbol)).size!==inputs.length)throw Error("Provide 1–5 distinct coin datasets");
 for(const x of inputs){
  if(!x||typeof x.symbol!=="string"||!/^[A-Z0-9]{2,30}USDT$/.test(x.symbol)||!Array.isArray(x.candles)||x.candles.length<361||x.candles.length>10080)throw Error("Invalid coin dataset");
  for(let i=0;i<x.candles.length;i++){
   const b=x.candles[i];
   if(!b||!Number.isSafeInteger(b.ts)||b.ts<0||b.ts%60000||b.ts+60000>Date.now()||i&&b.ts-x.candles[i-1].ts!==60000||![b.open,b.high,b.low,b.close].every(v=>Number.isFinite(v)&&v>0)||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)||!Number.isFinite(b.volume)||b.volume<0)throw Error("Invalid or missing candle: "+x.symbol+" row "+i);
  }
 }
 const start=Math.max(...inputs.map(x=>x.candles[0].ts)),end=Math.min(...inputs.map(x=>x.candles.at(-1).ts));
 if((end-start)/60000+1<361)throw Error("At least 361 common contiguous minutes required");
 return inputs.map(x=>({symbol:x.symbol,candles:x.candles.filter(b=>b.ts>=start&&b.ts<=end)})).sort((a,b)=>a.symbol.localeCompare(b.symbol));
}
export function replayPortfolio(inputs,{capital=10,spreadBps=20}={}){
 const list=alignedInputs(inputs),spread=Number(spreadBps)/10000,initial=Number(capital);
 if(!Number.isFinite(initial)||initial<2||initial>200||!Number.isFinite(spread)||spread<0||spread>=0.1)throw Error("Invalid replay capital or spread");
 let cash=Math.round(initial*1e6),p=null,session="",startCash=cash,sessionPnl=0,consecutive=0,peak=cash,drawdown=0;
 const trades=[],q=(mid,ts)=>({ts,bid:mid*(1-spread/2),ask:mid*(1+spread/2),bidSize:1e30,askSize:1e30});
 function close(b,bid,reason){
  const e=paperExit(p,bid,b.ts+60000,reason),pnl=e.proceeds_micro-p.cost_micro;cash+=e.proceeds_micro;sessionPnl+=pnl;consecutive=pnl<0?consecutive+1:0;
  trades.push({...p,...e,pnl_micro:pnl});p=null;peak=Math.max(peak,cash);drawdown=Math.max(drawdown,(peak-cash)/peak);
 }
 function monitor(b){
  const stop=Number(effectiveStop(p)),lo=q(b.low,b.ts).bid,hi=q(b.high,b.ts).bid,op=q(b.open,b.ts).bid;
  if(lo<=stop)close(b,Math.min(op,stop),exitReason(p,stop));
  else if(hi>=Number(p.target_bid))close(b,Number(p.target_bid),"TAKE_PROFIT");
  else{const next=advanceTrail(p,hi);if(next)p.peak_bid=next;}
 }
 for(let i=360;i<list[0].candles.length;i++){
  const ts=list[0].candles[i].ts,key=sessionKey(ts);
  if(key!==session){session=key;startCash=cash+(p?.cost_micro||0);sessionPnl=0;consecutive=0;}
  if(p){monitor(list.find(x=>x.symbol===p.symbol).candles[i]);continue;}
  if(cash<2e6||consecutive>=2||sessionPnl<=-startCash*.02)continue;
  const settings={...defaults,capital:Math.min(200,cash/1e6)};
  const candidates=list.map(x=>({x,a:assess({symbol:x.symbol,candles:x.candles.slice(i-360,i),quote:q(x.candles[i-1].close,ts),minOrderUsdt:1,quoteVolume24h:1000000},ts,settings,{openPosition:false,sessionRealizedPnl:sessionPnl/1e6})}))
   .filter(c=>c.a.action==="PAPER_BUY").sort((a,b)=>b.a.score-a.a.score||b.a.estimatedNetReturn-a.a.estimatedNetReturn||a.x.symbol.localeCompare(b.x.symbol));
  for(const {x,a} of candidates){
   const b=x.candles[i];if(Math.abs(b.open/x.candles[i-1].close-1)>.001)continue;
   const budget=Math.min(cash*.01,startCash*.02+Math.min(0,sessionPnl))/1e6;
   p=paperEntry({...a,notional:Math.min(a.notional,budget/(a.estimatedLoss+.002))},q(b.open,ts),{quantityPrecision:6,minTradeUSDT:1,maxMarketOrderValue:200},settings,cash,ts);
   if(p){cash-=p.cost_micro;monitor(b);break;}
  }
 }
 const gain=trades.reduce((n,t)=>n+Math.max(0,t.pnl_micro),0),loss=trades.reduce((n,t)=>n+Math.max(0,-t.pnl_micro),0);
 return {symbol:"SHARED PORTFOLIO",mode:"single shared capital; one open position; modeled costs and infinite depth; aligned historical coins only",closedTrades:trades.length,realizedNetUsd:(gain-loss)/1e6,closedTradeDrawdown:drawdown,profitFactor:loss?gain/loss:null,expectancyUsd:trades.length?(gain-loss)/1e6/trades.length:null,openPosition:p,endingCashUsd:cash/1e6,trades};
}
