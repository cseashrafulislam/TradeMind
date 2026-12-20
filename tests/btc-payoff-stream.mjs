// In-memory driver for Python/Worker parity tests. Never calls the exchange.
import fs from "node:fs";
import {pathToFileURL} from "node:url";
import {recordPayoff,withReceipts,payoffStatus} from "../apps/worker/btc-payoff.mjs";
import report from "../docs/research/btc-payoff.json" with {type:"json"};
export function memory(){
 const db=new Map();
 return {db,get(k){
  if(Array.isArray(k))return new Map(k.filter(key=>db.has(key)).map(key=>[key,structuredClone(db.get(key))]));
  return structuredClone(db.get(k));
 },put(values){for(const [k,v] of Object.entries(values))db.set(k,structuredClone(v));},
 list({start,end,limit}){return new Map([...db].filter(([k])=>k>=start&&k<end).sort(([a],[b])=>a.localeCompare(b)).slice(0,limit));}};
}
export async function stream(archive){
 const storage=memory();
 const {state,rows}=archive;state.modelDigest=report.model.source;
 for(const r of rows){
  r.modelDigest=state.modelDigest;
  if(r.sources.contract)r.sources.contract.data=report.model.contract;
  storage.put({["btc-net-v2:hour:"+String(r.h).padStart(14,"0")]:r,"btc-net-v2:state":{...state,last:r.h}});
  await recordPayoff(storage,r.scheduled,()=>r.recordedAt);
 }
 const pages=[];
 for(let j=0;j<rows.length;j+=96)pages.push(...(await withReceipts(storage,{state,rows:rows.slice(j,j+96)})).rows);
 const status=await payoffStatus(storage,state,state.end+3600000);
 if(status.issued!==270||status.settled!==270||status.status!=="COMPLETE")throw Error("Incomplete stream");
 return {...archive,rows:pages};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 process.stdout.write(JSON.stringify(await stream(JSON.parse(fs.readFileSync(0,"utf8")))));
