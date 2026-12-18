import {ema,atr,aggregateClosed} from "../../packages/strategy/src/index.ts";
// Deterministic regime classifier; intentionally not a fitted HMM or a price predictor.
export function marketRegime(bars,now){
 const out=(name,direction=null)=>({name,direction,asOf:now});
 if(!Array.isArray(bars)||bars.length<330||bars.some((b,j)=>!Number.isSafeInteger(b.ts)||b.ts%60000||b.ts+60000>now||(j&&b.ts-bars[j-1].ts!==60000)||![b.open,b.high,b.low,b.close].every(x=>Number.isFinite(x)&&x>0)||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close))||now-bars.at(-1).ts-60000>120000)return out("DATA_UNAVAILABLE");
 const last=bars.at(-1).close,short=atr(bars.slice(-60))/last,reference=atr(bars.slice(0,-60))/last;
 if(!Number.isFinite(short)||!Number.isFinite(reference)||reference<=0)return out("DATA_UNAVAILABLE");
 if(short>reference*2.5||short>.015)return out("HIGH_VOLATILITY");
 const trends=[5,15].map(n=>aggregateClosed(bars,n).map(b=>b.close));
 if(trends.some(v=>v.length<21))return out("DATA_UNAVAILABLE");
 const slopes=trends.map(v=>ema(v,9)/ema(v,21)-1);
 if(slopes.every(x=>x>.0002))return out("BULLISH","buy");
 if(slopes.every(x=>x<-.0002))return out("BEARISH","sell");
 return out("SIDEWAYS");
}
