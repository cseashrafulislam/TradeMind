// Export only the frozen, already authenticated candle archive. No network requests.
import fs from "node:fs";
import path from "node:path";
import {dailySeries,START,END} from "./portfolio-research.mjs";
import {UNIVERSE,AS_OF} from "./swing-robustness.mjs";
const [,,dir,out]=process.argv;
if(!dir||!out)throw Error("Usage: node --experimental-strip-types scripts/multi-timeframe-data.mjs ARCHIVE_DIR OUTPUT_JSON");
const s=JSON.parse(fs.readFileSync(path.join(dir,"github-verified-summary.json"),"utf8"));
if(s.asOf!==AS_OF||!Array.isArray(s.coins)||s.coins.length!==UNIVERSE.length||new Set(s.coins.map(c=>c.symbol)).size!==UNIVERSE.length||s.coins.some(c=>c.status!=="COMPLETE"))throw Error("Complete verified archive required");
const symbols={},fourHour={};
for(const symbol of UNIVERSE){
 const raw=JSON.parse(fs.readFileSync(path.join(dir,symbol+"-candles.json"),"utf8"));
 const src=dailySeries(raw,s.coins.find(c=>c.symbol===symbol)?.historySha256);
 const volume=new Map();
 for(const b of raw.candles){const d=Math.floor(b.ts/86400000)*86400000;volume.set(d,(volume.get(d)??0)+b.volume);}
 symbols[symbol]={feeBps:src.feeBps,sourceHash:src.digest,bars:[...src.bars.values()].map(b=>({...b,volume:volume.get(b.ts)}))};
 fourHour[symbol]=raw.candles;
}
fs.writeFileSync(out,JSON.stringify({schema:"VERIFIED_SPOT_DAILY_V1",mtfSchema:"VERIFIED_SPOT_4H_DAILY_V1",asOf:AS_OF,start:START,end:END,symbols,fourHour})+"\n");
console.log("Verified 4H archive and daily aggregates:",Object.keys(symbols).length);
