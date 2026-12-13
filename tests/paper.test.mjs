import test from "node:test";
import assert from "node:assert/strict";
import {sessionKey,scanWindow,paperEntry,paperExit,exitReason,advanceTrail,effectiveStop} from "../packages/strategy/src/paper.mjs";
import {quote,shortlist,closedCandles} from "../apps/worker/market.mjs";
const now=Date.parse("2026-12-13T06:00:00Z");
const q={ts:now,bid:9.99,ask:10,bidSize:100,askSize:100};
const rules={quantityPrecision:4,minTradeUSDT:1,maxMarketOrderValue:100};
const a={symbol:"TESTUSDT",action:"PAPER_BUY",notional:10,targetMid:11,stopMid:9};
test("session day is anchored at 10 AM Dhaka, not midnight",()=>{
 assert.equal(sessionKey(Date.parse("2026-12-13T19:45:00Z")),"2026-12-13");
 assert.equal(scanWindow(Date.parse("2026-12-13T19:59:00Z")),true);
 assert.equal(scanWindow(Date.parse("2026-12-13T20:00:00Z")),false);
});
test("paper fills debit rounded costs and credit net proceeds",()=>{
 const p=paperEntry(a,q,rules,{feeBps:10,slippageBps:10},10000000,now);
 assert.ok(p&&p.cost_micro<=10000000);
 assert.equal(exitReason(p,8),"STOP_LOSS");
 assert.equal(exitReason(p,12),"TAKE_PROFIT");
 const e=paperExit(p,12,now+1000,"TAKE_PROFIT");
 assert.ok(e.proceeds_micro>p.cost_micro&&e.exit_fee_micro>0);
 assert.equal(paperEntry(a,{...q,askSize:0.0001},rules,{feeBps:10,slippageBps:10},10000000,now),null);
});
test("reject stale quotes and incomplete candles",()=>{
 assert.equal(quote({ts:now-16000,bidPr:10,askPr:11,bidSz:1,askSz:1},now),null);
 assert.equal(closedCandles([[now,1,2,1,2,3],[now-60000,1,2,1,2,3]],now).length,1);
});
test("coarse shortlist rejects halted symbols and caps size",()=>{
 const symbols=Array.from({length:8},(_,i)=>({symbol:"AA"+i+"USDT",baseCoin:"AA"+i,quoteCoin:"USDT",status:i===0?"halt":"online",minTradeUSDT:"1",quantityPrecision:"4",maxMarketOrderValue:"100",takerFeeRate:"0.001"}));
 const tickers=symbols.map(s=>({symbol:s.symbol,ts:now,bidPr:10,askPr:10.01,bidSz:100,askSz:100,quoteVolume:2000000,change24h:0.03}));
 const list=shortlist(tickers,symbols,now,5);assert.equal(list.length,5);assert.ok(list.every(x=>x.symbol!=="AA0USDT"));
});

test("trailing stop moves only after favorable movement, never backwards",()=>{
 const p={entry_price:"10",stop_bid:"9",target_bid:"13"};
 assert.equal(advanceTrail(p,10.9),null);
 p.peak_bid=advanceTrail(p,11.5);assert.equal(p.peak_bid,"11.5");
 assert.equal(effectiveStop(p).toString(),"10.5");
 assert.equal(advanceTrail(p,11.6),null);
 assert.equal(exitReason(p,10.4),"TRAILING_STOP");
 assert.equal(exitReason(p,13),"TAKE_PROFIT");
});
