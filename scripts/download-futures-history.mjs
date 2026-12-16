// Read-only historical market data collector. No credentials, signed requests or orders.
import fs from "node:fs";
import {validFuture} from "../apps/worker/demo-scan.mjs";
const cat="USDT-FUTURES",minute=60000,root="https://api.bitget.com";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function get(path,params,fetcher=fetch){
 const url=new URL(path,root);for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
 const response=await fetcher(url,{redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error("Public market API HTTP "+response.status+"; stop without bypassing restrictions");
 const j=await response.json();if(j.code!=="00000"||!Array.isArray(j.data))throw Error("Invalid market API response");
 return j.data;
}
export function normalizePage(raw,start,end){
 const map=new Map();
 for(const row of raw){
  if(!Array.isArray(row)||row.length<6||row.slice(0,6).some(x=>x===null||x===""))throw Error("Invalid candle row");
  const [ts,open,high,low,close,volume]=row.slice(0,6).map(Number);
  if(!Number.isSafeInteger(ts)||ts%minute||![open,high,low,close].every(x=>Number.isFinite(x)&&x>0)||high<Math.max(open,close)||low>Math.min(open,close)||!Number.isFinite(volume)||volume<0)throw Error("Invalid candle values");
  if(ts<start||ts>=end)continue;
  const b={ts,open,high,low,close,volume};if(map.has(ts)&&JSON.stringify(map.get(ts))!==JSON.stringify(b))throw Error("Conflicting duplicate candle");
  map.set(ts,b);
 }
 const bars=[...map.values()].sort((a,b)=>a.ts-b.ts);
 if(bars.length!==(end-start)/minute||bars.some((b,j)=>b.ts!==start+j*minute))throw Error("Missing candle data; no synthetic gap filling");
 return bars;
}
export async function download(symbol,days,budget,{fetcher=fetch,now=Date.now(),pause=sleep}={}){
 if(!validFuture(symbol)||!Number.isInteger(days)||days<2||days>90||!Number.isFinite(budget)||budget<1||budget>100)throw Error("Invalid symbol, days (2–90), or virtual budget");
 const end=Math.floor(now/minute)*minute,start=end-days*1440*minute;
 const instruments=await get("/api/v3/market/instruments",{category:cat,symbol},fetcher);
 const i=instruments.find(x=>x.symbol===symbol&&x.category===cat&&x.type==="perpetual"&&x.quoteCoin==="USDT"&&x.instrumentType==="crypto"&&x.status==="online");
 if(!i)throw Error("USDT perpetual instrument not found");
 const candles=[];
 for(let at=start;at<end;){
  // Documented recent candles API: max 1000 entries. Request 998 whole intervals.
  const next=Math.min(end,at+998*minute);
  const raw=await get("/api/v3/market/candles",{category:cat,symbol,interval:"1m",type:"market",startTime:at,endTime:next,limit:1000},fetcher);
  candles.push(...normalizePage(raw,at,next));at=next;await pause(150);
 }
 return {symbol,category:cat,budget,instrument:i,candles,source:{provider:"Bitget public v3 candles",start,end,downloadedAt:now,limitations:"Current instrument metadata; no historical order-book or funding observations"}};
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href){
 const [symbol,days,budget,out]=process.argv.slice(2);
 if(!out)throw Error("Usage: npm run --silent demo:download -- SYMBOL DAYS BUDGET output.json");
 const data=await download(symbol,Number(days),Number(budget));fs.writeFileSync(out,JSON.stringify(data),{flag:"wx"});
 console.log("Saved "+data.candles.length+" closed futures candles to "+out);
}
