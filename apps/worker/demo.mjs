import {admission} from "./admission.mjs";
import {INTRADAY,HOUR,HISTORY,WINDOW,hourStart,intradayPlan} from "./intraday.mjs";
import {capitalAmount} from "../../packages/strategy/src/capital.mjs";
import Decimal from "decimal.js";
import {ema,rsi,atr,aggregateClosed,isEntryWindow} from "../../packages/strategy/src/index.ts";
import {closedCandles} from "./market.mjs";
import {aiModel,reviewFeatures,reviewDemoSetup} from "./demo-ai.mjs";
import {dailyRisk,riskBlocked,performance,portfolioBlock} from "./demo-risk.mjs";
import {marketRegime} from "./demo-regime.mjs";
import {ensembleStatus,ensembleReview,scanCoverage} from "./demo-ensemble.mjs";
import {sessionStats,costRank,reconcileProfit,addProfit,dailyProfit,profitLocked} from "./demo-profit.mjs";
import {paperModes,paperActive,paperModels,paperStart,paperStop,paperTick} from "./demo-paper.mjs";
import {validFuture,coinSettings,safeConfig,scanPool,scanBatch,stylePlan,styleChoices,closeDeadline} from "./demo-scan.mjs";
const D=x=>new Decimal(x),category="USDT-FUTURES",symbol="BTCUSDT",root="https://api.bitget.com",key="demo.auto.v1";
const maxOpenPath="/api/v3/account/max-open-available";
const readPaths=new Set(["/api/v3/account/settings","/api/v3/account/assets","/api/v3/position/current-position","/api/v3/position/history-position","/api/v3/trade/unfilled-orders","/api/v3/trade/unfilled-strategy-orders","/api/v3/trade/order-info","/api/v3/market/tickers","/api/v3/market/instruments","/api/v3/market/candles"]);
export const configured=env=>[env.BITGET_DEMO_KEY,env.BITGET_DEMO_SECRET,env.BITGET_DEMO_PASSPHRASE].every(x=>typeof x==="string"&&x.trim().length>0);
const numeric=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x)),positive=x=>numeric(x)&&Number(x)>0;
const requireOk=(ok,reason)=>{if(!ok)throw Error(reason);};
const safe=e=>typeof e?.message==="string"&&/^(DEMO_[A-Z0-9_]+(?: \(\/api\/v3\/[a-zA-Z0-9/-]+\))?|[A-Z][A-Z0-9_ ]{2,100})$/.test(e.message)?e.message:"DEMO_REQUEST_OR_VALIDATION_FAILED";
const encoder=new TextEncoder();
export function transportCode(e){
 if(e?.name==="TimeoutError"||e?.name==="AbortError")return "DEMO_TIMEOUT";
 const msg=String(e?.message||"").toLowerCase();
 if(/redirect/.test(msg))return "DEMO_REDIRECT_REJECTED";
 if(/dns|resolve host|name resolution/.test(msg))return "DEMO_DNS_FAILURE";
 if(/tls|ssl|certificate/.test(msg))return "DEMO_TLS_FAILURE";
 if(/connection limit|too many.*connection|subrequest/.test(msg))return "DEMO_CONNECTION_LIMIT";
 if(/timeout|timed out/.test(msg))return "DEMO_TIMEOUT";
 if(/invalid.*header|header.*invalid|invalid character|byte string|bytestring/.test(msg))return "DEMO_INVALID_HEADER";
 return "DEMO_NETWORK";
}
export async function demoRequest(env,path,params={},body=null,fetcher=fetch,clock=Date.now){
 requireOk(configured(env),"DEMO_KEYS_NOT_CONFIGURED");
 requireOk(body===null?readPaths.has(path):path==="/api/v3/trade/place-order"||path===maxOpenPath,"DEMO_ENDPOINT_NOT_ALLOWED");
 // Only this tightly scoped futures demo order type is allowed. Never accept order JSON from the browser.
 if(path===maxOpenPath){
  requireOk(Object.keys(params).length===0&&body&&Object.keys(body).length===7&&body.category===category&&validFuture(body.symbol)&&body.orderType==="limit"&&body.marginMode==="isolated"&&["buy","sell"].includes(body.side)&&positive(body.price)&&positive(body.size),"DEMO_PREFLIGHT_NOT_ALLOWED");
 }else if(body!==null){
  requireOk(!Object.keys(params).length,"DEMO_ORDER_NOT_ALLOWED");
  const base=body.category===category&&validFuture(body.symbol)&&body.marginMode==="isolated"&&["buy","sell"].includes(body.side)&&positive(body.qty)&&/^[a-z0-9]{1,32}$/.test(body.clientOid);
  const entry=body.orderType==="limit"&&body.timeInForce==="fok"&&body.reduceOnly==="no"&&positive(body.price)&&positive(body.stopLoss)&&positive(body.takeProfit);
  const close=body.orderType==="market"&&body.reduceOnly==="yes"&&body.price===undefined&&body.stopLoss===undefined&&body.takeProfit===undefined;
  const fields=["category","symbol","orderType","marginMode","reduceOnly","side","qty","clientOid"];
  if(entry)fields.push("timeInForce","price","stopLoss","takeProfit","slTriggerBy","tpTriggerBy","slOrderType","tpOrderType");
  requireOk(base&&(entry||close)&&Object.keys(body).length===fields.length&&fields.every(k=>Object.hasOwn(body,k)),"DEMO_ORDER_NOT_ALLOWED");
  if(entry){
   const p=D(body.price),stop=D(body.stopLoss),target=D(body.takeProfit);
   requireOk(body.slTriggerBy==="mark"&&body.tpTriggerBy==="mark"&&body.slOrderType==="market"&&body.tpOrderType==="market"&&
    (body.side==="buy"?stop.lt(p)&&p.lt(target):target.lt(p)&&p.lt(stop)),"DEMO_ORDER_NOT_ALLOWED");
  }
 }
 const url=new URL(path,root);for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
 const timestamp=String(clock()),method=body===null?"GET":"POST",payload=body===null?"":JSON.stringify(body);
 const signingKey=await crypto.subtle.importKey("raw",encoder.encode(env.BITGET_DEMO_SECRET),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const sig=await crypto.subtle.sign("HMAC",signingKey,encoder.encode(timestamp+method+url.pathname+url.search+payload));
 const headers={"ACCESS-KEY":env.BITGET_DEMO_KEY,"ACCESS-SIGN":btoa(String.fromCharCode(...new Uint8Array(sig))),"ACCESS-TIMESTAMP":timestamp,"ACCESS-PASSPHRASE":env.BITGET_DEMO_PASSPHRASE,"Content-Type":"application/json",locale:"en-US",paptrading:"1"};
 let res;try{
  // Observe redirects without forwarding signed headers.
  res=await fetcher(url,{method,headers,body:body===null?undefined:payload,redirect:"manual",signal:AbortSignal.timeout(10000)});
 }catch(e){
  const code=transportCode(e);
  console.error(JSON.stringify({event:"demo_transport_failure",path,method,code}));
  throw Error(code+" ("+path+")");
 }
 if([301,302,303,307,308].includes(res.status)){try{await res.body?.cancel();}catch{}throw Error("DEMO_REDIRECT_"+res.status+" ("+path+")");}
 if(!res.ok){try{await res.body?.cancel();}catch{}throw Error("DEMO_HTTP_"+res.status+" ("+path+")");}
 let j;try{j=await res.json();}catch{throw Error("DEMO_INVALID_JSON ("+path+")");}
 if(j?.code!=="00000")throw Error("DEMO_API_"+(/^[0-9]{4,8}$/.test(String(j?.code))?j.code:"UNKNOWN")+" ("+path+")");
 requireOk(j.data!==undefined&&j.data!==null,"DEMO_INVALID_RESPONSE");return j.data;
}
const initial=()=>({enabled:false,budget:"1",status:"OFF",reason:"Demo automation is off",updatedAt:0,rounds:0,baseline:null,pending:null,position:null,lastOrder:null});
const read=async storage=>(await storage.get(key))??initial();
const save=async(storage,s,patch)=>{Object.assign(s,patch,{updatedAt:Date.now()});await storage.put(key,s);return s;};
const fingerprint=async env=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(env.BITGET_DEMO_KEY)))).map(x=>x.toString(16).padStart(2,"0")).join("");
const listNames={positions:"POSITIONS",orders:"OPEN_ORDERS",strategies:"STRATEGY_ORDERS"};
// Accept explicit arrays, either bare or in the documented list wrapper.
// The observed demo current-position response uses the explicit {list:null} empty sentinel.
// Only this exact shape is normalized; missing data and other endpoints remain fail closed.
export function demoList(x,kind){
 const name=listNames[kind];requireOk(!!name,"DEMO_UNKNOWN_LIST_TYPE");
 const emptyDemoPosition=kind==="positions"&&x!==null&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).length===1&&Object.hasOwn(x,"list")&&x.list===null;
 const rows=emptyDemoPosition?[]:Array.isArray(x)?x:Array.isArray(x?.list)?x.list:null;
 const shape=x===null?"NULL_DATA":x===undefined?"MISSING_DATA":x?.list===null?"NULL_LIST":typeof x==="object"?"UNKNOWN_OBJECT":"INVALID_TYPE";
 requireOk(rows!==null,"DEMO_"+name+"_"+shape);
 requireOk(rows.every(p=>p!==null&&typeof p==="object"&&!Array.isArray(p)),"DEMO_"+name+"_INVALID_ROW");
 if(!rows.length&&!Array.isArray(x))requireOk(!x.hasNext&&!x.cursor,"DEMO_"+name+"_INCOMPLETE");
 return rows;
}
async function orderSnapshot(api){
 const positions=demoList(await api("/api/v3/position/current-position",{category}),"positions");
 requireOk(positions.every(p=>numeric(p.total)&&D(p.total).gte(0)),"DEMO_POSITION_INVALID");
 const orders=demoList(await api("/api/v3/trade/unfilled-orders",{category}),"orders");
 const strategies=demoList(await api("/api/v3/trade/unfilled-strategy-orders",{category}),"strategies");
 return {positions:positions.filter(p=>D(p.total).gt(0)),orders,strategies};
}
async function snapshot(api){
 // Authenticate before issuing other requests.
 const settings=await api("/api/v3/account/settings");
 requireOk(typeof settings?.uid==="string"&&settings.uid.length>0&&Array.isArray(settings.symbolConfigList),"DEMO_ACCOUNT_INVALID");
 const assets=await api("/api/v3/account/assets");
 const lists=await orderSnapshot(api);
 requireOk(typeof settings?.uid==="string"&&settings.uid.length>0&&Array.isArray(settings.symbolConfigList)&&Array.isArray(assets?.assets)&&numeric(assets.usdtEquity),"DEMO_ACCOUNT_INVALID");
 requireOk(settings.holdMode==="one_way_mode","DEMO_REQUIRE_ONE_WAY_ISOLATED_1X");
 const asset=assets.assets.find(x=>x.coin==="USDT");
 requireOk(numeric(asset?.available)&&numeric(asset?.debt)&&D(asset.debt).eq(0),"DEMO_USDT_BALANCE_OR_DEBT_INVALID");
 return {uid:settings.uid,configs:settings.symbolConfigList,equity:D(assets.usdtEquity),available:D(asset.available),...lists};
}
// Signed read-only check of venue margin and position-tier limits for the exact intended order.
export async function entryFeasible(api,plan,budget,available){
 const q=await api(maxOpenPath,{}, {category,symbol:plan.symbol||symbol,orderType:"limit",side:plan.side,price:plan.price,size:plan.qty,marginMode:"isolated"});
 const fields=[q?.available,plan.side==="buy"?q?.maxBuyOpen:q?.maxSellOpen,plan.side==="buy"?q?.buyOpenCost:q?.sellOpenCost];
 requireOk(fields.every(x=>typeof x==="string"&&/^\d+(?:\.\d+)?$/.test(x)),"DEMO_PREFLIGHT_INVALID");
 const [free,max,cost]=fields.map(D);
 requireOk(cost.gt(0)||max.eq(0),"DEMO_PREFLIGHT_INVALID");
 return cost.gt(0)&&D(plan.qty).lte(max)&&cost.lte(Decimal.min(free,D(available),D(budget)));
}
function stepRound(value,step,up=false){const n=D(value).div(step);return (up?n.ceil():n.floor()).times(step);}
export function demoPlan(ticker,instrument,bars,budget,available,now){
 const wait=reason=>({reason});
 const t=ticker,i=instrument;
 if(t?.category!==category||t.symbol!==symbol||i?.category!==category||i.symbol!==symbol||i.status!=="online"||i.type!=="perpetual"||i.quoteCoin!=="USDT"||i.instrumentType!=="crypto")return wait("Instrument not eligible");
 const bid=Number(t.bid1Price),ask=Number(t.ask1Price),ts=Number(t.ts);
 if(![bid,ask].every(positive)||ask<bid||!Number.isSafeInteger(ts)||ts>now||now-ts>15000||(ask-bid)/bid>.0025)return wait("No fresh narrow-spread demo quote");
 if(![i.minOrderQty,i.minOrderAmount,i.quantityMultiplier,i.priceMultiplier,i.maxOrderQty,i.maxMarketOrderQty,t.bid1Size,t.ask1Size].every(positive)||!numeric(i.takerFeeRate)||Number(i.takerFeeRate)<0||Number(i.takerFeeRate)>.01)return wait("Unknown instrument limits or fee");
 const cap=Decimal.min(D(budget),D(available));
 const fee=Decimal.max(D(i.takerFeeRate),D(".001"));
 const entryMax=D(ask).times("1.001"),step=D(i.quantityMultiplier),pxStep=D(i.priceMultiplier);
 const maxQty=stepRound(cap.div(entryMax.times(D(1).plus(fee.times(2)).plus(".01"))),step);
 if(maxQty.lt(i.minOrderQty)||maxQty.times(bid).lt(i.minOrderAmount))return wait("Budget below exchange minimum order after fee reserve");
 if(!isEntryWindow(now,120))return wait("Outside entry window 10:00–02:00 Dhaka");
 if(bars.length<330||bars.some((b,j)=>!Number.isSafeInteger(b.ts)||b.ts%60000!==0||b.ts+60000>now||(j&&b.ts-bars[j-1].ts!==60000)||![b.open,b.high,b.low,b.close].every(positive)||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)||!numeric(b.volume)||b.volume<0)||now-bars.at(-1).ts-60000>120000)return wait("Insufficient fresh contiguous closed candles");
 const closes=bars.map(b=>b.close),f=ema(closes,9),s=ema(closes,21),l=ema(closes,50),strength=rsi(closes);
 const five=aggregateClosed(bars,5).map(b=>b.close),fifteen=aggregateClosed(bars,15).map(b=>b.close);
 const long=f>s&&s>l&&strength>=52&&strength<=70&&ema(five,9)>ema(five,21)&&ema(fifteen,9)>ema(fifteen,21);
 const short=f<s&&s<l&&strength>=30&&strength<=48&&ema(five,9)<ema(five,21)&&ema(fifteen,9)<ema(fifteen,21);
 if(!long&&!short)return wait("No qualifying long or short trend");
 const price=stepRound(long?ask:bid,pxStep,long),distance=Decimal.max(D(atr(bars)).times(2),price.times(".003"));
 const stop=stepRound(long?price.minus(distance):price.plus(distance),pxStep,!long),target=stepRound(long?price.plus(distance.times(3)):price.minus(distance.times(3)),pxStep,long);
 if(!stop.gt(0)||!target.gt(0)||(long?stop.gte(bid)||target.lte(ask):stop.lte(ask)||target.gte(bid)))return wait("Invalid protective prices");
 const cost=price.times(fee.times(2).plus(".002")),loss=price.minus(stop).abs().plus(cost),reward=price.minus(target).abs().minus(cost);
 if(reward.lt(loss.times(2)))return wait("Insufficient modeled reward after costs");
 const qty=stepRound(Decimal.min(maxQty,D(i.maxOrderQty),D(i.maxMarketOrderQty),Decimal.min(D(t.bid1Size),D(t.ask1Size)).div(2),cap.times(".01").div(loss)),step);
 if(qty.lt(i.minOrderQty)||qty.times(Decimal.min(price,stop)).lt(i.minOrderAmount))return wait("Risk-sized quantity below exchange minimum");
 return {side:long?"buy":"sell",qty:qty.toFixed(),price:price.toFixed(),stopLoss:stop.toFixed(),takeProfit:target.toFixed(),reason:long?"LONG demo setup":"SHORT demo setup"};
}
// Execution smoke test, never a strategy signal. Use the smallest affordable legal size.
export function demoTestPlan(t,i,budget,available,now){
 const wait=reason=>({reason});
 if(t?.category!==category||t.symbol!==symbol||i?.category!==category||i.symbol!==symbol||i.status!=="online"||i.type!=="perpetual"||i.quoteCoin!=="USDT"||i.instrumentType!=="crypto")return wait("Instrument not eligible");
 const bid=Number(t.bid1Price),ask=Number(t.ask1Price),ts=Number(t.ts);
 if(![bid,ask].every(positive)||ask<bid||!Number.isSafeInteger(ts)||ts>now||now-ts>15000||(ask-bid)/bid>.0025)return wait("No fresh narrow-spread demo quote");
 if(![i.minOrderQty,i.minOrderAmount,i.quantityMultiplier,i.priceMultiplier,i.maxOrderQty,i.maxMarketOrderQty,t.bid1Size,t.ask1Size].every(positive)||!numeric(i.takerFeeRate)||Number(i.takerFeeRate)<0||Number(i.takerFeeRate)>.01)return wait("Unknown instrument limits or fee");
 const cap=Decimal.min(D(budget),D(available)),fee=Decimal.max(D(i.takerFeeRate),D(".001")),step=D(i.quantityMultiplier),px=D(i.priceMultiplier);
 const price=stepRound(D(ask).times("1.001"),px,true),stop=stepRound(D(bid).times(".99"),px),target=stepRound(price.times("1.02"),px,true);
 const qty=stepRound(Decimal.max(D(i.minOrderQty),D(i.minOrderAmount).times("1.01").div(stop)),step,true);
 if(!stop.gt(0)||!qty.gt(0)||qty.gt(i.maxOrderQty)||qty.gt(i.maxMarketOrderQty)||qty.times(2).gt(Decimal.min(D(t.bid1Size),D(t.ask1Size)))||qty.times(price).times(D(1).plus(fee.times(2)).plus(".02")).gt(cap))return wait("Test budget below minimum size and fee reserve");
 return {side:"buy",qty:qty.toFixed(),price:price.toFixed(),stopLoss:stop.toFixed(),takeProfit:target.toFixed(),reason:"Demo execution test only"};
}
export function demoCloseOrder(position,qty,id){
 return {category,symbol:position.symbol||symbol,orderType:"market",marginMode:"isolated",reduceOnly:"yes",side:position.side==="buy"?"sell":"buy",qty:D(qty).toFixed(),clientOid:id};
}
const newId=()=>"d"+crypto.randomUUID().replaceAll("-","").slice(0,30);
const appendTest=(s,event)=>[...(s.testEvents||[]),event].slice(-20);
const appendEvent=(s,event)=>[...(s.events||[]),{...event,mode:s.mode||"STRATEGY"}].slice(-100);
export function demoOrder(plan,id){
 return {category,symbol:plan.symbol||symbol,orderType:"limit",timeInForce:"fok",marginMode:"isolated",reduceOnly:"no",side:plan.side,qty:plan.qty,price:plan.price,stopLoss:plan.stopLoss,takeProfit:plan.takeProfit,slTriggerBy:"mark",tpTriggerBy:"mark",slOrderType:"market",tpOrderType:"market",clientOid:id};
}
export async function demoStatus(env,storage){
 const s=await read(storage);
 // Neither account UID nor key fingerprint is exposed to browser.
 const {uid,identity,profitIds,paper,...publicState}=s;
 const settings={marketType:"FUTURES",...(s.settings||{coinMode:"AUTO",fixedSymbol:null,budget:s.budget||"1"})};
 if(paperModes.includes(s.runMarket)||(!s.enabled&&!s.pending&&!s.position&&paperModes.includes(settings.marketType))){const p=paper||{};return {admission,performance:performance(p.trades,p.summary,p.settings?.budget),reserved:p.position?.margin??"0",settings,marketType:settings.marketType,execution:"PAPER",demoConfigured:configured(env),enabled:!!p.enabled,position:p.position||null,pending:null,status:p.status||"OFF",reason:p.reason||"Paper simulation ready",updatedAt:p.updatedAt||0,budget:p.settings?.budget||settings.budget,configured:true,aiConfigured:!!env.AI&&!!env.DB,aiModel:aiModel(env),ml:settings.marketType==="SPOT"&&settings.technicalTest===true?{state:"RULE_TEST"}:paperModels(settings.marketType),mlReview:p.mlReview,lastAI:p.lastAI,economics:p.economics,selectedStyle:p.selectedStyle,selectedMarket:p.position?.market||p.selectedMarket,symbol:p.position?.symbol||p.selectedSymbol||settings.fixedSymbol,equity:p.equity??null,available:p.cash??null,markAt:p.markAt??null,unrealized:p.unrealized??null,profitSummary:p.summary,sessionStats:sessionStats(p.summary,p.settings?.budget),profitTrades:p.trades||[],dailyProfit:p.daily,dailyRisk:p.daily,scan:p.scan};}
 return {...publicState,admission,performance:performance(s.profitTrades,s.profitSummary,s.budget),reserved:s.position?D(s.position.entryPrice).times(s.position.qty).toFixed():s.pending?null:"0",settings,marketType:"FUTURES",execution:"EXCHANGE_DEMO",configured:configured(env),symbol:s.position?.symbol||s.pending?.symbol||s.selectedSymbol||(s.mode!=="EXECUTION_TEST"?s.runCoin?.fixedSymbol:null)||null,category,aiConfigured:!!env.AI&&!!env.DB,aiModel:aiModel(env),ml:settings.strategy===INTRADAY?{state:"RULE_TEST"}:ensembleStatus(),sessionStats:sessionStats(s.profitSummary,s.budget)};
}
export async function demoConnectionTest(env,api=(...args)=>demoRequest(env,...args)){
 const checks=[];
 if(!configured(env))return {checkedAt:Date.now(),checks:[{name:"Demo credentials",ok:false,detail:"DEMO_KEYS_NOT_CONFIGURED"}]};
 checks.push({name:"Demo credentials",ok:true,detail:"Configured; values hidden"});
 try{
  const settings=await api("/api/v3/account/settings");
  requireOk(typeof settings?.uid==="string"&&Array.isArray(settings.symbolConfigList),"DEMO_ACCOUNT_INVALID");
  checks.push({name:"Signed demo account settings",ok:true,detail:"Authenticated account response received"});
  const ready=settings.holdMode==="one_way_mode"&&settings.symbolConfigList.some(c=>validFuture(c.symbol)&&safeConfig(settings.symbolConfigList,c.symbol));
  checks.push({name:"Futures configuration",ok:ready,detail:ready?"One-way; at least one isolated 1x symbol":"Set at least one USDT futures symbol to one-way, isolated, 1x in Bitget Demo"});
 }catch(e){checks.push({name:"Signed demo account settings",ok:false,detail:safe(e)});return {checkedAt:Date.now(),checks};}
 try{
  const assets=await api("/api/v3/account/assets");
  requireOk(Array.isArray(assets?.assets)&&numeric(assets.usdtEquity),"DEMO_ASSETS_INVALID");
  checks.push({name:"Signed demo account assets",ok:true,detail:"Account assets response received"});
 }catch(e){checks.push({name:"Signed demo account assets",ok:false,detail:safe(e)});return {checkedAt:Date.now(),checks};}
 for(const [name,path,kind] of [["Open positions","/api/v3/position/current-position","positions"],["Pending orders","/api/v3/trade/unfilled-orders","orders"],["Pending strategy orders","/api/v3/trade/unfilled-strategy-orders","strategies"]]){
  try{
   const rows=demoList(await api(path,{category}),kind);
   if(kind==="positions")requireOk(rows.every(p=>numeric(p.total)&&D(p.total).gte(0)),"DEMO_POSITION_INVALID");
   const count=kind==="positions"?rows.filter(p=>D(p.total).gt(0)).length:rows.length;
   checks.push({name,ok:count===0,detail:count===0?"No active records":String(count)+" active records; clear before starting a new test"});
  }catch(e){checks.push({name,ok:false,detail:safe(e)});}
 }
 return {checkedAt:Date.now(),checks};
}
// Worker ingress and scheduled ticks use these guards. Keep the underlying
// exchange state machine independently replayable with mocked transports.
export async function guardedControl(env,storage,b){
 if(!admission.entries&&["start","start-test"].includes(b?.action))
  return {error:admission.reason,statusCode:409};
 return demoControl(env,storage,b);
}
export async function guardedTick(env,storage,api,clock=Date.now){
 if(!admission.entries){
  const s=await read(storage);
  if(s.enabled||s.paper?.enabled){
   const paper=s.paper?.enabled?{...paperStop(s.paper,clock()),reason:admission.reason}:s.paper;
   await save(storage,s,{enabled:false,autoContinue:false,...(paper?{paper}:{}),
    status:s.pending||s.position?"MONITOR_ONLY":"STOPPED",reason:admission.reason});
  }
  if(!s.pending&&!s.position&&!s.paper?.position)return;
 }
 return demoTick(env,storage,api,clock);
}
export async function demoControl(env,storage,b,api=(...args)=>demoRequest(env,...args)){
 const s=await read(storage);
 if(b?.action==="stop"&&paperActive(s.paper)){await save(storage,s,{paper:paperStop(s.paper,Date.now())});return demoStatus(env,storage);}
 if(b?.action==="stop"){await save(storage,s,{enabled:false,status:s.pending||s.position?"MONITOR_ONLY":"OFF",reason:"New entries disabled; existing exchange TP/SL remains active"});return demoStatus(env,storage);}
 if(!["start","start-test","save-settings"].includes(b?.action)||b.confirm!=="DEMO_ONLY"||!capitalAmount(b.budget))return {error:"Invalid demo settings",statusCode:400};
 if(s.enabled||s.pending||s.position||s.profitUnresolved||paperActive(s.paper))return {error:"Stop or reconcile existing demo run first",statusCode:409};
 const hasCoin=Object.hasOwn(b,"coinMode")||Object.hasOwn(b,"fixedSymbol");
 const selection=hasCoin?coinSettings(b.coinMode,b.fixedSymbol):coinSettings(s.settings?.coinMode||"AUTO",s.settings?.fixedSymbol??null);
 if(!selection)return {error:"Invalid coin selection",statusCode:400};
 const marketType=b.marketType??s.settings?.marketType??"FUTURES";
 if(!["SPOT","FUTURES","AUTO"].includes(marketType))return {error:"Invalid market type",statusCode:400};
 if(b.technicalTest!==undefined&&(typeof b.technicalTest!=="boolean"||b.technicalTest&&marketType!=="SPOT"))return {error:"Technical test is Spot paper only",statusCode:400};
 const intraday=b.strategy===INTRADAY;
 if(b.strategy!==undefined&&(!intraday||marketType!=="FUTURES"||b.action==="start-test"||b.technicalTest))return {error:"Intraday requires explicit Futures demo mode",statusCode:400};
 if(b.dailyLimit!==undefined&&(!intraday||![1,2,3].includes(b.dailyLimit)))return {error:"Invalid intraday entry limit",statusCode:400};
 const settings={...selection,...(intraday?{strategy:INTRADAY,dailyLimit:b.dailyLimit??3}:{}),budget:capitalAmount(b.budget),...(marketType==="SPOT"&&b.technicalTest===true?{technicalTest:true}:{}),...(marketType==="FUTURES"&&!Object.hasOwn(b,"marketType")&&!s.settings?.marketType?{}:{marketType})};
 if(b.action==="save-settings"){await save(storage,s,{settings,runMarket:marketType});return demoStatus(env,storage);}
 if(paperModes.includes(marketType)){if(b.action!=="start")return {error:"Exchange execution test requires Futures mode",statusCode:400};try{await save(storage,s,{settings,runMarket:marketType,paper:paperStart(s.paper,settings,Date.now())});return demoStatus(env,storage);}catch(e){return {error:safe(e),statusCode:409};}}
 if(b.action==="start-test"&&selection.coinMode==="FIXED")return {error:"BTCUSDT execution test requires Auto coin mode",statusCode:400};
 try{
  requireOk(configured(env),"DEMO_KEYS_NOT_CONFIGURED");
  const snap=await snapshot(api);
  requireOk(!snap.positions.length&&!snap.orders.length&&!snap.strategies.length,"DEMO_ACCOUNT_MUST_BE_FLAT");
  requireOk(snap.available.gte(b.budget)&&snap.equity.gte(b.budget),"DEMO_INSUFFICIENT_BALANCE");
  const testing=b.action==="start-test";
  if(s.uid&&s.uid!==snap.uid)requireOk(!(s.profitTrades||[]).length,"DEMO_PROFIT_ACCOUNT_CHANGED");
  requireOk(testing?safeConfig(snap.configs,symbol):selection.coinMode==="FIXED"?safeConfig(snap.configs,selection.fixedSymbol):snap.configs.some(c=>validFuture(c.symbol)&&safeConfig(snap.configs,c.symbol)),"DEMO_REQUIRE_ONE_WAY_ISOLATED_1X");
  if(!testing){
   requireOk(!portfolioBlock(s.profitTrades,null,b.budget,Date.now()),"DEMO_WEEKLY_RISK_LOCK");
   const today=dailyProfit(s.dailyProfit,Date.now());
   const risk=dailyRisk(s.dailyRisk,Date.now(),snap.equity,b.budget);
   if(profitLocked(today,risk.budget)||riskBlocked(risk,snap.equity)){await save(storage,s,{dailyRisk:{...risk,locked:true}});throw Error("DEMO_DAILY_RISK_LOCKED");}
   if(intraday&&risk.attempts>=settings.dailyLimit)throw Error("DEMO_DAILY_ENTRY_LIMIT");
   await save(storage,s,{dailyRisk:risk,dailyProfit:today});
  }
  await save(storage,s,{settings,runMarket:"FUTURES",runCoin:selection,singlePhase:!testing,enabled:true,mode:testing?"EXECUTION_TEST":intraday?INTRADAY:"STRATEGY",nextScanAt:null,autoContinue:!testing,multi:!testing,selectedSymbol:null,selectedStyle:null,mlReview:null,economics:null,profitSummary:null,ensembleRequired:!testing&&!intraday,scan:null,scanSeen:{},protectionSeen:false,regime:null,lastAI:null,aiHistory:[],testCycles:0,testEvents:[],testStartedAt:testing?Date.now():null,testCloseConfirmed:false,budget:capitalAmount(b.budget),status:"ARMED",reason:testing?"Demo execution test armed; two round trips, five-minute hold after fill":intraday?"Intraday demo armed. Waiting for a completed hourly signal":"Demo account verified; waiting for next scan",flatObservedAt:null,unrealized:null,rounds:0,baseline:snap.equity.toFixed(),equity:snap.equity.toFixed(),available:snap.available.toFixed(),identity:await fingerprint(env),uid:snap.uid});
  return demoStatus(env,storage);
 }catch(e){await save(storage,s,{enabled:false,status:"BLOCKED",reason:safe(e)});return {error:safe(e),statusCode:409};}
}
export async function demoTick(env,storage,api=(...args)=>demoRequest(env,...args),clock=Date.now){
 const s=await read(storage);
 if(paperActive(s.paper)){if(s.enabled||s.pending||s.position){await save(storage,s,{paper:paperStop(s.paper,clock())});}else{await paperTick(env,s.paper,p=>save(storage,s,{paper:p}),clock);return;}}
 if(!s.enabled&&!s.pending&&!s.position)return;
 try{
  requireOk(configured(env)&&s.identity===await fingerprint(env),"DEMO_KEY_CHANGED_OR_MISSING");
  const intraday=s.mode===INTRADAY;
  if(intraday&&!s.position&&!s.pending){
   requireOk(s.settings?.strategy===INTRADAY&&s.settings.marketType==="FUTURES"&&[1,2,3].includes(s.settings.dailyLimit)&&s.multi===true&&!s.profitUnresolved,"DEMO_INVALID_INTRADAY_STATE");
   const now=clock(),hour=hourStart(now),today=new Date(now).toISOString().slice(0,10);
   const capped=s.dailyRisk?.day===today&&s.dailyRisk.attempts>=s.settings.dailyLimit;
   if(capped||now-hour>=WINDOW||s.lastIntradayHour>=hour||s.cooldownUntil>now){
    const nextScanAt=capped?Date.parse(today+"T00:00:00Z")+24*HOUR:hour+HOUR;
    if(s.nextScanAt!==nextScanAt||s.status!=="WAIT")await save(storage,s,{status:"WAIT",nextScanAt,reason:capped?"Daily entry limit reached. Resuming next UTC day":"Waiting for the next hourly scan"});
    return;
   }
  }
  const snap=await snapshot(api);
  requireOk(snap.uid===s.uid,"DEMO_ACCOUNT_CHANGED");
  const balance={equity:snap.equity.toFixed(),available:snap.available.toFixed()},testing=s.mode==="EXECUTION_TEST";
  if(s.pending){
   const order=await api("/api/v3/trade/order-info",{clientOid:s.pending.clientOid});
   requireOk(order?.reduceOnly==null||String(order.reduceOnly).toLowerCase()===s.pending.reduceOnly,"DEMO_ORDER_INTENT_MISMATCH");
   requireOk(order?.clientOid===s.pending.clientOid&&order.symbol===(s.pending.symbol||symbol)&&order.category===category&&order.side===s.pending.side&&numeric(order.cumExecQty),"DEMO_ORDER_RECONCILIATION_REQUIRED");
   if(!["filled","cancelled"].includes(order.orderStatus)){await save(storage,s,{...balance,status:"RECONCILING",reason:"Awaiting final order state; no duplicate order"});return;}
   const filled=D(order.cumExecQty);
   requireOk(filled.gte(0)&&filled.lte(s.pending.qty)&&(order.orderStatus!=="filled"||filled.eq(s.pending.qty)),"DEMO_FILL_INVALID");
   const lastOrder={symbol:s.pending.symbol||symbol,style:s.selectedStyle||null,clientOid:s.pending.clientOid,orderId:String(order.orderId||""),side:order.side,qty:filled.toFixed(),avgPrice:order.avgPrice,status:order.orderStatus};
   if(s.pending.reduceOnly==="yes"){
    requireOk((testing||s.multi)&&s.position&&String(order.reduceOnly).toLowerCase()==="yes","DEMO_CLOSE_RECONCILIATION_REQUIRED");
    if(filled.gt(0))requireOk(positive(order.avgPrice),"DEMO_FILL_PRICE_INVALID");
    const complete=filled.eq(s.pending.qty)&&order.orderStatus==="filled";
    await save(storage,s,{...balance,pending:null,lastOrder,events:appendEvent(s,{type:"CLOSE",...lastOrder,at:clock()}),testCloseConfirmed:complete,enabled:complete&&s.enabled,testEvents:appendTest(s,{type:"CLOSE",...lastOrder,at:clock()}),status:complete?"RECONCILING":"ATTENTION",reason:complete?"Reduce-only close filled; checking fresh flat snapshots":"Close incomplete; inspect demo position. No automatic resubmission"});return;
   }
   if(filled.gt(0)){
    requireOk(positive(order.avgPrice),"DEMO_FILL_PRICE_INVALID");
    const position={...s.pending,style:s.selectedStyle||null,qty:filled.toFixed(),entryPrice:order.avgPrice,confirmedAt:clock(),profitTrack:s.pendingProfit?.clientOid===s.pending.clientOid,submittedAt:s.pendingProfit?.clientOid===s.pending.clientOid?s.pendingProfit.at:null};
    await save(storage,s,{...balance,pending:null,position,lastOrder,protectionSeen:false,events:appendEvent(s,{type:"OPEN",...lastOrder,at:clock()}),testCloseConfirmed:false,...(testing?{testEvents:appendTest(s,{type:"OPEN",...lastOrder,at:clock()})}:{}),status:"MONITORING",reason:"Exchange fill confirmed; checking position on next fresh account snapshot"});return;
   }else{await save(storage,s,{...balance,pending:null,pendingProfit:null,lastOrder,events:appendEvent(s,{type:"ENTRY_CANCELLED",...lastOrder,at:clock()}),status:s.enabled?"WAIT":"OFF",reason:"FOK order cancelled without fill"});return;}
  }
  if(s.position){
   if(!snap.positions.length){
    if(snap.orders.length||snap.strategies.length){await save(storage,s,{...balance,status:"RECONCILING",reason:"Position flat; waiting for outstanding exchange orders to clear"});return;}
    if(!s.flatObservedAt){await save(storage,s,{...balance,flatObservedAt:clock(),status:"RECONCILING",reason:"First flat account snapshot; confirming next scheduled scan"});return;}
    if(testing){
     const cycles=(s.testCycles||0)+(s.testCloseConfirmed?1:0),again=!!s.testCloseConfirmed&&s.enabled&&cycles<2&&s.rounds<4;
     await save(storage,s,{...balance,position:null,flatObservedAt:null,testCycles:cycles,testCloseConfirmed:false,enabled:again,status:again?"WAIT":s.testCloseConfirmed?"COMPLETE":"ATTENTION",reason:again?"First round trip confirmed; next entry on a subsequent scan":s.testCloseConfirmed?"Execution test finished; review confirmed demo orders":"Position closed outside timed test; verify Bitget demo fills before restarting"});return;
    }
    let again=s.autoContinue===true&&s.enabled&&(s.protectionSeen===true||s.testCloseConfirmed===true);
    let profitPatch={};
    if(s.position.profitTrack){
     if(!Number.isSafeInteger(s.position.exchangeCreatedAt)){await save(storage,s,{...balance,enabled:false,status:"ATTENTION",reason:"Flat position lacks observed exchange creation time; inspect Bitget history",profitUnresolved:true});return;}
     const history=await api("/api/v3/position/history-position",{category,symbol:s.position.symbol,startTime:s.position.exchangeCreatedAt-60000,endTime:clock(),limit:100});
     const trade=reconcileProfit(s.position,history,s.flatObservedAt,s.profitIds||[]);
     if(!trade){await save(storage,s,{...balance,status:"RECONCILING",reason:"Waiting for unique verified closed-position net profit",profitUnresolved:true});return;}
     const summary=addProfit(s.profitSummary,trade),closedDay=dailyProfit(s.dailyProfit,trade.at,trade),today=dailyProfit(closedDay,clock()),riskBudget=s.dailyRisk?.day===closedDay.day?s.dailyRisk.budget:s.budget;
     again=again&&!profitLocked(closedDay,riskBudget)&&summary.lossStreak<2&&D(summary.net).gt(D(s.budget).times("-.02"));
     profitPatch={dailyProfit:today,profitSummary:summary,profitUnresolved:false,profitIds:[...(s.profitIds||[]),trade.positionId].slice(-1000),profitTrades:[...(s.profitTrades||[]),trade].slice(-100),lastProfit:trade,cooldownUntil:clock()+(D(trade.net).lt(0)?600000:180000)};
    }
    await save(storage,s,{...balance,...profitPatch,pendingProfit:null,position:null,flatObservedAt:null,protectionSeen:false,testCloseConfirmed:false,unrealized:null,events:appendEvent(s,{type:"FLAT_VERIFIED",symbol:s.position.symbol||symbol,style:s.position.style,clientOid:s.position.clientOid,side:s.position.side,qty:s.position.qty,status:"flat confirmed",at:clock()}),enabled:again,status:again?"WAIT":"COMPLETE",reason:again?"Position flat; waiting for next qualifying setup":profitPatch.profitSummary?.lossStreak>=2?"Two consecutive net losses. New entries stopped":profitPatch.profitSummary&&D(profitPatch.profitSummary.net).lte(D(s.budget).times("-.02"))?"Session loss limit reached. New entries stopped":"Position flat; stopped. Verify exit fills in Bitget Demo."});return;
   }
   const p=snap.positions[0],expected=s.position.side==="buy"?"long":"short";
   requireOk(snap.positions.length===1&&p.symbol===(s.position.symbol||symbol)&&safeConfig(snap.configs,p.symbol)&&p.category===category&&p.posSide===expected&&D(p.total).lte(s.position.qty)&&p.marginMode==="isolated"&&Number(p.leverage)===1,"DEMO_POSITION_RECONCILIATION_REQUIRED");
   if(s.position.profitTrack&&numeric(p.createdTime)&&Number.isSafeInteger(Number(p.createdTime))&&numeric(p.avgPrice)&&D(p.avgPrice).eq(s.position.entryPrice)&&D(p.total).eq(s.position.qty)&&Number(p.createdTime)>=s.position.submittedAt-5000&&Number(p.createdTime)<=s.position.confirmedAt+5000){
    requireOk(!s.position.exchangeCreatedAt||s.position.exchangeCreatedAt===Number(p.createdTime),"DEMO_POSITION_IDENTITY_CHANGED");
    await save(storage,s,{position:{...s.position,exchangeCreatedAt:Number(p.createdTime)}});
   }
   const protectedOrder=snap.strategies.some(x=>x.symbol===(s.position.symbol||symbol)&&x.category===category&&x.posSide===expected&&positive(x.stopLoss)&&positive(x.takeProfit)&&D(x.stopLoss).eq(s.position.stopLoss)&&D(x.takeProfit).eq(s.position.takeProfit)&&x.status==="pending");
   if(testing||(s.multi&&s.position.style)){
    if(s.testCloseConfirmed){await save(storage,s,{...balance,enabled:false,status:"ATTENTION",reason:"Close fill confirmed but position remains; inspect Bitget Demo"});return;}
    if(s.lastOrder?.clientOid&&s.lastOrder.clientOid!==s.position.clientOid){await save(storage,s,{...balance,enabled:false,status:"ATTENTION",reason:"Prior close incomplete; inspect Bitget Demo"});return;}
    const due=testing?Number(s.position.confirmedAt)+300000:closeDeadline(s.position.style,Number(s.position.confirmedAt));
    requireOk(Number.isSafeInteger(due),"DEMO_TEST_FILL_TIME_INVALID");
    if(clock()>=due||!protectedOrder){
     requireOk(p.holdMode==="one_way_mode"&&D(p.total).eq(s.position.qty)&&numeric(p.available)&&D(p.available).gte(p.total)&&!snap.orders.length,"DEMO_TEST_CLOSE_POSITION_UNVERIFIED");
     const body=demoCloseOrder(s.position,p.total,newId());
     await save(storage,s,{...balance,pending:body,enabled:protectedOrder&&s.enabled,status:"SUBMITTING",reason:protectedOrder?"Holding deadline reached; submitting reduce-only demo close":"Protection unconfirmed; closing demo position early and stopping"});
     await api("/api/v3/trade/place-order",{},body);
     await save(storage,s,{status:"RECONCILING",reason:"Reduce-only demo close submitted; awaiting fill confirmation"});return;
    }
    await save(storage,s,{...balance,flatObservedAt:null,protectionSeen:protectedOrder,status:"MONITORING",reason:"Protected demo position; monitoring until exit deadline",closeDueAt:due,markAt:clock(),unrealized:numeric(p.unrealisedPnl)?String(p.unrealisedPnl):null});return;
   }
   await save(storage,s,{...balance,flatObservedAt:null,protectionSeen:protectedOrder,enabled:protectedOrder&&s.enabled,status:protectedOrder?"MONITORING":"ATTENTION",reason:protectedOrder?"Exchange-side TP/SL verified":"TP/SL not confirmed — inspect and close in Bitget Demo if necessary",markAt:clock(),unrealized:numeric(p.unrealisedPnl)?String(p.unrealisedPnl):null});return;
  }
  if(!s.enabled)return;
  if(!testing){
   const block=portfolioBlock(s.profitTrades,s.profitSummary,s.budget,clock());
   if(block){await save(storage,s,{...balance,enabled:false,status:"STOPPED",reason:block});return;}
  }
  if(!testing&&s.cooldownUntil>clock()){await save(storage,s,{...balance,status:"WAIT",reason:"Post-trade cooldown; avoiding repeated trading costs"});return;}
  requireOk(!snap.positions.length&&!snap.orders.length&&!snap.strategies.length,"DEMO_UNEXPECTED_POSITION_OR_ORDER");
  if(!testing){
   const risk=dailyRisk(s.dailyRisk,clock(),snap.equity,s.budget),today=dailyProfit(s.dailyProfit,clock());
   if(profitLocked(today,risk.budget)||riskBlocked(risk,snap.equity)){await save(storage,s,{...balance,dailyRisk:{...risk,locked:true},enabled:false,status:"STOPPED",reason:"UTC daily strategy loss or entry-attempt limit reached"});return;}
   await save(storage,s,{dailyRisk:risk,dailyProfit:today});
  }
  if(snap.equity.lt(D(s.baseline).minus(D(s.budget).times(".02")))||(!intraday&&s.rounds>=(testing?4:3))||(testing&&clock()-s.testStartedAt>30*60000)){await save(storage,s,{...balance,enabled:false,status:"STOPPED",reason:"Demo session risk or order-attempt limit reached"});return;}
  if(intraday){
   await intradayTick(storage,s,api,clock,snap,balance);return;
  }
  if(s.multi&&!testing){
   await multiTick(env,storage,s,api,clock,snap,balance);return;
  }
  requireOk(safeConfig(snap.configs,symbol),"DEMO_REQUIRE_ONE_WAY_ISOLATED_1X");
  const params={category,symbol};
  const [instruments,tickers,raw]=await Promise.all([api("/api/v3/market/instruments",params),api("/api/v3/market/tickers",params),testing?Promise.resolve([]):api("/api/v3/market/candles",{...params,interval:"1m",limit:360,type:"MARKET"})]);
  requireOk(Array.isArray(instruments)&&Array.isArray(tickers)&&Array.isArray(raw),"DEMO_MARKET_RESPONSE_INVALID");
  const now=clock(),ticker=tickers.find(x=>x.symbol===symbol),instrument=instruments.find(x=>x.symbol===symbol),bars=testing?[]:closedCandles(raw,now);
  let planAt=Number(ticker?.ts),plan=testing?demoTestPlan(ticker,instrument,s.budget,snap.available,now):demoPlan(ticker,instrument,bars,s.budget,snap.available,now);
  if(!testing){
   const regime=marketRegime(bars,now);
   await save(storage,s,{regime});
   if(plan.side&&regime.direction!==plan.side){await save(storage,s,{...balance,status:"WAIT",reason:"Market regime: "+regime.name+"; setup withheld"});return;}
  }
  if(!plan.side){await save(storage,s,{...balance,status:"WAIT",reason:plan.reason});return;}
  if(!testing){
   // Reserve the cooldown durably before inference. No cached approval may authorize an order.
   if(s.lastAIAttemptAt&&now-s.lastAIAttemptAt<300000){await save(storage,s,{...balance,status:"WAIT",reason:"AI review cooldown; waiting for a new qualifying scan"});return;}
   await save(storage,s,{lastAIAttemptAt:now,status:"AI_REVIEW",reason:"Qualifying demo setup submitted for AI review"});
   const features={...reviewFeatures(ticker,bars,plan),regime:s.regime},review=await reviewDemoSetup(env,features,now);
   await save(storage,s,{lastAI:{...review,side:plan.side},aiHistory:[...(s.aiHistory||[]),{...review,features}].slice(-20)});
   if(review.decision!=="APPROVE"){await save(storage,s,{...balance,status:"WAIT",reason:"AI review: "+review.decision+"; no entry"});return;}
   // Inference takes time. Re-read account and quote, and re-run all deterministic entry checks.
   const verified=await snapshot(api);
   requireOk(verified.uid===s.uid&&!verified.positions.length&&!verified.orders.length&&!verified.strategies.length&&safeConfig(verified.configs,symbol),"DEMO_POST_AI_ACCOUNT_CHANGED");
   const [updated,updatedRules]=await Promise.all([api("/api/v3/market/tickers",params),api("/api/v3/market/instruments",params)]),checked=clock();
   requireOk(Array.isArray(updated)&&Array.isArray(updatedRules),"DEMO_MARKET_RESPONSE_INVALID");
   const fresh=updated.find(x=>x.symbol===symbol),next=demoPlan(fresh,updatedRules.find(x=>x.symbol===symbol),bars,s.budget,verified.available,checked);
   if(checked-now>60000||verified.equity.lt(D(s.baseline).minus(D(s.budget).times(".02")))||next.side!==plan.side||!positive(next.price)||Math.abs(Number(next.price)/Number(plan.price)-1)>.001||D(next.qty).gt(plan.qty)){
    await save(storage,s,{equity:verified.equity.toFixed(),available:verified.available.toFixed(),status:"WAIT",reason:"Market or account changed after AI review; no entry"});return;
   }
   const risk=dailyRisk(s.dailyRisk,checked,verified.equity,s.budget);
   if(riskBlocked(risk,verified.equity)){await save(storage,s,{dailyRisk:{...risk,locked:true},enabled:false,status:"STOPPED",reason:"UTC daily strategy risk limit reached after AI review"});return;}
   s.dailyRisk=risk;plan=next;planAt=Number(fresh.ts);balance.equity=verified.equity.toFixed();balance.available=verified.available.toFixed();
  }
  if(!await entryFeasible(api,plan,s.budget,balance.available)||clock()-planAt>15000){await save(storage,s,{...balance,status:"WAIT",reason:"Exchange opening capacity or quote freshness insufficient"});return;}
  const body=demoOrder(plan,newId());
  // Persist intent before sending. Never resend even after an ambiguous response or Worker restart.
  await save(storage,s,{...balance,pending:body,rounds:s.rounds+1,...(!testing?{dailyRisk:{...s.dailyRisk,attempts:s.dailyRisk.attempts+1}}:{}),status:"SUBMITTING",reason:"Demo order intent persisted"});
  await api("/api/v3/trade/place-order",{},body);
  await save(storage,s,{status:"RECONCILING",reason:"Demo order submitted; awaiting exchange fill confirmation"});
 }catch(e){await save(storage,s,{enabled:false,status:s.pending||s.position?"RECONCILING":"BLOCKED",reason:safe(e)});}
}

async function multiTick(env,storage,s,api,clock,snap,balance){
 const fixed=s.runCoin?.coinMode==="FIXED"?s.runCoin.fixedSymbol:null;
 requireOk(fixed===null||validFuture(fixed),"DEMO_INVALID_FIXED_SYMBOL");
 const nowBefore=clock(),styles=styleChoices(s.budget,s.singlePhase===true);
 const coverage=scanCoverage(s.budget,undefined,nowBefore),allowed=new Set(Object.keys(coverage).filter(k=>(!fixed||k===fixed)&&coverage[k].some(x=>styles.includes(x))));
 if(!allowed.size){await save(storage,s,{...balance,scan:null,selectedSymbol:null,selectedStyle:null,economics:null,mlReview:null,status:"WAIT",reason:"No validated current-revision model for selected Futures scope"});return;}
 if(!isEntryWindow(nowBefore,120)){await save(storage,s,{...balance,status:"WAIT",reason:"Outside entry window"});return;}
 if(s.lastAIAttemptAt&&nowBefore-s.lastAIAttemptAt<300000){await save(storage,s,{...balance,status:"WAIT",reason:"AI review cooldown"});return;}
 const scope=fixed?{category,symbol:fixed}:{category};
 const instruments=await api("/api/v3/market/instruments",scope),tickers=await api("/api/v3/market/tickers",scope);
 requireOk(Array.isArray(instruments)&&Array.isArray(tickers),"DEMO_MARKET_RESPONSE_INVALID");
 const pool=scanPool(instruments.filter(x=>allowed.has(x.symbol)),tickers.filter(x=>allowed.has(x.symbol)),snap.configs,s.budget,snap.available,clock(),fixed),batch=scanBatch(pool.ready,s.scanSeen),seen={...s.scanSeen},candidates=[];
 await save(storage,s,{scan:{market:pool.market,affordable:pool.affordable,ready:pool.ready.length,needsConfig:pool.needsConfig,scanned:batch.map(x=>x.symbol)},selectedSymbol:null,selectedStyle:null,economics:null,mlReview:null});
 if(!batch.length){await save(storage,s,{...balance,status:"WAIT",reason:fixed?(pool.affordable?"Fixed coin requires isolated 1x demo configuration":"Fixed coin "+fixed+" does not meet market, liquidity or budget requirements"):pool.affordable?"Affordable symbols require isolated 1x demo configuration":"No liquid symbol meets budget and exchange minimum"});return;}
 if(!isEntryWindow(clock(),120)){await save(storage,s,{...balance,status:"WAIT",reason:"Outside entry window"});return;}
 for(const m of batch){
  seen[m.symbol]=clock();
  for(const style of styles.filter(k=>coverage[m.symbol].includes(k))){
   const interval=style==="DAY"?"5m":"1m",raw=await api("/api/v3/market/candles",{category,symbol:m.symbol,interval,limit:360,type:"MARKET"});
   requireOk(Array.isArray(raw),"DEMO_MARKET_RESPONSE_INVALID");
   const quotes=await api("/api/v3/market/tickers",{category,symbol:m.symbol});
   requireOk(Array.isArray(quotes),"DEMO_MARKET_RESPONSE_INVALID");
   const now=clock(),bars=closedCandles(raw,now,style==="DAY"?300000:60000);
   const plan=stylePlan(quotes.find(t=>t.symbol===m.symbol),m.instrument,bars,s.budget,snap.available,now,style);
   if(plan.side)candidates.push({plan,bars,instrument:m.instrument});
  }
 }
 await save(storage,s,{scanSeen:Object.fromEntries(Object.entries(seen).filter(([k])=>pool.ready.some(m=>m.symbol===k)))});
 // New single-phase runs evaluate both styles; older runs retain their prior policy.
 // Prefer lower friction and stronger stressed net reward/risk.
 candidates.sort(costRank);
 if(!candidates.length){await save(storage,s,{...balance,status:"WAIT",reason:"No qualifying risk-sized setup in this scan"});return;}
 const now=clock();
 const reviewed=candidates.map(c=>({...c,ml:ensembleReview(c.plan.features,undefined,now,s.budget)}));
 const selected=reviewed.find(c=>c.ml.decision==="APPROVE");
 if(!selected){await save(storage,s,{...balance,mlReview:reviewed[0].ml,status:"WAIT",reason:"ML ensemble: "+reviewed[0].ml.reason});return;}
 const {plan,bars,ml}=selected;
 await save(storage,s,{mlReview:ml,economics:plan.economics});
 if(s.lastAIAttemptAt&&now-s.lastAIAttemptAt<300000){await save(storage,s,{...balance,status:"WAIT",reason:"AI review cooldown"});return;}
 await save(storage,s,{lastAIAttemptAt:now,selectedSymbol:plan.symbol,selectedStyle:plan.style,regime:{name:plan.side==="buy"?"BULLISH":"BEARISH"},status:"AI_REVIEW",reason:"Reviewing selected demo setup"});
 const review=await reviewDemoSetup(env,{...plan.features,economics:plan.economics,ensemble:ml.scores||null},now);
 await save(storage,s,{lastAI:{...review,side:plan.side,symbol:plan.symbol,style:plan.style},aiHistory:[...(s.aiHistory||[]),{...review,features:plan.features}].slice(-20)});
 if(review.decision!=="APPROVE"){await save(storage,s,{...balance,status:"WAIT",reason:"AI review: "+review.decision});return;}
 return verifyAndEnter(storage,s,api,clock,balance,plan,bars,now,fixed);
}
async function intradayTick(storage,s,api,clock,snap,balance){
 const now=clock(),hour=hourStart(now),fixed=s.runCoin?.coinMode==="FIXED"?s.runCoin.fixedSymbol:null;
 requireOk(coinSettings(s.runCoin?.coinMode,s.runCoin?.fixedSymbol)&&s.settings.fixedSymbol===fixed&&s.settings.coinMode===s.runCoin.coinMode,"DEMO_INVALID_FIXED_SYMBOL");
 if(now-hour>=WINDOW||s.lastIntradayHour>=hour||s.dailyRisk.attempts>=s.settings.dailyLimit)return;
 // Reserve this hour durably, including cancellations, process restarts and repeated cron delivery.
 await save(storage,s,{lastIntradayHour:hour,nextScanAt:hour+HOUR,selectedSymbol:null,selectedStyle:null,economics:null,scan:null,status:"SCANNING",reason:"Checking hourly breakouts"});
 const scope=fixed?{category,symbol:fixed}:{category};
 const instruments=await api("/api/v3/market/instruments",scope),tickers=await api("/api/v3/market/tickers",scope);
 requireOk(Array.isArray(instruments)&&Array.isArray(tickers),"DEMO_MARKET_RESPONSE_INVALID");
 const pool=scanPool(instruments,tickers,snap.configs,s.budget,snap.available,clock(),fixed);
 const batch=pool.ready.slice(0,3),candidates=[],reasons=[];
 const scan={market:pool.market,affordable:pool.affordable,ready:pool.ready.length,needsConfig:pool.needsConfig,scanned:batch.map(x=>x.symbol)};
 for(const m of batch){
  const params={category,symbol:m.symbol};
  const rows=await api("/api/v3/market/candles",{...params,interval:"1H",limit:HISTORY+2,type:"MARKET"});
  const tick=await api("/api/v3/market/tickers",params);
  requireOk(Array.isArray(rows)&&Array.isArray(tick),"DEMO_MARKET_RESPONSE_INVALID");
  const plan=intradayPlan(tick.find(t=>t.symbol===m.symbol),m.instrument,rows,s.budget,snap.available,clock());
  if(plan.side&&plan.signalAt===hour)candidates.push({plan,rows});
  else reasons.push(plan.reason||"Signal expired");
 }
 candidates.sort(costRank);
 if(!candidates.length){
  const reason=batch.length?[...new Set(reasons)].join(" · "):pool.affordable?"No eligible isolated 1x demo configuration":"No affordable liquid futures contract";
  await save(storage,s,{...balance,scan,status:"WAIT",reason});return;
 }
 const {plan,rows}=candidates[0];
 await save(storage,s,{scan,selectedSymbol:plan.symbol,selectedStyle:INTRADAY,economics:plan.economics});
 await verifyAndEnter(storage,s,api,clock,balance,plan,rows,now,fixed);
}
async function verifyAndEnter(storage,s,api,clock,balance,plan,bars,now,fixed){
 const intraday=s.mode===INTRADAY;
 const verified=await snapshot(api);
 requireOk(verified.uid===s.uid&&!verified.positions.length&&!verified.orders.length&&!verified.strategies.length&&safeConfig(verified.configs,plan.symbol),"DEMO_POST_AI_ACCOUNT_CHANGED");
 const params={category,symbol:plan.symbol},[tick,rules]=await Promise.all([api("/api/v3/market/tickers",params),api("/api/v3/market/instruments",params)]),checked=clock();
 requireOk(Array.isArray(tick)&&Array.isArray(rules),"DEMO_MARKET_RESPONSE_INVALID");
 const fresh=tick.find(t=>t.symbol===plan.symbol),instrument=rules.find(x=>x.symbol===plan.symbol);
 const next=intraday?intradayPlan(fresh,instrument,bars,s.budget,verified.available,checked):stylePlan(fresh,instrument,bars,s.budget,verified.available,checked,plan.style);
 if(checked-now>60000||verified.equity.lt(D(s.baseline).minus(D(s.budget).times(".02")))||next.side!==plan.side||(intraday?next.signalAt!==plan.signalAt:ensembleReview(next.features,undefined,checked,s.budget).decision!=="APPROVE")||D(next.price).div(plan.price).minus(1).abs().gt(".001")||D(next.qty).gt(plan.qty)){
  await save(storage,s,{equity:verified.equity.toFixed(),available:verified.available.toFixed(),status:"WAIT",reason:"Market or account changed during final checks"});return;
 }
 const risk=dailyRisk(s.dailyRisk,checked,verified.equity,s.budget);
 if(profitLocked(dailyProfit(s.dailyProfit,checked),risk.budget)||riskBlocked(risk,verified.equity)){await save(storage,s,{dailyRisk:{...risk,locked:true},enabled:false,status:"STOPPED",reason:"Daily risk limit reached"});return;}
 requireOk(fixed===null||next.symbol===fixed,"DEMO_FIXED_SYMBOL_MISMATCH");
 if(!await entryFeasible(api,next,s.budget,verified.available)||clock()-Number(fresh.ts)>15000){await save(storage,s,{...balance,status:"WAIT",reason:"Exchange opening capacity or quote freshness insufficient"});return;}
 const submitted=clock();
 if(new Date(submitted).toISOString().slice(0,10)!==risk.day||submitted<checked||submitted-now>60000||
    (intraday&&(hourStart(submitted)!==plan.signalAt||submitted-plan.signalAt>=WINDOW||risk.attempts>=s.settings.dailyLimit))){
  await save(storage,s,{status:"WAIT",reason:"Entry expired during verification"});return;
 }
 const body=demoOrder(next,newId());
 await save(storage,s,{equity:verified.equity.toFixed(),available:verified.available.toFixed(),pending:body,pendingProfit:{clientOid:body.clientOid,at:submitted},nextScanAt:null,economics:next.economics,rounds:s.rounds+1,dailyRisk:{...risk,attempts:risk.attempts+1},status:"SUBMITTING",reason:"Demo order intent persisted"});
 await api("/api/v3/trade/place-order",{},body);
 await save(storage,s,{status:"RECONCILING",reason:"Demo order submitted; awaiting exchange fill"});
}

