import {captureHour,netPage,netStatus} from "./btc-net.mjs";
import {payoffStatus,recordPayoff,withReceipts} from "./btc-payoff.mjs";
import {observeBTC,btcPage} from "./btc.mjs";
import {validCapital} from "../../packages/strategy/src/capital.mjs";
import {DurableObject} from "cloudflare:workers";
import {assess,defaults,isEntryWindow} from "../../packages/strategy/src/index.ts";
import {paperEntry,paperExit,exitReason,advanceTrail,scanWindow} from "../../packages/strategy/src/paper.mjs";
import {getMarket,fetchTickers,fetchSymbols,fetchCandles,shortlist,quote,marketFailure} from "./market.mjs";
import {account,ledger,openTrade,closeTrade,saveScan,saveMark,updatePeak} from "./storage.mjs";
import {deliver,sendTelegram} from "./notify.mjs";
import {authResponse} from "./auth.mjs";
import {controls,updateControls,riskOptions,riskBudget} from "./controls.mjs";
import {portfolioValue,tradeHistory} from "./reports.mjs";
import {explorer,coinDetails,changeWatchlist,analytics} from "./intelligence.mjs";
import {collectArchive,archiveStatus,archiveData,alerts,alertChange,evaluateAlerts,analyzeCoin} from "./research.mjs";
import * as assistant from "./assistant.mjs";
import {admission} from "./admission.mjs";
import * as demo from "./demo.mjs";
import {piReadiness} from "./pi-readiness.mjs";
import {adaptiveScan,adaptiveWrites,adaptivePage} from "./adaptive.mjs";
import {forwardTick,forwardPage} from "./forward.mjs";
import {marketInput,contextTick,contextPage} from "./context.mjs";
import {recordShadow,shadowPage} from "./shadow.mjs";
import {discoverOpportunities,opportunityView} from "./opportunity.mjs";
const json=(value,status=200)=>Response.json(value,{status,headers:{"cache-control":"no-store","x-content-type-options":"nosniff"}});
const int=(value,min,max,fallback)=>{const n=Number(value);return Number.isInteger(n)&&n>=min&&n<=max?n:fallback;};
const initial=env=>Number(env.INITIAL_CAPITAL||10);
function options(env,state,market,control){
 const capital=Math.min(200,state.available_micro/1e6);
 const feeBps=Math.max(int(env.FEE_BPS,0,100,10),Math.ceil(Number(market.rules.takerFeeRate)*10000));
 return {...defaults,...riskOptions(control),capital,feeBps,slippageBps:int(env.SLIPPAGE_BPS,0,100,10)};
}
export class Coordinator extends DurableObject{
 constructor(ctx,env){super(ctx,env);this.tail=Promise.resolve();this.symbols=null;this.symbolsAt=0;this.socket=null;this.socketSymbol=null;this.lastWs=0;this.lastScan=0;}
 serial(fn){const task=this.tail.then(fn);this.tail=task.catch(()=>{});return task;}
 async fetch(req){
  const path=new URL(req.url).pathname;
  if(req.method!=="POST")return new Response("Not found",{status:404});
  if(path==="/btc-tick")return this.serial(async()=>{
   const {scheduled}=await req.json();
   let calls=0;
   const start=Date.now();
   const readFeed=(url,opts)=>{calls++;return fetch(url,opts);};
   const summary=await observeBTC(this.ctx.storage,scheduled,readFeed);
   if(Number.isSafeInteger(scheduled)&&scheduled%3600000>=900000){
    const slot=Math.floor(scheduled/900000);
    const row=summary?.row??await this.ctx.storage.get("btc-v1:"+String(slot).padStart(12,"0"));
    const fetchOnce=(url,opts)=>row?.sources?.book?.failedAt&&url===row.sources.book.url
     ?Promise.reject(Error("BOOK_UNAVAILABLE")):readFeed(url,opts);
    await captureHour(this.ctx.storage,scheduled,row??{slot},fetchOnce);
    try{await recordPayoff(this.ctx.storage,scheduled);}
    catch{console.warn(JSON.stringify({event:"btc-payoff-unavailable",slot}));}
   }
   if(calls)console.log(JSON.stringify({event:"btc-observer",slot:Math.floor(scheduled/900000),calls,
    elapsedMs:Date.now()-start,missing:summary?.missing??null,version:this.env.CF_VERSION_METADATA?.id??null}));
   return json(summary?{slot:summary.slot,missing:summary.missing}:null);
  });
  if(path==="/btc-net-page")return this.serial(async()=>{
   const page=await netPage(this.ctx.storage,(await req.json()).before);
   return page?json(await withReceipts(this.ctx.storage,page)):json({error:"Invalid cursor"},400);
  });
  if(path==="/btc-page")return this.serial(async()=>{
   const page=await btcPage(this.ctx.storage,(await req.json()).before);
   if(page){
    const now=Date.now();
    page.netStudy=await netStatus(this.ctx.storage,now);
    page.payoffStudy=await payoffStatus(this.ctx.storage,page.netStudy,now);
    page.workerVersion=this.env.CF_VERSION_METADATA?.id??null;
   }
   return page?json(page):json({error:"Invalid cursor"},400);
  });
  if(path==="/context-tick")return this.serial(async()=>{
   // This endpoint is internal to the cron binding. There is no public write route.
   const b=await req.json();
   return json(await contextTick(this.ctx.storage,b));
  });
  if(path==="/context-page"){
   const b=await assistant.bounded(req);
   if(!b||b.before!==null&&(typeof b.before!=="string"||!/^\d{1,10}$/.test(b.before)))return json({error:"Invalid context cursor"},400);
   return json(await contextPage(this.ctx.storage,b.before));
  }
  if(path==="/opportunity-tick")return this.serial(async()=>{
   const b=await assistant.bounded(req);if(!b||!["SPOT","FUTURES"].includes(b.market))return json({error:"Invalid market"},400);
   if(!await this.cooldown("opportunityAt:"+b.market,600))return json({ok:true,skipped:true});
   let tickers=[];
   const capture=async(path,params)=>{
    const rows=await getMarket(path,params);
    if(path.endsWith("/tickers"))tickers=rows;
    return rows;
   };
   try{const snapshot=await discoverOpportunities(b.market,capture,Date.now,async(...args)=>{
    try{await recordShadow(this.ctx.storage,...args);}catch{console.error("Shadow observation unavailable");}
   });
    const key="adaptive-cache:"+b.market;
    try{
     const {cache,result}=await adaptiveScan(snapshot,await this.ctx.storage.get(key)??{});
     snapshot.adaptive=result;
     // Cache, current snapshot and prospective cursor commit atomically.
     const writes=await adaptiveWrites(this.ctx.storage,snapshot,result);
     // The bounded cache remains below storage per-value limits.
     await this.ctx.storage.put({[key]:cache,["opportunity:"+b.market]:snapshot,...writes});
    }catch{console.error("Adaptive research unavailable");delete snapshot.adaptive;await this.ctx.storage.put("opportunity:"+b.market,snapshot);}
    try{await forwardTick(this.ctx.storage,b.market,snapshot,snapshot.adaptive);}catch{console.error("Forward evaluation unavailable",b.market);}
    let context=null;
    try{context=marketInput(snapshot,tickers);}catch{console.error("Market context unavailable");}
    return json({ok:true,count:snapshot.items.length,context});}
   catch(e){console.error("Opportunity scan unavailable",marketFailure(e));
    try{await forwardTick(this.ctx.storage,b.market,null,null);}catch{console.error("Forward evaluation unavailable",b.market);}
    return json({error:"Market discovery unavailable"},503);}
  });
  if(path==="/adaptive-research")return this.serial(async()=>{
   const b=await assistant.bounded(req);
   if(!b||!["SPOT","FUTURES"].includes(b.market)||b.before!==null&&(typeof b.before!=="string"||!/^\d{1,10}$/.test(b.before)))return json({error:"Invalid research cursor"},400);
   return json(await adaptivePage(this.ctx.storage,b.market,b.before));
  });
  if(path==="/forward-research")return this.serial(async()=>{
   const b=await assistant.bounded(req);
   if(!b||!["SPOT","FUTURES"].includes(b.market)||b.before!==null&&(typeof b.before!=="string"||!/^\d{1,9}$/.test(b.before)))return json({error:"Invalid research cursor"},400);
   return json(await forwardPage(this.ctx.storage,b.market,b.before));
  });
  if(path==="/shadow")return this.serial(async()=>{
   const b=await assistant.bounded(req);
   if(!b||b.before!==null&&(typeof b.before!=="string"||!/^\d{6,7}$/.test(b.before)))return json({error:"Invalid slot"},400);
   return json(await shadowPage(this.ctx.storage,b.before));
  });
  if(path==="/opportunity-status")return this.serial(async()=>{
   const b=await assistant.bounded(req);if(!b||!validCapital(b.budget))return json({error:"Invalid virtual budget"},400);
   const now=Date.now(),markets={};for(const market of ["SPOT","FUTURES"])markets[market]=opportunityView(await this.ctx.storage.get("opportunity:"+market),b.budget,now);
   const forward={};for(const market of ["SPOT","FUTURES"])forward[market]=(await forwardPage(this.ctx.storage,market,null,false)).state;
   return json({budget:b.budget,markets,forward,notice:"Research screening only; no trade authorization. Fresh quotes and risk checks required at execution."});
  });
  if(path==="/demo-status")return this.serial(async()=>json(await demo.demoStatus(this.env,this.ctx.storage)));
  if(path==="/demo-test")return this.serial(async()=>{
   if(!await this.cooldown("demoTestAt",60))return json({error:"Demo connection test limited to once per minute"},429);
   return json(await demo.demoConnectionTest(this.env));
  });
  if(path==="/demo-control")return this.serial(async()=>{
   const b=await assistant.bounded(req);if(!b)return json({error:"Invalid JSON"},400);
   if(b.action==="pi-readiness"){if(!await this.cooldown("piReadinessAt",30))return json({error:"PI readiness limited to once per 30 seconds"},429);const result=await piReadiness(b.budget);return json(result,result.statusCode||200);}
   const result=await demo.guardedControl(this.env,this.ctx.storage,b);return json(result,result.statusCode||200);
  });
  if(path==="/demo-tick")return this.serial(async()=>{await demo.guardedTick(this.env,this.ctx.storage);return json({ok:true});});
  if(path==="/tick")return this.serial(async()=>{
   if(assistant.manualDiscoveryEnabled(this.env)||await this.env.DB.prepare("SELECT id FROM manual_positions WHERE sold_at IS NULL LIMIT 1").first()){if(await this.cooldown("assistantTickAt",50))await assistant.tick(this.env,this);}
   else if(!this.manualBuyExpired){await this.env.DB.prepare("UPDATE assistant_outbox SET status='expired' WHERE kind='BUY' AND status='pending'").run();this.manualBuyExpired=true;}
   if(await this.env.DB.prepare("SELECT id FROM trades WHERE closed_at IS NULL").first())await this.tick(false);
   return json({ok:true});
  });
  if(path==="/assistant-scan")return this.serial(async()=>{
   if(!assistant.manualDiscoveryEnabled(this.env))return json({error:"Manual analysis disabled by server configuration"},409);
   if(!await this.cooldown("assistantTickAt",50))return json({ok:true,skipped:true});
   await assistant.tick(this.env,this);
   return json({ok:true});
  });
  if(path==="/assistant-change")return this.serial(async()=>{
   const b=await assistant.bounded(req);if(!b)return json({error:"Invalid JSON"},400);
   const r=await assistant.change(this.env.DB,b,Date.now(),assistant.manualDiscoveryEnabled(this.env));
   if(r.ok){
    const statements=[this.env.DB.prepare("UPDATE assistant_scan SET status='WAIT',payload=? WHERE id=1").bind(JSON.stringify({reason:"Position or settings changed; waiting for next analysis",candidates:[]}))];
    if(b.action==="mode"||b.action==="manual-mode"){
     const selected=assistant.selection(await this.env.DB.prepare("SELECT * FROM assistant_config WHERE id=1").first());
     if(!selected.buy)statements.push(this.env.DB.prepare("UPDATE assistant_outbox SET status='expired' WHERE kind='BUY' AND status='pending'"));
     if(!selected.sell){
      statements.push(this.env.DB.prepare("UPDATE assistant_outbox SET status='expired' WHERE kind='TARGET' AND status='pending'"));
      statements.push(this.env.DB.prepare("UPDATE manual_positions SET state='HOLD' WHERE sold_at IS NULL AND state IN ('TARGET','LOW_DEPTH')"));
     }
    }
    await this.env.DB.batch(statements);
   }
   return json(r,r.status||200);
  });
  if(path==="/controls")return this.serial(async()=>{let body;try{body=await req.json();}catch{return json({error:"Invalid JSON"},400);}const result=await updateControls(this.env.DB,body,Date.now());return json(result,result.status);});
  if(path==="/diagnostics")return this.serial(()=>this.diagnostics());
  if(path==="/test-telegram")return this.serial(()=>this.testTelegram());
  return new Response("Not found",{status:404});
 }
 async alarm(){await this.serial(()=>this.tick(false));}
 async cooldown(key,seconds){
  const now=Date.now(),last=Number(await this.ctx.storage.get(key)||0);
  if(now-last<seconds*1000)return false;
  await this.ctx.storage.put(key,now);return true;
 }
 async diagnostics(){
  if(!await this.cooldown("diagnosticsAt",60))return json({error:"Connection test limited to once per minute"},429);
  const checks=[];
  const check=async(name,fn)=>{
   try{const detail=await fn();checks.push({name,ok:true,detail});}
   catch(e){checks.push({name,ok:false,detail:marketFailure(e)});}
  };
  await check("D1 ledger",async()=>{const state=await ledger(this.env.DB,Date.now());if(!state)throw Error("Account missing");return "Paper account available";});
  let symbols,tickers;
  await check("Bitget symbols",async()=>{symbols=await fetchSymbols();return symbols.length+" symbols";});
  await check("Bitget tickers",async()=>{tickers=await fetchTickers();return tickers.length+" tickers";});
  if(symbols&&tickers){
   const list=shortlist(tickers,symbols,Date.now(),5);
   checks.push({name:"Eligible shortlist",ok:list.length>0,detail:list.length+" candidates; no trade executed"});
   await check("Bitget candles",async()=>{
    const bars=await fetchCandles(list[0]?.symbol||"BTCUSDT",Date.now());
    if(bars.length<330)throw Error("Insufficient history");
    return bars.length+" closed 1-minute candles";
   });
  }
  return json({checkedAt:Date.now(),checks});
 }
 async testTelegram(){
  if(!this.env.TELEGRAM_TOKEN||!this.env.TELEGRAM_CHAT_ID)return json({error:"Telegram secrets are not configured"},409);
  if(!await this.cooldown("telegramTestAt",60))return json({error:"Test limited to once per minute"},429);
  try{await sendTelegram(this.env,"TradeMind | Connection test\nPaper trading notification service is connected. No trade was placed.");return json({ok:true});}
  catch(e){return json({error:"Telegram test failed. Check token, chat ID and start the bot conversation."},502);}
 }
 async connect(symbol){
  if(this.socket&&this.socketSymbol===symbol&&this.socket.readyState===1)return;
  this.disconnect();
  // Bitget classic public ticker connection, REST remains the recovery path.
  const res=await fetch("https://ws.bitget.com/v2/ws/public",{headers:{Upgrade:"websocket"},signal:AbortSignal.timeout(5000)});
  const ws=res.webSocket;
  if(!ws)throw new Error("WebSocket upgrade failed");
  ws.accept();this.socket=ws;this.socketSymbol=symbol;this.lastWs=0;
  ws.addEventListener("message",ev=>{
   if(this.socket!==ws||typeof ev.data!=="string"||ev.data==="pong")return;
   try{
    const msg=JSON.parse(ev.data),t=msg.data?.[0];
    if(msg.arg?.instId!==symbol||!t)return;
    const now=Date.now(),q=quote(t,now);
    if(!q||now-this.lastWs<1000)return;
    this.lastWs=now;
    this.ctx.waitUntil(this.serial(async()=>{
     const p=this.position;
     if(this.socket!==ws||!p||p.symbol!==symbol||q.ts<p.opened_at||Date.now()-q.ts>15000)return;
     if(this.lastEvaluatedTrade===p.id&&q.ts<this.lastEvaluatedQuote)return;
     const reason=await this.evaluateExit(p,q);
     if(reason)await deliver(this.env,Date.now());
     else if(this.lastMarkTrade!==p.id||now-(this.lastMarkAt||0)>=10000){
      await saveMark(this.env.DB,p.id,q);this.lastMarkTrade=p.id;this.lastMarkAt=now;
     }
    }).catch(()=>console.error("WS position check failed")));
   }catch{}
  });
  const lost=()=>{if(this.socket===ws){this.socket=null;this.socketSymbol=null;this.lastWs=0;}};
  ws.addEventListener("close",lost);ws.addEventListener("error",lost);
  ws.send(JSON.stringify({op:"subscribe",args:[{instType:"SPOT",channel:"ticker",instId:symbol}]}));
 }
 disconnect(){const ws=this.socket;this.socket=null;this.socketSymbol=null;this.lastWs=0;if(ws)try{ws.close(1000,"Position closed");}catch{}}
 async finish(p,q,reason){
  const exit=paperExit(p,q.bid,Date.now(),reason);
  if(await closeTrade(this.env.DB,p.id,exit)){this.position=null;this.disconnect();}
 }
 async evaluateExit(p,q){
  if(this.lastEvaluatedTrade===p.id&&q.ts<this.lastEvaluatedQuote)return null;
  const reason=exitReason(p,q.bid);
  if(reason){await this.finish(p,q,reason);this.lastEvaluatedTrade=p.id;this.lastEvaluatedQuote=q.ts;return reason;}
  const peak=advanceTrail(p,q.bid);
  if(peak&&await updatePeak(this.env.DB,p.id,peak))p.peak_bid=peak;
  this.lastEvaluatedTrade=p.id;this.lastEvaluatedQuote=q.ts;
  return null;
 }
 async monitor(p){
  this.position=p;
  try{await this.connect(p.symbol);this.socket?.send("ping");}catch{this.disconnect();}
  // Reliable scheduled REST fallback; do not fabricate fills when quotes are stale.
  const data=await fetchTickers(p.symbol),q=quote(data.find(t=>t.symbol===p.symbol)||{});
  if(!q||q.ts<p.opened_at)throw new Error("Position quote unavailable or stale");
  await saveMark(this.env.DB,p.id,q);
  await this.evaluateExit(p,q);
 }
 async scan(state,now){
  const env=this.env,control=await controls(env.DB);
  if(!admission.entries){await saveScan(env.DB,now,"WAIT",{reason:admission.reason,candidates:[]});return;}
  if(control.paused){await saveScan(env.DB,now,"PAUSED",{reason:"Owner paused new paper entries",candidates:[]});return;}
  if(!isEntryWindow(now)||state.consecutiveLosses||state.session_start_micro<=0||state.session_pnl<=-state.session_start_micro*control.daily_loss_bps/10000||state.available_micro<2000000){
   await saveScan(env.DB,now,"WAIT",{reason:"Entry closed or risk limit reached",candidates:[]});return;
  }
  this.stage="symbol metadata";
  if(!this.symbols||now-this.symbolsAt>3600000){this.symbols=await fetchSymbols();this.symbolsAt=Date.now();}
  this.stage="market tickers";
  const tickers=await fetchTickers();
  this.stage="shortlist";
  const markets=shortlist(tickers,this.symbols,Date.now(),int(env.SCAN_LIMIT,3,5,5));
  // At most five candle requests; independent failures do not stop the other candidates.
  this.stage="candle analysis";
  const results=await Promise.allSettled(markets.map(async market=>{
   const bars=await fetchCandles(market.symbol,Date.now());
   const ts=Date.now(),s=options(env,state,market,control);
   if(s.feeBps>100)return {market,assessment:{symbol:market.symbol,action:"WAIT",score:0,reason:"Fee out of range"}};
   const a=assess({symbol:market.symbol,candles:bars,quote:market.quote,minOrderUsdt:Number(market.rules.minTradeUSDT),quoteVolume24h:market.volume},ts,s,{openPosition:false,sessionRealizedPnl:state.session_pnl/1e6});
   return {market,assessment:a};
  }));
  const failures=results.flatMap((r,i)=>r.status==="rejected"?[{symbol:markets[i].symbol,reason:marketFailure(r.reason)}]:[]);
  const candidates=results.flatMap(r=>r.status==="fulfilled"?[r.value]:[]);
  if(failures.length&&!candidates.length){
   await saveScan(env.DB,Date.now(),"DEGRADED",{reason:"All shortlisted candle requests failed",candidates:[],failures,stage:this.stage});return;
  }
  candidates.sort((a,b)=>Number(b.assessment.action==="PAPER_BUY")-Number(a.assessment.action==="PAPER_BUY")||b.assessment.score-a.assessment.score||(b.assessment.estimatedNetReturn||0)-(a.assessment.estimatedNetReturn||0)||a.market.symbol.localeCompare(b.market.symbol));
  let opened=false;
  this.stage="entry revalidation";
  for(const c of candidates){
   if(c.assessment.action!=="PAPER_BUY")continue;
   const fresh=(await fetchTickers(c.market.symbol)).find(t=>t.symbol===c.market.symbol);
   const entryNow=Date.now(),q=quote(fresh||{},entryNow);
   if(!q||!isEntryWindow(entryNow)||q.ask>c.market.quote.ask*1.001||q.bid<c.market.quote.bid*0.999||((q.ask-q.bid)/((q.ask+q.bid)/2))>0.0025)continue;
   const s=options(env,state,c.market,control);
   // Reserve remaining daily risk; never rely on a stale estimate after a price move.
   const a=c.assessment;
   const originalMid=(c.market.quote.ask+c.market.quote.bid)/2,newMid=(q.ask+q.bid)/2;
   if(Math.abs(newMid/originalMid-1)>0.001)continue;
   const budget=riskBudget(state,control);
   const riskFraction=Math.max(a.estimatedLoss||1,0)+0.002;
   const t=paperEntry({...a,notional:Math.min(a.notional,budget/riskFraction)},q,c.market.rules,s,state.available_micro,entryNow);
   if(!t)continue;
   const id=await openTrade(env.DB,t,control.revision);
   if(id){opened=true;this.position={id,...t};await saveMark(env.DB,id,q);try{await this.connect(t.symbol);}catch{this.disconnect();}break;}
  }
  await saveScan(env.DB,Date.now(),opened?"PAPER_BUY":"WAIT",{reason:opened?"Simulated entry recorded":candidates.length?"No executable qualifying setup":"No eligible market data",candidates:candidates.map(c=>({...c.assessment,price:c.market.quote.ask,volume:c.market.volume,change24h:c.market.momentum})),failed:failures.length,failures,stage:"complete",universeCount:tickers.length,shortlistCount:markets.length});
 }
 async tick(fromCron){
  const now=Date.now(),env=this.env;
  let state;
  try{
   this.stage="account initialization";
   await account(env.DB,initial(env),now);
   this.stage="ledger";
   state=await ledger(env.DB,now);
   if(state.open){this.stage="position monitor";await this.monitor(state.open);}
   else{
    this.position=null;this.disconnect();
    if(fromCron&&scanWindow(now)&&now-this.lastScan>=45000){
     this.lastScan=now;await this.scan(state,now);
    }else if(fromCron&&!scanWindow(now)){
     // Avoid a write each minute during inactive hours.
     const previous=await env.DB.prepare("SELECT status FROM scan_state WHERE id=1").first();
     if(previous?.status!=="OFFLINE")await saveScan(env.DB,now,"OFFLINE",{reason:"Outside 10:00–02:00 Dhaka session",candidates:[]});
    }
   }
   this.stage="notification delivery";
   await deliver(env,Date.now());
  }catch(e){
   const detail=marketFailure(e);
   console.error(JSON.stringify({event:"scanner_failure",stage:this.stage,detail,errorName:e?.name||"Error"}));
   try{await saveScan(env.DB,Date.now(),"DEGRADED",{reason:this.stage+": "+detail+"; no new entry",candidates:[],stage:this.stage});}catch{console.error("Unable to persist scanner failure");}
  }finally{
   // Persist an alarm while a position exists; Cron recovers after process eviction or a failed alarm.
   try{
    const active=await env.DB.prepare("SELECT id FROM trades WHERE closed_at IS NULL").first();
    if(active)await this.ctx.storage.setAlarm(Date.now()+int(env.MONITOR_SECONDS,10,60,15)*1000);
    else await this.ctx.storage.deleteAlarm();
   }catch{console.error("Monitor alarm unavailable");}
  }
 }
}
async function stateResponse(env){
 const now=Date.now(),db=env.DB;
 const [accountState,scan,mark,trades,signals,outbox,control]=await Promise.all([
  ledger(db,now),db.prepare("SELECT * FROM scan_state WHERE id=1").first(),db.prepare("SELECT * FROM monitor_state WHERE id=1").first(),
  db.prepare("SELECT * FROM trades ORDER BY opened_at DESC LIMIT 50").all(),db.prepare("SELECT * FROM signals ORDER BY created_at DESC LIMIT 30").all(),
  db.prepare("SELECT status,COUNT(*) count FROM notification_outbox GROUP BY status").all(),controls(db)
 ]);
 return json({now,account:accountState,controls:control,valuation:portfolioValue(accountState,mark,now),monitor:{status:!accountState?.open?"IDLE":mark?.trade_id===accountState.open.id&&mark.quote_ts>=accountState.open.opened_at&&now>=mark.quote_ts&&now-mark.quote_ts<=30000?"FRESH":"STALE"},scan:scan?{...scan,payload:JSON.parse(scan.payload)}:null,
 mark:accountState?.open&&mark?.trade_id===accountState.open.id?mark:null,trades:trades.results,signals:signals.results.map(s=>({...s,payload:JSON.parse(s.payload)})),outbox:outbox.results,aiEnabled:!!env.AI_MODEL,telegramConfigured:!!(env.TELEGRAM_TOKEN&&env.TELEGRAM_CHAT_ID)});
}
async function explain(env){
 if(!env.AI_MODEL||!env.AI)return json({error:"AI explanation not configured"},503);
 const scan=await env.DB.prepare("SELECT * FROM scan_state WHERE id=1").first();
 if(!scan||Date.now()-scan.scanned_at>120000)return json({error:"No recent scan"},409);
 const payload=JSON.parse(scan.payload),candidates=payload.candidates.slice(0,3);
 if(!candidates.length)return json({error:"No recent candidates"},409);
 const limit=int(env.AI_DAILY_LIMIT,0,10,5),day=new Date().toISOString().slice(0,10);
 if(!limit)return json({error:"AI disabled"},429);
 const r=await env.DB.prepare("INSERT INTO ai_daily VALUES(?,1) ON CONFLICT(utc_day) DO UPDATE SET used=used+1 WHERE used<?").bind(day,limit).run();
 if(!r.meta.changes)return json({error:"Daily AI request budget exhausted"},429);
 try{
 const result=await env.AI.run(env.AI_MODEL,{messages:[{role:"system",content:"Explain the provided deterministic PAPER trading scores in Bengali or concise English. Never invent prices, probability, or signals. Explain risks, costs and uncertainty. No investment advice."},{role:"user",content:JSON.stringify(candidates)}],max_completion_tokens:400,temperature:0.2});
 const explanation=result?.choices?.[0]?.message?.content??result?.response;
 if(typeof explanation!=="string"||!explanation.trim())return json({error:"AI returned no explanation; scanner unaffected"},502);
 return json({explanation:explanation.trim(),scannedAt:scan.scanned_at});
 }catch{return json({error:"AI unavailable; scanner unaffected"},503);}
}
export default{
 async scheduled(event,env,ctx){
  const stub=env.COORDINATOR.get(env.COORDINATOR.idFromName("single-paper-account"));
  if(event.cron==="*/15 * * * *"){
   const btc=env.COORDINATOR.get(env.COORDINATOR.idFromName("btc-v1"));
   ctx.waitUntil(btc.fetch("https://internal/btc-tick",{method:"POST",body:JSON.stringify({scheduled:event.scheduledTime||Date.now()})})
    .then(r=>{if(!r.ok)console.error("BTC observer unavailable");}));
   const market=Math.floor((event.scheduledTime||Date.now())/900000)%2===0?"SPOT":"FUTURES";
   const discovery=env.COORDINATOR.get(env.COORDINATOR.idFromName("market-opportunity-v1"));
   ctx.waitUntil((async()=>{
    const post=body=>({method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
    let input=null;
    try{
     const res=await discovery.fetch("https://internal/opportunity-tick",post({market}));
     if(res.ok)input=(await res.json()).context;
     else console.error("Opportunity refresh failed",market,res.status);
    }catch{console.error("Opportunity coordinator unavailable");}
    const observer=env.COORDINATOR.get(env.COORDINATOR.idFromName("context-v1"));
    const response=await observer.fetch("https://internal/context-tick",post(input??{market,items:[]}));
    if(!response.ok)throw Error("Context coordinator unavailable");
    const result=await response.json();
    if(result.failures)console.warn("Degraded context sources",market,result.failures);
   })());
   if(assistant.manualDiscoveryEnabled(env)&&env.RESEARCH_AUTOMATION==="true")ctx.waitUntil(collectArchive(env.DB,event.scheduledTime||Date.now()).catch(()=>console.error("Research archive failed")));
   return;
  }
  ctx.waitUntil(stub.fetch("https://internal/tick",{method:"POST"}).then(res=>{if(!res.ok)throw new Error("Coordinator failed");}));
  {
   // Paper auto uses public data and must tick even without demo credentials.
   const d=env.COORDINATOR.get(env.COORDINATOR.idFromName("bitget-demo-only"));
   ctx.waitUntil(d.fetch("https://internal/demo-tick",{method:"POST"}).then(res=>{if(!res.ok)throw Error("Demo coordinator failed");}));
  }
  if(assistant.manualDiscoveryEnabled(env)&&env.RESEARCH_AUTOMATION==="true")ctx.waitUntil(evaluateAlerts(env,Date.now()).catch(()=>console.error("Research alerts failed")));
 },
 async fetch(req,env){
  const url=new URL(req.url);
  try{
   // Public installation metadata only; never expose the app shell or private APIs.
   if((req.method==="GET"||req.method==="HEAD")&&["/manifest.webmanifest","/icon.svg","/icon-192.png","/icon-512.png"].includes(url.pathname)){
    const asset=await env.ASSETS.fetch(req),headers=new Headers(asset.headers);
    headers.set("x-content-type-options","nosniff");headers.set("cache-control","public, max-age=3600");
    return new Response(asset.body,{status:asset.status,headers});
   }
   const auth=await authResponse(req,env);
   if(auth){
    const version=env.CF_VERSION_METADATA?.id;
    if(url.pathname==="/login"&&req.method==="GET"&&auth.status===200&&/^[a-f0-9-]{36}$/i.test(version))
     auth.headers.set("x-trademind-version",version);
    return auth;
   }
   if(url.pathname==="/api/research/btc-net"&&req.method==="GET"){
    const d=env.COORDINATOR.get(env.COORDINATOR.idFromName("btc-v1"));
    return d.fetch("https://internal/btc-net-page",{method:"POST",body:JSON.stringify({before:url.searchParams.get("before")})});
   }
   if(url.pathname==="/api/research/btc"&&req.method==="GET"){
    const d=env.COORDINATOR.get(env.COORDINATOR.idFromName("btc-v1"));
    return d.fetch("https://internal/btc-page",{method:"POST",body:JSON.stringify({before:url.searchParams.get("before")})});
   }
   if(url.pathname==="/api/research/context"&&req.method==="GET"){
    const d=env.COORDINATOR.get(env.COORDINATOR.idFromName("context-v1"));
    return d.fetch("https://internal/context-page",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({before:url.searchParams.get("before")})});
   }
   if(url.pathname==="/api/research/forward"&&req.method==="GET"){
    const d=env.COORDINATOR.get(env.COORDINATOR.idFromName("market-opportunity-v1"));
    return d.fetch("https://internal/forward-research",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({market:url.searchParams.get("market"),before:url.searchParams.get("before")})});
   }
   if(url.pathname==="/api/research/adaptive"&&req.method==="GET"){
    const d=env.COORDINATOR.get(env.COORDINATOR.idFromName("market-opportunity-v1"));
    return d.fetch("https://internal/adaptive-research",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({market:url.searchParams.get("market"),before:url.searchParams.get("before")})});
   }
   if(url.pathname==="/api/research/shadow"&&req.method==="GET"){
    const d=env.COORDINATOR.get(env.COORDINATOR.idFromName("market-opportunity-v1"));
    return d.fetch("https://internal/shadow",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({before:url.searchParams.get("before")})});
   }
   if(url.pathname==="/api/opportunities"&&req.method==="GET"){
    const d=env.COORDINATOR.get(env.COORDINATOR.idFromName("market-opportunity-v1"));
    return d.fetch("https://internal/opportunity-status",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({budget:url.searchParams.get("budget")})});
   }
   if((url.pathname==="/api/demo-status"&&req.method==="GET")||(["/api/demo-control","/api/demo-test"].includes(url.pathname)&&req.method==="POST")){
    if(req.method==="POST"&&req.headers.get("origin")!==url.origin)return json({error:"Origin rejected"},403);
    const d=env.COORDINATOR.get(env.COORDINATOR.idFromName("bitget-demo-only"));
    if(req.method==="GET")return d.fetch("https://internal/demo-status",{method:"POST"});
    if(url.pathname==="/api/demo-test")return d.fetch("https://internal/demo-test",{method:"POST"});
    const b=await assistant.bounded(req);if(!b)return json({error:"Invalid JSON"},400);
    return d.fetch("https://internal/demo-control",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(b)});
   }
   if(url.pathname==="/api/assistant"&&req.method==="GET"){const r=await assistant.state(env,url.searchParams);return json(r,r.status||200);}
   if(url.pathname==="/api/assistant-scan"&&req.method==="POST"){
    if(req.headers.get("origin")!==url.origin)return json({error:"Origin rejected"},403);
    const stub=env.COORDINATOR.get(env.COORDINATOR.idFromName("single-paper-account"));
    return stub.fetch("https://internal/assistant-scan",{method:"POST"});
   }
   if(url.pathname==="/api/assistant-change"&&req.method==="POST"){
    if(req.headers.get("origin")!==url.origin)return json({error:"Origin rejected"},403);
    const b=await assistant.bounded(req);if(!b)return json({error:"Invalid JSON"},400);
    const stub=env.COORDINATOR.get(env.COORDINATOR.idFromName("single-paper-account"));
    return stub.fetch("https://internal/assistant-change",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(b)});
   }
   if(url.pathname==="/api/archive"&&req.method==="GET"){
    const symbol=url.searchParams.get("symbol"),result=symbol===null?await archiveStatus(env.DB,Date.now()):await archiveData(env.DB,symbol,Date.now());
    return json(result,result.error?400:200);
   }
   if(url.pathname==="/api/price-alerts"&&req.method==="GET")return json(await alerts(env.DB));
   if(url.pathname==="/api/price-alerts"&&req.method==="POST"){
    if(req.headers.get("origin")!==url.origin)return json({error:"Origin rejected"},403);
    const result=await alertChange(env.DB,url.searchParams,Date.now());return json(result,result.error?400:200);
   }
   if(url.pathname==="/api/coin-analysis"&&req.method==="POST"){
    if(req.headers.get("origin")!==url.origin)return json({error:"Origin rejected"},403);
    const result=await analyzeCoin(env,url.searchParams.get("symbol"),url.searchParams.get("language")||"bn");
    return json(result,result.status);
   }
   if(url.pathname==="/api/market"&&req.method==="GET"){const result=await explorer(env.DB,url.searchParams);return json(result,result.error?400:200);}
   if(url.pathname==="/api/coin"&&req.method==="GET"){const result=await coinDetails(url.searchParams.get("symbol"));return json(result,result.error?400:200);}
   if(url.pathname==="/api/analytics"&&req.method==="GET"){const result=await analytics(env.DB,url.searchParams);return json(result,result.error?400:200);}
   if(url.pathname==="/api/watchlist"&&req.method==="POST"){
    if(req.headers.get("origin")!==url.origin)return json({error:"Origin rejected"},403);
    const result=await changeWatchlist(env.DB,url.searchParams.get("symbol"),url.searchParams.get("action"));
    return json(result,result.error?400:200);
   }
   if(url.pathname==="/api/state"&&req.method==="GET")return await stateResponse(env);
   if(url.pathname==="/api/trades"&&req.method==="GET"){const result=await tradeHistory(env.DB,url.searchParams);return json(result,result.error?400:200);}
   if(url.pathname==="/api/controls"&&req.method==="POST"){
    if(req.headers.get("origin")!==url.origin)return json({error:"Origin rejected"},403);
    if(!(req.headers.get("content-type")||"").toLowerCase().startsWith("application/json"))return json({error:"JSON required"},415);
    if(!req.body)return json({error:"Body required"},400);
    const reader=req.body.getReader();let size=0;const chunks=[];
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();return json({error:"Body too large"},413);}chunks.push(value);}}finally{reader.releaseLock();}
    const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    const stub=env.COORDINATOR.get(env.COORDINATOR.idFromName("single-paper-account"));
    return await stub.fetch("https://internal/controls",{method:"POST",headers:{"content-type":"application/json"},body:bytes});
   }
   if((url.pathname==="/api/diagnostics"||url.pathname==="/api/test-telegram")&&req.method==="POST"){
    if(req.headers.get("origin")!==url.origin)return json({error:"Origin rejected"},403);
    const stub=env.COORDINATOR.get(env.COORDINATOR.idFromName("single-paper-account"));
    return await stub.fetch("https://internal"+url.pathname.slice(4),{method:"POST"});
   }
   if(url.pathname==="/api/explain"&&req.method==="POST"){
    if(req.headers.get("origin")!==url.origin)return json({error:"Origin rejected"},403);
    return await explain(env);
   }
   if(url.pathname.startsWith("/api/"))return json({error:"Not found"},404);
   if(req.method!=="GET"&&req.method!=="HEAD")return new Response("Method not allowed",{status:405});
   const asset=await env.ASSETS.fetch(req);
   const headers=new Headers(asset.headers);
   headers.set("cache-control","private, no-store");headers.set("x-content-type-options","nosniff");
   headers.set("x-frame-options","DENY");headers.set("referrer-policy","same-origin");
   headers.set("content-security-policy","default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
   return new Response(asset.body,{status:asset.status,headers});
  }catch{return json({error:"Service unavailable"},503);}
 }
};

