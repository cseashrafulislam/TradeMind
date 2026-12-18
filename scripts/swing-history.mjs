// Bounded, public-only contiguous 4h candle collection for the existing Spot research.
const span=4*3600000,day=86400000;
export const FORWARD_START=Date.UTC(2026,11,19);
export const HISTORY_START=FORWARD_START-730*day;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const positive=x=>Number.isFinite(x)&&x>0;
export async function publicHistory(params,fetcher=fetch){
 const url=new URL("https://api.bitget.com/api/v3/market/history-candles");
 for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
 const r=await fetcher(url,{redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error("Bitget public history HTTP "+r.status);
 const j=await r.json();
 if(j?.code!=="00000"||!Array.isArray(j.data))throw Error("Invalid public history response");
 return j.data;
}
export function normalizeSwingPage(raw,start,end){
 const map=new Map();
 for(const r of raw){
  if(!Array.isArray(r)||r.length<6||r.slice(0,6).some(x=>x==null||x===""))throw Error("Malformed 4h candle");
  const [ts,open,high,low,close,volume]=r.slice(0,6).map(Number);
  if(!Number.isSafeInteger(ts)||ts%span||![open,high,low,close].every(positive)||high<Math.max(open,close)||low>Math.min(open,close)||!Number.isFinite(volume)||volume<0)throw Error("Invalid 4h candle");
  if(ts<start||ts>=end)continue;
  const b={ts,open,high,low,close,volume};
  if(map.has(ts)&&JSON.stringify(map.get(ts))!==JSON.stringify(b))throw Error("Conflicting duplicate 4h candle");
  map.set(ts,b);
 }
 const bars=[...map.values()].sort((a,b)=>a.ts-b.ts);
 if(bars.length&&(bars.at(-1).ts!==end-span||bars.some((b,j)=>j&&b.ts-bars[j-1].ts!==span)))throw Error("4h history gap; no synthetic fill");
 return bars;
}
export async function downloadSwingHistory(input,{now=Date.now(),request=publicHistory,pause=sleep}={}){
 const symbol=input.symbol,end=Math.floor(now/span)*span;
 if(input.category!=="SPOT"||!/^[A-Z0-9]{2,24}USDT$/.test(symbol)||input.instrument?.symbol!==symbol||end<=HISTORY_START||end-HISTORY_START>1096*day)throw Error("Invalid fixed research history scope");
 let cursor=end,boundary="FIXED_HISTORY_START";const chunks=[];
 const page=async(start,end)=>normalizeSwingPage(await request({category:"SPOT",symbol,interval:"4H",type:"market",startTime:start-1,endTime:end,limit:100}),start,end);
 while(cursor>HISTORY_START){
  const at=Math.max(HISTORY_START,cursor-98*span),bars=await page(at,cursor);
  if(!bars.length||bars[0].ts>at){
   if(!bars.length&&!chunks.length)throw Error("No recent 4h data");
   // An unverified listing boundary is acceptable only at the oldest end;
   // a non-empty preceding page would prove a gap and must be rejected.
   const first=bars.length?bars[0].ts:at;
   const probeStart=Math.max(HISTORY_START,first-98*span);
   if(probeStart<first&&(await page(probeStart,first)).length)throw Error("4h history gap before boundary");
   if(bars.length){chunks.push(bars);cursor=bars[0].ts;}
   boundary="API_OLDEST_BOUNDARY_UNVERIFIED";break;
  }
  chunks.push(bars);cursor=at;await pause(120);
 }
 const candles=chunks.reverse().flat();
 if(!candles.length||candles.at(-1).ts+span!==end||candles.some((b,j)=>j&&b.ts-candles[j-1].ts!==span))throw Error("Incomplete 4h history");
 return {...input,candles,timeframeMinutes:240,source:{provider:"Bitget public 4H history",start:candles[0].ts,end,boundary,requestedStart:HISTORY_START,downloadedAt:now}};
}
