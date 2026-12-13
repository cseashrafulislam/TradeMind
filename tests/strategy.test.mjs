import test from 'node:test';
import assert from 'node:assert/strict';
import {ema,rsi,atr,netReturn,isEntryWindow,assess,rank,defaults,aggregateClosed,macdHistogram} from '../packages/strategy/src/index.ts';
test('EMA and RSI handle constant and monotonic input',()=>{
  assert.equal(ema([4,4,4,4],3),4);
  assert.equal(rsi(Array(20).fill(5)),50);
  assert.equal(rsi(Array.from({length:20},(_,i)=>i+1)),100);
  assert.equal(rsi(Array.from({length:20},(_,i)=>20-i)),0);
});
test('ATR on constant range',()=>{
  const bars=Array.from({length:20},(_,i)=>({ts:i*60000,open:10,high:11,low:9,close:10,volume:1}));
  assert.equal(atr(bars),2);
});
test('round trip fees and slippage reduce return',()=>{
  assert.equal(netReturn(10,10,0,0),0);
  assert.ok(Math.abs(netReturn(10,10,10,0)+0.001999)<1e-10);
  assert.ok(netReturn(10,10.2,10,10)<netReturn(10,10.2,0,0));
});
test('Dhaka entry window crosses midnight; closes at 01:30',()=>{
  assert.equal(isEntryWindow(Date.parse('2026-12-13T03:59:00Z')),false);
  assert.equal(isEntryWindow(Date.parse('2026-12-13T04:00:00Z')),true);
  assert.equal(isEntryWindow(Date.parse('2026-12-13T19:29:00Z')),true);
  assert.equal(isEntryWindow(Date.parse('2026-12-13T19:30:00Z')),false);
});
const now=Date.parse('2026-12-13T06:00:00Z');
const base={symbol:'TESTUSDT',candles:[],quote:{ts:now,bid:10,ask:10.01},minOrderUsdt:1,quoteVolume24h:2_000_000};
test('fail closed on missing market data, open position, loss limit and minimum order',()=>{
  assert.equal(assess(base,now,defaults,{openPosition:false,sessionRealizedPnl:0}).action,'WAIT');
  assert.equal(assess(base,now,defaults,{openPosition:true,sessionRealizedPnl:0}).reason,'Existing position must close first');
  assert.equal(assess(base,now,defaults,{openPosition:false,sessionRealizedPnl:-0.2}).reason,'Session loss limit');
  assert.equal(assess({...base,minOrderUsdt:11},now,defaults,{openPosition:false,sessionRealizedPnl:0}).reason,'Instrument not eligible');
});
test('ranking returns at most five candidates and does not invent opportunities',()=>{
  const results=rank(Array.from({length:9},(_,i)=>({...base,symbol:'TEST'+i+'USDT'})),now,defaults,{openPosition:false,sessionRealizedPnl:0},9);
  assert.equal(results.length,5);
  assert.ok(results.every(x=>x.action==='WAIT'));
});

test('aggregates complete aligned buckets and ignores partial boundaries',()=>{
 const bars=Array.from({length:12},(_,i)=>({ts:(i+1)*60000,open:10,high:12,low:9,close:11,volume:1}));
 const a=aggregateClosed(bars,5);assert.equal(a.length,1);assert.equal(a[0].ts,300000);assert.equal(a[0].volume,5);
 assert.equal(macdHistogram(Array(40).fill(10)),0);
});
