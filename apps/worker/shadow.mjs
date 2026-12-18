// Frozen public-quote study. Bump the version for any rule or universe change.
// No account, balance, order client or admission dependency.
import Decimal from "decimal.js";
import {spotInputs} from "./demo-spot.mjs";
const D=Decimal.clone({precision:40}),version="spot-depth-30m-v1",slotMs=1800000;
const key="shadow:"+version,events=key+":event:";
// Keep previously written six-digit keys sorted before seven-digit slots.
const cursor=slot=>events+(Number(slot)>=1000000?"s":"")+slot;
const initial=()=>({version,mode:"RESEARCH_ONLY",equity:"100",peak:"100",closed:0,late:0,missedSlots:0,open:null,halt:null});
export async function shadowPage(storage,before){
 const opts={prefix:events,reverse:true,limit:48};
 if(before)opts.end=cursor(before);
 const rows=await storage.list(opts);
 return {state:await storage.get(key)??initial(),observations:[...rows.values()]};
}
// Called inside the existing single-writer coordinator. One atomic multi-key
// put commits the observation and its cursor, including missing quote cases.
export async function recordShadow(storage,snapshot,instruments,tickers){
 const now=snapshot.checkedAt,slot=Math.floor(now/slotMs);
 if(snapshot.market!=="SPOT"||!Number.isSafeInteger(now)||now<=0)return;
 const s=await storage.get(key)??initial();
 if(s.halt||slot<=s.slot)return;
 s.start??=slot;
 if(slot>=s.start+90*48&&!s.open){
  s.halt="WINDOW_ENDED";
  await storage.put(key,s);
  return;
 }
 s.missedSlots+=s.slot==null?0:slot-s.slot-1;
 s.slot=slot;
 const e={version,slot,at:now,symbol:s.open?.symbol??snapshot.items[0]?.symbol??null,action:"SKIP"};
 const save=async reason=>{
  if(reason)e.reason=reason;
  await storage.put({[key]:s,[cursor(slot)]:e});
 };
 if(!e.symbol)return save("NO_ELIGIBLE_MARKET");
 // A held market can leave the top 20. Always check the full public feed.
 const quotes=tickers.filter(t=>t.symbol===e.symbol),rules=instruments.filter(i=>i.symbol===e.symbol);
 if(quotes.length!==1||rules.length!==1)return save("MISSING_OR_DUPLICATE");
 const t=quotes[0],input=spotInputs(t,rules[0],now);
 if(!input||Number(t.ts)<=s.lastQuoteAt)return save("INVALID_OR_STALE");
 s.lastQuoteAt=Number(t.ts);
 const i=input.instrument,bid=new D(t.bidPr),ask=new D(t.askPr),tick=new D(i.priceMultiplier);
 const fee=D.max(".002",i.takerFeeRate),step=new D(i.quantityMultiplier);
 const px=s.open?bid.mul(".999").div(tick).floor().mul(tick):ask.mul("1.001").div(tick).ceil().mul(tick);
 const strong=new D(t.bidSz).gte(new D(t.askSz).mul(2)),tight=ask.lte(bid.mul("1.0005"));
 Object.assign(e,{quoteAt:s.lastQuoteAt,bid:t.bidPr,ask:t.askPr,bidSize:t.bidSz,askSize:t.askSz,
  regime:!tight?"WIDE":strong?"BID_HEAVY":"OTHER",feeRate:fee.toFixed(),modeledPrice:px.toFixed()});
 if(!s.open&&(!strong||!tight))return save("NO_IMBALANCE_OR_WIDE");
 const qty=s.open?new D(s.open.qty):D.min(new D(s.equity).mul(".1").div(px.mul(fee.add(1))),
  new D(t.askSz).mul(".1"),i.maxMarketOrderQty).div(step).floor().mul(step);
 const notional=qty.mul(px),cost=notional.mul(fee);
 if(px.lte(0)||qty.lte(0)||!qty.mod(step).isZero()||qty.gt(i.maxMarketOrderQty)||notional.lt(i.minOrderAmount)||
    notional.gt(rules[0].maxMarketOrderValue)||qty.mul(10).gt(s.open?t.bidSz:t.askSz))return save("CAPACITY_OR_MINIMUM");
 if(s.open){
  const p=s.open;
  if(e.quoteAt<p.due-60000)return save("TOO_EARLY");
  const net=notional.sub(cost).sub(p.debit),equity=new D(s.equity).add(net);
  const late=e.quoteAt>p.due+60000;
  Object.assign(e,{action:"SIM_EXIT",entry:p,late,exitFee:cost.toFixed(),net:net.toFixed()});
  s.closed++;if(late)s.late++;
  s.equity=equity.toFixed();s.peak=D.max(s.peak,equity).toFixed();s.open=null;
  if(equity.lte(new D(s.peak).mul(".92")))s.halt="CLOSED_DRAWDOWN";
 }else{
  s.open={symbol:e.symbol,slot,signalAt:now,quoteAt:e.quoteAt,due:e.quoteAt+slotMs,qty:qty.toFixed(),
   price:px.toFixed(),fee:cost.toFixed(),debit:notional.add(cost).toFixed(),regime:e.regime};
  Object.assign(e,{action:"SIM_ENTRY",entry:s.open});
 }
 return save();
}
