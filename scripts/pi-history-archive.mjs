// Card-free, private GitHub Release storage. GITHUB_TOKEN is used only by gh.
// Immutable versioned snapshots; retain previous verified snapshot for recovery.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {gzipSync,gunzipSync} from "node:zlib";
import {get,piInstrument,downloadAvailable} from "./download-pi-history.mjs";
import {normalizePage} from "./download-futures-history.mjs";
const minute=60000,day=86400000,tag="pi-history-v1",symbol="PIUSDT";
export const initialDays=180,retentionDays=365;
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const integer=x=>Number.isSafeInteger(x)&&x>=0&&x%minute===0;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export function validateArchive(data,category){
 const b=data?.candles,source=data?.source;
 if(data?.symbol!==symbol||data.category!==category||!source||!integer(source.start)||!integer(source.end)||source.start>=source.end||!Array.isArray(b)||b.length!==(source.end-source.start)/minute||b.length>retentionDays*1440||!b.every((x,j)=>x&&x.ts===source.start+j*minute&&[x.open,x.high,x.low,x.close].every(v=>typeof v==="number"&&Number.isFinite(v)&&v>0)&&x.high>=Math.max(x.open,x.close)&&x.low<=Math.min(x.open,x.close)&&Number.isFinite(x.volume)&&x.volume>=0))throw Error("Invalid archive or candle gap");
 return data;
}
export async function syncHistory(market,prior,{fetcher=fetch,now=Date.now(),pause=sleep,bootstrapDays=initialDays,keepDays=retentionDays}={}){
 if(!["SPOT","FUTURES"].includes(market)||!Number.isInteger(bootstrapDays)||bootstrapDays<1||bootstrapDays>keepDays||keepDays>retentionDays)throw Error("Invalid sync configuration");
 const category=market==="SPOT"?"SPOT":"USDT-FUTURES",end=Math.floor(now/minute)*minute,cutoff=end-keepDays*day,instrument=await piInstrument(market,fetcher);
 let data,added=0,reused=0;
 if(prior){
  validateArchive(prior,category);
  if(prior.source.end>end)throw Error("Archive is ahead of closed market time");
  // Never skip unknown gaps, even after a long offline period. A stale archive
  // beyond retention needs an explicitly reviewed reset rather than silent loss.
  if(prior.source.end<cutoff)throw Error("Archive older than retention; manual recovery required");
  const retained=prior.candles.filter(b=>b.ts>=cutoff);reused=retained.length;
  const incoming=[];
  for(let at=prior.source.end;at<end;){
   const next=Math.min(end,at+98*minute);
   const raw=await get("/api/v3/market/history-candles",{category,symbol,interval:"1m",type:"market",startTime:at-1,endTime:next,limit:100},fetcher);
   incoming.push(...normalizePage(raw,at,next));at=next;await pause(100);
  }
  added=incoming.length;
  const candles=retained.concat(incoming);
  if(!candles.length)throw Error("No usable archive candles");
  data={symbol,category,instrument,candles,source:{...prior.source,start:candles[0].ts,end,downloadedAt:now,boundary:"ROLLING_INCREMENTAL",initialBoundary:prior.source.initialBoundary||prior.source.boundary}};
 }else{
  data=await downloadAvailable(category,instrument,end,fetcher,pause,now,end-bootstrapDays*day);
  added=data.candles.length;
 }
 data.source={...data.source,reusedCandles:reused,newCandles:added,retentionDays:keepDays};
 return validateArchive(data,category);
}
export function archiveName(market,data,bytes){
 return market.toLowerCase()+"-"+data.source.end+"-"+digest(bytes)+".json.gz";
}
export function readSnapshot(market,name,bytes){
 const re=new RegExp("^"+market.toLowerCase()+"-(\\d+)-([a-f0-9]{64})\\.json\\.gz$"),m=name.match(re);
 if(!m||digest(bytes)!==m[2])throw Error("Archive checksum mismatch");
 const data=validateArchive(JSON.parse(gunzipSync(bytes,{maxOutputLength:256*1024*1024}).toString("utf8")),market==="SPOT"?"SPOT":"USDT-FUTURES");
 if(data.source.end!==Number(m[1]))throw Error("Archive timestamp mismatch");
 return data;
}
function gh(args){return execFileSync("gh",args,{encoding:"utf8",stdio:["ignore","pipe","pipe"],maxBuffer:4*1024*1024});}
function releaseAssets(){
 return JSON.parse(gh(["release","view",tag,"--json","assets"])).assets;
}
function ensureRelease(){
 try{return releaseAssets();}
 catch(e){
  const msg=String(e.stderr||"");
  if(!/release not found|HTTP 404/i.test(msg))throw Error("Cannot inspect private history release: "+msg.slice(0,500));
  gh(["release","create",tag,"--target",process.env.GITHUB_SHA,"--prerelease","--title","Private PIUSDT rolling history","--notes","Machine-managed compressed public market candles. Do not edit or delete current assets. No orders."]);
  return releaseAssets();
 }
}
export async function archiveMarket(market,out){
 if(!process.env.GH_TOKEN||!process.env.GITHUB_SHA||!process.env.GITHUB_REPOSITORY)throw Error("Run persistent archive with repository GitHub Actions token");
 const repo=JSON.parse(gh(["api","repos/"+process.env.GITHUB_REPOSITORY]));
 if(repo.private!==true)throw Error("Refusing to persist archive to a non-private repository");
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),"tm-history-"));
 try{
  const assets=ensureRelease(),re=new RegExp("^"+market.toLowerCase()+"-(\\d+)-[a-f0-9]{64}\\.json\\.gz$");
  const versions=assets.filter(x=>re.test(x.name)).sort((a,b)=>Number(b.name.match(re)[1])-Number(a.name.match(re)[1])||b.name.localeCompare(a.name));
  let prior=null;
  if(versions.length){
   const latest=versions[0].name;
   gh(["release","download",tag,"--pattern",latest,"--dir",temp]);
   prior=readSnapshot(market,latest,fs.readFileSync(path.join(temp,latest)));
  }
  const data=await syncHistory(market,prior);
  if(!prior||data.source.newCandles>0||data.source.start!==prior.source.start){
   const bytes=gzipSync(JSON.stringify(data)),name=archiveName(market,data,bytes),file=path.join(temp,name);
   fs.writeFileSync(file,bytes,{flag:"wx"});
   gh(["release","upload",tag,file]);
   // Verify remote bytes before pruning older snapshots. Never clobber current.
   const verify=path.join(temp,"verify");fs.mkdirSync(verify);
   gh(["release","download",tag,"--pattern",name,"--dir",verify]);
   readSnapshot(market,name,fs.readFileSync(path.join(verify,name)));
   // Retain one preceding snapshot for recovery; delete only own recognized assets.
   for(const old of versions.slice(1))gh(["release","delete-asset",tag,old.name,"--yes"]);
  }
  fs.writeFileSync(out,JSON.stringify(data),{flag:"wx"});
  console.log(market+" history: "+data.candles.length+" candles, reused "+data.source.reusedCandles+", downloaded "+data.source.newCandles);
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href){
 const [market,out]=process.argv.slice(2);
 if(!["SPOT","FUTURES"].includes(market)||!out||fs.existsSync(out))throw Error("Usage: pi-history-archive SPOT|FUTURES new-output.json");
 await archiveMarket(market,out);
}
