import {admission} from "./admission.mjs";
import Decimal from "decimal.js";
import {assess,defaults,isEntryWindow,ema,rsi,atr} from "../../packages/strategy/src/index.ts";
export const manualWindow=now=>isEntryWindow(now,120);
import {assistantPool,rankMarkets,rotationBatch,quote,marketFailure,MarketError} from "./market.mjs";
import {fetchV3Tickers as fetchTickers,fetchV3Symbols as fetchSymbols,fetchV3Candles as fetchCandles,isDenied} from "./market-v3.mjs";
import {secondaryResearch} from "./secondary-market.mjs";
import {sendTelegram} from "./notify.mjs";
import {validSymbol} from "./intelligence.mjs";
const D=v=>new Decimal(v),rate=b=>D(b).div(10000),uuid=s=>typeof s==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const fail=(error,status=400)=>({error,status});
export function decimal(v,zero=false){
 if(typeof v!=="string"||!/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,18})?$/.test(v))return null;
 const n=D(v);return n.gt(0)||zero&&n.eq(0)?n:null;
}
const cost=p=>D(p.entry_price).times(p.quantity).plus(p.entry_fee);
const realized=p=>D(p.exit_price).times(p.quantity).minus(p.exit_fee).minus(cost(p));
const estimate=(price,qty,bps)=>D(price).times(qty).times(rate(bps));
export function plan(entry,qty,fee,bps,setup){
 const be=entry.times(qty).plus(fee).div(qty.times(D(1).minus(rate(bps))));
 const ok=setup&&Number.isFinite(setup.stopBid)&&Number.isFinite(setup.targetBid)&&setup.stopBid>0&&D(setup.stopBid).lt(entry)&&D(setup.targetBid).gt(be)&&entry.minus(setup.stopBid).div(entry).lte(.05)&&D(setup.targetBid).minus(be).gte(entry.minus(setup.stopBid));
 const stop=ok?D(setup.stopBid):entry.times("0.99"),target=ok?D(setup.targetBid):be.plus(entry.minus(stop).times(2));
 return {stop_bid:stop.toFixed(),target_bid:target.toFixed(),plan_source:ok?"SETUP":"DEFAULT"};
}
export function mark(p,q,sellAnalysis=true){
 if(!q||q.ts<p.bought_at||p.quote_ts!=null&&q.ts<=p.quote_ts)return null;
 const entry=D(p.entry_price),risk=entry.minus(p.stop_bid),bid=D(q.bid);
 let peak=p.peak_bid?D(p.peak_bid):null;
 if(bid.gte(entry.plus(risk))&&(!peak||bid.gt(peak)))peak=bid;
 const stop=peak?Decimal.max(D(p.stop_bid),peak.minus(risk)):D(p.stop_bid);
 let state=bid.lte(stop)?(stop.gt(p.stop_bid)?"TRAIL":"STOP"):sellAnalysis&&bid.gte(p.target_bid)?"TARGET":"HOLD";
 if(state==="TARGET"&&D(q.bidSize).lt(p.quantity))state="LOW_DEPTH";
 return {state,peak:peak?.toFixed()??null,bid:bid.toFixed(),size:D(q.bidSize).toFixed(),ts:q.ts};
}
const config=db=>db.prepare("SELECT * FROM assistant_config WHERE id=1").first();
const open=db=>db.prepare("SELECT * FROM manual_positions WHERE sold_at IS NULL ORDER BY bought_at").all().then(r=>r.results);
function describe(p,now){
 const fresh=p.quote_ts!=null&&p.quote_ts<=now&&now-p.quote_ts<=90000;
 const net=fresh&&p.sold_at==null?D(p.last_bid).times(p.quantity).times(D(1).minus(rate(p.fee_bps))).minus(cost(p)):null;
 const depthEnough=fresh&&p.last_size!=null&&D(p.last_size).gte(p.quantity),exitEstimate=net!==null&&depthEnough?D(p.last_bid).times("0.999").times(p.quantity).times(D(1).minus(rate(p.fee_bps))).minus(cost(p)):null;
 return {...p,fresh,depthEnough,exitEstimate:exitEstimate?.toFixed()??null,cost:cost(p).toFixed(),net:net?.toFixed()??null,netPct:net?net.div(cost(p)).times(100).toFixed(4):null,realized:p.sold_at!=null?realized(p).toFixed():null,breakEven:cost(p).div(D(p.quantity).times(D(1).minus(rate(p.fee_bps)))).toFixed(),effectiveStop:p.peak_bid?Decimal.max(D(p.stop_bid),D(p.peak_bid).minus(D(p.entry_price).minus(p.stop_bid))).toFixed():p.stop_bid};
}
async function daily(db,now){
 const start=Math.floor((now-14400000)/86400000)*86400000+14400000;
 const rows=(await db.prepare("SELECT * FROM manual_positions WHERE sold_at>=? AND sold_at<=? ORDER BY sold_at DESC,id DESC").bind(start,now).all()).results;
 return {net:rows.reduce((sum,p)=>sum.plus(realized(p)),D(0)),count:rows.length,lossStreak:rows.slice(0,2).length===2&&rows.slice(0,2).every(p=>realized(p).lt(0)),estimated:rows.some(p=>p.entry_estimated||p.exit_estimated)};
}
export function capacity(c,positions,sessionNet=0){return Decimal.max(0,D(c.capital).plus(Decimal.min(0,sessionNet)).minus(positions.reduce((n,p)=>n.plus(cost(p)),D(0))));}
export function remainingRisk(c,positions,sessionNet){
 const reserved=positions.reduce((sum,p)=>{
  const stop=p.peak_bid?Decimal.max(D(p.stop_bid),D(p.peak_bid).minus(D(p.entry_price).minus(p.stop_bid))):D(p.stop_bid);
  const proceeds=stop.times(p.quantity).times(D(1).minus(rate(p.fee_bps))).times("0.999");
  return sum.plus(Decimal.max(0,cost(p).minus(proceeds)));
 },D(0));
 return Decimal.max(0,D(c.capital).times(".02").plus(Decimal.min(0,sessionNet)).minus(reserved));
}
export function allocateSetups(rows,available,risk,slots){
 let cash=D(available),left=D(risk);const accepted=[];
 const list=rows.filter(a=>a.action==="BUY_SETUP");
 for(let i=0;i<list.length&&accepted.length<slots;i++){
  const a=list[i],remaining=Math.min(slots-accepted.length,list.length-i);
  const factor=D(a.entryHigh).times(D(1).plus(rate(a.feeBps))).times("1.001");
  const step=D(10).pow(a.precision);
  const minimum=Decimal.max(D(a.minimum).div(a.entryLow??a.entryHigh),D(a.minimum).div(D(a.stopBid).times("0.999"))).times(step).ceil().div(step);
  const maxQty=Decimal.min(D(a.notional).div(factor),cash.div(factor),left.div(a.worstLoss).div(factor)).times(step).floor().div(step);
  const fair=Decimal.min(cash.div(remaining).div(factor),left.div(remaining).div(a.worstLoss).div(factor)).times(step).floor().div(step);
  const qty=Decimal.min(maxQty,Decimal.max(minimum,fair));
  if(qty.lt(minimum)||qty.lte(0))continue;
  const budget=qty.times(factor);cash=cash.minus(budget);left=left.minus(budget.times(a.worstLoss));
  accepted.push({...a,notional:budget.toNumber(),quantity:qty.toFixed(),modeledProfit:budget.times(a.net??0).toFixed(),modeledLoss:budget.times(a.worstLoss).toFixed()});
 }
 const chosen=new Map(accepted.map(a=>[a.symbol,a]));
 return [...accepted,...rows.filter(a=>!chosen.has(a.symbol)).map(a=>a.action==="BUY_SETUP"?{...a,action:"WAIT",reason:"Shared budget or risk already allocated",notional:null}:a)];
}
export const validMode=mode=>["BUY_ONLY","SELL_ONLY","AUTO"].includes(mode);
export function selection(c){
 const flags=c.manual_flags===undefined?(c.analysis_mode==="BUY_ONLY"?1:c.analysis_mode==="SELL_ONLY"?2:null):c.manual_flags;
 return {auto:flags===null,buy:flags===null||!!(flags&1),sell:flags===null||!!(flags&2)};
}
export const manualDiscoveryEnabled=env=>env.MANUAL_ASSISTANT_ENABLED==="true";
export function workPlan(c,positions,now,day=null,allowNew=true){
 const requested=selection(c),sell=positions.length>0,sellAnalysis=sell&&requested.sell;
 let reason=null;
 if(!allowNew)reason="Manual analysis disabled by server configuration";
 else if(!requested.buy)reason="Manual BUY analysis is OFF";
 else if(c.paused)reason="New BUY suggestions paused";
 else if(!manualWindow(now))reason="Outside entry hours 10:00–02:00 Dhaka";
 else if(positions.length>=5)reason="Maximum open positions reached";
 else if(capacity(c,positions,day?.net??0).lt(2))reason="Available budget below minimum planning amount";
 else if(day&&(day.lossStreak||day.net.lte(D(c.capital).times("-.02"))||remainingRisk(c,positions,day.net).lte(0)))reason="Session loss or reserved risk guard reached";
 const buy=reason===null;
 return {buy,sell,sellAnalysis,protectionOnly:sell&&!sellAnalysis,requested,mode:buy?(sellAnalysis?"ALL":"BUY_ONLY"):(sellAnalysis?"SELL_ONLY":sell?"PROTECTION_ONLY":"IDLE"),reason};
}
export async function selectedTickers(plan,positions,fetcher=fetchTickers){
 if(plan.buy)return fetcher();
 if(!plan.sell)return [];
 // In sell-only mode query only held instruments, never the full market universe.
 const result=await Promise.allSettled([...new Set(positions.map(p=>p.symbol))].map(symbol=>fetcher(symbol).then(rows=>rows.filter(t=>t.symbol===symbol))));
 const rows=result.flatMap(x=>x.status==="fulfilled"?x.value:[]);
 if(!rows.length)throw result.find(x=>x.status==="rejected")?.reason??Error("Held market quotes unavailable");
 return rows;
}
export async function state(env,params,now=Date.now()){
 const db=env.DB,offset=Number(params.get("offset")??0);
 if(!Number.isInteger(offset)||offset<0||offset>100000)return fail("Invalid page");
 const [c,positions,day,scan,hist,alerts]=await Promise.all([config(db),open(db),daily(db,now),db.prepare("SELECT * FROM assistant_scan WHERE id=1").first(),db.prepare("SELECT * FROM manual_positions WHERE sold_at IS NOT NULL ORDER BY sold_at DESC,id DESC LIMIT 51 OFFSET ?").bind(offset).all(),db.prepare("SELECT id,kind,symbol,created_at,status,message FROM assistant_outbox ORDER BY created_at DESC LIMIT 30").all()]);
 const work=workPlan(c,positions,now,day,manualDiscoveryEnabled(env));
 const freshScan=!!scan&&now>=scan.scanned_at&&now-scan.scanned_at<=90000;
 const usable=admission.entries&&work.buy&&freshScan&&scan.status==="READY";
 const payload=scan?JSON.parse(scan.payload):null;
 if(payload){
  payload.candidates=payload.candidates.filter(a=>!positions.some(p=>p.symbol===a.symbol)).map(a=>a.action==="BUY_SETUP"&&(!usable||a.source!=="BITGET_V3"||!Number.isSafeInteger(a.quoteTs)||a.quoteTs>now||now-a.quoteTs>90000||!Number.isFinite(a.notional)||a.notional<=0)?{...a,action:"WAIT",reason:!work.buy?work.reason:"Setup stale or unavailable",notional:null,quantity:null,modeledProfit:null,modeledLoss:null}:a);
  if(usable)payload.candidates=allocateSetups(payload.candidates,capacity(c,positions,day.net),remainingRisk(c,positions,day.net),Math.min(3,5-positions.length));
 }
 return {admission,now,config:c,work,available:capacity(c,positions,day.net).toFixed(),dailyNet:day.net.toFixed(),dailyTrades:day.count,dailyEstimated:day.estimated,positions:positions.map(p=>describe(p,now)),discoveryEnabled:manualDiscoveryEnabled(env),scan:scan?{...scan,payload,fresh:freshScan,usable:!!usable&&payload.source==="BITGET_V3"&&payload.candidates.some(a=>a.action==="BUY_SETUP"&&a.source==="BITGET_V3")}:null,history:hist.results.slice(0,50).map(p=>describe(p,now)),next:hist.results.length>50?offset+50:null,alerts:alerts.results,telegram:!!(env.TELEGRAM_TOKEN&&env.TELEGRAM_CHAT_ID)};
}
export async function change(db,b,now=Date.now(),allowNew=true){
 if(b.action==="mode"||b.action==="manual-mode"){
  if(!Number.isSafeInteger(b.revision)||b.revision<1)return fail("Invalid analysis revision");
  let flags;
  if(b.action==="mode"){
   if(!validMode(b.mode))return fail("Invalid analysis mode");
   flags=b.mode==="AUTO"?null:b.mode==="BUY_ONLY"?1:2;
  }else{
   if(typeof b.auto!=="boolean"||(!b.auto&&(typeof b.buy!=="boolean"||typeof b.sell!=="boolean")))return fail("Invalid manual switches");
   flags=b.auto?null:Number(b.buy)+2*Number(b.sell);
  }
  // Legacy analysis_mode is only a compatibility mirror; manual_flags is authoritative.
  const legacy=flags===null||flags===3?"AUTO":flags===1?"BUY_ONLY":"SELL_ONLY";
  const result=await db.prepare("UPDATE assistant_config SET analysis_mode=?,manual_flags=?,revision=revision+1 WHERE id=1 AND revision=?").bind(legacy,flags,b.revision).run();
  return result.meta.changes?{ok:true}:fail("Settings changed; reload",409);
 }
 if(b.action==="settings"){
  const cap=decimal(b.capital);
  if(!cap||cap.lt(2)||cap.gt(200)||!Number.isInteger(b.fee_bps)||b.fee_bps<0||b.fee_bps>100||typeof b.paused!=="boolean"||!Number.isSafeInteger(b.revision))return fail("Invalid settings");
  const r=await db.prepare("UPDATE assistant_config SET capital=?,fee_bps=?,paused=?,revision=revision+1 WHERE id=1 AND revision=?").bind(cap.toFixed(),b.fee_bps,Number(b.paused),b.revision).run();
  return r.meta.changes?{ok:true}:fail("Settings changed; reload",409);
 }
 if(!uuid(b.id))return fail("Invalid reference");
 const price=decimal(b.price),provided=b.fee!==undefined&&b.fee!=="",fee=provided?decimal(b.fee,true):null;
 if(!price||provided&&!fee)return fail("Invalid price or fee");
 const existing=await db.prepare("SELECT * FROM manual_positions WHERE id=?").bind(b.id).first();
 if(b.action==="buy"){
  const qty=decimal(b.quantity);
  if(!validSymbol(b.symbol)||!qty||price.times(qty).gt(1000000)||price.times(qty).lt(".000001")||fee&&fee.gt(price.times(qty)))return fail("Invalid purchase");
  if(existing)return existing.symbol===b.symbol&&D(existing.entry_price).eq(price)&&D(existing.quantity).eq(qty)&&existing.entry_estimated===Number(!provided)&&(!provided||D(existing.entry_fee).eq(fee))?{ok:true}:fail("Reference already used",409);
  const c=await config(db),scan=await db.prepare("SELECT * FROM assistant_scan WHERE id=1").first();
  const setup=admission.entries&&allowNew&&scan&&scan.status==="READY"&&now>=scan.scanned_at&&now-scan.scanned_at<=90000&&manualWindow(now)&&!c.paused&&selection(c).buy?JSON.parse(scan.payload).candidates.find(a=>a.symbol===b.symbol&&a.action==="BUY_SETUP"&&a.source==="BITGET_V3"&&Number.isSafeInteger(a.quoteTs)&&a.quoteTs<=now&&now-a.quoteTs<=90000&&price.gte(a.entryLow)&&price.lte(a.entryHigh)):null;
  const feeBps=Math.max(c.fee_bps,setup?.feeBps??20),entryFee=fee??estimate(price,qty,feeBps);
  const p=plan(price,qty,entryFee,feeBps,setup);
  const r=await db.prepare("INSERT OR IGNORE INTO manual_positions(id,symbol,bought_at,entry_price,quantity,entry_fee,entry_estimated,fee_bps,stop_bid,target_bid,plan_source) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM manual_positions WHERE sold_at IS NULL)<5").bind(b.id,b.symbol,now,price.toFixed(),qty.toFixed(),entryFee.toFixed(),Number(!provided),feeBps,p.stop_bid,p.target_bid,p.plan_source).run();
  return r.meta.changes?{ok:true}:fail("Coin already tracked or five open positions reached",409);
 }
 if(b.action==="sell"){
  if(!existing)return fail("Position not found",404);
  const gross=price.times(existing.quantity),exitFee=fee??estimate(price,existing.quantity,existing.fee_bps);
  if(gross.gt(1000000)||exitFee.gt(gross))return fail("Invalid sale");
  if(existing.sold_at!=null)return D(existing.exit_price).eq(price)&&D(existing.exit_fee).eq(exitFee)&&existing.exit_estimated===Number(!provided)?{ok:true}:fail("Position already sold",409);
  const r=await db.prepare("UPDATE manual_positions SET sold_at=?,exit_price=?,exit_fee=?,exit_estimated=? WHERE id=? AND sold_at IS NULL").bind(now,price.toFixed(),exitFee.toFixed(),Number(!provided),b.id).run();
  return r.meta.changes?{ok:true}:fail("Position already sold",409);
 }
 return fail("Invalid action");
}
async function store(db,stamp,status,payload,best=[]){
 const rows=[db.prepare("INSERT INTO assistant_scan VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET scanned_at=excluded.scanned_at,status=excluded.status,payload=excluded.payload").bind(stamp,status,JSON.stringify(payload))];
 for(const candidate of best){
 const last=await db.prepare("SELECT id,sold_at FROM manual_positions WHERE symbol=? AND sold_at IS NOT NULL ORDER BY sold_at DESC,id DESC LIMIT 1").bind(candidate.symbol).first();
 const cycle=last?.id||"first",id="BUY:"+candidate.symbol+":"+cycle+":"+Math.floor(stamp/1800000);
 rows.push(db.prepare("INSERT OR IGNORE INTO assistant_outbox(id,kind,symbol,created_at,expires_at,message,next_attempt) SELECT ?,'BUY',?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM assistant_outbox WHERE kind='BUY' AND symbol=? AND created_at>?)").bind(id,candidate.symbol,stamp,stamp+90000,"Qualified setup; refresh live price",stamp,candidate.symbol,Math.max(stamp-1800000,last?.sold_at??0)));}
 await db.batch(rows);
}
async function getSecondary(cache,held){
 const now=Date.now();
 if(cache.secondaryAt&&now-cache.secondaryAt<60000)return cache.secondary??null;
 cache.secondaryAt=now;
 try{cache.secondary=await secondaryResearch(held);}
 catch(err){cache.secondary={source:"BINANCE",status:"UNAVAILABLE",checkedAt:Date.now(),candidates:[],reason:/^BINANCE_[A-Z0-9_]+(?: \(\/api\/v3\/[a-zA-Z0-9/]+\))?$/.test(err?.message||"")?err.message:"Secondary market unavailable"};}
 return cache.secondary;
}
export async function tick(env,cache){
 let stage="configuration";const stats={source:"BITGET_V3",universeCount:0,poolCount:0,analyzedCount:0,successfulCount:0},failures=[];
 const failure=(err,symbol=null)=>({symbol,stage,detail:marketFailure(err)});

 const db=env.DB,c=await config(db),positions=await open(db),now=Date.now(),allowNew=manualDiscoveryEnabled(env),pre=workPlan(c,positions,now,null,allowNew);
 const day=pre.buy?await daily(db,now):null,work=workPlan(c,positions,now,day,allowNew);
 try{
  const enabled=work.buy,available=enabled?capacity(c,positions,day.net):null,risk=enabled?remainingRisk(c,positions,day.net):null;
  stage="market tickers";if((work.buy||work.sell)&&cache.bitgetDeniedUntil>now)throw cache.bitgetDeniedError;
  const tickers=await selectedTickers(work,positions);stats.universeCount=work.buy?tickers.length:0;
  const stamp=Date.now(),by=new Map(tickers.map(t=>[t.symbol,quote(t,stamp)]));
  stage="position monitoring";for(const p of positions){const m=mark(p,by.get(p.symbol),work.sellAnalysis);if(m)await db.prepare("UPDATE manual_positions SET peak_bid=?,last_bid=?,last_size=?,quote_ts=?,state=? WHERE id=? AND sold_at IS NULL AND (quote_ts IS NULL OR quote_ts<?)").bind(m.peak,m.bid,m.size,m.ts,m.state,p.id,m.ts).run();}
  if(!enabled){
   cache.rotationSeen?.clear();cache.preferredSymbol=null;
   const reason=work.reason+(work.protectionOnly?"; emergency exit protection only":work.sell?"; monitoring held coins only":"; no open positions");
   const prev=await db.prepare("SELECT status,payload FROM assistant_scan WHERE id=1").first();
   if(prev?.status!=="WAIT"||JSON.parse(prev.payload).reason!==reason)await store(db,Date.now(),"WAIT",{reason,candidates:[]});
  }
  else{
   stage="market symbols";if(!cache.manualSymbols||now-cache.manualSymbolsAt>3600000){cache.manualSymbols=await fetchSymbols(c.fee_bps);cache.manualSymbolsAt=Date.now();}
   stage="market filtering";const held=new Set(positions.map(p=>p.symbol)),pool=assistantPool(tickers,cache.manualSymbols,Date.now(),available.toNumber(),c.fee_bps,held);
   const markets=rotationBatch(pool,cache,now);stats.poolCount=pool.length;stats.analyzedCount=markets.length;stage="closed candles";
   const result=await Promise.allSettled(markets.map(async m=>({m,bars:await fetchCandles(m.symbol,Date.now())})));
   stats.successfulCount=result.filter(x=>x.status==="fulfilled").length;result.forEach((x,i)=>{if(x.status==="rejected")failures.push(failure(x.reason,markets[i].symbol));});
   stage="fresh quote verification";const fresh=stats.successfulCount?await fetchTickers():[],checked=Date.now(),map=new Map(rankMarkets(fresh,cache.manualSymbols,checked).map(m=>[m.symbol,m]));
   stage="strategy evaluation";
   const analyzed=result.flatMap((r,i)=>{
    if(r.status!=="fulfilled")return [{symbol:markets[i].symbol,action:"WAIT",score:null,reason:"Candle request failed",price:markets[i].quote.ask,quoteTs:markets[i].quote.ts}];
    try{
    const {m,bars}=r.value,rechecked=map.get(m.symbol),q=rechecked?.quote;
    if(!q)return [{symbol:m.symbol,action:"WAIT",score:null,reason:"Fresh market eligibility or quote unavailable",price:null}];
    const feeBps=Math.max(c.fee_bps,Math.ceil(Number(m.rules.takerFeeRate)*10000));
    if(!Number.isFinite(feeBps)||feeBps>100)return [{symbol:m.symbol,action:"WAIT",score:0,reason:"Fee outside supported range"}];
    const a=assess({symbol:m.symbol,candles:bars,quote:q,minOrderUsdt:Number(m.rules.minTradeUSDT),quoteVolume24h:rechecked.volume},checked,{...defaults,capital:Math.min(200,available.toNumber()),feeBps,entryEndMinute:120},{openPosition:false,sessionRealizedPnl:Math.min(0,day.net.toNumber())});
    const mid=(q.bid+q.ask)/2,ratio=q.bid/mid,entryLow=q.ask*.999,entryHigh=q.ask*1.001,stopBid=a.stopMid?a.stopMid*ratio:null,targetBid=a.targetMid?a.targetMid*ratio:null,fee=feeBps/10000,slip=defaults.slippageBps/10000;
    const net=targetBid?targetBid*(1-slip)*(1-fee)/(entryHigh*(1+slip)*(1+fee))-1:null;
    const worstLoss=stopBid?1-stopBid*(1-slip)*(1-fee)/(entryHigh*(1+slip)*(1+fee)):1;
    const factor=D(entryHigh).times(1+slip).times(1+fee),maxCash=Decimal.min(available,D(a.notional||0),available.times(".01").div(Math.max(worstLoss,.000001)),risk.div(Math.max(worstLoss,.000001)));
    const maxValue=D(m.rules.maxMarketOrderValue),step=D(10).pow(Number(m.rules.quantityPrecision));
    const qty=Decimal.max(0,Decimal.min(maxCash.div(factor),maxValue.div(D(entryHigh).times(1+slip)),targetBid?maxValue.div(targetBid):0,D(q.askSize),D(q.bidSize))).times(step).floor().div(step);
    const ready=admission.entries&&a.action==="PAPER_BUY"&&worstLoss>0&&net>=2*worstLoss&&qty.times(entryLow).gte(m.rules.minTradeUSDT)&&qty.times(D(stopBid||0).times(1-slip)).gte(m.rules.minTradeUSDT)&&Math.abs(q.ask/m.quote.ask-1)<=.001;
    const closes=bars.map(b=>b.close),diagnostics=closes.length>=60&&closes.every(v=>Number.isFinite(v)&&v>0)?{trend:ema(closes,9)>ema(closes,21)?"UP":"DOWN_OR_FLAT",rsi:rsi(closes),atrPct:atr(bars)/closes.at(-1)*100}:null;
    return [{...a,diagnostics,action:ready?"BUY_SETUP":"WAIT",reason:ready?a.reason:!admission.entries&&a.action==="PAPER_BUY"?admission.reason:a.action==="PAPER_BUY"?"Order size, cost or price recheck failed":a.reason,price:q.ask,bid:q.bid,spreadBps:(q.ask-q.bid)/q.bid*10000,breakEvenBid:factor.div(D(1-slip).times(1-fee)).toNumber(),source:"BITGET_V3",entryLow,entryHigh,stopBid,targetBid,net,feeBps,feeEstimated:!!m.rules.feeEstimated,notional:ready?qty.times(factor).toNumber():null,quoteTs:q.ts,worstLoss,precision:Number(m.rules.quantityPrecision),minimum:Number(m.rules.minTradeUSDT)}];
    }catch(err){failures.push(failure(err,markets[i].symbol));return [{symbol:markets[i].symbol,action:"WAIT",score:null,reason:"Strategy evaluation failed"}];}
   }).sort((a,b)=>Number(b.action==="BUY_SETUP")-Number(a.action==="BUY_SETUP")||(b.net||0)-(a.net||0)||b.score-a.score);
   stage="shared budget allocation";const rows=allocateSetups(analyzed,available,risk,Math.min(3,5-positions.length));
   const best=rows.filter(a=>a.action==="BUY_SETUP");
   cache.preferredSymbol=best[0]?.symbol??null;
   // Only this scan's newly analyzed and revalidated setups can trigger BUY.
   const valid=rows.filter(x=>x.score!==null).length;
   const status=best.length?"READY":!pool.length?"WAIT":!valid?"DEGRADED":"WAIT";
   const reason=best.length?"Qualified setups share the available budget; confirm live prices":!pool.length?"No affordable eligible market":valid?"No qualifying opportunity in this rotating batch":"No valid candle/quote analysis completed";
   stage="persist scan";const research=status==="DEGRADED"?await getSecondary(cache,held):null;
   await store(db,checked,status,{reason,candidates:rows,...stats,research,failures:failures.slice(0,5),stage:status==="DEGRADED"?"market/strategy verification":"complete"},best);
  }
 }catch(err){
  if(isDenied(err)&&!(cache.bitgetDeniedUntil>now)){cache.bitgetDeniedUntil=Date.now()+300000;cache.bitgetDeniedError=err;}
  const detail=marketFailure(err);console.error(JSON.stringify({event:"assistant_scan_failed",stage,detail,errorName:err?.name||"Error"}));
  const research=work.buy?await getSecondary(cache,new Set(positions.map(p=>p.symbol))):null;
  await store(db,Date.now(),"DEGRADED",{reason:stage+": "+detail,candidates:[],stage,...stats,research,failures:[failure(err)],retryAfter:cache.bitgetDeniedUntil>Date.now()?cache.bitgetDeniedUntil:null});
 }
 try{await deliver(env);}catch(err){console.error(JSON.stringify({event:"assistant_notification_failed",detail:marketFailure(err)}));}

}
async function deliver(env){
 const db=env.DB,now=Date.now();
 await db.prepare("UPDATE assistant_outbox SET status='expired' WHERE status='pending' AND expires_at IS NOT NULL AND expires_at<=?").bind(now).run();
 if(!env.TELEGRAM_TOKEN||!env.TELEGRAM_CHAT_ID)return;
 const requested=selection(await config(db));
 const rows=(await db.prepare("SELECT * FROM assistant_outbox WHERE status='pending' AND next_attempt<=? ORDER BY CASE WHEN kind='BUY' THEN 1 ELSE 0 END,created_at LIMIT 3").bind(now).all()).results;
 for(const n of rows){
  let message;
  if(n.kind==="BUY"){
   const scan=await db.prepare("SELECT * FROM assistant_scan WHERE id=1").first(),c=await config(db),held=await db.prepare("SELECT 1 FROM manual_positions WHERE symbol=? AND sold_at IS NULL").bind(n.symbol).first();
   const a=admission.entries&&manualDiscoveryEnabled(env)&&scan?.status==="READY"&&now>=scan.scanned_at&&now-scan.scanned_at<=90000&&!c.paused&&selection(c).buy&&!held&&manualWindow(now)&&now<n.expires_at?JSON.parse(scan.payload).candidates.find(a=>a.symbol===n.symbol&&a.action==="BUY_SETUP"&&a.source==="BITGET_V3"&&Number.isSafeInteger(a.quoteTs)&&a.quoteTs<=now&&now-a.quoteTs<=90000):null;
   if(a)message="TradeMind | BUY SETUP (manual)\n"+n.symbol+"\nEntry: "+a.entryLow.toPrecision(7)+" – "+a.entryHigh.toPrecision(7)+"\nTarget bid: "+a.targetBid.toPrecision(7)+"\nStop: "+a.stopBid.toPrecision(7)+"\nModeled net: "+(a.net*100).toFixed(2)+"%\nBudget: "+a.notional.toFixed(4)+" USDT\nCheck fresh price; no guaranteed return.";
  }else{
   const p=await db.prepare("SELECT * FROM manual_positions WHERE id=?").bind(n.position_id).first();
   if(p&&p.sold_at==null&&now-p.quote_ts>90000&&(n.kind!=="TARGET"||requested.sell))continue;
   if(p&&p.sold_at==null&&p.state===n.kind&&p.quote_ts!=null&&(n.kind!=="TARGET"||requested.sell)){
    const v=describe(p,now);message="TradeMind | "+n.kind+" exit alert (manual sell)\n"+p.symbol+"\nBought: "+p.entry_price+"\nBid: "+p.last_bid+"\nEstimated net P/L: "+v.net+" USDT\nConfirm actual sale in TradeMind.";
    if(D(p.last_size).lt(p.quantity))message+="\nLow displayed bid depth.";
   }
  }
  if(!message){await db.prepare("UPDATE assistant_outbox SET status='expired' WHERE id=?").bind(n.id).run();continue;}
  try{await sendTelegram(env,message+"\nRef: "+n.id);await db.prepare("UPDATE assistant_outbox SET status='sent',attempts=attempts+1,message=? WHERE id=?").bind(message,n.id).run();}
  catch{await db.prepare("UPDATE assistant_outbox SET attempts=attempts+1,status=CASE WHEN attempts>=7 THEN 'failed' ELSE 'pending' END,next_attempt=? WHERE id=?").bind(now+Math.min(3600000,30000*2**n.attempts),n.id).run();}
 }
}
export async function bounded(req){
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get("content-type")||"")||!req.body)return null;
 const reader=req.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();return null;}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let i=0;for(const c of chunks){bytes.set(c,i);i+=c.length;}
 try{const b=JSON.parse(new TextDecoder().decode(bytes));return b&&typeof b==="object"&&!Array.isArray(b)?b:null;}catch{return null;}
}
