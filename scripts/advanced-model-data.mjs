// Convert the previously verified 4H archive once; no requests or credentials.
import fs from "node:fs";
import path from "node:path";
import {dailySeries,START,END} from "./portfolio-research.mjs";
import {UNIVERSE,AS_OF} from "./swing-robustness.mjs";
const [,,directory,output]=process.argv;
if(!directory||!output)throw Error("Usage: node --experimental-strip-types scripts/advanced-model-data.mjs ARCHIVE_DIR DAILY_JSON");
const summary=JSON.parse(fs.readFileSync(path.join(directory,"github-verified-summary.json"),"utf8"));
if(summary.asOf!==AS_OF||summary.coins.length!==UNIVERSE.length||summary.coins.some(c=>c.status!=="COMPLETE")||new Set(summary.coins.map(c=>c.symbol)).size!==UNIVERSE.length)throw Error("Verified archive required");
const symbols=Object.fromEntries(UNIVERSE.map(symbol=>{
 const raw=JSON.parse(fs.readFileSync(path.join(directory,symbol+"-candles.json"),"utf8"));
 const s=dailySeries(raw,summary.coins.find(c=>c.symbol===symbol)?.historySha256);
 const volume=new Map();
 for(const bar of raw.candles){const d=Math.floor(bar.ts/86400000)*86400000;volume.set(d,(volume.get(d)??0)+bar.volume);}
 const bars=[...s.bars.values()].map(b=>({...b,volume:volume.get(b.ts)}));
 return [symbol,{feeBps:s.feeBps,sourceHash:s.digest,bars}];
}));
fs.writeFileSync(output,JSON.stringify({schema:"VERIFIED_SPOT_DAILY_V1",asOf:AS_OF,start:START,end:END,symbols})+"\n");
console.log("Verified and aggregated "+Object.keys(symbols).length+" symbols.");
