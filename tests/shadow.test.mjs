import test from "node:test";
import assert from "node:assert/strict";
import {recordShadow,shadowPage} from "../apps/worker/shadow.mjs";
import {discoverOpportunities} from "../apps/worker/opportunity.mjs";
const now=Date.UTC(2026,11,18),slot=1800000,symbol="BTCUSDT";
const i={symbol,baseCoin:"BTC",quoteCoin:"USDT",status:"online",takerFeeRate:"0.002",pricePrecision:"2",quantityPrecision:"5",minTradeUSDT:"1",maxMarketOrderValue:"500000",maxLimitOrderValue:"500000",areaSymbol:"no"};
const ticker={symbol,ts:now,bidPr:"99.99",askPr:"100",bidSz:"200",askSz:"100",quoteVolume:"20000000"};
function store(){
 const data=new Map();
 return {get:k=>structuredClone(data.get(k)),put:(key,v)=>{for(const [k,x] of Object.entries(typeof key==="string"?{[key]:v}:key))data.set(k,structuredClone(x));},
  list:({prefix,end,limit})=>new Map([...data].reverse().filter(([k])=>k.startsWith(prefix)&&(!end||k<end)).slice(0,limit))};
}
const scan=(db,n,t={},items=[{symbol}])=>recordShadow(db,{market:"SPOT",checkedAt:now+n*slot,items},[i],[{...ticker,ts:now+n*slot,...t}]);
test("one observation per slot, delayed quote exits even after delisting from ranking",async()=>{
 const db=store();
 await scan(db,0);await scan(db,0);
 await scan(db,1,{ts:now},[]);
 await scan(db,3,{},[]);
 const {state,observations}=await shadowPage(db);
 assert.equal(state.closed,1);assert.equal(state.late,1);assert.equal(state.missedSlots,1);
 assert.equal(observations.length,3);assert.equal(observations[1].reason,"INVALID_OR_STALE");
 assert.equal(observations[0].action,"SIM_EXIT");assert.ok(+observations[0].net<0);
 assert.equal(observations[2].entry.price,"100.1");assert.equal(observations[0].modeledPrice,"99.89");
 assert.equal((await shadowPage(db,observations[1].slot)).observations.length,1);
});
test("reject weak imbalance, undersized quotes and missing instruments without erasing an entry",async()=>{
 const db=store();
 await scan(db,0,{bidSz:"101"});await scan(db,1,{askSz:".001"});
 await scan(db,2);await scan(db,3,{bidSz:"0.1"});
 await recordShadow(db,{market:"SPOT",checkedAt:now+4*slot,items:[]},[],[]);
 const {state,observations}=await shadowPage(db);
 assert.ok(state.open);assert.equal(state.closed,0);
 assert.deepEqual(observations.map(r=>r.reason),["MISSING_OR_DUPLICATE","CAPACITY_OR_MINIMUM",undefined,"CAPACITY_OR_MINIMUM","NO_IMBALANCE_OR_WIDE"]);
});
test("public discovery reuses the two requests and shadow is isolated from approvals",async()=>{
 let n=0;const db=store();
 const snap=await discoverOpportunities("SPOT",async path=>{n++;return path.includes("tickers")?[ticker]:[i];},()=>now,(...a)=>recordShadow(db,...a));
 assert.equal(n,2);assert.equal(snap.items.length,1);
 assert.equal((await shadowPage(db)).state.mode,"RESEARCH_ONLY");
 await scan(db,1,{bidPr:"12",askPr:"12.01"});await scan(db,2);
 const {state,observations}=await shadowPage(db);
 assert.equal(state.halt,"CLOSED_DRAWDOWN");assert.equal(observations.length,2);
});
test("window never auto-renews or creates new entries",async()=>{
 const db=store();await scan(db,0,{},[]);await scan(db,90*48);
 assert.equal((await shadowPage(db)).state.halt,"WINDOW_ENDED");
});
test("observation pagination stays chronological across the seven-digit slot boundary",async()=>{
 const db=store(),offset=999999-Math.floor(now/slot);
 await scan(db,offset);await scan(db,offset+1);
 assert.deepEqual((await shadowPage(db)).observations.map(e=>e.slot),[1000000,999999]);
 assert.deepEqual((await shadowPage(db,"1000000")).observations.map(e=>e.slot),[999999]);
});
