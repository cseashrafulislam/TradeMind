import {assess,defaults} from "./index.ts";
import {paperEntry,paperExit,sessionKey,effectiveStop,advanceTrail,exitReason} from "./paper.mjs";
export function replay(input,{capital=10,spreadBps=20,minOrder=1,precision=6,volume=1000000}={}){
 if(!input||typeof input!=="object"||!Array.isArray(input.candles))throw Error("Invalid replay dataset");
 if(input.symbol!=null&&(typeof input.symbol!=="string"||!/^[A-Z0-9]{2,30}USDT$/.test(input.symbol)))throw Error("Invalid replay symbol");
 const bars=input.candles,initial=Number(capital),spread=Number(spreadBps)/10000,minimum=Number(minOrder);precision=Number(precision);volume=Number(volume);
 if(!Array.isArray(bars)||bars.length<361||bars.length>10080||!Number.isFinite(initial)||initial<2||initial>200||!Number.isFinite(spread)||spread<0||spread>=0.1||!Number.isFinite(minimum)||minimum<=0||!Number.isInteger(precision)||precision<0||precision>18||!Number.isFinite(volume)||volume<=0)throw new Error("Invalid replay inputs");
for(let i=0;i<bars.length;i++){
 const b=bars[i];
 if(!b||!Number.isSafeInteger(b.ts)||b.ts%60000||i&&b.ts-bars[i-1].ts!==60000||![b.open,b.high,b.low,b.close].every(v=>Number.isFinite(v)&&v>0)||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)||!Number.isFinite(b.volume)||b.volume<0)throw new Error("Missing or invalid historical candle "+i);
}
let cash=Math.round(initial*1e6),p=null,session="",startCash=cash,sessionPnl=0,consecutive=0,peak=cash,drawdown=0;const trades=[];
const q=(mid,ts)=>({ts,bid:mid*(1-spread/2),ask:mid*(1+spread/2),bidSize:1e30,askSize:1e30});
function close(b,bid,reason){const e=paperExit(p,bid,b.ts+60000,reason),pnl=e.proceeds_micro-p.cost_micro;cash+=e.proceeds_micro;sessionPnl+=pnl;consecutive=pnl<0?consecutive+1:0;trades.push({...p,...e,pnl_micro:pnl});p=null;peak=Math.max(peak,cash);drawdown=Math.max(drawdown,(peak-cash)/peak);}
for(let i=360;i<bars.length;i++){
 const b=bars[i],key=sessionKey(b.ts);
 if(key!==session){session=key;startCash=cash+(p?.cost_micro||0);sessionPnl=0;consecutive=0;}
 if(p){
  const lo=q(b.low,b.ts).bid,hi=q(b.high,b.ts).bid,op=q(b.open,b.ts).bid;
  const stop=Number(effectiveStop(p));
  if(lo<=stop)close(b,Math.min(op,stop),exitReason(p,stop));
  else if(hi>=Number(p.target_bid))close(b,Number(p.target_bid),"TAKE_PROFIT");
  else {const peak=advanceTrail(p,hi);if(peak)p.peak_bid=peak;}
  continue;
 }
 if(consecutive>=2||sessionPnl<=-startCash*0.02||cash<2e6)continue;
 const prev=bars[i-1],signalQuote=q(prev.close,b.ts),s={...defaults,capital:Math.min(200,cash/1e6)};
 const a=assess({symbol:input.symbol||"REPLAYUSDT",candles:bars.slice(i-360,i),quote:signalQuote,minOrderUsdt:minimum,quoteVolume24h:volume},b.ts,s,{openPosition:false,sessionRealizedPnl:sessionPnl/1e6});
 const fill=q(b.open,b.ts);
 if(a.action!=="PAPER_BUY"||Math.abs(b.open/prev.close-1)>0.001)continue;
 const budget=Math.min(cash*0.01,startCash*0.02+Math.min(0,sessionPnl))/1e6;
 p=paperEntry({...a,notional:Math.min(a.notional,budget/(a.estimatedLoss+0.002))},fill,{quantityPrecision:precision,minTradeUSDT:minimum,maxMarketOrderValue:200},s,cash,b.ts);
 if(p){cash-=p.cost_micro;if(q(b.low,b.ts).bid<=Number(p.stop_bid))close(b,Math.min(fill.bid,Number(p.stop_bid)),"STOP_LOSS");else if(q(b.high,b.ts).bid>=Number(p.target_bid))close(b,Number(p.target_bid),"TAKE_PROFIT");else{const peak=advanceTrail(p,q(b.high,b.ts).bid);if(peak)p.peak_bid=peak;}}
}
const gain=trades.reduce((n,t)=>n+Math.max(0,t.pnl_micro),0),loss=trades.reduce((n,t)=>n+Math.max(0,-t.pnl_micro),0);

 return {mode:"single-symbol OHLC replay; modeled spread and infinite depth; not universe-selection backtest",closedTrades:trades.length,realizedNetUsd:(gain-loss)/1e6,closedTradeDrawdown:drawdown,profitFactor:loss?gain/loss:null,expectancyUsd:trades.length?(gain-loss)/1e6/trades.length:null,openPosition:p,endingCashUsd:cash/1e6,trades};
}
export function replayBatch(inputs,options){
 if(!Array.isArray(inputs)||inputs.length<1||inputs.length>5||inputs.some(i=>!i||!i.symbol)||new Set(inputs.map(i=>i.symbol)).size!==inputs.length)throw Error("Provide 1–5 distinct USDT datasets");
 return inputs.map(input=>({symbol:input.symbol,...replay(input,options)}));
}
