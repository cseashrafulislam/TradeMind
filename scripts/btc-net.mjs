// Research only. This module has no exchange client, order dispatcher or persistence.
import fs from "node:fs";
import {pathToFileURL} from "node:url";
import Decimal from "decimal.js";
import {fill} from "./adaptive-study.mjs";

const H=3600000, D=Decimal.clone({precision:40}), n=x=>new D(x);
export const protocol="btc-net-v2";
const fields=["minTradeNum","minTradeUSDT","sizeMultiplier","priceEndStep","maxOrderQty","maxMarketOrderQty","takerFeeRate"];
export function instrument(i){
 if(i?.symbol!=="BTCUSDT"||i.symbolType!=="perpetual"||i.symbolStatus!=="normal"||
  i.quoteCoin!=="USDT"||Number(i.fundInterval)!==8||!/^\d{1,2}$/.test(String(i.pricePlace))||
  fields.some(k=>!/^\d+(\.\d+)?$/.test(i[k])||!n(i[k]).gt(0))||n(i.takerFeeRate).gt(".01"))
  throw Error("BTC contract missing or changed");
 return {...i,minOrderQty:i.minTradeNum,minOrderAmount:i.minTradeUSDT,quantityMultiplier:i.sizeMultiplier,
  priceMultiplier:n(i.priceEndStep).mul(n(10).pow(-Number(i.pricePlace))),takerFeeRate:D.max(i.takerFeeRate,".0006")};
}
export function asset({instrument:i,market,mark}){
 if(!Array.isArray(market)||!market.length||market.length!==mark?.length)throw Error("Missing BTC series");
 for(const [k,x] of market.entries()){
  for(const row of [x,mark[k]]){
   if(!Array.isArray(row)||row.length<6||!Number.isSafeInteger(row[0])||row[0]%H||row[0]!==market[0][0]+k*H||
    !row.slice(1,6).every(v=>["string","number"].includes(typeof v)&&String(v).trim()&&Number.isFinite(+v))||
    !(+row[3]>0&&+row[5]>=0&&+row[2]>=Math.max(+row[1],+row[4])&&+row[3]<=Math.min(+row[1],+row[4])))
    throw Error("Invalid or misaligned market/mark");
  }
 }
 return {symbol:"BTCUSDT",market,mark,interval:8*H,end:market.at(-1)[0]+H,instrument:instrument(i),funding:new Map()};
}
// Both labels and replay use v1's actual sizing, entry veto, mark stop, gap and fee logic.
export function attempt(a,r,side,scenario,equity,trace=()=>{}){
 const j=r.index+(scenario==="DELAY"?1:0),at=r.decision+(scenario==="DELAY"?2:1)*H;
 if(!["BASE","DELAY","STRESS"].includes(scenario)||![1,-1].includes(side)||
   !Number.isInteger(j)||r.index<25||!Number.isSafeInteger(r.decision)||r.decision%(8*H)||
   !Number.isFinite(r.atr)||r.atr<=0||a.market[j]?.[0]!==at||at+4*H>a.end||
   Math.floor(at/(8*H))!==Math.floor((at+4*H)/(8*H)))throw Error("Unsafe label window");
 const ref=n(a.market[r.index-2][4]),distance=Math.max(.01,2*r.atr);
 const c={side,reference:ref.toFixed(),signalAt:at,holdHours:4,stop:ref.mul(1-side*distance),
  volumeCapacity:D.min(...a.market.slice(r.index-25,r.index-1).map(x=>x[5])).mul(".005")};
 return fill({a,j,c,market:"FUTURES",end:a.end},scenario==="STRESS"?"STRESS":"BASE",equity,trace,{audit:true});
}
export function label(a,row,side){
 const f=attempt(a,row,side,"BASE","100");
 // Ex ante account change per decision. Retain a separate fill flag, so a veto
 // is neither a profit nor an imputed market outcome. Missing data throws above.
 return f?{filled:true,netUSDT:n(f.gross).minus(f.fee).plus(f.funding).toFixed(),reason:f.reason,quantity:f.qty}:{
  filled:false,netUSDT:"0",reason:"SIZE_OR_PRICE_VETO",quantity:"0"};
}
export function decision(signal,challenger){
 const {gross,longNet,shortNet,hurdle=37}=signal;
 if(![gross,longNet,shortNet,hurdle].every(Number.isFinite)||hurdle<37)throw Error("Invalid forecast");
 if(Math.abs(gross)<=hurdle)return "GROSS_HURDLE";
 if(challenger&&(gross>0?longNet:shortNet)<=0)return "NET_VETO";
 return "ELIGIBLE";
}
export function evaluate(a,rows,signals,scenario,challenger){
 if(!rows.length||rows.length!==signals.length||rows.length%3||rows[0].decision%(24*H))throw Error("Incomplete evaluation");
 let cash=n(100),peak=cash,dd=n(0),prior=cash,halted=false,paused=false;
 const daily=[],ledger=[],reasons={},skips=reason=>{reasons[reason]=(reasons[reason]||0)+1;};
 function mark(v){
  peak=D.max(peak,v);dd=D.max(dd,peak.minus(v).div(peak));
  if(dd.gte(".08"))halted=true;
  if(v.lte(prior.mul(".98")))paused=true;
 }
 for(const [i,r] of rows.entries()){
  if(r.decision!==rows[0].decision+i*8*H||r.decision!==signals[i].decision)throw Error("Prediction alignment");
  const signal=signals[i],state=decision(signal,challenger);
  if(halted||paused)skips(halted?"DRAWDOWN":"DAILY_LIMIT");
  else if(state!=="ELIGIBLE")skips(state);
  else{
   const side=Math.sign(signal.gross);
   // Extra crossing cost from observed depth above the frozen 37 bp round trip.
   // Quantity and tick treatment remain unchanged. Never credit a cheaper book.
   const extraBp=n(signal.hurdle??37).minus(37).mul(scenario==="STRESS"?2:1);
   const f=attempt(a,r,side,scenario,cash.toFixed(),(_,delta)=>mark(cash.plus(delta.toFixed())));
   if(!f)skips("SIZE_OR_PRICE_VETO");
   else{
    const simulated=n(f.gross).minus(f.fee).plus(f.funding);
    if(!n(f.funding).isZero()||simulated.minus(f.net).abs().gt("0.00000001"))throw Error("Settlement mismatch");
    const open=n(a.market[r.index+(scenario==="DELAY"?1:0)][1]);
    const reserve=extraBp.mul(open).mul(f.qty).div(10000);
    const raw=n(f.reference).minus(open).mul(side).mul(f.qty);
    const net=simulated.minus(reserve);
    cash=cash.add(net);mark(cash);
    ledger.push({decision:r.decision,entryAt:f.entryAt,exitAt:f.at,side,qty:f.qty,entry:f.entry,exit:f.exit,
     reason:f.reason,grossBp:signal.gross,netEstimateUSDT:side>0?signal.longNet:signal.shortNet,
     raw:raw.toFixed(),execution:raw.minus(f.gross).toFixed(),excessBookReserve:reserve.toFixed(),fee:f.fee,funding:f.funding,net:net.toFixed(),equity:cash.toFixed()});
   }
  }
  if(i%3===2){daily.push(cash.minus(prior).toFixed());prior=cash;paused=false;}
 }
 return {ledger,daily,reasons,net:cash.minus(100).toFixed(),drawdown:dd.toNumber()};
}
export function run(input){
 const a=asset(input),{rows,signals}=input;
 if(input.mode==="labels")return rows.map(r=>[label(a,r,1),label(a,r,-1)]);
 if(input.mode!=="compare")throw Error("Unknown mode");
 return Object.fromEntries(["control","veto"].map(key=>[key,Object.fromEntries(
  ["BASE","STRESS","DELAY"].map(s=>[s,evaluate(a,rows,signals,s,key==="veto")]))]));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 process.stdout.write(JSON.stringify(run(JSON.parse(fs.readFileSync(0,"utf8")))));
}
