// Offline only. No keys, network, account mutation or execution routes.
import fs from "node:fs";
import {pathToFileURL} from "node:url";
import Decimal from "decimal.js";
const D=Decimal.clone({precision:64}),zero=()=>new D(0),near=(a,b)=>a.minus(b).abs().lte(".00000001");
const check=(ok,code)=>{if(!ok)throw Error(code);};
function number(x){
 check(typeof x==="string"&&/^-?(?:0|[1-9]\d{0,23})(?:\.\d{1,18})?$/.test(x),"INVALID_DECIMAL_STRING");
 return new D(x);
}
function time(x){
 check(/^[1-9]\d{12}$/.test(String(x))&&["string","number"].includes(typeof x),"BAD_UTC_MS");
 return +x;
}
function id(x){
 check(typeof x==="string"&&/^[A-Za-z0-9_.:-]{1,96}$/.test(x),"INVALID_ID");return x;
}
function index(items,key){
 check(Array.isArray(items)&&items.length<=100000,"INVALID_LEDGER");
 const map=new Map();
 for(const v of items){
  const k=id(v[key]);check(!map.has(k),"DUPLICATE_"+key);map.set(k,v);
 }
 return map;
}
function fee(fill,format){
 check(Array.isArray(fill.feeDetail)&&fill.feeDetail.length>0,"MISSING_FEE");
 let cost=zero();
 for(const f of fill.feeDetail){
  const v=number(f.fee);
  check(f.feeCoin==="USDT"&&(format==="POSITIVE_COST"?v.gte(0):v.lte(0)),"UNSUPPORTED_FEE_OR_REBATE");
  cost=cost.add(v.abs());
 }
 return cost;
}
function quoteCost(q,fill,side,px,qty){
 if(!q)return null;
 const at=time(q.quoteAt),sent=time(q.sentAt),executed=time(fill.createdTime);
 check(at<=sent&&sent-at<=15000&&sent<=executed&&q.symbol===fill.symbol&&q.side===fill.side&&
       (!q.clientOid||q.clientOid===fill.clientOid),"UNMATCHED_OR_STALE_INTENT");
 const bid=number(q.bid),ask=number(q.ask);
 check(bid.gt(0)&&bid.lt(ask),"INVALID_BOOK");
 const mid=bid.plus(ask).div(2),touch=side===1?ask:bid;
 return {execId:fill.execId,orderId:fill.orderId,latencyMs:executed-sent,
  spreadUSDT:touch.sub(mid).mul(side).mul(qty).toFixed(),
  slippageUSDT:px.sub(touch).mul(side).mul(qty).toFixed()};
}
function match(p,group,quotes,format){
 const sign=p.posSide==="long"?1:-1;
 const sums={open:{q:zero(),value:zero(),fee:zero()},close:{q:zero(),value:zero(),fee:zero()}};
 const costs=[];
 let held=zero(),previous=0;
 for(const fill of group.sort((a,b)=>+a.createdTime- +b.createdTime)){
  const leg=fill.tradeSide,at=time(fill.createdTime);
  check(["open","close"].includes(leg)&&["buy","sell"].includes(fill.side),"UNSUPPORTED_REVERSAL");
  const side=fill.side==="buy"?1:-1;
  check(side===(leg==="open"?sign:-sign)&&at>=+p.createdTime-5000&&at<=+p.updatedTime+5000,"SIDE_OR_TIME_MISMATCH");
  const qty=number(fill.execQty),price=number(fill.execPrice),value=price.mul(qty);
  check(qty.gt(0)&&price.gt(0)&&(!Object.hasOwn(fill,"execValue")||near(value,number(fill.execValue))),"INVALID_FILL_VALUE");
  const bucket=sums[leg];
  bucket.q=bucket.q.add(qty);bucket.value=bucket.value.add(value);bucket.fee=bucket.fee.add(fee(fill,format));
  check(!previous||!held.isZero(),"POSITION_REOPENED");
  held=held.add(qty.mul(leg==="open"?1:-1));
  check(held.gte(0),"OVER_CLOSE");
  previous=at;
  const q=quoteCost(quotes.get(id(fill.orderId)),fill,side,price,qty);
  if(q)costs.push(q);
 }
 for(const k of ["open","close"]){
  const s=sums[k];
  check(s.q.gt(0)&&s.q.eq(number(p[k+"TotalPos"])),"QUANTITY_MISMATCH");
  check(near(s.value.div(s.q),number(p[k+"PriceAvg"])),"VWAP_MISMATCH");
  check(near(s.fee.neg(),number(p[k+"FeeTotal"])),"FEE_MISMATCH");
 }
 check(held.isZero()&&number(p.cashDividend).isZero(),"OPEN_OR_OTHER_CASH_FLOW");
 const gross=sums.close.value.minus(sums.open.value).mul(sign);
 const fees=sums.open.fee.plus(sums.close.fee),funding=number(p.totalFunding),net=gross.minus(fees).plus(funding);
 check(near(gross,number(p.cumRealisedPnl))&&near(net,number(p.netProfit)),"POSITION_PNL_MISMATCH");
 return {positionId:p.positionId,symbol:p.symbol,side:p.posSide,fillCount:group.length,entryNotional:sums.open.value.toFixed(),gross:gross.toFixed(),
  fees:fees.toFixed(),funding:funding.toFixed(),net:net.toFixed(),costs,missingQuotes:group.length-costs.length};
}
// Positions, not partial executions, are the sampling unit. Fill prices already
// contain spread and slippage. Never subtract these again from account P&L.
function executionEvidence(rows){
 const bySymbol=new Map();
 for(const r of rows){
  if(!bySymbol.has(r.symbol))bySymbol.set(r.symbol,[]);
  bySymbol.get(r.symbol).push(r);
 }
 return [...bySymbol].map(([symbol,list])=>{
  const total=(a,field)=>a.reduce((s,x)=>s.add(x[field]),zero());
  const full=list.filter(r=>!r.missingQuotes);
  const partial={symbol,positions:list.length,quotedPositions:full.length,
   status:full.length===list.length?"QUOTE_MATCHED":"MISSING_QUOTES",
   netUSDT:total(list,"net").toFixed(),feeUSDT:total(list,"fees").toFixed(),
   fundingUSDT:total(list,"funding").toFixed(),execution:null};
  if(full.length!==list.length)return partial;
  const observations=full.map(r=>{
   const spread=total(r.costs,"spreadUSDT"),slip=total(r.costs,"slippageUSDT");
   const drag=spread.add(slip).add(r.fees).minus(r.funding);
   const midGross=new D(r.gross).add(spread).add(slip);
   check(near(midGross.minus(drag),new D(r.net)),"COST_BRIDGE_MISMATCH");
   return {spread,slip,drag,midGross,bp:drag.mul(10000).div(r.entryNotional)};
  });
  const ordered=observations.map(x=>x.bp).sort((x,y)=>x.cmp(y));
  const quantile=q=>ordered[Math.ceil(q*ordered.length)-1].toFixed(6);
  return {...partial,execution:{spreadUSDT:total(observations,"spread").toFixed(),
   slippageUSDT:total(observations,"slip").toFixed(),midGrossUSDT:total(observations,"midGross").toFixed(),
   netCostUSDT:total(observations,"drag").toFixed(),
   weightedBp:total(observations,"drag").mul(10000).div(total(full,"entryNotional")).toFixed(6),
   medianBp:quantile(.5),p90Bp:quantile(.9)}};
 });
}
export function reconcile(input){
 const {mode,feeConvention,positions,fills,orders=[],opening,closing,transfers}=input;
 check(["DEMO","LIVE","MANUAL"].includes(mode)&&["SIGNED","POSITIVE_COST"].includes(feeConvention),"SPECIFY_MODE_AND_FEES");
 check(input.complete===true&&positions?.length&&fills?.length,"MISSING_OR_INCOMPLETE_EXPORT");
 const start=time(input.start),end=time(input.end);
 check(start<end,"WRONG_PERIOD");
 const pos=index(positions,"positionId"),exec=index(fills,"execId"),quotes=index(orders,"orderId");
 const bySymbol=new Map(),groups=new Map(),owners=new Map();
 for(const p of pos.values()){
  check((p.mode===undefined||p.mode===mode)&&p.category==="USDT-FUTURES"&&p.marginCoin==="USDT"&&
   p.holdMode==="one_way_mode"&&p.marginMode==="isolated"&&["long","short"].includes(p.posSide)&&
   /^[A-Z0-9]{2,24}USDT$/.test(p.symbol),"SCOPE_MISMATCH");
  check(start<=time(p.createdTime)&&time(p.createdTime)<=time(p.updatedTime)&&time(p.updatedTime)<end,"POSITION_OUTSIDE_WINDOW");
  if(!bySymbol.has(p.symbol))bySymbol.set(p.symbol,[]);
  bySymbol.get(p.symbol).push(p);groups.set(p.positionId,[]);
 }
 for(const list of bySymbol.values()){
  list.sort((a,b)=>+a.createdTime- +b.createdTime);
  for(let j=1;j<list.length;j++)check(+list[j].createdTime>+list[j-1].updatedTime,"OVERLAPPING_POSITIONS");
 }
 for(const f of exec.values()){
  const at=time(f.createdTime),key=id(f.orderId),intent=quotes.get(key);
  check(at>=start&&at<end&&f.category==="USDT-FUTURES"&&(!Object.hasOwn(f,"mode")||f.mode===mode),"FILL_SCOPE_MISMATCH");
  const bound=f.positionId??intent?.positionId;
  const list=bySymbol.get(f.symbol)??[];
  let p;
  if(bound!==undefined)p=pos.get(id(bound));
  else{
   // Binary search ordered, non-overlapping one-way intervals. Never guess across a time gap.
   let lo=0,hi=list.length;
   while(lo<hi){const mid=Math.floor((lo+hi)/2);if(+list[mid].createdTime<=at)lo=mid+1;else hi=mid;}
   if(lo>0&&at<=+list[lo-1].updatedTime)p=list[lo-1];
  }
  check(p&&p.symbol===f.symbol&&(!intent?.positionId||intent.positionId===p.positionId)&&
   (!owners.has(key)||owners.get(key)===p.positionId),"UNMATCHED_FILL");
  owners.set(key,p.positionId);groups.get(p.positionId).push(f);
 }
 check([...quotes.keys()].every(k=>owners.has(k)),"UNMATCHED_INTENT");
 const rows=[...pos.values()].map(p=>match(p,groups.get(p.positionId),quotes,feeConvention));
 const net=rows.reduce((v,t)=>v.add(t.net),zero());
 let account="MISSING_BALANCE_BRIDGE";
 if(opening!==undefined||closing!==undefined||transfers!==undefined){
  check(input.flatAtBothEnds===true&&Array.isArray(transfers),"OPEN_EXPOSURE_OR_MISSING_TRANSFERS");
  let balance=number(opening).add(net);
  for(const transfer of index(transfers,"id").values()){
   check(time(transfer.at)>=start&&time(transfer.at)<end,"TRANSFER_OUTSIDE_WINDOW");
   balance=balance.add(number(transfer.signedUSDT));
  }
  check(near(balance,number(closing)),"ACCOUNT_EQUITY_MISMATCH");account="MATCHED_WITHIN_EXPORT";
 }
 return {mode,account,executionEvidence:executionEvidence(rows),positionCount:rows.length,fillCount:exec.size,netUSDT:net.toFixed(),
  missingQuotes:rows.reduce((n,t)=>n+t.missingQuotes,0),rows,decision:"NO TRADE",paperTradesCredited:0};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const path=process.argv[2];
  check(path&&(path==="-"||fs.statSync(path).size<=32*1024*1024),"LOCAL_EXPORT_REQUIRED");
  console.log(JSON.stringify(reconcile(JSON.parse(fs.readFileSync(path==="-"?0:path,"utf8"))),null,2));
 }catch(e){
  console.error(JSON.stringify({decision:"NO TRADE",status:"BLOCKED",reason:/^[A-Za-z_]+$/.test(e.message)?e.message:"INVALID_OR_MISSING_EXPORT"}));process.exitCode=2;
 }
}
