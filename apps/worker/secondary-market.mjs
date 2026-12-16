import {closedCandles} from "./market.mjs";
import {ema,rsi,macdHistogram} from "../../packages/strategy/src/index.ts";
const origin="https://data-api.binance.vision";
async function request(path,params,fetcher){
 const url=new URL(path,origin);for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
 let res;try{res=await fetcher(url,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(7000)});}catch{throw Error("BINANCE_NETWORK ("+path+")");}
 if(!res.ok){try{await res.body?.cancel();}catch{}throw Error("BINANCE_HTTP_"+res.status+" ("+path+")");}
 let data;try{data=await res.json();}catch{throw Error("BINANCE_INVALID_JSON");}
 if(!Array.isArray(data))throw Error("BINANCE_INVALID_DATA");return data;
}
const stable=new Set(["USDC","FDUSD","TUSD","DAI","USDP","USDE","USD1","EUR","EURI","PYUSD"]);
export function researchPool(rows,now,held=new Set()){
 return rows.flatMap(t=>{
  const symbol=t.symbol,change=Number(t.priceChangePercent),volume=Number(t.quoteVolume),ts=Number(t.closeTime),price=Number(t.lastPrice);
  if(typeof symbol!=="string"||!(/^[A-Z0-9]{2,30}USDT$/).test(symbol)||held.has(symbol)||stable.has(symbol.slice(0,-4))||/(UP|DOWN|BULL|BEAR|[235]L|[235]S)USDT$/.test(symbol)||!Number.isFinite(change)||change<=0||change>25||!Number.isFinite(volume)||volume<1000000||!Number.isFinite(price)||price<=0||!Number.isSafeInteger(ts)||ts>now||now-ts>60000)return [];
  return [{symbol,change,volume,price,ts}];
 }).sort((a,b)=>Math.min(b.change,12)+Math.log10(b.volume)-Math.min(a.change,12)-Math.log10(a.volume)||a.symbol.localeCompare(b.symbol)).slice(0,3);
}
export async function secondaryResearch(held,fetcher=fetch,clock=Date.now){
 const rows=await request("/api/v3/ticker/24hr",{},fetcher),pool=researchPool(rows,clock(),held);
 const result=await Promise.allSettled(pool.map(async p=>{
  const raw=await request("/api/v3/klines",{symbol:p.symbol,interval:"1m",limit:120},fetcher);
  const now=clock(),bars=closedCandles(raw,now);
  const valid=bars.length>=60&&bars.every((b,i)=>[b.open,b.high,b.low,b.close].every(x=>Number.isFinite(x)&&x>0)&&b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)&&Number.isFinite(b.volume)&&b.volume>=0&&(!i||b.ts-bars[i-1].ts===60000))&&now-bars.at(-1).ts-60000<=120000;
  if(!valid)return {...p,trend:"Insufficient fresh candle history",rsi:null};
  const closes=bars.map(b=>b.close),strength=rsi(closes),hist=macdHistogram(closes);
  return {...p,trend:ema(closes,9)>ema(closes,21)&&hist>0?"Upward momentum": "Mixed or weakening momentum",rsi:strength};
 }));
 return {source:"BINANCE",status:"RESEARCH_ONLY",checkedAt:clock(),candidates:result.map((x,i)=>x.status==="fulfilled"?x.value:{...pool[i],trend:"Candle data unavailable",rsi:null})};
}
