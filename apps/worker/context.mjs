// Independent observer. No order, credentials, settlement or admission mutation.
import reference from "./context-exits.mjs";
import {admission} from "./admission.mjs";
import {ids,mergeEvents} from "./events.mjs";
import {requests,readSource} from "./context-sources.mjs";
const version="context-v1",step=900000,hour=4*step,period=90*96;
const key=slot=>version+":event:"+String(slot).padStart(12,"0");
const finite=x=>x!=null&&x!==""&&Number.isFinite(+x)?+x:null;
const positive=x=>finite(x)>0?+x:null;
const fresh=(at,now,age=15000)=>Number.isSafeInteger(at)&&at<=now&&now-at<=age;
const ratio=(a,b)=>positive(a)&&positive(b)?a/b-1:null;
const bytes=v=>new TextEncoder().encode(JSON.stringify(v)).length;
const sectors={L1:["ETH","SOL","ADA","AVAX","TRX","SUI"],PAYMENTS:["BTC","XRP","LTC","BCH"]};
export function exitEstimate(market,c){
 const data=reference[market],prior=data?.groups[c?.policy+":"+c?.side];
 if(!prior||!Number.isSafeInteger(c.signalAt)||!fresh(data.end,c.signalAt,90*24*hour)||!Number.isFinite(c.cost?.totalBps))return null;
 return {asOf:data.end,observations:prior.observations,dates:prior.dates,medianHours:prior.medianHours,
  p10NetBps:prior.p10GrossBps-c.cost.totalBps,method:"HISTORICAL_POLICY_SIDE"};
}
export function marketInput(snapshot,tickers){
 const {market,checkedAt,adaptive}=snapshot,spot=market==="SPOT";
 const pool=new Map();
 for(const t of tickers){
  const symbol=t.symbol,change=finite(spot?t.change24h:t.price24hPcnt),last=positive(spot?t.lastPr:t.lastPrice);
  if(typeof symbol!=="string"||!fresh(+t.ts,checkedAt)||!last||change===null||!Object.hasOwn(ids,symbol?.slice(0,-4))||!symbol.endsWith("USDT"))continue;
  pool.set(symbol,{change,last,at:+t.ts});
 }
 const basket=[...pool.values()],groups={};
 for(const [name,bases] of Object.entries(sectors)){
  const rows=bases.map(base=>pool.get(base+"USDT")).filter(Boolean);
  if(rows.length>=3)groups[name]={n:rows.length,mean24h:rows.reduce((v,r)=>v+r.change,0)/rows.length};
 }
 const equityProxy={};
 if(!spot)for(const t of tickers)if(["SPYUSDT","QQQUSDT"].includes(t.symbol)&&fresh(+t.ts,checkedAt))
  equityProxy[t.symbol]={change24h:finite(t.price24hPcnt),at:+t.ts};
 const items=snapshot.items.slice(0,4).map(q=>{
  const t=tickers.find(x=>x.symbol===q.symbol),a=adaptive?.items[q.symbol],c=a?.detail;
  const futures=spot?null:{openInterest:positive(t?.openInterest),funding:q.fundingRate,mark:positive(t?.markPrice),index:positive(t?.indexPrice)};
  if(futures){const b=ratio(futures.mark,futures.index);futures.basisBps=b===null?null:10000*b;}
  return {symbol:q.symbol,assetId:ids[q.symbol.slice(0,-4)]??null,quoteAt:q.quoteAt,bid:q.bid,ask:q.ask,feeBps:q.feeBps,
   depth:q.depth,orderRules:q.orderRules,change24h:pool.get(q.symbol)?.change??null,futures,
   technical:{exitEstimate:exitEstimate(market,c),regime:a?.regime??null,reason:a?.reason??"NO_SCAN",policy:c?.policy??null,side:c?.side??null,
    holdLimitHours:c?.holdHours??null,downsideBps:c?.riskBps??null,stop:c?.stop??null,target:c?.target??null,score:c?.score??null,
    prediction:c?.prediction??null,cost:c?.cost??null,signalAt:c?.signalAt??null}};
 });
 return {market,checkedAt,modelDigest:adaptive?.modelDigest??null,tickerUrl:"https://api.bitget.com/api/"+(spot?"v2/spot/market/tickers":"v3/market/tickers?category=USDT-FUTURES"),
  basket:Object.fromEntries(pool),breadth:basket.length>=5?basket.filter(t=>t.change>0).length/basket.length:null,groups,equityProxy,items};
}
function correlation(pairs){
 if(pairs.length<12)return null;
 const mean=j=>pairs.reduce((s,p)=>s+p[j],0)/pairs.length,x=mean(0),y=mean(1);
 let xx=0,yy=0,xy=0;
 for(const [a,b] of pairs){xx+=(a-x)**2;yy+=(b-y)**2;xy+=(a-x)*(b-y);}
 return xx&&yy?xy/Math.sqrt(xx*yy):null;
}
function relative(event,assetId,history,current){
 const link=event.relevance==="GLOBAL"?"GLOBAL":assetId&&event.assetIds.includes(assetId)?"DIRECT":null;
 if(!link)return [];
 // A move before ingestion may have priced in a headline. This is only a warning.
 const before=history.findLast(h=>h.at<event.publishedAt&&event.publishedAt-h.at<=hour);
 const move=before&&current.quoteAt>=event.publishedAt?ratio((current.bid+current.ask)/2,before.mid):null;
 return [{url:event.url,revision:event.revision,link,kind:event.kind,confidence:event.confidence,severity:event.severity,sentiment:event.sentiment,
  publishedAt:event.publishedAt,ingestedAt:event.ingestedAt,expiresAt:event.expiresAt,move,possiblyPricedIn:move===null?null:Math.abs(move)>=.02}];
}
export function review(input,q,sources,history,events,now,overflow){
 const get=k=>sources[k]?.data,book=get("book:"+q.symbol),flow=get("flow:"+q.symbol),venue=get("venue:"+q.symbol);
 const prev=history.at(-1),prior=fresh(prev?.at,q.quoteAt,45*60000)?prev:null;
 const mid=(q.bid+q.ask)/2,btc=input.basket.BTCUSDT?.last??null;
 const tick={at:q.quoteAt,mid,btc,depth:book?Number(book.bid.depth)+Number(book.ask.depth):null,
  wall:book?.concentrated??null,speed:flow?.notionalPerSecond??null,oi:q.futures?.openInterest??null};
 const points=history.concat(tick).slice(-49),pairs=[];
 for(let j=1;j<points.length;j++){
  const p=points[j-1],r=points[j];
  if(r.at-p.at>=15*60000&&r.at-p.at<=45*60000&&p.btc&&r.btc)pairs.push([r.mid/p.mid-1,r.btc/p.btc-1]);
 }
 const speeds=history.map(x=>x.speed).filter(x=>x>0).sort((a,b)=>a-b);
 const burst=speeds.length>=12&&tick.speed?tick.speed/speeds[Math.floor(speeds.length/2)]:null;
 const relevant=events.flatMap(e=>relative(e,q.assetId,history,q)),veto=[];
 const expiresAt=Math.min(q.quoteAt+15000,(book?.at??q.quoteAt)+15000,(flow?.at??q.quoteAt)+15000);
 const side=q.technical.side,positioning=get("ratio:"+q.symbol),oiChange=ratio(tick.oi,prior?.oi);
 const crowded=positioning&&q.futures?.funding!=null?
  positioning.longShare>=.65&&q.futures.funding>0?"LONG":positioning.shortShare>=.65&&q.futures.funding<0?"SHORT":"NONE":null;
 const move=ratio(mid,prior?.mid),corr=correlation(pairs);
 if(!fresh(q.quoteAt,now)||!fresh(book?.at,now)||!fresh(flow?.at,now)||expiresAt<=now)veto.push("STALE_OR_INCOMPLETE_FLOW");
 if(!q.assetId)veto.push("UNMAPPED_ASSET");
 if(q.futures&&(!q.futures.openInterest||q.futures.basisBps===null||q.futures.funding==null||!positioning))veto.push("INCOMPLETE_FUTURES");
 if(q.symbol!=="BTCUSDT"&&Math.abs(corr??0)>=.8)veto.push("BTC_CORRELATION_RISK");
 if(!q.technical.score||q.technical.reason!=="RESEARCH_EDGE")veto.push(q.technical.reason);
 if(q.technical.regime==="VOLATILITY_STRESS"||Math.abs(move??0)>.04||burst>=5)veto.push("VOLATILITY_OR_ACTIVITY_SHOCK");
 if(book&&(book.concentrated||book.sweep100Bps===null||book.sweep100Bps>25||ratio(tick.depth,prior?.depth)<-.5))veto.push("FRAGILE_DEPTH");
 const flowOpposed=!!(side&&book&&flow&&side*flow.imbalance<0&&side*book.imbalance<0);
 if(flowOpposed)veto.push("OPPOSING_FLOW");
 if(crowded==="LONG"&&side===1||crowded==="SHORT"&&side===-1)veto.push("CROWDED_SIDE");
 if(overflow||!["bitget","list","delist","press","sec","fed","jobs","cpi"].every(k=>get(k)))veto.push("INCOMPLETE_NEWS");
 if(relevant.some(e=>e.severity==="HIGH"||e.possiblyPricedIn))veto.push("EVENT_RISK");
 for(const k of ["bls","fomc"]){
  const cal=get(k);
  if(!cal||cal.through<now)veto.push(k.toUpperCase()+"_COVERAGE_GAP");
  else if(cal.windows.some(r=>r.from<=now&&now<r.to))veto.push("MACRO_WINDOW");
 }
 const supported=venue&&fresh(venue.at,now,60000)&&Math.abs(venue.last/mid-1)<=.01&&q.change24h!==null;
 if(!supported||venue.change24h*q.change24h<0)veto.push("VENUE_UNCONFIRMED");
 const fundamentals=get("fundamentals")?.[q.assetId]??null;
 const exitDepth=side===1?book?.bid:side===-1?book?.ask:null;
 const entryDepth=side===1?book?.ask:side===-1?book?.bid:null;
 const features={entryDepthUSDT:entryDepth?.depth??null,exitDepthUSDT:exitDepth?.depth??null,
  sweep100Bps:book?.sweep100Bps??null,oiChange,crowded,squeezeWatch:crowded===null||oiChange===null?null:oiChange>0&&crowded!=="NONE",
  depthChange:ratio(tick.depth,prior?.depth),wallDisappeared:prior?.wall===true&&tick.wall===false,
  tradePaceMultiple:burst,flowOpposed,correlationBTC:corr,correlationPairs:pairs.length,marketMove:move,
  fundamentals,attentionOnly:get("attention")?.ids.includes(q.assetId)??null,
  netForecastBps:q.technical.prediction?.netBps??null,uncertaintyBps:q.technical.prediction?q.technical.prediction.netBps-q.technical.prediction.lowerBps:null};
 // A missing group is never a negative observation. Pair masks to the exact
 // frozen technical candidate later, only if this review preceded modeled entry.
 const mask=(missing,blocked)=>missing?null:!blocked;
 const transparent=q.assetId&&[1,-1].includes(side)&&fresh(q.quoteAt,now)&&q.quoteAt+15000>now;
 const ablations={
  NEWS:mask(!transparent||veto.includes("INCOMPLETE_NEWS"),veto.includes("EVENT_RISK")),
  FLOW:mask(!transparent||veto.includes("STALE_OR_INCOMPLETE_FLOW"),flowOpposed||veto.includes("FRAGILE_DEPTH")),
  FUTURES:mask(!transparent||!q.futures?.openInterest||q.futures.basisBps===null||crowded===null,veto.includes("CROWDED_SIDE")),
  MACRO_FUNDAMENTALS:mask(!transparent||!fundamentals||veto.some(x=>x.endsWith("_COVERAGE_GAP")),
   veto.includes("MACRO_WINDOW")||fundamentals?.floatToFDV!=null&&fundamentals.floatToFDV<.25),
  CROSS:mask(!transparent||!venue||!fresh(venue.at,now,60000)||input.breadth===null||q.change24h===null,
   veto.includes("VENUE_UNCONFIRMED")||side*(input.breadth-.5)<=0)
 };
 const required=Object.entries(ablations).filter(([k])=>k!=="FUTURES"||input.market==="FUTURES").map(([,v])=>v);
 ablations.COMBINED=required.includes(null)?null:required.every(Boolean);
 if(ablations.COMBINED!==true)veto.push(ablations.COMBINED===null?"INCOMPLETE_CONTEXT":"CONTEXT_VETO");
 const record={...q,features,ablations,events:relevant.slice(0,12),eventCount:relevant.length,observedAt:now,expiresAt,decision:admission.decision,
  rejectedBy:[...new Set(veto),admission.reason],researchRank:null};
 return {record,points,eligible:veto.length===0};
}
async function collect(jobs,cache,fetcher,clock){
 const sources={},health={},incoming=[],queue=[...jobs].sort((a,b)=>Number(b.key.includes(":"))-Number(a.key.includes(":")));
 async function worker(){
  while(queue.length){
   const job=queue.shift(),{key,ttl,url}=job,old=cache[key];
   if(ttl&&old&&fresh(old.ingestedAt,clock(),ttl-1)){
    sources[key]=old;health[key]={status:"CACHED",at:old.ingestedAt};continue;
   }
   try{
    const row=await readSource(job,fetcher,clock);
    if(job.events)incoming.push(...row.data);
    sources[key]=job.events?{...row,data:{count:row.data.length}}:row;
    health[key]={status:"OK",at:row.ingestedAt};
    if(ttl)cache[key]=row;
   }catch(e){
    delete cache[key];
    health[key]={url,at:clock(),status:/^(HTTP_\d{3}|BITGET_ERROR|OVERSIZE|INVALID_\w+)$/.test(e.message)?e.message:"UNAVAILABLE"};
   }
  }
 }
 await Promise.all(Array.from({length:5},worker));
 incoming.sort((a,b)=>b.publishedAt-a.publishedAt||a.url.localeCompare(b.url));
 return {sources,health,incoming};
}
// Serial execution in the isolated context coordinator. Commit cursor and evidence together.
export async function contextTick(storage,input,fetcher=fetch,clock=Date.now){
 const now=clock(),slot=Math.floor(now/step),market=input.market;
 if(!["SPOT","FUTURES"].includes(market)||!Array.isArray(input.items)||input.items.length>4)throw Error("Invalid scope");
 const state=await storage.get(version)??{version,start:slot,last:slot-1,missing:0,count:0};
 if(slot<=state.last||slot>=state.start+period)return {skipped:true};
 const cache=await storage.get(version+":cache")??{},old=await storage.get(version+":events")??[];
 const p=version+":history:"+market,history=await storage.get(p)??{};
 const usable=fresh(input.checkedAt,now,step)&&input.items.length>0;
 const items=usable?input.items:[];
 const jobs=requests(market,items.map(q=>q.symbol),slot);
 if(Object.values(cache).some(v=>v.ingestedAt>now))throw Error("Non-monotonic observation");
 // Slow moving data refreshed after the freeze can only be used at the next observation.
 const slow=jobs.filter(j=>j.ttl&&!["fundamentals","bls","fomc"].includes(j.key));
 const core=jobs.filter(j=>!slow.includes(j));
 const {sources,health,incoming}=await collect(core,cache,fetcher,clock);
 const observedAt=clock();
 for(const job of slow){
  const prior=cache[job.key];
  if(prior&&fresh(prior.ingestedAt,observedAt,job.ttl-1))sources[job.key]=prior;
 }
 const events=mergeEvents(old,incoming,observedAt);
 const fundamentals=sources.fundamentals?.data;
 const lastFloat=await storage.get(version+":float");
 const supply={};
 if(fundamentals)for(const [id,x] of Object.entries(fundamentals)){
  const prior=lastFloat?.[id];
  if(prior&&prior.at<x.at)supply[id]={from:prior.at,to:x.at,change:ratio(x.float,prior.float)};
 }
 const results=items.map(q=>{
  const r=review(input,q,sources,(history[q.symbol]??[]).filter(x=>fresh(x.at,q.quoteAt,24*hour)),events.active,observedAt,events.overflow);
  history[q.symbol]=r.points;
  return r;
 });
 const ranked=results.filter(r=>r.eligible).sort((a,b)=>b.record.technical.score-a.record.technical.score||a.record.symbol.localeCompare(b.record.symbol));
 ranked.forEach((r,i)=>r.record.researchRank=i+1);
 // Refresh secondary sources after the decision. A failure can be retried only on another tick.
 const refresh=await collect(slow,cache,fetcher,clock);
 Object.assign(health,refresh.health);
 const retained=Object.fromEntries(Object.entries(history).sort((a,b)=>b[1].at(-1).at-a[1].at(-1).at).slice(0,10));
 const {items:_,...marketData}=input;
 const row={version,slot,market,supply,observedAt,status:usable?"RESEARCH_ONLY":"DISCOVERY_UNAVAILABLE",decision:admission.decision,
  marketData:usable?marketData:null,health,sources,
  nextRefresh:Object.fromEntries(Object.entries(refresh.sources).filter(([name])=>!sources[name])),changes:events.changes,overflow:events.overflow,items:results.map(r=>r.record)};
 while(bytes(row)>108000&&row.changes.length){row.overflow=true;row.changes.pop();}
 while(bytes(events.known)>104000){events.known.pop();row.overflow=true;}
 if(row.overflow)for(const r of row.items){r.researchRank=null;r.ablations.NEWS=null;r.ablations.COMBINED=null;r.rejectedBy.push("EVENT_OVERFLOW");}
 if([row,retained,cache].some(v=>bytes(v)>115000))throw Error("Observation exceeds storage bound");
 const failures=Object.values(health).filter(h=>!["OK","CACHED"].includes(h.status)).length;
 const next={...state,last:slot,count:state.count+1,missing:state.missing+slot-state.last-1,observedAt,failures};
 await storage.put({[version]:next,[key(slot)]:row,[version+":cache"]:cache,[version+":events"]:events.known,[p]:retained,...(fundamentals?{[version+":float"]:fundamentals}:{})});
 return {slot,failures,items:items.length};
}
export async function contextPage(storage,before,now=Date.now()){
 const opts={prefix:version+":event:",reverse:true,limit:8};
 if(before!==null)opts.end=key(before);
 const [stored,rows]=await Promise.all([storage.get(version),storage.list(opts)]);
 const state=stored??null,observations=[...rows.values()];
 return {version,state,decision:admission.decision,entries:false,asOf:now,stale:!fresh(state?.observedAt,now,2*step),
  ended:!!state&&Math.floor(now/step)>=state.start+period,observations};
}
