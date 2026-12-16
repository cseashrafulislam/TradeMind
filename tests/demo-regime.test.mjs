import test from "node:test";
import assert from "node:assert/strict";
import {marketRegime} from "../apps/worker/demo-regime.mjs";
const now=Date.UTC(2026,0,2,12);
function bars(slope){return Array.from({length:360},(_,i)=>{const close=100+i*slope;return {ts:now-(360-i)*60000,open:close,high:close+.1,low:close-.1,close,volume:100};});}
test("regime only uses closed contiguous candles and gates mixed or abnormal markets",()=>{
 assert.equal(marketRegime(bars(.01),now).direction,"buy");
 assert.equal(marketRegime(bars(-.01),now).direction,"sell");
 assert.equal(marketRegime(bars(0),now).name,"SIDEWAYS");
 const abnormal=bars(.01);for(const b of abnormal.slice(-60)){b.high=b.close+5;b.low=b.close-5;}
 assert.equal(marketRegime(abnormal,now).name,"HIGH_VOLATILITY");
 const missing=bars(.01);missing.splice(100,1);assert.equal(marketRegime(missing,now).name,"DATA_UNAVAILABLE");
});
