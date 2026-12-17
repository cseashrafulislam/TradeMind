// Descriptive movement study only: no signals, fills, model weights or order permission.
// Sample nonoverlapping horizons; use next-open and end-close, not best intrabar prices.
import fs from "node:fs";
import {isEntryWindow} from "../packages/strategy/src/index.ts";
const minute=60000;
const positive=x=>typeof x==="number"&&Number.isFinite(x)&&x>0;
export function netMovement(open,close,direction,cost){
 const sign=direction,entry=open*(1+sign*cost.spreadBps/20000)*(1+sign*cost.slippageBps/10000),exit=close*(1-sign*cost.spreadBps/20000)*(1-sign*cost.slippageBps/10000);
 return (sign*(exit-entry)-(entry+exit)*cost.feeBps/10000-entry*cost.fundingBps/10000)/entry;
}
export function costDiagnostic(data){
 const b=data.candles,spot=data.category==="SPOT",feeRaw=data.instrument?.takerFeeRate,fee=Math.max(10,Number(feeRaw)*10000);
 if(!/^[A-Z0-9]{2,24}USDT$/.test(data.symbol)||data.instrument?.symbol!==data.symbol||(!spot&&data.category!=="USDT-FUTURES")||feeRaw==null||feeRaw===""||!Number.isFinite(fee)||Number(feeRaw)<0||fee>100||!Array.isArray(b)||b.length<240||b.some((x,i)=>!Number.isSafeInteger(x.ts)||x.ts%minute||i&&x.ts-b[i-1].ts!==minute||![x.open,x.close].every(positive))||b.at(-1).ts+minute>Date.now())throw Error("Invalid cost diagnostic history");
 const scenarios={base:{spreadBps:10,slippageBps:10,feeBps:fee,fundingBps:spot?0:5},stress:{spreadBps:25,slippageBps:25,feeBps:fee*2,fundingBps:spot?0:10}},results={};
 for(const horizon of [15,60,240]){
  const span=horizon*minute,offset=((span-b[0].ts%span)%span)/minute;
  const stats=Object.fromEntries(Object.keys(scenarios).map(k=>[k,{long:{positive:0,sum:0},...(spot?{}:{short:{positive:0,sum:0}})}]));
  let n=0;
  for(let j=offset;j+horizon<=b.length;j+=horizon){
   const ts=b[j].ts;if(!isEntryWindow(ts,120))continue;
   // Restrict all windows to end before the next 02:00 Dhaka session close.
   const local=new Date(ts+21600000),hour=local.getUTCHours(),mins=hour*60+local.getUTCMinutes(),remaining=mins<120?120-mins:1560-mins;
   if(horizon>remaining)continue;
   const open=b[j].open,close=b[j+horizon-1].close;n++;
   for(const [key,cost] of Object.entries(scenarios))for(const [side,v] of Object.entries(stats[key])){
    const x=netMovement(open,close,side==="long"?1:-1,cost);v.positive+=Number(x>0);v.sum+=x;
   }
  }
  results[horizon]={samples:n,scenarios:Object.fromEntries(Object.entries(stats).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).map(([side,z])=>[side,{positiveWindows:z.positive,positiveRate:n?z.positive/n:null,meanNetReturn:n?z.sum/n:null,flatPriceCost: -netMovement(1,1,side==="long"?1:-1,scenarios[k])}]))]))};
 }
 return {symbol:data.symbol,market:spot?"SPOT":"FUTURES",start:b[0].ts,end:b.at(-1).ts+minute,results,notice:"Fixed-clock nonoverlapping hypothetical movement after synthetic costs; not trades, signal accuracy or wallet returns. No selection on future direction; no stops or liquidity replay. 240-minute windows are diagnostic only, not the runtime DAY deadline."};
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href)console.log(JSON.stringify(costDiagnostic(JSON.parse(fs.readFileSync(process.argv[2],"utf8")))));
