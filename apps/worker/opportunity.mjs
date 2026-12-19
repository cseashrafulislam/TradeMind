// Read-only market discovery. Snapshots are never order authorization.
import {adaptiveView} from "./adaptive.mjs";
import {admission} from "./admission.mjs";
import Decimal from "decimal.js";
import {getMarket,quote} from "./market.mjs";
import {spotInputs,spotCoverage} from "./demo-spot.mjs";
import {modelCoverage} from "./demo-ensemble.mjs";
const D=x=>new Decimal(x),positive=x=>x!=null&&x!==""&&Number.isFinite(Number(x))&&Number(x)>0;
const number=x=>x!=null&&x!==""&&Number.isFinite(Number(x));
const excluded=new Set(["USDC","USDT","DAI","FDUSD","TUSD","USDP","USDD","USD1","USDG","USDGO","PYUSD","USDE","USDS","RLUSD","EURC","EURT","EURS"]);
const validBase=b=>!excluded.has(b)&&!/(2L|2S|3L|3S|5L|5S|BULL|BEAR)$/.test(b);
export const snapshotMaxAge=45*60000;
export function rankOpportunities(market,instruments,tickers,now,limit=20){
 if(!["SPOT","FUTURES"].includes(market)||!Number.isInteger(limit)||limit<1||limit>20)throw Error("Invalid opportunity scope");
 const spot=market==="SPOT",cat="USDT-FUTURES",bySymbol=new Map(instruments.map(i=>[i.symbol,i])),coarse=[];
 for(const t of tickers){
  const i=bySymbol.get(t.symbol),base=String(t.symbol||"").slice(0,-4),ts=Number(t.ts);
  if(!i||!(/^[A-Z0-9]{2,24}USDT$/.test(t.symbol))||!validBase(base)||i.quoteCoin!=="USDT"||i.status!=="online"||!Number.isSafeInteger(ts)||ts>now||now-ts>15000||!number(i.takerFeeRate)||Number(i.takerFeeRate)<0||Number(i.takerFeeRate)>.01)continue;
  if(spot&&i.baseCoin!==base||!spot&&(i.category!==cat||t.category!==cat||i.type!=="perpetual"||i.instrumentType!=="crypto"||!number(t.fundingRate)||Math.abs(Number(t.fundingRate))>.001))continue;
  const bid=Number(spot?t.bidPr:t.bid1Price),ask=Number(spot?t.askPr:t.ask1Price),bidSize=Number(spot?t.bidSz:t.bid1Size),askSize=Number(spot?t.askSz:t.ask1Size),volume=Number(spot?t.quoteVolume:t.turnover24h);
  const spread=(ask-bid)/bid,depth=Math.min(bid*bidSize,ask*askSize);
  if(![bid,ask,bidSize,askSize,volume,depth].every(x=>Number.isFinite(x)&&x>0)||spread<0||spread>.0025||volume<1000000)continue;
  const high=Number(spot?t.high24h:t.highPrice24h),low=Number(spot?t.low24h:t.lowPrice24h);
  const range=Number.isFinite(high)&&Number.isFinite(low)&&high>=low&&low>0?(high-low)/low:null;
  // Ranking is a research priority, not predicted profit. Prefer liquidity,
  // low spread/fee, and some movement without rewarding extreme volatility.
  const score=Math.log10(volume)+.25*Math.log10(depth)-spread*1000-Number(i.takerFeeRate)*1000+(range===null?0:Math.min(range,.1)*10);
  coarse.push({i,t,bid,ask,depth,spread,volume,range,score,ts});
 }
 coarse.sort((a,b)=>b.score-a.score||a.i.symbol.localeCompare(b.i.symbol));
 const out=[],seen=new Set();
 for(const c of coarse){
  const {i,t,bid,ask,depth,spread,volume,range,score,ts}=c;
  if(seen.has(i.symbol))continue;
  const rule=spot?spotInputs(t,i,now)?.instrument:i;
  if(!rule||![rule.minOrderQty,rule.minOrderAmount,rule.quantityMultiplier,rule.maxOrderQty,rule.maxMarketOrderQty,rule.priceMultiplier].every(positive))continue;
  const fee=Decimal.max(D(rule.takerFeeRate),D(".001")),step=D(rule.quantityMultiplier),qty=Decimal.max(D(rule.minOrderQty),D(rule.minOrderAmount).div(bid)).div(step).ceil().times(step);
  const notional=qty.times(ask),minimum=notional.times(D(1).plus(fee.times(2)).plus(".02"));
  if(qty.gt(rule.maxOrderQty)||qty.gt(rule.maxMarketOrderQty)||D(depth).lt(notional.times(2)))continue;
  if(spot&&(notional.gt(i.maxMarketOrderValue)||notional.gt(i.maxLimitOrderValue)))continue;
  seen.add(i.symbol);
  out.push({symbol:i.symbol,market,score,quoteAt:ts,bid,ask,spreadBps:spread*10000,volume,depth,rangePct:range===null?null:range*100,feeBps:Number(i.takerFeeRate)*10000,minimumBudget:minimum.toFixed(),exchangeMinimum:String(rule.minOrderAmount),areaSymbol:spot?i.areaSymbol:null,
   fundingRate:spot?null:Number(t.fundingRate),fundInterval:spot?null:Number(i.fundInterval),
   orderRules:{step:String(rule.quantityMultiplier),priceTick:String(rule.priceMultiplier),minQty:String(rule.minOrderQty),
    minAmount:String(rule.minOrderAmount),maxQty:Decimal.min(rule.maxOrderQty,rule.maxMarketOrderQty).toFixed()}});
  if(out.length>=limit)break;
 }
 return out;
}
export async function discoverOpportunities(market,request=getMarket,clock=Date.now,observe=null){
 const spot=market==="SPOT",params=spot?{}:{category:"USDT-FUTURES"};
 if(!spot&&market!=="FUTURES")throw Error("Invalid market");
 const [instruments,tickers]=await Promise.all([request(spot?"/api/v2/spot/public/symbols":"/api/v3/market/instruments",params),request(spot?"/api/v2/spot/market/tickers":"/api/v3/market/tickers",params)]);
 const now=clock();
 const snapshot={market,checkedAt:now,items:rankOpportunities(market,instruments,tickers,now)};
 if(spot&&observe)await observe(snapshot,instruments,tickers);
 return snapshot;
}
export function opportunityView(snapshot,budget,now){
 if(!snapshot||!Number.isSafeInteger(snapshot.checkedAt)||snapshot.checkedAt>now||now-snapshot.checkedAt>snapshotMaxAge)return {status:"STALE_OR_MISSING",checkedAt:snapshot?.checkedAt??null,items:[]};
 const items=snapshot.items.map(x=>{
  const coverage=x.market==="SPOT"?spotCoverage(x.symbol,budget,now):modelCoverage(x.symbol,budget,undefined,now);
  const affordable=D(x.minimumBudget).lte(budget);
  return {...x,adaptive:adaptiveView(snapshot.adaptive,x,budget,now),decision:admission.decision,rejectionReason:!affordable?"BELOW_MINIMUM":admission.reason,expectedNetReturn:null,confidence:null,recommendedQty:"0",expiresAt:x.quoteAt+15000,affordable,validatedStyles:coverage.validatedStyles,modelState:coverage.state,status:!affordable?"BELOW_MINIMUM":!coverage.validatedStyles.length?"MODEL_WAIT":"COVERAGE_ONLY"};
 });
 const ranked=items.filter(x=>x.adaptive.reason==="RESEARCH_EDGE"&&x.adaptive.capacity?.state==="MODELED_ONLY")
  .sort((a,b)=>b.adaptive.detail.score-a.adaptive.detail.score||a.symbol.localeCompare(b.symbol));
 ranked.forEach((x,j)=>x.adaptive.rank=j+1);
 const research=snapshot.adaptive?{revision:snapshot.adaptive.revision,cutoff:snapshot.adaptive.cutoff,modelStatus:snapshot.adaptive.modelStatus,
  modelDataEnd:snapshot.adaptive.modelDataEnd,modelDigest:snapshot.adaptive.modelDigest,evaluated:Object.keys(snapshot.adaptive.items).length,bestResearchPair:ranked[0]?.symbol??null}:null;
 return {status:"SCREENING_ONLY",checkedAt:snapshot.checkedAt,research,items};
}
