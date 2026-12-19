// Read-only research overlay for the existing opportunity coordinator.
import Decimal from "decimal.js";
import artifact from "./adaptive-models.mjs";
import {admission} from "./admission.mjs";
import {getMarket} from "./market.mjs";
import {validCapital} from "../../packages/strategy/src/capital.mjs";
import {H4,history,revision,closed4h,setups,evaluate} from "../../packages/strategy/src/adaptive.mjs";
const D=Decimal.clone({precision:40,rounding:Decimal.ROUND_DOWN}),DAY=86400000;
const pickCount=4,cacheLimit=8,window=90*DAY;
const prefix=market=>"adaptive:"+revision+":"+market+":";
const eventKey=(market,slot)=>prefix(market)+"event:"+String(slot).padStart(12,"0");
const scope=m=>["SPOT","FUTURES"].includes(m);
export function modelState(market,now,a=artifact){
 const data=a?.markets?.[market];
 if(a?.revision!==revision||a.status!=="RESEARCH_ONLY"||!data||!Number.isSafeInteger(data.dataEnd)||data.dataEnd>now||now-data.dataEnd>window||
    !/^[a-f0-9]{64}$/.test(a.digest??""))return {status:"MODEL_STALE_OR_MISSING",models:{},digest:null};
 return {status:"EXPLORATORY_MODEL",models:data.models??{},digest:a.digest,dataEnd:data.dataEnd};
}
function quoteFresh(q,now){return Number.isSafeInteger(q?.quoteAt)&&q.quoteAt<=now&&now-q.quoteAt<=15000;}
function placeholder(reason){return {regime:"DATA_UNAVAILABLE",reason,candidates:[],selected:null};}
async function candleHistory(market,symbol,cutoff,cache,request){
 if(cache?.cutoff===cutoff&&closed4h(cache.bars,cutoff))return cache;
 const previous=cache&&Number.isSafeInteger(cache.cutoff)&&cache.cutoff<cutoff&&closed4h(cache.bars,cache.cutoff);
 const gap=previous?(cutoff-cache.cutoff)/H4:history;
 const incremental=previous&&gap>0&&gap<history;
 const rows=await request("/api/v3/market/candles",{category:market==="SPOT"?"SPOT":"USDT-FUTURES",symbol,interval:"4H",type:"market",limit:incremental?gap+2:history+2,endTime:cutoff-1});
 // Only merge previously closed observations. Conflicts or missing history are
 // a data veto. Next scan retries from a full page instead of filling gaps.
 const bars=closed4h(incremental?[...previous,...rows]:rows,cutoff);
 if(!bars)return null;
 return {cutoff,bars};
}
export async function adaptiveScan(snapshot,previous={},request=getMarket,clock=Date.now,a=artifact){
 if(!scope(snapshot.market)||!Number.isSafeInteger(snapshot.checkedAt)||!Array.isArray(snapshot.items))throw Error("Invalid adaptive snapshot");
 const market=snapshot.market,cutoff=Math.floor(snapshot.checkedAt/H4)*H4,model=modelState(market,snapshot.checkedAt,a);
 const cache={...previous},items={},top=snapshot.items.slice(0,pickCount);
 await Promise.all(top.map(async q=>{
  if(!quoteFresh(q,snapshot.checkedAt)){items[q.symbol]=placeholder("QUOTE_STALE");return;}
  try{
   const current=await candleHistory(market,q.symbol,cutoff,cache[q.symbol],request);
   if(!current){delete cache[q.symbol];items[q.symbol]=placeholder("INCOMPLETE_CLOSED_CANDLES");return;}
   cache[q.symbol]=current;
   const setup=setups(current.bars,market,cutoff);
   if(!quoteFresh(q,clock())){items[q.symbol]={...placeholder("QUOTE_EXPIRED"),regime:setup.regime};return;}
   const candidates=setup.candidates.map(c=>{
    const r=evaluate(c,market,q,model.models[c.policy]);
    const mid=(q.bid+q.ask)/2,entry=c.side>0?q.ask*1.001:q.bid*.999;
    if(!Number.isFinite(mid)||mid<=0||Math.abs(mid/c.reference-1)>.01||c.side*(entry-c.reference*(c.side>0?1.01:.99))>0||c.side*(entry-c.stop)<=0||
       c.target!==null&&c.side*(c.target-entry)<=0)return {...r,reason:"PRICE_MOVED_FROM_SETUP",score:null};
    return r;
   });
   const ranked=candidates.filter(r=>r.score!==null).sort((x,y)=>y.score-x.score||x.policy.localeCompare(y.policy));
   const detail=ranked[0]??[...candidates].sort((x,y)=>(y.prediction?.lowerBps??-Infinity)-(x.prediction?.lowerBps??-Infinity)||x.policy.localeCompare(y.policy))[0]??null;
   items[q.symbol]={regime:setup.regime,reason:detail?.reason??(setup.regime==="DATA_UNAVAILABLE"?"DATA_UNAVAILABLE":"NO_SETUP"),candidates,selected:ranked[0]?.policy??null,detail};
  }catch{delete cache[q.symbol];items[q.symbol]=placeholder("CANDLE_FETCH_UNAVAILABLE");}
 }));
 const retained=Object.fromEntries(Object.entries(cache).sort((x,y)=>Number(y[1]?.cutoff??0)-Number(x[1]?.cutoff??0)||Number(top.some(r=>r.symbol===y[0]))-Number(top.some(r=>r.symbol===x[0]))||x[0].localeCompare(y[0])).slice(0,cacheLimit));
 while(JSON.stringify(retained).length>96000)delete retained[Object.keys(retained).at(-1)];
 return {cache:retained,result:{revision,cutoff,checkedAt:snapshot.checkedAt,modelStatus:model.status,modelDigest:model.digest,modelDataEnd:model.dataEnd??null,items}};
}
// Reference capacity only. It never becomes a recommended or executable quantity.
export function capacity(q,c,budget){
 if(!c||!validCapital(budget)||!Number.isFinite(q.depth)||q.depth<=0)return null;
 try{
  const i=q.orderRules,positive=x=>new D(x).isFinite()&&new D(x).gt(0);
  if(!i||![i.step,i.minQty,i.minAmount,i.maxQty,i.priceTick,q.ask,q.bid,c.volumeCapacity,c.reference,c.stop].every(positive))return null;
  const fee=new D(Math.max(q.market==="SPOT"?20:6,q.feeBps)).div(10000);
  const step=new D(i.step),tick=new D(i.priceTick),entry=new D(c.reference).mul(c.side>0?"1.01":".99"),cap=new D(c.reference).mul("1.01");
  const perUnit=entry.sub(c.stop).abs().add(cap.mul(c.cost.totalBps).div(10000)).add(tick.mul(2));
  const qty=D.min(new D(budget).mul(".005").div(perUnit),new D(budget).mul(".2").div(cap.mul(fee.add(1))),
   new D(q.depth).mul(".1").div(cap),c.volumeCapacity,i.maxQty).div(step).floor().mul(step);
  if(qty.lt(i.minQty)||qty.mul(D.min(q.bid,c.stop)).lt(i.minAmount))return {state:"BELOW_RISK_SIZED_MINIMUM",quantity:"0"};
  return {state:"MODELED_ONLY",quantity:qty.toFixed(),notional:qty.mul(cap).toFixed()};
 }catch{return null;}
}
export function adaptiveView(result,q,budget,now){
 if(!result||result.revision!==revision||Math.floor(now/H4)*H4!==result.cutoff)return {...placeholder("ADAPTIVE_SNAPSHOT_STALE"),decision:admission.decision};
 const r=result.items?.[q.symbol]??placeholder("AWAITING_BOUNDED_ANALYSIS");
 if(!quoteFresh(q,now))return {...r,selected:null,reason:"QUOTE_EXPIRED",decision:admission.decision,capacity:null};
 const eligible=r.candidates.filter(x=>x.reason==="RESEARCH_EDGE").map(detail=>({detail,cap:capacity(q,detail,budget)}))
  .sort((x,y)=>y.detail.score-x.detail.score||x.detail.policy.localeCompare(y.detail.policy));
 const best=eligible.find(x=>x.cap?.state==="MODELED_ONLY");
 if(best)return {...r,selected:best.detail.policy,detail:best.detail,decision:admission.decision,capacity:best.cap,reason:"RESEARCH_EDGE"};
 return {...r,selected:null,decision:admission.decision,capacity:eligible[0]?.cap??null,reason:eligible.length?"CAPACITY_VETO":r.reason};
}
// Freeze the first complete scan per market per candle. Keep a bounded 90-day
// prospective evidence window; actual outcome evaluation is separate.
export async function adaptiveWrites(storage,snapshot,result){
 const market=snapshot.market,slot=result.cutoff/H4,p=prefix(market),key=p+"state";
 const prior=await storage.get(key);
 if(!Number.isSafeInteger(slot)||slot<=0||prior&&(slot<=prior.lastSlot||prior.modelDigest!==result.modelDigest))return {};
 const start=prior?.startSlot??slot;
 if(slot>=start+window/H4)return {};
 const rows=snapshot.items.slice(0,pickCount).map(q=>({symbol:q.symbol,quoteAt:q.quoteAt,bid:q.bid,ask:q.ask,
  spreadBps:q.spreadBps,feeBps:q.feeBps,fundingRate:q.fundingRate??null,analysis:result.items[q.symbol]??placeholder("NO_ANALYSIS")}));
 const state={revision,market,modelDigest:result.modelDigest,startSlot:start,lastSlot:slot,observations:(prior?.observations??0)+1,missingSlots:(prior?.missingSlots??0)+(prior?slot-prior.lastSlot-1:0)};
 return {[key]:state,[eventKey(market,slot)]:{revision,market,slot,observedAt:snapshot.checkedAt,modelDigest:result.modelDigest,modelDataEnd:result.modelDataEnd,rows}};
}
export async function adaptivePage(storage,market,before){
 if(!scope(market))throw Error("Invalid market");
 const p=prefix(market),opts={prefix:p+"event:",reverse:true,limit:12};
 if(before!==null)opts.end=eventKey(market,before);
 return {status:"RESEARCH_ONLY",state:await storage.get(p+"state")??null,observations:[...(await storage.list(opts)).values()]};
}
