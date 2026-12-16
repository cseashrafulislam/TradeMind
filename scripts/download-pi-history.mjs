// Public data only. No authentication, orders, or fallback data synthesis.
import fs from "node:fs";
import {normalizePage} from "./download-futures-history.mjs";
const symbol="PIUSDT",minute=60000,root="https://api.bitget.com";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function get(path,params,fetcher){
 const url=new URL(path,root);for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
 const res=await fetcher(url,{redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!res.ok)throw Error("Bitget public API HTTP "+res.status+"; no bypass");
 const j=await res.json();if(j.code!=="00000"||!Array.isArray(j.data))throw Error("Invalid Bitget public response");
 return j.data;
}
export async function downloadPi(market,days,budget,{fetcher=fetch,now=Date.now(),pause=sleep}={}){
 if(!["SPOT","FUTURES"].includes(market)||!Number.isInteger(days)||days<2||days>90||(budget!=null&&(!Number.isFinite(budget)||budget<1||budget>100)))throw Error("Invalid market, days (2–90) or virtual budget");
 const spot=market==="SPOT",category=spot?"SPOT":"USDT-FUTURES",end=Math.floor(now/minute)*minute,start=end-days*1440*minute;
 const rows=await get(spot?"/api/v2/spot/public/symbols":"/api/v3/market/instruments",spot?{symbol}:{category,symbol},fetcher);
 const instrument=rows.find(x=>x.symbol===symbol&&x.quoteCoin==="USDT"&&x.status==="online"&&(spot?x.baseCoin==="PI"&&x.areaSymbol==="no":x.category===category&&x.type==="perpetual"&&x.instrumentType==="crypto"));
 if(!instrument)throw Error("PIUSDT exact market instrument unavailable");
 const candles=[];
 for(let at=start;at<end;){
  // Documented history endpoint: max 100 rows. Two spare boundary rows.
  const next=Math.min(end,at+98*minute);
  const raw=await get("/api/v3/market/history-candles",{category,symbol,interval:"1m",type:"market",startTime:at-1,endTime:next,limit:100},fetcher);
  candles.push(...normalizePage(raw,at,next));at=next;await pause(150);
 }
 return {symbol,category,...(budget==null?{}:{budget}),instrument,candles,source:{provider:"Bitget public history-candles",start,end,downloadedAt:now,limitations:"Current instrument metadata; no historical order-book or funding observations"}};
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href){
 const args=process.argv.slice(2),[market,days]=args,out=args.at(-1),budget=args.length===4?Number(args[2]):null;if(![3,4].includes(args.length)||!out||fs.existsSync(out))throw Error("Specify new output: SPOT|FUTURES DAYS [legacy budget] file.json");
 const data=await downloadPi(market,Number(days),budget);fs.writeFileSync(out,JSON.stringify(data),{flag:"wx"});console.log(data.category+" "+data.candles.length+" closed PIUSDT candles");
}
