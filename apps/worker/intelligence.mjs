import {fetchTickers,fetchSymbols,fetchCandles,quote} from "./market.mjs";
import {ema,rsi,atr,macdHistogram,trendConfirmed} from "../../packages/strategy/src/index.ts";
export const validSymbol=s=>typeof s==="string"&&/^[A-Z0-9]{2,30}USDT$/.test(s);
export function marketRows(tickers,symbols,now){
 const rules=new Map(symbols.filter(s=>s.quoteCoin==="USDT"&&s.status==="online"&&validSymbol(s.symbol)).map(s=>[s.symbol,s]));
 return tickers.flatMap(t=>{
  const q=quote(t,now),volume=Number(t.quoteVolume),change=Number(t.change24h),rule=rules.get(t.symbol);
  if(!q||!rule||!Number.isFinite(volume)||volume<0||!Number.isFinite(change))return [];
  return [{symbol:t.symbol,bid:q.bid,ask:q.ask,ts:q.ts,volume,change,spreadBps:(q.ask-q.bid)/((q.ask+q.bid)/2)*10000}];
 }).sort((a,b)=>b.volume-a.volume||a.symbol.localeCompare(b.symbol));
}
export async function explorer(db,params){
 const search=params.get("search")||"";
 if(!/^[A-Z0-9]{0,34}$/.test(search))return {error:"Invalid search"};
 const [tickers,symbols,watch]=await Promise.all([fetchTickers(),fetchSymbols(),watchlist(db)]);
 const now=Date.now(),rows=marketRows(tickers,symbols,now),watched=new Set(watch.map(w=>w.symbol));
 return {asOf:now,total:rows.length,watch,items:rows.filter(r=>r.symbol.includes(search)).slice(0,100),watched:rows.filter(r=>watched.has(r.symbol))};
}
export function indicators(bars,now){
 if(bars.length<60||bars.some((b,i)=>!Number.isSafeInteger(b.ts)||b.ts%60000!==0||b.ts+60000>now||(i>0&&b.ts-bars[i-1].ts!==60000)||![b.open,b.high,b.low,b.close].every(v=>Number.isFinite(v)&&v>0)||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)||!Number.isFinite(b.volume)||b.volume<0)||now-bars.at(-1).ts>180000)return null;
 const closes=bars.map(b=>b.close);
 return {ema9:ema(closes,9),ema21:ema(closes,21),ema50:ema(closes,50),rsi:rsi(closes),atr:atr(bars),macd:macdHistogram(closes),trendConfirmed:trendConfirmed(bars)};
}
export async function coinDetails(symbol){
 if(!validSymbol(symbol))return {error:"Invalid USDT symbol"};
 const [bars,tickers]=await Promise.all([fetchCandles(symbol,Date.now()),fetchTickers(symbol)]);
 const now=Date.now(),summary=indicators(bars,now),q=quote(tickers.find(t=>t.symbol===symbol)||{},now);
 return {symbol,asOf:now,quote:q,indicators:summary,candles:summary?bars.slice(-120):[],status:summary&&q?"FRESH":"INCOMPLETE"};
}
export async function watchlist(db){return (await db.prepare("SELECT symbol,created_at FROM watchlist ORDER BY created_at,symbol").all()).results;}
export async function changeWatchlist(db,symbol,action){
 if(!validSymbol(symbol)||!["add","remove"].includes(action))return {error:"Invalid watchlist action"};
 if(action==="remove")await db.prepare("DELETE FROM watchlist WHERE symbol=?").bind(symbol).run();
 else {
  const symbols=await fetchSymbols();
  if(!symbols.some(s=>s.symbol===symbol&&s.status==="online"&&s.quoteCoin==="USDT"))return {error:"Symbol is not an online USDT market"};
  await db.prepare("INSERT OR IGNORE INTO watchlist(symbol,created_at) SELECT ?,? WHERE (SELECT COUNT(*) FROM watchlist)<20").bind(symbol,Date.now()).run();
 }
 const items=await watchlist(db);
 if(action==="add"&&!items.some(w=>w.symbol===symbol))return {error:"Watchlist limit is 20"};
 return {items};
}
export async function analytics(db,params,now=Date.now()){
 const days=Number(params.get("days")??30);
 if(![7,30,90].includes(days))return {error:"Choose 7, 30 or 90 days"};
 // Dhaka calendar dates, not trading-session dates; include today's partial day.
 const day=86400000,offset=21600000,start=Math.floor((now+offset)/day)*day-offset-(days-1)*day;
 const where=" WHERE closed_at>=? AND closed_at<=?";
 const agg="COUNT(*) trades,COALESCE(SUM(proceeds_micro-cost_micro),0) pnl_micro,COALESCE(SUM(CASE WHEN proceeds_micro>cost_micro THEN 1 ELSE 0 END),0) wins,COALESCE(SUM(MAX(0,proceeds_micro-cost_micro)),0) gross_profit,COALESCE(SUM(MAX(0,cost_micro-proceeds_micro)),0) gross_loss,COALESCE(SUM(entry_fee_micro+exit_fee_micro),0) fees_micro";
 const stmts=[
  db.prepare("SELECT "+agg+" FROM trades"+where).bind(start,now),
  db.prepare("SELECT strftime('%Y-%m-%d',(closed_at+21600000)/1000,'unixepoch') day,"+agg+" FROM trades"+where+" GROUP BY day ORDER BY day").bind(start,now),
  db.prepare("SELECT symbol,"+agg+" FROM trades"+where+" GROUP BY symbol ORDER BY pnl_micro DESC,symbol LIMIT 100").bind(start,now),
  db.prepare("SELECT reason,"+agg+" FROM trades"+where+" GROUP BY reason ORDER BY trades DESC,reason LIMIT 30").bind(start,now)
 ];
 const [total,daily,coins,reasons]=await db.batch(stmts);
 return {days,start,asOf:now,total:total.results[0],daily:daily.results,coins:coins.results,reasons:reasons.results};
}
