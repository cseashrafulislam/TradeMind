// Pure research math. Forecasts are dimensionless. Prices, quantities and fees use Decimal.
import Decimal from "decimal.js";

export const H=3600000,period=8*H,study="btc-payoff-v1";
export const columns="r1 r4 r24 rv atr volume channel premium delta cvd venue divergence".split(" ");
const D=Decimal.clone({precision:40}),d=v=>new D(v),sum=xs=>xs.reduce((a,b)=>a+b,0);
export function requireData(ok,reason="INVALID_OBSERVATION"){
 if(!ok)throw Error(reason);
}
function amount(v){
 requireData(["string","number"].includes(typeof v)&&/^\d{1,15}(\.\d{1,20})?$/.test(String(v)));
 return d(v);
}
function positive(v){const x=amount(v);requireData(x.gt(0));return x;}
const rules="fundInterval minTradeNum minTradeUSDT sizeMultiplier priceEndStep pricePlace maxOrderQty maxMarketOrderQty takerFeeRate".split(" ");
export function checkContract(i,base){
 for(const k of ["symbol","symbolType","symbolStatus","quoteCoin"])
  requireData(i?.[k]===base[k],"CONTRACT_CHANGED");
 requireData(i.symbol==="BTCUSDT"&&i.symbolType==="perpetual"&&i.symbolStatus==="normal"&&i.quoteCoin==="USDT"&&
  rules.every(k=>amount(i[k]).eq(base[k]))&&Number(i.fundInterval)===8,"CONTRACT_CHANGED");
}
// A 100 USDT sweep is a conservative depth diagnostic. Charge any excess only once.
export function depthCost(book,at,ingested,fee){
 requireData([book?.at,at,ingested].every(Number.isSafeInteger)&&book.at<=ingested&&ingested<=at&&at-book.at<=15000,"BOOK_TIMING");
 const bid=positive(book.bid.price),ask=positive(book.ask.price);
 const bv=positive(book.bid.vwap),av=positive(book.ask.vwap);
 requireData(bid.lt(ask)&&bv.lte(bid.add("0.00000001"))&&av.gte(ask.sub("0.00000001"))&&
  positive(book.ask.depth).gte(100)&&positive(book.bid.depth).gte(100),"BOOK_DEPTH");
 const mid=bid.plus(ask).div(2),spread=ask.sub(bid).mul(10000).div(mid),sweep=av.sub(bv).mul(10000).div(mid);
 requireData([book.spreadBps,book.sweep100Bps].every(Number.isFinite)&&spread.sub(book.spreadBps).abs().lt("1e-7")&&
  sweep.sub(book.sweep100Bps).abs().lt("1e-7")&&sweep.gt(0),"BOOK_INCONSISTENT");
 const total=D.max(6,positive(fee).mul(10000)).mul(2).add(D.max(5,spread)).add(D.max(20,sweep.minus(spread)));
 return {spreadBp:spread.toNumber(),sweepBp:sweep.toNumber(),costBp:total.toNumber()};
}
function bar(b,t,market){
 requireData(Array.isArray(b)&&b.length===6&&b[0]===t,"SHIFTED_BAR");
 const [o,h,l,c]=b.slice(1,5).map(positive);
 const v=amount(b[5]);
 requireData(l.lte(D.min(o,c))&&h.gte(D.max(o,c))&&(!market||v.gt(0)),"BAD_BAR");
 return {o,h,l,c,v};
}
// Use the last 25 completed hours. No current open, incomplete high or future exit is an input.
export function vector(bars,h){
 requireData(bars.length===25&&h%period===0,"INCOMPLETE_WINDOW");
 const deltas=[],volumes=[],market=[];
 for(const [j,r] of bars.entries()){
  const t=h-(25-j)*H,b=r.reference;
  market.push(bar(r.market,t,true));
  requireData(b.t===t&&Number.isSafeInteger(b.trades)&&b.trades>0&&positive(b.close).gt(0));
  const v=positive(b.volume),buy=amount(b.takerBuy);
  requireData(buy.lte(v));
  volumes.push(+v);deltas.push(+buy.mul(2).sub(v));
 }
 const last=market[24],close=+last.c,prior=market.slice(0,24);
 const mark=bar(bars[24].mark,h-H,false),ret=n=>close/market[24-n].c-1;
 const changes=prior.map((p,k)=>market[k+1].c/p.c-1),mean=sum(changes)/24;
 const rv=Math.sqrt(sum(changes.map(v=>(v-mean)**2))/23);
 const ranges=market.slice(11).map((p,j)=>Math.max(+p.h,+market[j+10].c)-Math.min(+p.l,+market[j+10].c));
 const high=Math.max(...prior.map(p=>+p.h)),low=Math.min(...prior.map(p=>+p.l));
 const b=bars[24].reference.close;
 const v=[ret(1),ret(4),ret(24),rv,sum(ranges)/14/close,+last.v*24/sum(market.slice(1).map(x=>+x.v)),
  (close-low)/(high-low),close/mark.c-1,deltas[24]/volumes[24],sum(deltas.slice(1))/sum(volumes.slice(1)),
  close/b-1,ret(4)-(b/bars[20].reference.close-1)];
 requireData(v.every(Number.isFinite)&&v[4]>0,"INVALID_FEATURES");
 return v;
}
export function predict(model,x){
 requireData(x.length===columns.length&&x.every(Number.isFinite)&&model.columns?.join(",")===columns.join(","),"FEATURE_ORDER");
 return ["long","short"].map(side=>{
  const fit=model[side];
  requireData([fit.mean,fit.scale,fit.weights].every(a=>a?.length===x.length&&a.every(Number.isFinite))&&
   fit.scale.every(v=>v>0)&&Number.isFinite(fit.shift),"BAD_FIT");
  const value=fit.shift+sum(x.map((v,j)=>(v-fit.mean[j])/fit.scale[j]*fit.weights[j]));
  requireData(Number.isFinite(value),"BAD_FORECAST");
  return value;
 });
}
export function calibrated(c){
 return Number.isSafeInteger(c?.fills)&&c.fills>=30&&Number.isSafeInteger(c.blocks)&&c.blocks>=12&&
  Number.isFinite(c.withoutBestBp)&&c.withoutBestBp>0&&Number.isFinite(c.lowerBp)&&c.lowerBp>0;
}
export function classify(model,estimates,costBp=37){
 requireData(estimates.length===2&&estimates.every(Number.isFinite)&&Number.isFinite(costBp)&&costBp>=37,"BAD_FORECAST");
 const [long,short]=estimates,side=long>=short?"long":"short",netBp=Math.max(long,short)-(costBp-37);
 const c=model.calibration[side];
 const reason=long===short?"TIE":netBp<=0?"NONPOSITIVE_NET":!calibrated(c)?"UNPROVEN_SIDE":
  c.lowerBp<=costBp-37?"COST_BUFFER":"RESEARCH_ONLY";
 return {longBp:long,shortBp:short,netBp,side,costBp,reason};
}
