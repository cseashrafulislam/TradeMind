// Conditional attribution on the frozen fills. No new portfolio or replacement trades.
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import Decimal from "decimal.js";
const groups=["NEWS","FLOW","FUTURES","MACRO_FUNDAMENTALS","CROSS","COMBINED"];
const empty=()=>({trades:0,net:"0",stress:"0",profit:"0",loss:"0",hours:0});
function add(s,close){
 const n=new Decimal(close.net),stress=new Decimal(close.stressNet);
 if(!n.isFinite()||!stress.isFinite()||close.at<=close.entryAt)throw Error("Invalid outcome");
 s.trades++;s.net=n.plus(s.net).toFixed();s.stress=stress.plus(s.stress).toFixed();
 if(n.gt(0))s.profit=n.plus(s.profit).toFixed();
 if(n.lt(0))s.loss=n.abs().plus(s.loss).toFixed();
 s.hours+=(close.at-close.entryAt)/3600000;
 s.pf=+s.loss?new Decimal(s.profit).div(s.loss).toFixed(5):null;
 s.meanHours=s.hours/s.trades;
}
function unique(map,key,row){
 if(map.has(key)&&JSON.stringify(map.get(key))!==JSON.stringify(row))throw Error("Conflicting evidence");
 map.set(key,row);
}
export function compare(pages){
 const observations=new Map(),decisions=new Map(),closed=new Map(),lanes={};
 for(const page of pages){
  if(page.version==="context-v1"){
   for(const o of page.observations){
    if(o.version!==page.version||!Number.isSafeInteger(o.observedAt))throw Error("Invalid observation");
    if(Object.values(o.sources).some(s=>!Number.isSafeInteger(s.ingestedAt)||s.ingestedAt>o.observedAt))throw Error("Late source");
    for(const r of o.items){
     if(r.observedAt!==o.observedAt||r.events.some(e=>!(e.publishedAt<=e.ingestedAt&&e.ingestedAt<=o.observedAt)))throw Error("Late event");
     unique(observations,[o.market,r.symbol,r.quoteAt].join(":"),{r,digest:o.marketData.modelDigest});
    }
   }
  }else if(page.version==="forward-4h-v1"&&["SPOT","FUTURES"].includes(page.state?.market)){
   for(const event of page.events){
    if(!["DECISION","CLOSE"].includes(event.kind))continue;
    const decision=event.kind==="DECISION",r=decision?event.candidate:event;
    const lane=page.state.market+":"+event.lane,id=lane+":"+r.decisionAt;
    if(!Number.isSafeInteger(r.decisionAt)||!(r.entryAt>r.decisionAt))throw Error("Invalid chronology");
    unique(decision?decisions:closed,id,{market:page.state.market,lane,r});
   }
  }else throw Error("Unexpected export version or empty forward state");
 }
 for(const [id,{market,lane,r:c}] of closed){
  const d=decisions.get(id)?.r;
  if(!d||d.market!==market||["symbol","policy","side","entryAt"].some(k=>d[k]!==c[k]))throw Error("Missing or mismatched decision");
  const found=observations.get([market,c.symbol,d.observedAt].join(":")),q=found?.r;
  const matched=q&&found.digest===d.modelDigest&&q.technical.policy===d.policy&&q.technical.side===d.side&&
   q.technical.signalAt===d.signalAt&&d.decisionAt<=q.observedAt&&q.observedAt<d.entryAt&&q.quoteAt<=d.decisionAt&&q.observedAt<q.quoteAt+15000;
  const s=lanes[lane]??={technical:empty(),matched:0,groups:{}};
  add(s.technical,c);
  if(matched)s.matched++;
  for(const k of groups){
   if(market==="SPOT"&&k==="FUTURES")continue;
   const g=s.groups[k]??={unknown:0,pairedTechnical:empty(),retained:empty()};
   const permit=matched?q.ablations[k]:null;
   if(typeof permit!=="boolean"){g.unknown++;continue;}
   add(g.pairedTechnical,c);
   if(permit)add(g.retained,c);
  }
 }
 return {decision:"NO APPROVED STRATEGY",scope:"MATCHED_CLOSE_ATTRIBUTION_ONLY",decisions:decisions.size,closed:closed.size,lanes};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const pages=process.argv.slice(2).flatMap(file=>JSON.parse(readFileSync(file,"utf8")));
 if(!pages.length)throw Error("Supply archived context and forward JSON pages");
 console.log(JSON.stringify(compare(pages),null,2));
}
