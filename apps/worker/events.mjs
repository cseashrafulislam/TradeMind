// Fixed publishers only. Feed markup and URLs are untrusted, never rendered or followed.
const H=3600000,day=24*H;
export const ids={BTC:"bitcoin",ETH:"ethereum",SOL:"solana",PI:"pi-network",XRP:"ripple",BNB:"binancecoin",ADA:"cardano",
 DOGE:"dogecoin",LINK:"chainlink",AVAX:"avalanche-2",DOT:"polkadot",LTC:"litecoin",TRX:"tron",BCH:"bitcoin-cash",SUI:"sui",HYPE:"hyperliquid"};
const names={bitcoin:"BTC",ethereum:"ETH",ether:"ETH",solana:"SOL","pi network":"PI",dogecoin:"DOGE",chainlink:"LINK",
 polkadot:"DOT",litecoin:"LTC",hyperliquid:"HYPE","bitcoin cash":"BCH"};
export function resolve(title){
 const tokens=new Set();
 const rest=title.replace(/\b(bitcoin cash|bitcoin|ether(?:eum)?|solana|pi network|dogecoin|chainlink|polkadot|litecoin|hyperliquid)\b/gi,x=>{
  tokens.add(names[x.toLowerCase()]);return " ";
 });
 for(const match of rest.matchAll(/(?:\$([A-Z0-9]{2,16})\b|\b([A-Z0-9]{2,16})\/?USDT\b|\(([A-Z0-9]{2,16})\)|\b(BTC|ETH|XRP|BNB|DOGE|AVAX|LTC|BCH|TRX|ADA|SOL)\b)/g)){
  const code=match.slice(1).find(Boolean);
  if(Object.hasOwn(ids,code))tokens.add(code);
 }
 return [...tokens].sort().map(t=>ids[t]);
}
const patterns=[
 ["SECURITY",/\b(hack(?:s|ed|ing)?|exploit\w*|breach|stolen|theft|drained|depeg\w*)\b/i],
 ["DELISTING",/delist|remove .*trading pair/i],["UNLOCK",/token unlock|vesting|unlock.*token/i],
 ["ETF",/\bETF[s]?\b|exchange.traded fund/i],["REGULATION",/\bSEC\b|regulat|lawsuit|sanctions?|legislation|court ruling/i],
 ["GEOPOLITICAL",/\b(war|ceasefire|missile|invasion|tariffs?|airstrike)\b/i],
 ["PARTNERSHIP",/partners? with|partnership|collaborat/i],["BURN",/\bburn(s|ed|ing)?\b/i],
 ["UPGRADE",/upgrade|hard fork|mainnet|testnet|migration/i],["LISTING",/\blist(s|ed|ing)?\b|launch.*trading/i],
 ["DEVELOPMENT",/launch|release|integration|protocol|roadmap|proposal/i]
];
const host={bitget:"www.bitget.com",press:"www.coindesk.com",fed:"www.federalreserve.gov",sec:"www.sec.gov",cpi:"www.bls.gov",jobs:"www.bls.gov"};
const macro={fed:"MONETARY_POLICY",cpi:"CPI",jobs:"EMPLOYMENT"};
function clean(s){return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,"$1").replace(/&amp;/g,"&").replace(/&#39;|&apos;/g,"'").replace(/\s+/g," ").trim();}
function field(block,name){return clean(block.match(new RegExp("<"+name+">([\\s\\S]*?)</"+name+">","i"))?.[1]??"");}
export function headlines(source,raw,at){
 const list=source==="bitget"?raw.map(r=>[r.annTitle,r.annUrl,+r.cTime,r.annType]):
  raw.split(/<(?:item|entry)>/i).slice(1,51).map(b=>[field(b,"title"),field(b,"link")||b.match(/<link href="([^"]+)"/)?.[1],
   Date.parse(field(b,"pubDate")||field(b,"published"))]);
 const valid=[];
 for(const [title,link,publishedAt,type] of list){
  let url;
  try{url=new URL(link);}catch{continue;}
  if(url.origin!=="https://"+host[source]||url.username||url.password||url.pathname.length>380||typeof title!=="string"||!title.trim()||
     !Number.isSafeInteger(publishedAt)||publishedAt<=0||publishedAt>at)continue;
  const text=clean(title).slice(0,240),assetIds=resolve(text);
  const kind=macro[source]??(type==="symbol_delisting"?"DELISTING":patterns.find(([,re])=>re.test(text))?.[0]??"OTHER");
  const global=!!macro[source]||kind==="GEOPOLITICAL"||kind==="REGULATION"&&/crypto|digital asset|stablecoin/i.test(text);
  const rumor=/rumou?r|unconfirmed|reportedly|speculat|alleged|may |could |\?/i.test(text);
  const high=!!macro[source]||["SECURITY","DELISTING","GEOPOLITICAL","REGULATION"].includes(kind);
  const bad=/reject|denie[ds]|outflow|sell.off|loss|suspend|ban\b/i.test(text)||["SECURITY","DELISTING"].includes(kind);
  const good=/approv|inflow|adopt|partners? with/i.test(text)||["BURN","LISTING"].includes(kind);
  const durationHours=high?24:kind==="OTHER"?2:8;
  valid.push({source,url:url.origin+url.pathname,title:text,publishedAt,ingestedAt:at,kind,assetIds,relevance:global?"GLOBAL":assetIds.length?"ASSET":"UNRESOLVED",
   confidence:rumor?"RUMOR":source==="press"?"REPORTED":"OFFICIAL",severity:high?"HIGH":kind==="OTHER"?"LOW":"MEDIUM",
   sentiment:rumor||bad===good?"NEUTRAL":bad?"NEGATIVE":"POSITIVE",durationHours,expiresAt:publishedAt+durationHours*H});
 }
 if(!valid.length)throw Error("INVALID_FEED");
 return valid.filter(e=>at-e.publishedAt<2*day&&(source!=="sec"||e.assetIds.length||e.relevance==="GLOBAL"||e.kind==="ETF"));
}
export function mergeEvents(previous,incoming,now){
 const known=new Map(previous.filter(e=>now-e.publishedAt<2*day).map(e=>[e.url,e]));
 const changes=[];
 for(const e of incoming){
  const prior=known.get(e.url);
  if(prior?.title===e.title&&prior.publishedAt===e.publishedAt||prior&&prior.publishedAt>e.publishedAt)continue;
  const key=e.title.toLowerCase().replace(/[^a-z0-9]/g,"")||e.url;
  const duplicate=[...known.values()].find(v=>v.key===key&&v.url!==e.url&&Math.abs(v.publishedAt-e.publishedAt)<day);
  const row={...e,key,revision:(prior?.revision??0)+1,novelty:prior?"REVISION":duplicate?"DUPLICATE":"NEW"};
  known.set(e.url,row);changes.push(row);
 }
 const sorted=[...known.values()].sort((a,b)=>b.publishedAt-a.publishedAt),active=new Map();
 for(const e of sorted.slice(0,80)){
  if(e.expiresAt<=now||e.ingestedAt>now)continue;
  if(!active.has(e.key)||e.confidence==="OFFICIAL")active.set(e.key,e);
 }
 return {known:sorted.slice(0,80),active:[...active.values()],changes:changes.slice(0,60),overflow:sorted.length>80||changes.length>60};
}
// US-Eastern business releases are outside the DST switch hour. Convert with IANA offsets.
function eastern(y,m,d,h,min){
 const utc=Date.UTC(y,m-1,d,h,min),probe=Date.UTC(y,m-1,d,16);
 const local=Number(new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",hour:"numeric",hourCycle:"h23"}).format(probe));
 return utc+(16-local)*H;
}
export function calendar(source,raw,now){
 const events=[];
 if(source==="bls"){
  for(const b of raw.split("BEGIN:VEVENT").slice(1)){
   const title=b.match(/^SUMMARY:(Consumer Price Index|Employment Situation)\s*$/m)?.[1];
   const p=b.match(/DTSTART;TZID=(?:US-Eastern|America\/New_York):(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)00/);
   if(title&&p){
    const at=eastern(...p.slice(1).map(Number));
    events.push({title,at,from:at-H,to:at+2*H});
   }
  }
 }else{
  for(const section of raw.split(/(?=\d{4} FOMC Meetings)/)){
   const y=Number(section.match(/^(\d{4}) FOMC Meetings/)?.[1]);
   if(!y||y<new Date(now).getUTCFullYear()-1)continue;
   for(const p of section.matchAll(/fomc-meeting__month[^>]*><strong>([A-Za-z/]+)<\/strong>[\s\S]{0,300}?fomc-meeting__date[^>]*>(\d{1,2})-(\d{1,2})/g)){
    const m=new Date(p[1].split("/").at(-1)+" 1, 2000 UTC").getUTCMonth()+1;
    if(!m)continue;
    const d=Number(p[3]);
    events.push({title:"FOMC decision day",from:eastern(y,m,d,0,0),to:eastern(y,m,d+1,0,0)});
   }
  }
 }
 if(!events.length)throw Error("INVALID_CALENDAR");
 return {through:Math.max(...events.map(e=>e.to)),windows:events.filter(e=>e.to>=now&&e.from<=now+60*day).slice(0,16)};
}
