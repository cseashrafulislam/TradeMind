import Decimal from "decimal.js";
import {fetchCandles,fetchTickers,fetchSymbols,quote} from "./market.mjs";
import {validSymbol,coinDetails} from "./intelligence.mjs";
import {sendTelegram} from "./notify.mjs";
const day=86400000,minute=60000;
export function archiveCandidates(watch){return [...new Set(watch.map(w=>w.symbol).filter(validSymbol))].slice(0,5);}
export function validCandle(b,now){
 return b&&Number.isSafeInteger(b.ts)&&b.ts>=0&&b.ts%minute===0&&b.ts+minute<=now&&[b.open,b.high,b.low,b.close].every(v=>Number.isFinite(v)&&v>0)&&b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)&&Number.isFinite(b.volume)&&b.volume>=0;
}
export async function collectArchive(db,now,fetcher=fetchCandles){
 // One selected symbol per 15-minute slot. Collection is research-only.
 const watch=(await db.prepare("SELECT symbol FROM watchlist ORDER BY created_at,symbol LIMIT 5").all()).results;
 const symbols=archiveCandidates(watch);
 if(symbols.length){
  const symbol=symbols[Math.floor(now/900000)%symbols.length];
  const last=await db.prepare("SELECT MAX(ts) ts FROM candle_archive WHERE symbol=?").bind(symbol).first();
  const bars=(await fetcher(symbol,now)).filter(b=>validCandle(b,now)&&b.ts>=now-7*day&&(last?.ts==null||b.ts>last.ts)).slice(-360);
  const statements=[];
  for(let i=0;i<bars.length;i+=14){
   const group=bars.slice(i,i+14);
   statements.push(db.prepare("INSERT OR IGNORE INTO candle_archive(symbol,ts,open,high,low,close,volume) VALUES "+group.map(()=>"(?,?,?,?,?,?,?)").join(",")).bind(...group.flatMap(b=>[symbol,b.ts,b.open,b.high,b.low,b.close,b.volume])));
  }
  if(statements.length)await db.batch(statements);
 }
 // Bound retention work even when a watchlist changes frequently.
 await db.prepare("DELETE FROM candle_archive WHERE (symbol,ts) IN (SELECT symbol,ts FROM candle_archive WHERE ts<? ORDER BY ts LIMIT 1000)").bind(now-7*day).run();
}
export async function archiveStatus(db,now){
 const rows=(await db.prepare("SELECT symbol,COUNT(*) count,MIN(ts) first,MAX(ts) last FROM candle_archive WHERE ts>=? GROUP BY symbol ORDER BY symbol LIMIT 100").bind(now-7*day).all()).results;
 const watch=(await db.prepare("SELECT symbol FROM watchlist ORDER BY created_at,symbol LIMIT 5").all()).results;
 return {asOf:now,collecting:archiveCandidates(watch),items:rows};
}
export async function archiveData(db,symbol,now){
 if(!validSymbol(symbol))return {error:"Invalid symbol"};
 const rows=(await db.prepare("SELECT ts,open,high,low,close,volume FROM candle_archive WHERE symbol=? AND ts>=? AND ts<? ORDER BY ts LIMIT 10080").bind(symbol,now-7*day,Math.floor(now/minute)*minute).all()).results;
 return {symbol,candles:rows,gaps:rows.reduce((n,b,i)=>n+(i?Math.max(0,(b.ts-rows[i-1].ts)/minute-1):0),0)};
}
export function alertInput(symbol,direction,target){
 if(!validSymbol(symbol)||!["ABOVE","BELOW"].includes(direction)||typeof target!=="string"||!/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,18})?$/.test(target))return null;
 try{const p=new Decimal(target);return p.gt(0)?{symbol,direction,target:p.toFixed()}:null;}catch{return null;}
}
export function triggered(rule,q){
 if(!q)return false;
 const price=new Decimal(rule.direction==="ABOVE"?q.bid:q.ask);
 return rule.direction==="ABOVE"?price.gte(rule.target):price.lte(rule.target);
}
export async function alerts(db){
 const [active,history]=await db.batch([db.prepare("SELECT * FROM price_alerts WHERE triggered_at IS NULL AND cancelled_at IS NULL ORDER BY created_at LIMIT 20"),db.prepare("SELECT a.*,o.status delivery FROM price_alerts a LEFT JOIN price_alert_outbox o ON a.id=o.id WHERE a.triggered_at IS NOT NULL OR a.cancelled_at IS NOT NULL ORDER BY a.created_at DESC LIMIT 100")]);
 return {active:active.results,history:history.results};
}
export async function alertChange(db,params,now){
 const action=params.get("action"),id=params.get("id");
 if(action==="cancel"){
  if(!id||!/^[0-9a-f-]{36}$/.test(id))return {error:"Invalid alert id"};
  await db.prepare("UPDATE price_alerts SET cancelled_at=? WHERE id=? AND triggered_at IS NULL AND cancelled_at IS NULL").bind(now,id).run();
 }else if(action==="add"){
  const v=alertInput(params.get("symbol"),params.get("direction"),params.get("target"));
  if(!v)return {error:"Invalid price alert"};
  const symbols=await fetchSymbols();
  if(!symbols.some(s=>s.symbol===v.symbol&&s.quoteCoin==="USDT"&&s.status==="online"))return {error:"Market not online"};
  const result=await db.prepare("INSERT INTO price_alerts(id,symbol,direction,target,created_at) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM price_alerts WHERE triggered_at IS NULL AND cancelled_at IS NULL)<20 AND NOT EXISTS(SELECT 1 FROM price_alerts WHERE symbol=? AND direction=? AND target=? AND triggered_at IS NULL AND cancelled_at IS NULL)").bind(crypto.randomUUID(),v.symbol,v.direction,v.target,now,v.symbol,v.direction,v.target).run();
  if(!result.meta.changes)return {error:"Duplicate alert or 20 active alert limit"};
 }else return {error:"Invalid alert action"};
 return alerts(db);
}
export async function evaluateAlerts(env,now){
 const db=env.DB,active=(await db.prepare("SELECT * FROM price_alerts WHERE triggered_at IS NULL AND cancelled_at IS NULL ORDER BY created_at LIMIT 20").all()).results;
 if(active.length){
  const tickers=await fetchTickers(),checked=Date.now(),map=new Map(tickers.map(t=>[t.symbol,quote(t,checked)]));
  for(const a of active){
   const q=map.get(a.symbol);
   if(q&&q.ts>=a.created_at&&triggered(a,q))await db.prepare("UPDATE price_alerts SET triggered_at=?,triggered_price=? WHERE id=? AND triggered_at IS NULL AND cancelled_at IS NULL").bind(checked,String(a.direction==="ABOVE"?q.bid:q.ask),a.id).run();
  }
 }
 if(!env.TELEGRAM_TOKEN||!env.TELEGRAM_CHAT_ID)return;
 const pending=(await db.prepare("SELECT o.id,o.attempts,a.symbol,a.direction,a.target,a.triggered_price FROM price_alert_outbox o JOIN price_alerts a ON a.id=o.id WHERE o.status='pending' AND o.next_attempt<=? AND o.lease_until<=? ORDER BY o.next_attempt LIMIT 3").bind(now,now).all()).results;
 for(const a of pending){
  const lease=Date.now()+60000;
  const claimed=await db.prepare("UPDATE price_alert_outbox SET lease_until=? WHERE id=? AND status='pending' AND lease_until<=?").bind(lease,a.id,Date.now()).run();
  if(!claimed.meta.changes)continue;
  try{
   await sendTelegram(env,"TradeMind | PRICE ALERT (informational)\n"+a.symbol+" "+a.direction+" "+a.target+"\nObserved: "+a.triggered_price+"\nAlert: "+a.id);
   await db.prepare("UPDATE price_alert_outbox SET status='sent',attempts=attempts+1,lease_until=0 WHERE id=? AND lease_until=?").bind(a.id,lease).run();
  }catch{
   await db.prepare("UPDATE price_alert_outbox SET attempts=attempts+1,status=CASE WHEN attempts>=7 THEN 'failed' ELSE 'pending' END,next_attempt=?,lease_until=0 WHERE id=? AND lease_until=?").bind(Date.now()+Math.min(3600000,30000*2**a.attempts),a.id,lease).run();
  }
 }
}
export async function analyzeCoin(env,symbol,language){
 if(!validSymbol(symbol)||!["bn","en"].includes(language))return {status:400,error:"Invalid coin or language"};
 if(!env.AI_MODEL||!env.AI)return {status:503,error:"AI not configured"};
 const data=await coinDetails(symbol);
 if(data.status!=="FRESH")return {status:409,error:"Fresh, contiguous market data unavailable"};
 const configured=Number(env.AI_DAILY_LIMIT??5),limit=Number.isInteger(configured)&&configured>=0&&configured<=10?configured:5;
 if(!limit)return {status:429,error:"AI disabled"};
 const date=new Date().toISOString().slice(0,10);
 const used=await env.DB.prepare("INSERT INTO ai_daily VALUES(?,1) ON CONFLICT(utc_day) DO UPDATE SET used=used+1 WHERE used<?").bind(date,limit).run();
 if(!used.meta.changes)return {status:429,error:"Shared daily AI budget exhausted"};
 try{
  const result=await env.AI.run(env.AI_MODEL,{messages:[{role:"system",content:"Explain only the supplied historical spot indicators in "+(language==="bn"?"Bengali":"English")+". Include trend, momentum, volatility, uncertainty and cost limitations. No predicted prices, confidence probabilities, entry recommendations or invented data. No real trading or advice."},{role:"user",content:JSON.stringify({symbol,asOf:data.asOf,quote:data.quote,indicators:data.indicators})}],max_completion_tokens:550,temperature:0.2});
  const explanation=result?.choices?.[0]?.message?.content??result?.response;
  if(typeof explanation!=="string"||!explanation.trim())return {status:502,error:"No AI explanation"};
  return {status:200,symbol,asOf:data.asOf,explanation:explanation.trim()};
 }catch{return {status:503,error:"AI unavailable"};}
}
