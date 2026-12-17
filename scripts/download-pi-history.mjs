// Public data only. No authentication, orders, or fallback data synthesis.
import fs from "node:fs";
import {normalizePage} from "./download-futures-history.mjs";
const symbol="PIUSDT",minute=60000,root="https://api.bitget.com";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Resource bound, not a chosen training lookback. Exceeding it fails explicitly.
export const maxHistoryRows=2000000;
export async function get(path,params,fetcher=fetch){
 const url=new URL(path,root);for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
 const res=await fetcher(url,{redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!res.ok)throw Error("Bitget public API HTTP "+res.status+"; no bypass");
 const j=await res.json();if(j.code!=="00000"||!Array.isArray(j.data))throw Error("Invalid Bitget public response: "+String(j.code??"UNKNOWN").replace(/[^A-Z0-9_]/gi,"").slice(0,20));
 return j.data;
}
export async function piInstrument(market,fetcher=fetch,symbol="PIUSDT"){
 if(typeof symbol!=="string"||!/^[A-Z0-9]{2,24}USDT$/.test(symbol))throw Error("Invalid research symbol");
 if(!["SPOT","FUTURES"].includes(market))throw Error("Invalid market");
 const spot=market==="SPOT",category=spot?"SPOT":"USDT-FUTURES";
 const rows=await get(spot?"/api/v2/spot/public/symbols":"/api/v3/market/instruments",spot?{symbol}:{category,symbol},fetcher);
 const instrument=rows.find(x=>x.symbol===symbol&&x.quoteCoin==="USDT"&&x.status==="online"&&(spot?x.baseCoin===symbol.slice(0,-4):x.category===category&&x.type==="perpetual"&&x.instrumentType==="crypto"));
 if(!instrument)throw Error("PIUSDT exact market instrument unavailable");
 return instrument;
}
export async function downloadPi(market,days,budget,{fetcher=fetch,now=Date.now(),pause=sleep}={}){
 if(!["SPOT","FUTURES"].includes(market)||(days!==null&&(!Number.isInteger(days)||days<2||days>90))||(budget!=null&&(!Number.isFinite(budget)||budget<1||budget>100)))throw Error("Invalid market, days (2–90) or virtual budget");
 const spot=market==="SPOT",category=spot?"SPOT":"USDT-FUTURES",end=Math.floor(now/minute)*minute,start=days===null?null:end-days*1440*minute;
 const instrument=await piInstrument(market,fetcher);
 if(days===null)return downloadAvailable(category,instrument,end,fetcher,pause,now);
 const candles=[];
 for(let at=start;at<end;){
  // Documented history endpoint: max 100 rows. Two spare boundary rows.
  const next=Math.min(end,at+98*minute);
  const raw=await get("/api/v3/market/history-candles",{category,symbol,interval:"1m",type:"market",startTime:at-1,endTime:next,limit:100},fetcher);
  candles.push(...normalizePage(raw,at,next));at=next;await pause(150);
 }
 return {symbol,category,...(budget==null?{}:{budget}),instrument,candles,source:{provider:"Bitget public history-candles",start,end,downloadedAt:now,limitations:"Current instrument metadata; no historical order-book or funding observations"}};
}
// Walk backwards from latest closed minute. Never silently bridge a gap.
export async function downloadAvailable(category,instrument,end,fetcher,pause,now,earliest=null){
 const symbol=instrument?.symbol;if(typeof symbol!=="string"||!/^[A-Z0-9]{2,24}USDT$/.test(symbol))throw Error("Invalid research symbol");
 const launch=Number(instrument.launchTime),listing=Number.isSafeInteger(launch)&&launch>0&&launch<end?Math.ceil(launch/minute)*minute:null,floor=listing===null?earliest:earliest===null?listing:Math.max(listing,earliest);
 let cursor=end,count=0,boundary=null;const pages=[];
 while(floor===null||cursor>floor){
  const at=Math.max(floor??0,cursor-98*minute);
  if(at>=cursor){boundary="TIME_ORIGIN";break;}
  const raw=await get("/api/v3/market/history-candles",{category,symbol,interval:"1m",type:"market",startTime:at-1,endTime:cursor,limit:100},fetcher);
  if(!raw.length){
   // An empty response before a known listing is a legitimate boundary;
   // otherwise expose uncertainty, never imply all exchange history was proven.
   if(listing!==null&&cursor>floor)throw Error("Empty history page after reported listing; possible missing data");
   if(!count)throw Error("No recent closed market candles");
   const probe=await get("/api/v3/market/history-candles",{category,symbol,interval:"1m",type:"market",startTime:Math.max(0,at-98*minute)-1,endTime:at,limit:100},fetcher);
   if(probe.length)throw Error("History gap before collected candles");
   boundary="API_EMPTY_BOUNDARY_UNVERIFIED";break;
  }
  const times=raw.filter(row=>Array.isArray(row)&&Number(row[0])>=at&&Number(row[0])<cursor).map(row=>Number(row[0]));
  if(!times.length)throw Error("History page outside requested interval");
  const first=Math.min(...times),part=normalizePage(raw,first,cursor);
  if(first>at){
   if(listing!==null)throw Error("Partial history page after reported listing");
   const probe=await get("/api/v3/market/history-candles",{category,symbol,interval:"1m",type:"market",startTime:Math.max(0,first-98*minute)-1,endTime:first,limit:100},fetcher);
   if(probe.some(row=>Array.isArray(row)&&Number(row[0])<first))throw Error("History gap before partial page");
   boundary="API_PARTIAL_BOUNDARY_UNVERIFIED";
  }
  count+=part.length;if(count>maxHistoryRows)throw Error("History resource guard exceeded; use partitioned offline research");
  pages.push(part);cursor=first;
  if(boundary)break;
  await pause(100);
 }
 if(!count)throw Error("No usable history");
 const candles=pages.reverse().flat();
 return {symbol,category,instrument,candles,source:{provider:"Bitget public history-candles",start:cursor,end,downloadedAt:now,boundary:boundary||(floor===earliest&&earliest!==null?"ROLLING_BOOTSTRAP_REACHED":"REPORTED_LISTING_REACHED"),reportedLaunch:listing,limitations:"Contiguous accessible history only; unknown API boundary is not proof of full exchange history. Current metadata, no historical order book or funding."}};
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href){
 const args=process.argv.slice(2),[market,days]=args,out=args.at(-1),budget=args.length===4?Number(args[2]):null;if(![3,4].includes(args.length)||!out||fs.existsSync(out))throw Error("Specify new output: SPOT|FUTURES auto|DAYS [legacy budget] file.json");
 const data=await downloadPi(market,days==="auto"?null:Number(days),budget);fs.writeFileSync(out,JSON.stringify(data),{flag:"wx"});console.log(data.category+" "+data.candles.length+" closed PIUSDT candles");
}
