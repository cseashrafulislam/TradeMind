// Public observation only. Separate keys, one frozen window, no order interface.
import {book,readSource} from "./context-sources.mjs";
import report from "../../docs/research/btc-net-v2.json" with {type:"json"};
const H=3600000,day=24*H,version="btc-net-v2",stateKey=version+":state";
const prefix=version+":hour:",key=t=>prefix+String(t).padStart(14,"0");
const bit="https://api.bitget.com/api/v2/mix/market/",symbol="BTCUSDT";
const contractKeys=["symbol","symbolType","symbolStatus","quoteCoin","fundInterval","minTradeNum","minTradeUSDT","sizeMultiplier","priceEndStep","pricePlace","maxOrderQty","maxMarketOrderQty","takerFeeRate"];
function must(ok){if(!ok)throw Error("INVALID_BTC_INPUT");}
const valid=x=>typeof x==="string"&&/^\d+(\.\d+)?$/.test(x)&&Number.isFinite(+x);
export function hourBar(data,t,source){
 must(Array.isArray(data));
 const items=data.filter(r=>Array.isArray(r)&&Number(r[0])===t);
 must(items.length===1);
 const x=items[0],b=[t,...x.slice(1,6)];
 must(b.length===6&&b.slice(1).every(valid)&&+b[3]>0&&+b[2]>=Math.max(+b[1],+b[4])&&
  +b[3]<=Math.min(+b[1],+b[4])&&+b[5]>=0);
 if(source!=="mark")must(+b[5]>0);
 if(source==="reference"){
  must(x[6]===t+H-1&&Number.isSafeInteger(x[8])&&x[8]>0&&valid(x[9])&&+x[9]<=+b[5]);
  return {t,close:b[4],volume:b[5],trades:x[8],takerBuy:x[9]};
 }
 return b;
}
function terms(data){
 const items=data.filter(v=>v.symbol===symbol);
 must(items.length===1);
 const i=items[0];
 must(i.symbolType==="perpetual"&&i.symbolStatus==="normal"&&i.quoteCoin==="USDT"&&Number(i.fundInterval)===8);
 must(contractKeys.slice(4).every(k=>valid(String(i[k]))));
 return Object.fromEntries(contractKeys.map(k=>[k,i[k]]));
}
export async function captureHour(storage,scheduled,observation,fetcher=fetch,clock=Date.now){
 const h=Math.floor(scheduled/H)*H,t=h-H,now=clock();
 if(!Number.isSafeInteger(scheduled)||scheduled%H<900000||scheduled>now||now>=h+H-60000)return;
 const prior=await storage.get(stateKey);
 if(prior&&(prior.modelDigest!==report.modelDigest||h<=prior.last||h>prior.end||prior.attempt===observation.slot))return;
 const first=prior?.first??Math.ceil(h/day)*day;
 const state=prior??{version,modelDigest:report.modelDigest,first,start:first+8*day,end:first+98*day,
  count:0,last:first,failures:0,missed:0};
 if(t<first){if(!prior)await storage.put({[stateKey]:state});return;}
 const request=(key,url,parse)=>readSource({key,url,parse},fetcher,clock);
 const pair="?symbol=BTCUSDT&productType=USDT-FUTURES";
 const args=pair+"&granularity=1H&limit=3&endTime="+h;
 const jobs={
  market:request("market",bit+"history-candles"+args,x=>hourBar(x,t,"market")),
  mark:request("mark",bit+"history-mark-candles"+args,x=>hourBar(x,t,"mark")),
  reference:request("reference","https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=1h&limit=1&startTime="+t+"&endTime="+(h-1),x=>hourBar(x,t,"reference"))
 };
 if(h>=state.start&&h<state.end&&h%(8*H)===0){
  jobs.contract=request("contract",bit+"contracts"+pair,terms);
  // Only a book observed during this scheduled slot can contribute to this decision.
  jobs.book=observation.sources?.book?.data?Promise.resolve(observation.sources.book):
   request("book","https://api.bitget.com/api/v3/market/orderbook?category=USDT-FUTURES&symbol=BTCUSDT&limit=15",book);
 }
 const sources={},missing=[];
 await Promise.all(Object.entries(jobs).map(async ([name,promise])=>{
  try{const {ingestedAt,data}=await promise;sources[name]={ingestedAt,data};}
  catch{missing.push(name);}
 }));
 const at=clock(),q=sources.book?.data;
 if(q&&(!(q.sweep100Bps>0)||at-q.at>15000||q.at>at))missing.push("BOOK_STALE_OR_SHALLOW");
 if(at>=h+H-60000||at<scheduled||Object.values(sources).some(s=>s.ingestedAt<scheduled||s.ingestedAt>at))missing.push("TIMING");
 const next={...state,attempt:observation.slot,checkedAt:at,missing:missing.sort()};
 if(missing.length){
  next.failures++;next.lastFailure={h,at,missing:next.missing};
  await storage.put({[stateKey]:next});return;
 }
 next.count++;next.missed+=(h-state.last)/H-1;next.last=h;
 await storage.put({[stateKey]:next,[key(h)]:{h,scheduled,recordedAt:at,sources,modelDigest:state.modelDigest}});
}
export async function netStatus(storage,now){
 const s=await storage.get(stateKey);
 if(!s)return null;
 const expected=Math.max(0,(Math.min(s.end,Math.floor((now-900000)/H)*H)-s.first)/H);
 const status=s.modelDigest!==report.modelDigest?"VERSION_MISMATCH":s.missed?"GAP":
  s.last===s.end?"COMPLETE":now>=s.end+H?"INCOMPLETE":s.missing?.length?"SOURCE_BLOCK":
  expected>s.count+1?"LATE":now<s.start?"WARMUP":"COLLECTING";
 return {...s,status,expected};
}
export async function netPage(storage,before,now=Date.now()){
 if(before!==null&&(!/^\d{13}$/.test(before)||Number(before)%H))return null;
 const state=await netStatus(storage,now);
 const rows=[...(await storage.list({prefix,reverse:true,limit:96,...(before?{end:key(+before)}:{})})).values()];
 return {version,state,rows,before:rows.length===96?rows.at(-1).h:null,decision:"NO TRADE"};
}
