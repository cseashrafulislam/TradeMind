// Append-only prediction receipts on the existing serialized BTC coordinator.
// This observer cannot access credentials, balances or an order dispatcher.
import {H,period,study,vector,predict,classify,requireData,checkContract,depthCost} from "../../packages/strategy/src/btc-payoff.mjs";
import report from "../../docs/research/btc-payoff.json" with {type:"json"};
import Decimal from "decimal.js";

const D=Decimal.clone({precision:40}),model=report.model,id=report.modelDigest;
const stateKey=study+":state",slot=t=>String(t).padStart(14,"0");
const forecast=t=>study+":forecast:"+slot(t),result=t=>study+":result:"+slot(t);
const hour=t=>"btc-net-v2:hour:"+slot(t);
const reasonKeys=["NONPOSITIVE_NET","TIE","COST_BUFFER","UNPROVEN_SIDE","RESEARCH_ONLY"];
async function history(storage,h,n){
 const data=await storage.list({start:hour(h-(n-1)*H),end:hour(h+H),limit:n});
 return Array.from({length:n},(_,j)=>{
  const t=h-(n-j-1)*H,r=data.get(hour(t));
  requireData(r?.h===t&&r.modelDigest===model.source&&Number.isSafeInteger(r.scheduled)&&
   Number.isSafeInteger(r.recordedAt)&&r.scheduled>=t+900000&&r.scheduled<=r.recordedAt&&
   r.recordedAt<t+H-60000,"BAD_ARCHIVE");
  for(const s of Object.values(r.sources))
   requireData(s?.data&&Number.isSafeInteger(s.ingestedAt)&&s.ingestedAt>=r.scheduled&&s.ingestedAt<=r.recordedAt,"BAD_SOURCE_TIME");
  return {market:r.sources.market.data,mark:r.sources.mark.data,reference:r.sources.reference.data,
   at:r.recordedAt,book:r.sources.book,contract:r.sources.contract?.data};
 });
}
async function issue(storage,h,clock){
 const bars=await history(storage,h,25),last=bars.at(-1);
 checkContract(last.contract,model.contract);
 const x=vector(bars,h),estimates=predict(model,x);
 const issuedAt=clock();
 requireData(Number.isSafeInteger(issuedAt)&&issuedAt>=last.at&&issuedAt<h+H-60000,"LATE_FORECAST");
 const cost=depthCost(last.book.data,issuedAt,last.book.ingestedAt,last.contract.takerFeeRate);
 return {modelDigest:id,h,issuedAt,bookAt:last.book.data.at,entryAt:h+H,due:h+5*H,
  ...cost,...classify(model,estimates,cost.costBp),decision:"NO TRADE"};
}
// Directional four-hour markout only. Includes no fictitious order or P&L.
// The offline paired replay remains authoritative for stops, quantity and fees.
export function markout(receipt,bars,at){
 const {h,entryAt,due,side}=receipt;
 requireData(receipt.modelDigest===id&&receipt.issuedAt>=h&&receipt.issuedAt<entryAt&&entryAt===h+H&&due===h+5*H&&
  at>=due&&at<due+H&&bars.length===4&&["long","short"].includes(side),"BAD_MATURITY");
 for(const [j,r] of bars.entries()){
  const b=r.market;
  requireData(r.at>=entryAt+(j+1)*H&&r.at<=at&&b[0]===entryAt+j*H&&r.mark[0]===b[0]&&b.slice(1,5).every(x=>new D(x).gt(0)),"OUTCOME_GAP");
 }
 const open=new D(bars[0].market[1]),close=new D(bars.at(-1).market[4]);
 const move=close.minus(open).mul(side==="long"?10000:-10000).div(open);
 return {modelDigest:id,h,at,moveBp:move.toNumber(),beforeStopBp:move.minus(receipt.costBp).toNumber()};
}
// Track realized displayed depth at scheduled boundaries only when the original
// quarter-hour observer captured both books. Do not interpolate an outage.
async function pairedBook(storage,receipt){
 const keys=[receipt.entryAt,receipt.due].map(t=>"btc-v1:"+String(t/900000).padStart(12,"0"));
 const data=await storage.get(keys);
 const cost=[],quotes=[];
 for(const [j,k] of keys.entries()){
  const t=j?receipt.due:receipt.entryAt,row=data.get(k),q=row?.sources?.book;
  if(!q?.data||row.scheduled!==t||row.slot!==t/900000||q.data.at<t||row.recordedAt>t+60000)return null;
  try{
   const c=depthCost(q.data,row.recordedAt,q.ingestedAt,model.contract.takerFeeRate);
   cost.push(c.sweepBp);
   quotes.push({at:q.data.at,bid:q.data.bid.vwap,ask:q.data.ask.vwap});
  }catch{return null;}
 }
 // Crossing estimates at the published sweep size. No stop, latency or fill claim.
 const long=receipt.side==="long",sign=long?1:-1;
 const open=new D(long?quotes[0].ask:quotes[0].bid),close=new D(long?quotes[1].bid:quotes[1].ask);
 const fees=open.add(close).mul(model.contract.takerFeeRate);
 const quotedBp=close.sub(open).mul(sign).sub(fees).mul(10000).div(open);
 return {entrySweepBp:cost[0],exitSweepBp:cost[1],quotedBp:quotedBp.toNumber(),quotes};
}
function empty(start,end){
 return {modelDigest:id,start,end,issued:0,settled:0,pairedBooks:0,reasons:{},sumMoveBp:0,sumCostBp:0,
  sumSweepBp:0,sumQuotedBp:0,positivePairs:0,last:null,matured:null};
}
export async function recordPayoff(storage,scheduled,clock=Date.now){
 if(!Number.isSafeInteger(scheduled)||scheduled%H<900000)return;
 const h=Math.floor(scheduled/H)*H,phase=h%period,now=clock();
 if(![0,5*H].includes(phase)||scheduled>now||now>=h+H-60000)return;
 const state=await storage.get("btc-net-v2:state");
 const t=h-phase;
 if(!state||state.last!==h||t<state.start||t>=state.end)return;
 requireData(state.modelDigest===model.source&&model.version===study&&state.start%period===0&&state.end===state.start+90*24*H,"VERSION_MISMATCH");
 const s=await storage.get(stateKey)??empty(state.start,state.end);
 requireData(s.modelDigest===id&&s.start===state.start&&s.end===state.end,"VERSION_MISMATCH");
 if(!phase){
  if(s.last?.h>=t||await storage.get(forecast(t)))return;
  const r=await issue(storage,t,clock);
  requireData(reasonKeys.includes(r.reason),"INVALID_REASON");
  const reasons={...s.reasons,[r.reason]:(s.reasons[r.reason]??0)+1};
  await storage.put({[forecast(t)]:r,[stateKey]:{...s,last:r,reasons,issued:s.issued+1,sumCostBp:s.sumCostBp+r.costBp}});
 }else{
  if(s.matured?.h>=t||await storage.get(result(t)))return;
  const r=await storage.get(forecast(t));
  if(!r)return;
  const bars=await history(storage,h,4),pair=await pairedBook(storage,r);
  const end={...markout(r,bars,clock()),pair};
  await storage.put({[result(t)]:end,[stateKey]:{...s,matured:end,settled:s.settled+1,
   sumMoveBp:s.sumMoveBp+end.moveBp,pairedBooks:s.pairedBooks+(pair?1:0),
   sumQuotedBp:s.sumQuotedBp+(pair?.quotedBp??0),positivePairs:s.positivePairs+(pair?.quotedBp>0?1:0),
   sumSweepBp:s.sumSweepBp+(pair?(pair.entrySweepBp+pair.exitSweepBp)/2:0)}});
 }
}
export async function payoffStatus(storage,archive,now){
 const s=await storage.get(stateKey);
 const fixed={version:study,modelDigest:id,decision:"NO TRADE",paperTradesCredited:0};
 if(!archive)return {...fixed,status:"AWAITING"};
 if(archive.modelDigest!==model.source||s&&(s.modelDigest!==id||s.start!==archive.start||s.end!==archive.end))
  return {...fixed,status:"VERSION_MISMATCH"};
 const x=s??empty(archive.start,archive.end);
 const expected=delay=>Math.min(270,Math.max(0,Math.floor((now-x.start-delay-H)/period)+1));
 const gaps=Math.max(0,expected(0)-x.issued),unpaired=Math.max(0,expected(5*H)-x.settled);
 const status=archive.missed||gaps||unpaired?"GAP":["INCOMPLETE","SOURCE_BLOCK","LATE","GAP"].includes(archive.status)?archive.status:
  x.settled===270&&archive.status==="COMPLETE"?"COMPLETE":now<x.start?"WARMUP":"COLLECTING";
 return {...fixed,status,gaps,unpaired,issued:x.issued,settled:x.settled,pairedBooks:x.pairedBooks,reasons:x.reasons,
  last:x.last,matured:x.matured,meanMoveBp:x.settled?x.sumMoveBp/x.settled:null,meanCostBp:x.issued?x.sumCostBp/x.issued:null,
  positivePairs:x.positivePairs,meanQuotedBp:x.pairedBooks?x.sumQuotedBp/x.pairedBooks:null,
  meanSweepBp:x.pairedBooks?x.sumSweepBp/x.pairedBooks:null};
}
export async function withReceipts(storage,page){
 if(!page?.state)return page;
 const rows=page.rows.filter(r=>r.h%period===0&&r.h>=page.state.start&&r.h<page.state.end);
 if(!rows.length)return page;
 const receipts=await storage.get(rows.flatMap(r=>[forecast(r.h),result(r.h)]));
 for(const r of rows){
  r.payoff=receipts.get(forecast(r.h))??null;
  r.markout=receipts.get(result(r.h))??null;
 }
 return page;
}
