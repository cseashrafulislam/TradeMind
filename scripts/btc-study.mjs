// Research only. Reuse the frozen Decimal fill and mark engine, never its entry dispatcher.
import fs from "node:fs";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import Decimal from "decimal.js";
import {fill} from "./adaptive-study.mjs";
const H=3600000,day=24*H,round=x=>Number(x.toFixed(8)),sum=x=>x.reduce((s,v)=>s+v,0);
export function replay(a,rows,scores,budget,scenario){
 const ledger=[],daily=[],reasons={},windows=[0,0,0];
 let cash=new Decimal(budget),peak=budget,dd=0,prior=budget,halt=false;
 const count=k=>reasons[k]=(reasons[k]??0)+1;
 function mark(value){
  peak=Math.max(peak,value);dd=Math.max(dd,100*(1-value/peak));
  if(dd>=8)halt=true;
 }
 if(rows.length!==scores.length||rows.length%3)throw Error("Incomplete forecasts");
 for(const [n,r] of rows.entries()){
  const score=scores[n],side=Math.sign(score),j=r.index+(scenario==="DELAY"?1:0),at=a.market[j][0];
  if(!Number.isFinite(score)||r.decision%(8*H)||at!==r.decision+H*(scenario==="DELAY"?2:1)||
     (n&&r.decision!==rows[n-1].decision+8*H)||Math.floor(at/(8*H))!==Math.floor((at+4*H)/(8*H)))throw Error("Timing invariant");
  if(halt)count("DRAWDOWN");
  else if(Math.abs(score)<=37)count("BELOW_BASE_COST");
  else{
   const reference=a.market[r.index-2][4],distance=Math.max(.01,2*r.atr);
   const c={reference,side,signalAt:at,holdHours:4,stop:new Decimal(reference).mul(1-side*distance),
    volumeCapacity:Decimal.min(...a.market.slice(r.index-25,r.index-1).map(x=>x[5])).mul(".005")};
   const row={a,j,c,market:"FUTURES",end:a.end};
   const f=fill(row,scenario==="DELAY"?"BASE":scenario,cash,(_,delta)=>mark(+cash.plus(delta)),{audit:true});
   if(!f)count("SIZE_OR_PRICE_VETO");
   else{
    const net=new Decimal(f.gross).minus(f.fee).plus(f.funding);
    cash=cash.plus(net);mark(+cash);
    if(f.at>at+4*H||+f.funding!==0||cash.lte(0))throw Error("Settlement/exposure invariant");
    windows[new Date(at).getUTCFullYear()-2023-(new Date(at).getUTCMonth()<8?1:0)]+=+net;
    const paired=fill({...row,c:{...c,holdHours:2}},scenario==="DELAY"?"BASE":scenario,cash.minus(net));
    if(!paired||paired.entry!==f.entry||paired.qty!==f.qty)throw Error("Paired entry mismatch");
    ledger.push({...f,paired2hNet:paired.net,score,regime:r.rv>.01?"VOLATILE":r.r24>.01?"UP":r.r24<-.01?"DOWN":"RANGE",
     loss:net.gte(0)?null:f.raw>=0?"COST":f.reason==="STOP"?"STOP":"DIRECTION"});
   }
  }
  if(n%3===2){daily.push(+cash/prior-1);prior=+cash;}
 }
 const totals=k=>sum(ledger.map(f=>+f[k])),net=+cash.minus(budget),profit=sum(ledger.map(f=>Math.max(f.net,0))),loss=profit-net;
 const gross=totals("raw"),fees=totals("fee"),friction=gross-totals("gross"),funding=totals("funding");
 if(Math.abs(gross-friction-fees+funding-net)>1e-7)throw Error("Unreconciled P&L");
 const trades=ledger.length,avg=sum(daily)/daily.length,sd=Math.sqrt(sum(daily.map(v=>(v-avg)**2))/(daily.length-1));
 const report={budget,trades,reasons,gross:round(gross),fees:round(fees),friction:round(friction),funding,net:round(net),
  returnPct:round(100*net/budget),winPct:trades?round(100*ledger.filter(f=>f.net>0).length/trades):null,
  expectancy:trades?round(net/trades):null,pf:loss>1e-10?round(profit/loss):null,sharpe:sd?round(Math.sqrt(365)*avg/sd):null,
  markedDD:round(dd),paired2hNet:round(totals("paired2hNet")),annualNet:windows.map(round),withoutBest:trades?round(net-Math.max(...ledger.map(f=>f.net))):null,
  losses:Object.fromEntries(["DIRECTION","COST","STOP"].map(k=>[k,ledger.filter(f=>f.loss===k).length]))};
 return {ledger,daily,report};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const root=process.env.BTC_CACHE||".btc-cache";
 const read=k=>fs.readFileSync(root+"/"+k);
 const {version,inputs,packages,models,rows,predictions}=JSON.parse(read("replay.json"));
 const raw=read("bitget.json");
 if(createHash("sha256").update(raw).digest("hex")!==inputs["bitget.json"])throw Error("Source mismatch");
 const d=JSON.parse(raw),i=d.instrument;
 const a={...d,symbol:"BTCUSDT",interval:8*H,funding:new Map(d.funding),instrument:{...i,minOrderQty:i.minTradeNum,
  minOrderAmount:i.minTradeUSDT,quantityMultiplier:i.sizeMultiplier,priceMultiplier:new Decimal(i.priceEndStep).mul(new Decimal(10).pow(-i.pricePlace)),
  takerFeeRate:Decimal.max(i.takerFeeRate,".0006")}};
 const runs={},daily={};
 for(const [key,scores] of Object.entries(predictions)){
  runs[key]={};
  for(const budget of [10,50,100,500]){
   const result=runs[key][budget]={};
   for(const scenario of ["BASE","STRESS","DELAY"]){
    const r=replay(a,rows,scores,budget,scenario);
    result[scenario]=r.report;
    if(budget===100&&scenario==="BASE")daily[key]=r.daily;
    fs.writeFileSync(root+"/"+version+"/"+key+"-"+budget+"-"+scenario+".json",JSON.stringify(r.ledger));
   }
  }
 }
 fs.writeFileSync(root+"/runs.json",JSON.stringify({version,inputs,packages,models,runs,daily}));
}
