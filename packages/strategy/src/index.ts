/** TradeMind experimental paper-only strategy foundation. No exchange execution. */
export interface Candle {
  ts: number; // UTC opening timestamp in milliseconds, closed 1-minute candles only
  open: number; high: number; low: number; close: number; volume: number;
}
export interface Quote { ts: number; bid: number; ask: number }
export interface Candidate {
  symbol: string;
  candles: readonly Candle[];
  quote: Quote;
  minOrderUsdt: number;
  quoteVolume24h: number;
}
export interface Settings {
  capital: number;
  feeBps: number; // each side
  slippageBps: number; // each side
  minVolume24h: number;
  maxSpreadBps: number;
  minScore: number;
  maxRiskPct: number;
  dailyLossPct: number;
  minRewardRisk: number;
  entryEndMinute?: number; // private assistant may extend to 02:00
}
export const defaults: Settings = {
  capital: 10, feeBps: 10, slippageBps: 10,
  minVolume24h: 1_000_000, maxSpreadBps: 25, minScore: 80,
  maxRiskPct: 1, dailyLossPct: 2, minRewardRisk: 2
};
export const strategyVersion = "experimental-v0.2";
const finitePositive = (v: number) => Number.isFinite(v) && v > 0;
export function isEntryWindow(now: number, endMinute = 90): boolean {
  if (!Number.isFinite(now)) return false;
  const d = new Date(now + 6 * 3_600_000); // Asia/Dhaka UTC+06:00
  const minutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  return minutes >= 600 || minutes < endMinute; // Dhaka; legacy default 01:30
}
export function ema(values: readonly number[], period: number): number {
  if (!Number.isInteger(period) || period < 1 || values.length < period || values.some(v => !Number.isFinite(v)))
    throw new RangeError("Invalid EMA input");
  let result = values.slice(0, period).reduce((a,b) => a+b, 0) / period;
  const alpha = 2 / (period + 1);
  for (let i = period; i < values.length; i++) result += alpha * (values[i] - result);
  return result;
}
export function rsi(values: readonly number[], period = 14): number {
  if (!Number.isInteger(period) || period < 1 || values.length <= period || values.some(v => !Number.isFinite(v)))
    throw new RangeError("Invalid RSI input");
  let gain = 0, loss = 0;
  for (let i = 1; i < values.length; i++) {
    const delta = values[i] - values[i-1];
    if (i <= period) { gain += Math.max(delta,0)/period; loss += Math.max(-delta,0)/period; }
    else { gain = (gain*(period-1)+Math.max(delta,0))/period; loss = (loss*(period-1)+Math.max(-delta,0))/period; }
  }
  return loss === 0 ? (gain === 0 ? 50 : 100) : 100-100/(1+gain/loss);
}
export function atr(bars: readonly Candle[], period = 14): number {
  if (!Number.isInteger(period) || period < 1 || bars.length <= period)
    throw new RangeError("Invalid ATR input");
  const ranges = bars.slice(1).map((b,i) => Math.max(b.high-b.low, Math.abs(b.high-bars[i].close), Math.abs(b.low-bars[i].close)));
  let result = ranges.slice(0,period).reduce((a,b) => a+b,0)/period;
  for (let i=period; i<ranges.length; i++) result = (result*(period-1)+ranges[i])/period;
  return result;
}
/** Buy fee is charged against the input budget; both legs include adverse slippage. */
export function netReturn(entryAsk: number, exitBid: number, feeBps: number, slippageBps: number): number {
  if (![entryAsk,exitBid].every(finitePositive) || ![feeBps,slippageBps].every(x => Number.isFinite(x) && x >= 0 && x < 10_000))
    throw new RangeError("Invalid execution inputs");
  const fee = feeBps/10_000, slip = slippageBps/10_000;
  return (1-fee)*(1-fee)*exitBid*(1-slip)/(entryAsk*(1+slip))-1;
}
function validBars(bars: readonly Candle[], now: number): boolean {
  return bars.length >= 60 && bars.length <= 1000 &&
    bars.every((b,i) => Number.isSafeInteger(b.ts) && b.ts % 60_000 === 0 &&
      b.ts+60_000 <= now && (!i || b.ts-bars[i-1].ts === 60_000) &&
      [b.open,b.high,b.low,b.close].every(finitePositive) &&
      b.high >= Math.max(b.open,b.close) && b.low <= Math.min(b.open,b.close) &&
      Number.isFinite(b.volume) && b.volume >= 0) &&
    now-(bars[bars.length-1].ts+60_000) <= 120_000;
}
/** Aggregate only complete UTC-aligned buckets; discard partial boundary buckets. */
export function aggregateClosed(bars: readonly Candle[], minutes: number): Candle[] {
  if (!Number.isInteger(minutes) || minutes<1) throw new RangeError("Invalid timeframe");
  const span=minutes*60000, result: Candle[]=[];
  for(let i=0;i+minutes<=bars.length;){
    const start=bars[i];
    if(start.ts%span!==0){i++;continue;}
    const group=bars.slice(i,i+minutes);
    if(group.every((b,j)=>b.ts===start.ts+j*60000)){
      result.push({ts:start.ts,open:start.open,high:Math.max(...group.map(b=>b.high)),low:Math.min(...group.map(b=>b.low)),close:group[group.length-1].close,volume:group.reduce((sum,b)=>sum+b.volume,0)});
      i+=minutes;
    }else i++;
  }
  return result;
}
export function macdHistogram(closes: readonly number[]): number {
  if(closes.length<35)throw new RangeError("Insufficient MACD history");
  let fast=closes.slice(0,12).reduce((a,b)=>a+b,0)/12;
  let slow=closes.slice(0,26).reduce((a,b)=>a+b,0)/26;
  for(let i=12;i<26;i++)fast+=(closes[i]-fast)*2/13;
  const series=[fast-slow];
  for(let i=26;i<closes.length;i++){fast+=(closes[i]-fast)*2/13;slow+=(closes[i]-slow)*2/27;series.push(fast-slow);}
  return series[series.length-1]-ema(series,9);
}
export function trendConfirmed(bars: readonly Candle[]): boolean {
  const five=aggregateClosed(bars,5).map(b=>b.close),fifteen=aggregateClosed(bars,15).map(b=>b.close);
  return five.length>=21&&fifteen.length>=21&&ema(five,9)>ema(five,21)&&ema(fifteen,9)>ema(fifteen,21)&&macdHistogram(bars.map(b=>b.close))>0;
}
export interface Assessment {
  symbol: string; action: "PAPER_BUY" | "WAIT"; score: number; reason: string;
  entryAsk?: number; targetMid?: number; stopMid?: number;
  estimatedNetReturn?: number; estimatedLoss?: number; notional?: number;
}
export function assess(c: Candidate, now: number, s: Settings, state: {openPosition: boolean; sessionRealizedPnl: number}): Assessment {
  const wait = (reason: string, score = 0): Assessment => ({symbol:c.symbol,action:"WAIT",score,reason});
  if (!isEntryWindow(now,s.entryEndMinute ?? 90)) return wait("Outside entry window");
  if (!finitePositive(s.capital) || s.capital < 2 || s.capital > 200 ||
      ![s.feeBps,s.slippageBps,s.minVolume24h,s.maxSpreadBps].every(x => Number.isFinite(x) && x>=0) ||
      s.feeBps>=10_000 || s.slippageBps>=10_000 ||
      !finitePositive(s.maxRiskPct) || s.maxRiskPct>100 ||
      !finitePositive(s.dailyLossPct) || s.dailyLossPct>100 ||
      !finitePositive(s.minRewardRisk) || !Number.isFinite(s.minScore) || s.minScore<0 || s.minScore>100)
    return wait("Invalid settings");
  if (state.openPosition) return wait("Existing position must close first");
  if (!Number.isFinite(state.sessionRealizedPnl) || state.sessionRealizedPnl <= -s.capital*s.dailyLossPct/100)
    return wait("Session loss limit");
  if (!finitePositive(c.minOrderUsdt) || c.minOrderUsdt>s.capital ||
      !Number.isFinite(c.quoteVolume24h) || c.quoteVolume24h<s.minVolume24h)
    return wait("Instrument not eligible");
  const q = c.quote;
  if (![q.bid,q.ask].every(finitePositive) || q.ask<q.bid ||
      !Number.isFinite(q.ts) || q.ts>now || now-q.ts>30_000 || !validBars(c.candles,now))
    return wait("Invalid or stale market data");
  const mid=(q.bid+q.ask)/2, spread=(q.ask-q.bid)/mid*10_000;
  if (spread>s.maxSpreadBps) return wait("Spread too wide");
  const bars=c.candles, closes=bars.map(b=>b.close), last=bars[bars.length-1];
  const fast=ema(closes,9), slow=ema(closes,21), long=ema(closes,50), strength=rsi(closes);
  const volatility=atr(bars), prior=bars.slice(-21,-1);
  const averageVolume=prior.reduce((a,b)=>a+b.volume,0)/prior.length;
  const breakout=last.close>Math.max(...prior.map(b=>b.high));
  let score=0;
  if (fast>slow) score+=25;
  if (slow>long) score+=20;
  if (strength>=50 && strength<=72) score+=20;
  if (averageVolume>0 && last.volume>=1.5*averageVolume) score+=20;
  if (breakout) score+=15;
  if (score<s.minScore || !finitePositive(volatility)) return wait("Strategy threshold not met",score);
  if (!trendConfirmed(bars)) return wait("5m/15m trend or MACD not confirmed",score);
  const target=mid+3*volatility, stop=mid-volatility;
  if (!finitePositive(stop)) return wait("Invalid stop",score);
  const bidRatio=q.bid/mid;
  const cost=-netReturn(q.ask,q.bid,s.feeBps,s.slippageBps);
  const reward=netReturn(q.ask,target*bidRatio,s.feeBps,s.slippageBps);
  const loss=-netReturn(q.ask,stop*bidRatio,s.feeBps,s.slippageBps);
  if (!finitePositive(loss) || reward<=0 || (target-mid)/mid < 3*cost || reward/loss<s.minRewardRisk)
    return wait("Insufficient net reward after costs",score);
  const remainingRisk=s.capital*s.dailyLossPct/100+Math.min(0,state.sessionRealizedPnl);
  const notional=Math.min(s.capital, Math.min(s.capital*s.maxRiskPct/100,remainingRisk)/loss);
  if (notional<c.minOrderUsdt) return wait("Risk-sized order below minimum",score);
  return {symbol:c.symbol,action:"PAPER_BUY",score,reason:"Experimental rules matched",entryAsk:q.ask,targetMid:target,stopMid:stop,estimatedNetReturn:reward,estimatedLoss:loss,notional};
}
export function rank(candidates: readonly Candidate[], now: number, s: Settings, state: {openPosition: boolean; sessionRealizedPnl: number}, limit=5): Assessment[] {
  return candidates.map(c=>assess(c,now,s,state)).sort((a,b)=>
    Number(b.action==="PAPER_BUY")-Number(a.action==="PAPER_BUY") || b.score-a.score ||
    (b.estimatedNetReturn??0)-(a.estimatedNetReturn??0) || a.symbol.localeCompare(b.symbol)
  ).slice(0,Math.max(0,Math.min(5,Math.floor(limit))));
}
