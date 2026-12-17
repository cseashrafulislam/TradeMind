// Public discovery and bounded private archives; no trading or model deployment.
import fs from "node:fs";
import path from "node:path";
import {archivedSymbols,archiveMarket} from "./pi-history-archive.mjs";
import {discoverOpportunities} from "../apps/worker/opportunity.mjs";
export function researchCohort(existing,ranked,limit=2){
 if(existing.length>limit)throw Error("Existing cohort exceeds research resource bound");
 const result=[...new Set(existing)];
 // Add at most one new coin per market per weekly run. No silent eviction.
 const next=ranked.find(x=>x.symbol!=="PIUSDT"&&!result.includes(x.symbol));
 if(result.length<limit&&next)result.push(next.symbol);
 return result;
}
async function main(){
 const out=process.argv[2];if(!out)throw Error("Specify new output directory");
 fs.mkdirSync(out,{recursive:true});
 const report={markets:{},decision:"RESEARCH_ONLY"};
 for(const market of ["SPOT","FUTURES"]){
  const entry={state:"UNAVAILABLE",coins:[]};report.markets[market]=entry;
  try{
   const d=await discoverOpportunities(market);
   entry.shortlist=d.items;entry.checkedAt=d.checkedAt;
   const cohort=researchCohort(archivedSymbols(market),d.items);
   for(const symbol of cohort){
    const filename=market.toLowerCase()+"-"+symbol+".json";
    const coin={symbol,state:"DATA_UNAVAILABLE",file:filename};entry.coins.push(coin);
    try{await archiveMarket(market,path.join(out,filename),{expectedSymbol:symbol,bootstrapDays:60});coin.state="SYNCED";}
    catch(e){coin.error=String(e.message).slice(0,500);}
   }
   entry.state=entry.coins.every(c=>c.state==="SYNCED")?"SYNCED":"PARTIAL";
  }catch(e){entry.error=String(e.message).slice(0,500);}
 }
 fs.writeFileSync(path.join(out,"discovery.json"),JSON.stringify(report,null,2),{flag:"wx"});
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href)await main();
