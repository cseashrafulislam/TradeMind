// Offline research only; no secrets, model training, account access or orders.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {downloadSwingHistory,publicHistory,HISTORY_START} from "./swing-history.mjs";
import {evaluateSwing,swingResearch} from "./spot-swing-research.mjs";
const day=86400000,span=4*3600000;
export const UNIVERSE=Object.freeze(["PI","BTC","ETH","SOL","XRP","BNB","ADA","DOGE","LINK","AVAX","DOT","LTC"].map(x=>x+"USDT"));
export const AS_OF=Date.UTC(2026,11,18,8); // freeze the experiment before further data arrive
const sha=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function fixedWindows(bars){
 const end=bars.length,from=bars[0].ts,through=bars.at(-1).ts+span;
 const windows=[{label:"ALL_AVAILABLE",start:from,end:through}];
 for(let n=0;n<4;n++){
  const a=AS_OF-(4-n)*180*day,b=a+180*day;
  windows.push({label:"180D_"+(n+1),start:a,end:b});
 }
 for(const d of [90,365])windows.push({label:"TRAILING_"+d+"D",start:AS_OF-d*day,end:AS_OF});
 return windows.map(w=>{
  const a=Math.max(w.start,from),z=Math.min(w.end,through);
  const first=Math.max(0,Math.ceil((a-from)/span)),last=Math.min(end,Math.floor((z-from)/span));
  return {...w,first,last,coverageDays:Math.max(0,last-first)*span/day,complete:w.start>=from&&w.end<=through};
 });
}
export function runRobustness(data){
 if(data.timeframeMinutes!==240||!UNIVERSE.includes(data.symbol)||data.candles.at(-1).ts+span!==AS_OF||data.candles[0].ts<HISTORY_START)throw Error("Wrong frozen history scope");
 // Reuse all production research validation; no alternative signal tuning.
 const frozen=swingResearch(data,AS_OF),bars=data.candles,fee=frozen.costs.base.feeBps;
 const costs={
  base:{...frozen.costs.base},
  stress:{...frozen.costs.stress},
  severe:{feeBps:fee*3,spreadBps:50,slippageBps:50},
  delayedWorst:{...frozen.costs.stress}
 };
 const cases=[],ledgers={};
 for(const w of fixedWindows(bars)){
  if(w.coverageDays<=0||w.first>=w.last)continue;
  for(const [name,c] of Object.entries(costs)){
   const label=w.label+":"+name;
   const options={audit:true,entryDelayBars:name==="delayedWorst"?1:0,worstStopFill:name==="delayedWorst"};
   const result=evaluateSwing(bars,w.first,w.last,c,true,options);
   const {tradeLog,...metrics}=result;
   cases.push({window:w.label,scenario:name,start:bars[w.first].ts,end:bars[w.last-1].ts+span,coverageDays:w.coverageDays,complete:w.complete,...metrics});
   if(w.label==="ALL_AVAILABLE")ledgers[label]=tradeLog;
  }
 }
 const full=cases.filter(x=>x.window==="ALL_AVAILABLE"),blocks=cases.filter(x=>x.window.startsWith("180D_"));
 const passes=(x,min)=>x.complete&&x.trades>=min&&x.netReturn>0&&x.profitFactor>=1.2&&x.intrabarMaxDrawdown<=.10;
 return {symbol:data.symbol,source:data.source,candles:bars.length,historySha256:sha(bars),costs,policy:frozen.policy,existingDecision:frozen.decision,
  cases,ledgers,positiveFull:full.filter(x=>x.netReturn>0).length,robustPass:full.length===4&&full.every(x=>passes(x,30))&&blocks.length===16&&blocks.every(x=>passes(x,5)),
  limitations:"Historical simulated fills only, each case independently starts with unit equity; windows overlap, costs and delay modeled, no actual order book, trading fee history, minimum-order sizing or realized P&L; fixed universe of currently listed coins has survivorship bias."};
}
async function retryHistory(params){
 for(let attempt=0;;attempt++){
  try{return await publicHistory(params);}
  catch(e){if(attempt>=3||!/HTTP (429|5[0-9]{2})\b/.test(e.message))throw e;await new Promise(r=>setTimeout(r,2000*2**attempt));}
 }
}
async function fetchInstrument(symbol){
 const u=new URL("https://api.bitget.com/api/v2/spot/public/symbols");u.searchParams.set("symbol",symbol);
 const r=await fetch(u,{redirect:"error",signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error("Instrument HTTP "+r.status);
 const j=await r.json();if(j.code!=="00000"||!Array.isArray(j.data))throw Error("Invalid instrument response");
 const i=j.data.find(x=>x.symbol===symbol&&x.baseCoin===symbol.slice(0,-4)&&x.quoteCoin==="USDT"&&x.status==="online");
 if(!i)throw Error("Exact online Spot instrument unavailable");
 return i;
}
async function main(){
 const dir=path.resolve(process.argv[2]??"swing-robustness-results");fs.mkdirSync(dir,{recursive:true});
 if(Date.now()<AS_OF)throw Error("Frozen time not yet reached");
 const result={asOf:AS_OF,universe:UNIVERSE,source:"Bitget public Spot historical 4H candles",cases:0,coins:[]};
 // Bound concurrency and never silently replace a failed symbol.
 let cursor=0;
 async function worker(){
  while(cursor<UNIVERSE.length){
   const symbol=UNIVERSE[cursor++];
   try{
    const raw=await downloadSwingHistory({symbol,category:"SPOT",instrument:await fetchInstrument(symbol)},{now:AS_OF,request:retryHistory,pause:ms=>new Promise(r=>setTimeout(r,Math.max(ms,320)))});
    raw.source.downloadedAt=Date.now();raw.source.evaluationAsOf=AS_OF;
    fs.writeFileSync(path.join(dir,symbol+"-candles.json"),JSON.stringify(raw));
    const r=runRobustness(raw);fs.writeFileSync(path.join(dir,symbol+"-audit.json"),JSON.stringify(r,null,2));
    const {ledgers,cases,...entry}=r;
    result.coins.push({...entry,status:"COMPLETE",caseCount:cases.length,full:cases.filter(c=>c.window==="ALL_AVAILABLE"),windows:cases.filter(c=>c.window!=="ALL_AVAILABLE").map(({window,scenario,complete,coverageDays,trades,netReturn,profitFactor,intrabarMaxDrawdown})=>({window,scenario,complete,coverageDays,trades,netReturn,profitFactor,intrabarMaxDrawdown}))});
    result.cases+=cases.length;
    console.log("COMPLETE "+symbol+" "+raw.candles.length+" candles "+cases.length+" cases");
   }catch(e){result.coins.push({symbol,status:"UNAVAILABLE",error:String(e.message).slice(0,400)});console.error("UNAVAILABLE "+symbol+" "+e.message);}
  }
 }
 await Promise.all(Array.from({length:2},worker));
 result.coins.sort((a,b)=>UNIVERSE.indexOf(a.symbol)-UNIVERSE.indexOf(b.symbol));
 fs.writeFileSync(path.join(dir,"summary.json"),JSON.stringify(result,null,2));
 console.log("ROBUSTNESS_SUMMARY "+JSON.stringify(result)); 
 if(result.coins.some(x=>x.status!=="COMPLETE"))process.exitCode=2;
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===path.resolve(process.argv[1]))await main();
