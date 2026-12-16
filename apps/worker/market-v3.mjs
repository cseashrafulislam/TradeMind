import {retryMarket,getMarket,closedCandles,MarketError,quote} from "./market.mjs";
const prefix="/api/v3/market/";
const positive=v=>v!==null&&v!==undefined&&v!==""&&Number.isFinite(Number(v))&&Number(v)>0;
export function normalizeTickers(rows,symbol){
 return rows.filter(t=>t.category==="SPOT"&&typeof t.symbol==="string"&&(!symbol||t.symbol===symbol)).map(t=>({
  ...t,source:"BITGET_V3",lastPr:t.lastPrice,open:t.openPrice24h,high24h:t.highPrice24h,low24h:t.lowPrice24h,
  bidPr:t.bid1Price,askPr:t.ask1Price,bidSz:t.bid1Size,askSz:t.ask1Size,quoteVolume:t.turnover24h,baseVolume:t.volume24h,change24h:t.price24hPcnt
 }));
}
export function normalizeInstruments(rows,configuredFeeBps=10){
 return rows.filter(s=>s.category==="SPOT"&&s.instrumentType==="crypto"&&s.status==="online"&&String(s.isReality).toLowerCase()!=="yes"&&String(s.isRwa).toLowerCase()!=="yes"&&positive(s.minOrderAmount)&&positive(s.maxMarketOrderAmount)&&s.quantityPrecision!==undefined&&s.quantityPrecision!==""&&Number.isInteger(Number(s.quantityPrecision))&&Number(s.quantityPrecision)>=0&&Number(s.quantityPrecision)<=18).map(s=>{
  // Spot V3 may omit fee rates. Use an explicitly modeled conservative fee, not a claimed exchange rate.
  const known=s.takerFeeRate!=null&&s.takerFeeRate!==""&&Number.isFinite(Number(s.takerFeeRate))&&Number(s.takerFeeRate)>=0;
  return {...s,areaSymbol:String(s.areaSymbol||"no").toLowerCase(),minTradeUSDT:s.minOrderAmount,maxMarketOrderValue:s.maxMarketOrderAmount,
   takerFeeRate:known?s.takerFeeRate:String(Math.max(20,configuredFeeBps)/10000),feeEstimated:!known};
 });
}
function requireRows(rows,path){if(!rows.length)throw new MarketError("BITGET_INVALID_DATA",path);return rows;}
export async function fetchV3Tickers(symbol,fetcher){
 const path=prefix+"tickers",rows=await retryMarket(path,{category:"SPOT",...(symbol?{symbol}:{})},fetcher);
 return requireRows(normalizeTickers(rows,symbol),path);
}
export async function fetchV3Symbols(configuredFeeBps=10,fetcher){
 const path=prefix+"instruments",rows=await retryMarket(path,{category:"SPOT"},fetcher);
 return requireRows(normalizeInstruments(rows,configuredFeeBps),path);
}
export async function fetchV3Candles(symbol,now,fetcher){
 const path=prefix+"candles",rows=await getMarket(path,{category:"SPOT",symbol,interval:"1m",limit:360},fetcher);
 return closedCandles(rows,now);
}
export function isDenied(e){return e instanceof MarketError&&["BITGET_HTTP_403","BITGET_HTTP_451"].includes(e.code);}
