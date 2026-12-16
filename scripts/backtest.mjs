import fs from "node:fs";
import {replay,replayBatch} from "../packages/strategy/src/replay.mjs";
const [file,capital="10",spreadBps="20",minOrder="1",precision="6",volume="1000000"]=process.argv.slice(2);
if(!file){console.error("Usage: npm run backtest -- candles.json [capital] [spread bps] [minimum USDT] [quantity precision] [assumed 24h volume]");process.exit(1);}
const input=JSON.parse(fs.readFileSync(file,"utf8")),options={capital,spreadBps,minOrder,precision,volume};
console.log(JSON.stringify(Array.isArray(input)?replayBatch(input,options):replay(input,options),null,2));
