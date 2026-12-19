import Decimal from "decimal.js";
import {ids,headlines,calendar} from "./events.mjs";
const bit="https://api.bitget.com/api/",cg="https://api.coingecko.com/api/v3/",hour=3600000;
const D=x=>new Decimal(x);
const requireValue=x=>{if(!x)throw Error("INVALID_DATA");};
function num(x){
 requireValue((typeof x==="number"||typeof x==="string"&&x.trim())&&Number.isFinite(+x));
 return +x;
}
function pos(x){requireValue(num(x)>0);return +x;}
function recent(x,now,age){
 const t=pos(x);
 requireValue(Number.isSafeInteger(t)&&t<=now&&now-t<=age);
 return t;
}
export function book(data,now){
 const at=recent(data.ts,now,15000);
 function side(rows,sign){
  requireValue(Array.isArray(rows)&&rows.length>=2&&rows.length<=15);
  let total=D(0),largest=D(0),last,remaining=D(100),qty=D(0);
  for(const [p,q] of rows){
   pos(p);pos(q);
   const price=D(p),value=price.mul(q);
   requireValue(!last||price.minus(last).mul(sign).gt(0));
   total=total.plus(value);largest=Decimal.max(largest,value);
   const take=Decimal.min(remaining,value);
   qty=qty.plus(take.div(price));remaining=remaining.minus(take);last=price;
  }
  return {price:pos(rows[0][0]),depth:total.toFixed(),wall:+largest.div(total),vwap:remaining.isZero()?+D(100).div(qty):null};
 }
 const bid=side(data.b,-1),ask=side(data.a,1);
 requireValue(ask.price>bid.price&&[+ask.depth,+bid.depth].every(Number.isFinite));
 const mid=(bid.price+ask.price)/2;
 return {at,bid,ask,spreadBps:10000*(ask.price-bid.price)/mid,
  imbalance:+D(bid.depth).minus(ask.depth).div(D(bid.depth).plus(ask.depth)),
  sweep100Bps:ask.vwap&&bid.vwap?10000*(ask.vwap-bid.vwap)/mid:null,
  concentrated:Math.max(bid.wall,ask.wall)>.5};
}
export function trades(data,now){
 requireValue(Array.isArray(data)&&data.length>0&&data.length<=50);
 const seen=new Map();
 let buy=D(0),sell=D(0),first=now,at=0;
 for(const r of data){
  const ts=recent(r.ts,now,120000);
  requireValue(/^\d{1,32}$/.test(r.execId)&&typeof r.execId==="string"&&["buy","sell"].includes(r.side));
  pos(r.price);pos(r.size);
  const key=[ts,r.price,r.size,r.side].join(":");
  if(seen.has(r.execId)){requireValue(seen.get(r.execId)===key);continue;}
  seen.set(r.execId,key);
  const notional=D(r.price).mul(r.size);
  if(r.side==="buy")buy=buy.plus(notional);
  else sell=sell.plus(notional);
  first=Math.min(first,ts);at=Math.max(at,ts);
 }
 recent(at,now,15000);
 return {first,at,count:seen.size,buy:buy.toFixed(),sell:sell.toFixed(),imbalance:+buy.minus(sell).div(buy.plus(sell)),
  notionalPerSecond:at>first?+buy.plus(sell).mul(1000).div(at-first):null};
}
function positioning(rows,now){
 const r=rows.reduce((a,b)=>+b.ts>+a.ts?b:a);
 const at=recent(r.ts,now,2*hour);
 requireValue(Math.abs(num(r.longRatio)+num(r.shortRatio)-1)<.002&&+r.longRatio>=0&&+r.shortRatio>=0);
 return {at,longShare:+r.longRatio,shortShare:+r.shortRatio,ratio:pos(r.longShortRatio)};
}
function fundamentals(rows,now){
 const byId={};
 for(const x of rows){
  if(ids[x.symbol.toUpperCase()]!==x.id)continue;
  const at=recent(Date.parse(x.last_updated),now,hour);
  const cap=pos(x.market_cap),float=pos(x.circulating_supply),fdv=x.fully_diluted_valuation==null?null:pos(x.fully_diluted_valuation);
  byId[x.id]={at,cap,fdv,float,total:x.total_supply==null?null:pos(x.total_supply),max:x.max_supply==null?null:pos(x.max_supply),floatToFDV:fdv?cap/fdv:null};
 }
 requireValue(byId.bitcoin&&byId.ethereum);
 return byId;
}
function bitcoin(x,now){
 const a=x.data,b=a.largest_transaction_24h;
 requireValue(x.context.code===200&&/^[a-f0-9]{64}$/.test(b.hash));
 return {at:recent(Date.parse(x.context.cache.since.replace(" ","T")+"Z"),now,2*hour),height:pos(a.best_block_height),
  transactions24h:pos(a.transactions_24h),addresses:pos(a.hodling_addresses),issuanceSats24h:pos(a.inflation_24h),
  largest24h:{hash:b.hash,usd:pos(b.value_usd),direction:"UNKNOWN"}};
}
function dollar(html,now){
 const date=html.match(/Release Date:\s*([A-Za-z]+ \d+, \d{4})/)?.[1];
 const cells=html.match(/1\) BROAD\s*<\/th>([\s\S]{1,650}?)<\/tr>/i)?.[1]??"";
 const values=[...cells.matchAll(/<td [^>]*>\s*(\d+\.\d+)\s*<\/td>/gi)].map(r=>pos(r[1]));
 requireValue(values.length>=2&&date&&Date.parse(date+" UTC")<=now&&now-Date.parse(date+" UTC")<12*24*hour);
 return {releaseDate:date,last:values.at(-1),withinWeek:values.at(-1)/values[0]-1};
}
function stable(rows,now){
 const r=rows.at(-1),prev=rows.at(-2),at=recent(num(r.date)*1000,now,48*hour);
 requireValue(at-num(prev.date)*1000===24*hour);
 const usd=pos(r.totalCirculatingUSD.peggedUSD);
 return {at,usd,changeUSD:usd-pos(prev.totalCirculatingUSD.peggedUSD)};
}
const fed="https://www.federalreserve.gov/",bls="https://www.bls.gov/";
export function requests(market,symbols,slot){
 const jobs=[];
 function add(key,url,parse,ttl=0,text=false,events=false){
  jobs.push({key,url,parse,ttl,text,events});
 }
 for(const [key,url,source=key] of [
  ["bitget",bit+"v2/public/annoucements?language=en_US"],["delist",bit+"v2/public/annoucements?language=en_US&annType=symbol_delisting","bitget"],
  ["list",bit+"v2/public/annoucements?language=en_US&annType=coin_listings","bitget"],
  ["press","https://www.coindesk.com/arc/outboundfeeds/rss/"],["fed",fed+"feeds/press_monetary.xml"],
  ["cpi",bls+"feed/cpi.rss"],["jobs",bls+"feed/empsit.rss"],["sec","https://www.sec.gov/news/pressreleases.rss"]
 ])add(key,url,(x,t)=>headlines(source,x,t),0,source!=="bitget",true);
 add("bls",bls+"schedule/news_release/bls.ics",(x,t)=>calendar("bls",x,t),6*hour,true);
 add("fomc",fed+"monetarypolicy/fomccalendars.htm",(x,t)=>calendar("fomc",x,t),6*hour,true);
 add("dollar",fed+"releases/h10/current/",dollar,6*hour,true);
 add("fundamentals",cg+"coins/markets?vs_currency=usd&ids="+Object.values(ids).join(","),fundamentals,hour);
 add("global",cg+"global",(x,t)=>({at:recent(num(x.data.updated_at)*1000,t,2*hour),btcDominancePct:pos(x.data.market_cap_percentage.btc)}),hour);
 add("attention",cg+"search/trending",x=>{
  requireValue(x.coins.length>0);
  return {untrusted:true,ids:x.coins.filter(c=>ids[c.item.symbol.toUpperCase()]===c.item.id).map(c=>c.item.id).slice(0,15)};
 },hour);
 add("btcChain","https://api.blockchair.com/bitcoin/stats",bitcoin,hour);
 add("stableSupply","https://stablecoins.llama.fi/stablecoincharts/all",stable,12*hour);
 add("tvl","https://api.llama.fi/v2/chains",rows=>Object.fromEntries(["Ethereum","Solana","Bitcoin"].map(n=>[n,pos(rows.find(r=>r.name===n)?.tvl)])),6*hour);
 add("ethRevenue","https://api.llama.fi/summary/fees/ethereum?dataType=dailyRevenue",(x,t)=>{
  const [ts,usd]=x.totalDataChart.at(-1);requireValue(x.name==="Ethereum");
  return {at:recent(ts*1000,t,48*hour),usd:num(usd)};
 },12*hour);
 add("btcDev","https://api.github.com/repos/bitcoin/bitcoin/commits?per_page=5",(x,t)=>{
  requireValue(/^[0-9a-f]{40}$/.test(x[0].sha));
  return {revision:x[0].sha,at:recent(Date.parse(x[0].commit.committer.date),t,30*24*hour)};
 },12*hour);
 const cat=market==="SPOT"?"SPOT":"USDT-FUTURES";
 for(const symbol of symbols){
  requireValue(/^[A-Z0-9]{2,24}USDT$/.test(symbol));
  const params="?category="+cat+"&symbol="+symbol+"&limit=";
  add("book:"+symbol,bit+"v3/market/orderbook"+params+"15",book);
  add("flow:"+symbol,bit+"v3/market/fills"+params+"50",trades);
  if(Object.hasOwn(ids,symbol.slice(0,-4)))add("venue:"+symbol,"https://data-api.binance.vision/api/v3/ticker/24hr?symbol="+symbol,(x,t)=>{
   requireValue(x.symbol===symbol);
   return {at:recent(x.closeTime,t,60000),last:pos(x.lastPrice),change24h:num(x.priceChangePercent)/100};
  });
 }
 // One ratio request per Futures pass. Never retry a rate-limited endpoint within a pass.
 if(market==="FUTURES"&&symbols.length){
  const symbol=symbols[Math.floor(slot/2)%symbols.length];
  add("ratio:"+symbol,bit+"v2/mix/market/long-short?symbol="+symbol+"&period=1h",positioning);
 }
 return jobs;
}
export async function readSource(job,fetcher=fetch,clock=Date.now){
 const response=await fetcher(job.url,{redirect:"error",signal:AbortSignal.timeout(6500),headers:{"User-Agent":"TradeMind/1.0 (market research)"}});
 if(!response.ok){await response.body?.cancel();throw Error("HTTP_"+response.status);}
 const reader=response.body.getReader(),decoder=new TextDecoder();
 let length=0,raw="";
 for(;;){
  const {done,value}=await reader.read();
  if(done)break;
  length+=value.byteLength;
  if(length>(job.key==="stableSupply"?2200000:600000)){await reader.cancel();throw Error("OVERSIZE");}
  raw+=decoder.decode(value,{stream:true});
 }
 raw+=decoder.decode();
 let x=job.text?raw:JSON.parse(raw);
 if(job.url.startsWith(bit)){
  if(x.code!=="00000")throw Error(x.code==="429"?"HTTP_429":"BITGET_ERROR");
  x=x.data;
 }
 const ingestedAt=clock(),data=job.parse(x,ingestedAt);
 return {url:job.url,ingestedAt,data};
}
