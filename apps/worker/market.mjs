const origin="https://api.bitget.com";
const positive=v=>Number.isFinite(v)&&v>0;
export class MarketError extends Error {
 constructor(code,endpoint){super(code+" ("+endpoint+")");this.name="MarketError";this.code=code;this.endpoint=endpoint;}
}
export function marketFailure(error){
 return error instanceof MarketError?error.message:"Unexpected scanner or storage failure";
}
export async function getMarket(path,params={},fetcher=fetch){
 const url=new URL(path,origin);
 for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
 let res;
 try{res=await fetcher(url,{signal:AbortSignal.timeout(8000),headers:{Accept:"application/json"}});}
 catch(e){throw new MarketError(e?.name==="TimeoutError"||e?.name==="AbortError"?"BITGET_TIMEOUT":"BITGET_NETWORK",path);}
 if(!res.ok){
  // Drain/cancel unused bodies to avoid occupying outbound connections.
  try{await res.body?.cancel();}catch{}
  throw new MarketError("BITGET_HTTP_"+res.status,path);
 }
 let json;
 try{json=await res.json();}catch{throw new MarketError("BITGET_INVALID_JSON",path);}
 if(json?.code!=="00000")throw new MarketError("BITGET_API_"+(/^[0-9]{4,8}$/.test(String(json?.code))?json.code:"UNKNOWN"),path);
 if(!Array.isArray(json.data))throw new MarketError("BITGET_INVALID_DATA",path);
 if(!json.data.length)throw new MarketError("BITGET_EMPTY_DATA",path);
 return json.data;
}
export function quote(t,now=Date.now()){
 const q={ts:Number(t.ts),bid:Number(t.bidPr),ask:Number(t.askPr),bidSize:Number(t.bidSz),askSize:Number(t.askSz)};
 if(![q.bid,q.ask,q.bidSize,q.askSize].every(positive)||q.ask<q.bid||!Number.isSafeInteger(q.ts)||q.ts>now+2000||now-q.ts>15000)return null;
 // Reject future timestamps in strategy; allow only a small clock discrepancy at source.
 if(q.ts>now)return null;
 return q;
}
const excluded=new Set(["USDC","USDT","DAI","FDUSD","TUSD","USDP","USDD","USD1","USDG","USDGO","PYUSD","USDE","USDS","RLUSD","EURC","EURT","EURS"]);
export function rankMarkets(tickers,symbols,now){
 const bySymbol=new Map(symbols.map(s=>[s.symbol,s]));
 return tickers.flatMap(t=>{
  const s=bySymbol.get(t.symbol),q=quote(t,now),vol=Number(t.quoteVolume),momentum=Number(t.change24h);
  if(!s||!q||s.quoteCoin!=="USDT"||s.status!=="online"||s.areaSymbol==="yes"||
    !/^[A-Z0-9]{2,30}USDT$/.test(s.symbol)||excluded.has(s.baseCoin)||/(2L|2S|3L|3S|5L|5S|BULL|BEAR)$/.test(s.baseCoin)||
    !positive(vol)||vol<1000000||!Number.isFinite(momentum)||momentum<=0||momentum>0.25||
    !positive(Number(s.minTradeUSDT))||!Number.isInteger(Number(s.quantityPrecision))||Number(s.quantityPrecision)<0||Number(s.quantityPrecision)>18||
    !positive(Number(s.maxMarketOrderValue))||!Number.isFinite(Number(s.takerFeeRate))||Number(s.takerFeeRate)<0)return [];
  const mid=(q.bid+q.ask)/2,spread=(q.ask-q.bid)/mid;
  if(spread>0.0025)return [];
  return [{symbol:s.symbol,rules:s,quote:q,volume:vol,momentum,coarse:Math.min(momentum,0.12)*100+Math.log10(vol)-spread*1000}];
 }).sort((a,b)=>b.coarse-a.coarse||a.symbol.localeCompare(b.symbol));
}
export function shortlist(tickers,symbols,now,limit=5){
 return rankMarkets(tickers,symbols,now).slice(0,Math.max(3,Math.min(5,limit)));
}
// Filter affordability before cutting the ranked list; leave room for round-trip costs.
export function assistantPool(tickers,symbols,now,available,feeBps,held=new Set()){
 if(!Number.isFinite(available)||available<=0)return [];
 return rankMarkets(tickers,symbols,now).filter(m=>{
  const fee=Math.max(feeBps,Math.ceil(Number(m.rules.takerFeeRate)*10000));
  return !held.has(m.symbol)&&fee<=100&&Number.isFinite(fee)&&Number(m.rules.minTradeUSDT)*(1+fee/10000)*1.001<=available&&Number(m.rules.maxMarketOrderValue)>=Number(m.rules.minTradeUSDT);
 }).slice(0,20);
}
// Memory is a bounded scheduling hint, not a source of signals. Eviction simply restarts rotation.
export function rotationBatch(pool,cache,now){
 const list=pool.slice(0,20),seen=cache.rotationSeen instanceof Map?cache.rotationSeen:new Map();
 const allowed=new Set(list.map(m=>m.symbol));
 for(const key of seen.keys())if(!allowed.has(key))seen.delete(key);
 const priority=list.find(m=>m.symbol===cache.preferredSymbol)||list[0];
 const rest=list.filter(m=>m.symbol!==priority?.symbol).map((m,i)=>({m,i,last:seen.get(m.symbol)??-1}))
  .sort((a,b)=>a.last-b.last||a.i-b.i).slice(0,4).map(x=>x.m);
 const batch=priority?[priority,...rest]:[];
 for(const m of batch)seen.set(m.symbol,now);
 cache.rotationSeen=seen;
 if(!allowed.has(cache.preferredSymbol))cache.preferredSymbol=null;
 return batch;
}
export function closedCandles(rows,now,interval=60000){
 if(!Array.isArray(rows)||![60000,300000].includes(interval)||!Number.isSafeInteger(now))return [];
 const map=new Map();
 for(const r of rows){
  if(!Array.isArray(r)||r.length<6)return [];
  const [ts,open,high,low,close,volume]=r.slice(0,6).map(Number);
  if(!Number.isSafeInteger(ts)||ts<=0||ts%interval||ts>now)return [];
  if(ts+interval>now)continue;
  if(r.slice(0,6).some(v=>!["string","number"].includes(typeof v)||String(v).trim()==="")||
     ![open,high,low,close].every(v=>Number.isFinite(v)&&v>0)||!Number.isFinite(volume)||volume<0||
     high<Math.max(open,close)||low>Math.min(open,close))return [];
  const old=map.get(ts);
  if(old&&(old.open!==open||old.high!==high||old.low!==low||old.close!==close||old.volume!==volume))return [];
  map.set(ts,{ts,open,high,low,close,volume});
 }
 const bars=[...map.values()].sort((a,b)=>a.ts-b.ts);
 return bars.some((b,j)=>j&&b.ts-bars[j-1].ts!==interval)?[]:bars;
}
// Retry one transient upstream failure only. Never retry a denied or rate-limited request here.
export async function retryMarket(path,params,fetcher=fetch){
 try{return await getMarket(path,params,fetcher);}
 catch(e){
  if(!(e instanceof MarketError)||!/^BITGET_(NETWORK|TIMEOUT|HTTP_5[0-9]{2})$/.test(e.code))throw e;
  return getMarket(path,params,fetcher);
 }
}
export const fetchTickers=(symbol,fetcher)=>retryMarket("/api/v2/spot/market/tickers",symbol?{symbol}:{},fetcher);
export const fetchSymbols=fetcher=>retryMarket("/api/v2/spot/public/symbols",{},fetcher);
export const fetchCandles=async(symbol,now,fetcher)=>closedCandles(await getMarket("/api/v2/spot/market/candles",{symbol,granularity:"1min",limit:360},fetcher),now);
