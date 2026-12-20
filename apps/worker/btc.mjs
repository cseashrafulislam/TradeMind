// Independent fixed-horizon observer. No credential, decision grant or position writes.
import {requests,readSource} from "./context-sources.mjs";
import {admission} from "./admission.mjs";
const step=900000,period=90*96,symbol="BTCUSDT",prefix="btc-v1:";
const key=n=>prefix+String(n).padStart(12,"0");
const positive=x=>typeof x==="string"&&Number.isFinite(+x)&&+x>0?+x:null;
function ticker(data,now){
 const t=data.find(x=>x.symbol===symbol&&x.category==="USDT-FUTURES");
 const at=positive(t?.ts),last=positive(t?.lastPrice),mark=positive(t?.markPrice),index=positive(t?.indexPrice);
 if(!Number.isSafeInteger(at)||at>now||now-at>15000||!last||!mark||!index)throw Error("BAD_TICK");
 return {at,last,mark,index,basisBps:10000*(last/index-1),oi:positive(t.openInterest),
  funding:typeof t.fundingRate==="string"&&t.fundingRate.trim()&&Math.abs(+t.fundingRate)<=.1?+t.fundingRate:null};
}
export async function observeBTC(storage,scheduled,fetcher=fetch,clock=Date.now){
 const slot=Math.floor(scheduled/step),prior=await storage.get("state"),now=clock();
 if(!Number.isSafeInteger(slot)||scheduled>now||now-scheduled>=step||slot<=prior?.slot||slot>=prior?.start+period)return;
 const jobs=requests("FUTURES",[symbol],slot).filter(x=>/^(book|flow|venue|ratio):/.test(x.key));
 jobs.push({key:"ticker",url:"https://api.bitget.com/api/v3/market/tickers?category=USDT-FUTURES&symbol=BTCUSDT",parse:ticker});
 const sources=Object.fromEntries(await Promise.all(jobs.map(async job=>{
  try{return [job.key.split(":")[0],await readSource(job,fetcher,clock)];}
  catch{return [job.key.split(":")[0],{url:job.url,failedAt:clock()}];}
 })));
 const recordedAt=clock(),missing=Object.keys(sources).filter(k=>!sources[k].data);
 const row={slot,recordedAt,sources,missing,scheduled};
 await storage.put({[key(slot)]:row,state:{start:prior?.start??slot,slot,count:(prior?.count??0)+1}});
 return {slot,missing,row};
}
export function observerHealth(state,row,now){
 if(!state)return {status:"AWAITING",missingSlots:null};
 const current=Math.floor(now/step);
 const late=current-state.slot>1||current-state.slot===1&&now%step>120000;
 const status=current>=state.start+period?"ENDED":state.slot>current||row?.recordedAt>now?"CLOCK_SKEW":
  late?"LATE":!row||row.slot!==state.slot||row.missing?.length?"PARTIAL":"ON_TIME";
 return {status,missingSlots:Math.max(0,state.slot-state.start+1-state.count)};
}
export async function btcPage(storage,before,now=Date.now()){
 if(before!==null&&(!/^\d{1,10}$/.test(before)||+before<1))return null;
 const state=await storage.get("state")??null;
 const rows=[...(await storage.list({prefix,reverse:true,limit:before===null?1:48,...(before===null?{}:{end:key(+before)})})).values()];
 const row=rows[0],tick=row?.sources?.ticker?.data,expiresAt=tick?tick.at+15000:null;
 return {symbol,version:"btc-v1",state,rows,observer:before===null?observerHealth(state,row,now):null,before:rows.at(-1)?.slot??null,expiresAt,
  status:!tick?"MISSING":now>expiresAt||now<tick.at?"STALE":row.missing.length?"PARTIAL":"FRESH",
  decision:"NO TRADE",reason:admission.reason,expectedNet:null,probability:null,downside:null,quantity:"0"};
}
