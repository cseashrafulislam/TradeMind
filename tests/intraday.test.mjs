import test from "node:test";
import assert from "node:assert/strict";
import Decimal from "decimal.js";
import {demoControl,demoStatus,demoTick} from "../apps/worker/demo.mjs";
import {intradayPlan,hourBars,HOUR,INTRADAY} from "../apps/worker/intraday.mjs";
import {exitTrade} from "../scripts/intraday-replay.mjs";
const env={BITGET_DEMO_KEY:"test",BITGET_DEMO_SECRET:"test",BITGET_DEMO_PASSPHRASE:"test"};
const now=Date.UTC(2026,0,2,2),category="USDT-FUTURES",symbol="ETHUSDT",minute=60000;
const i={category,symbol,status:"online",type:"perpetual",quoteCoin:"USDT",instrumentType:"crypto",minOrderQty:"0.01",minOrderAmount:"5",quantityMultiplier:"0.01",priceMultiplier:"0.01",maxOrderQty:"100",maxMarketOrderQty:"100",takerFeeRate:"0.0006"};
const ticker={category,symbol,bid1Price:"100",ask1Price:"100.01",bid1Size:"100",ask1Size:"100",turnover24h:"5000000",fundingRate:"0",ts:now};
const settings={action:"start",marketType:"FUTURES",budget:"100",strategy:INTRADAY,dailyLimit:3,coinMode:"FIXED",fixedSymbol:symbol,confirm:"DEMO_ONLY"};
const rows=(at,sign=1)=>Array.from({length:72},(_,j)=>{
 const price=j===71?100:100+sign*(-9+j/10);
 return [at-(72-j)*HOUR,price-sign*.2,price+.4,price-.5,price,j===71?110:100];
});
test("hourly rules ignore forming bar and reject gaps, invalid prices, stale quotes and oversized risk",()=>{
 const bars=rows(now),plan=intradayPlan(ticker,i,bars,"100","100",now);
 assert.equal(plan.side,"buy");assert.ok(new Decimal(plan.economics.maxModeledLoss).lte(".5"));
 assert.equal(intradayPlan(ticker,i,rows(now,-1),"100","100",now).side,"sell");
 assert.deepEqual(intradayPlan(ticker,i,[[now,5,10000,1,4,5],...bars.reverse()],"100","100",now),plan);
 assert.equal(hourBars([...bars,bars[0]],now).length,0);
 assert.equal(hourBars(bars.slice(1),now).length,0);
 assert.equal(intradayPlan({...ticker,ts:now-15001},i,bars,"100","100",now).side,undefined);
 assert.equal(intradayPlan(ticker,i,bars,"1","100",now).side,undefined);
 assert.equal(intradayPlan(ticker,{...i,status:"offline"},bars,"100","100",now).side,undefined);
 assert.equal(intradayPlan({...ticker,ts:now+5*minute},i,bars,"100","100",now+5*minute).side,undefined);
 assert.equal(intradayPlan(ticker,{...i,maxMarketOrderQty:".07"},bars,"10000000","10000000",now).qty,"0.07");
});
test("intraday is opt-in, demo-only, bounded and cannot replace the model or smoke test silently",async()=>{
 const st={get:async()=>null,put:async()=>assert.fail("invalid setting persisted")};
 for(const bad of [{dailyLimit:4},{dailyLimit:0},{dailyLimit:"3"},{marketType:"SPOT"},{marketType:"AUTO"},{technicalTest:true},{action:"start-test"},{strategy:"invalid"}])
  assert.equal((await demoControl(env,st,{...settings,...bad},()=>assert.fail("invalid request reached exchange"))).statusCode,400);
});
async function mockRun(options={}){
 let state,tm=now,entry,last,open=false,enteredAt,history=[],rules=0;
 const placed=[],st={get:async()=>structuredClone(state),put:async(k,v)=>{state=structuredClone(v);}};
 const api=async(path,p,b)=>{
  if(path.endsWith("/settings"))return {uid:"dedicated",holdMode:"one_way_mode",symbolConfigList:[{category,symbol,marginMode:"isolated",leverage:"1"}]};
  if(path.endsWith("/assets"))return {usdtEquity:"1000",assets:[{coin:"USDT",available:"1000",debt:"0"}]};
  if(path.endsWith("/current-position"))return open?[{category,symbol,holdMode:"one_way_mode",marginMode:"isolated",posSide:"long",leverage:"1",total:entry.qty,available:entry.qty,avgPrice:"100",createdTime:String(enteredAt),unrealisedPnl:"0"}]:[];
  if(path.endsWith("/unfilled-orders"))return [];
  if(path.endsWith("/unfilled-strategy-orders"))return open?[{category,symbol,posSide:"long",stopLoss:entry.stopLoss,takeProfit:entry.takeProfit,status:"pending"}]:[];
  if(path.endsWith("/instruments"))return [options.offline&&++rules>1?{...i,status:"offline"}:i];
  if(path.endsWith("/tickers"))return [{...ticker,ts:tm}];
  if(path.endsWith("/candles")){assert.equal(p.interval,"1H");return rows(Math.floor(tm/HOUR)*HOUR);}
  if(path.endsWith("/max-open-available")){
   assert.equal(b.symbol,symbol);assert.equal(b.marginMode,"isolated");
   if(options.expire)tm+=16000;
   return {available:"1000",maxBuyOpen:options.capacity??"10",buyOpenCost:"20"};
  }
  if(path.endsWith("/place-order")){
   assert.equal(state.pending.clientOid,b.clientOid);
   placed.push(b);last=b;
   if(options.timeout)throw Error("DEMO_TIMEOUT");
   if(b.reduceOnly==="no"){entry=b;open=true;enteredAt=tm;}
   else{
    assert.equal(b.reduceOnly,"yes");assert.equal(b.side,"sell");assert.equal(b.qty,entry.qty);
    open=false;
    const gross=new Decimal(entry.qty).times(options.loss?-1:1);
    history=[{category,symbol,positionId:entry.clientOid,holdMode:"one_way_mode",marginMode:"isolated",posSide:"long",marginCoin:"USDT",
     createdTime:String(enteredAt),updatedTime:String(tm),openPriceAvg:"100",closePriceAvg:options.loss?"99":"101",openTotalPos:entry.qty,closeTotalPos:entry.qty,
     cumRealisedPnl:gross.toFixed(),cashDividend:"0",openFeeTotal:"-0.01",closeFeeTotal:"-0.01",totalFunding:"-0.001",netProfit:gross.minus(".021").toFixed()}];
   }
   return {orderId:"9"};
  }
  if(path.endsWith("/order-info"))return {symbol,category,clientOid:last.clientOid,orderId:"9",side:last.side,cumExecQty:last.qty,avgPrice:last.reduceOnly==="yes"?"101":"100",orderStatus:"filled",reduceOnly:last.reduceOnly};
  if(path.endsWith("/history-position"))return {list:options.ambiguous?[...history,...history]:history};
  throw Error("Unexpected endpoint "+path);
 };
 const armed=await demoControl(env,st,{...settings,dailyLimit:options.limit??3},api);
 assert.equal(armed.enabled,true);assert.equal(armed.aiConfigured,false);
 const tick=async at=>{tm=at;await demoTick(env,st,api,()=>tm);return demoStatus(env,st);};
 const cycle=async start=>{
  for(const t of [0,minute,2*minute,4*HOUR+minute,4*HOUR+2*minute,4*HOUR+3*minute])await tick(start+t);
  return tick(start+4*HOUR+4*minute);
 };
 return {placed,tick,cycle,st};
}
test("three complete demo round trips, no duplicate exposure and UTC rollover after cap",async()=>{
 const {tick,cycle,placed}=await mockRun();
 for(let j=0;j<3;j++){
  const state=await cycle(now+j*5*HOUR);
  assert.equal(state.profitSummary?.trades,j+1,state.reason);
  assert.equal(state.dailyRisk.attempts,j+1);assert.equal(state.position,null);
 }
 assert.deepEqual(placed.map(x=>x.side),["buy","sell","buy","sell","buy","sell"]);
 assert.equal(new Set(placed.map(x=>x.clientOid)).size,6);
 const capped=await tick(now+15*HOUR);
 assert.equal(capped.status,"WAIT");assert.equal(capped.profitSummary.net,"0.477");assert.equal(capped.sessionStats.returnPct,"0.477");
 assert.equal(capped.sessionStats.winPct,"100.00");assert.equal(placed.length,6);
 assert.equal((await tick(now+24*HOUR)).dailyRisk.attempts,1);assert.equal(placed.length,7);
});
test("two consecutive net losses stop automation across UTC rollover",async()=>{
 const {tick,cycle,placed}=await mockRun({loss:true});
 await cycle(now);const stopped=await cycle(now+5*HOUR);
 assert.equal(stopped.profitSummary.lossStreak,2);assert.equal(stopped.enabled,false);
 await tick(now+24*HOUR);assert.equal(placed.length,4);
});
test("unresolved close history and lost responses cannot create a second order",async()=>{
 const a=await mockRun({ambiguous:true});assert.equal((await a.cycle(now)).profitUnresolved,true);
 await a.tick(now+6*HOUR);assert.equal(a.placed.length,2);
 const b=await mockRun({timeout:true});const pending=await b.tick(now);assert.equal(pending.status,"RECONCILING");
 assert.ok(pending.pending);await b.tick(now+minute);assert.equal(b.placed.length,1);
});
test("fresh instrument, capacity and stale preflight each veto the trade before intent",async()=>{
 for(const options of [{offline:true},{capacity:"0.01"},{expire:true}]){
  const {tick,placed}=await mockRun(options);
  const result=await tick(now);assert.equal(result.status,"WAIT");assert.equal(result.pending,null);
  await tick(now+minute);assert.equal(placed.length,0);
 }
});
test("manual stop prevents new entries but preserves timed reduce-only close",async()=>{
 const {tick,st,placed}=await mockRun();
 await tick(now);await tick(now+minute);await tick(now+2*minute);
 await demoControl(env,st,{action:"stop"});
 await tick(now+4*HOUR+minute);assert.equal(placed.length,2);assert.equal(placed[1].reduceOnly,"yes");
 const closed=await tick(now+4*HOUR+2*minute);assert.equal(closed.enabled,false);
});
test("replay charges both sides, adverse intrabar stop and funding without future information",()=>{
 const bar=[now,"100","112","92","103","10"],a={market:[bar],mark:[bar],funding:new Map([[now+HOUR,"0.001"]]),instrument:i};
 const t=exitTrade(a,0,{signalAt:now,style:INTRADAY,side:"buy",qty:"1",price:"101",stopLoss:"95",takeProfit:"110"},{slip:".001",halfSpread:".0005",feeMult:1});
 assert.equal(t.reason,"STOP");assert.ok(new Decimal(t.net).lt(t.gross));assert.equal(t.funding,"-0.103");
 assert.equal(new Decimal(t.gross).minus(t.fee).plus(t.funding).toFixed(),t.net);
});
test("lower cap pauses attempts until UTC rollover, leaving exit handling enabled",async()=>{
 const {tick,cycle,placed}=await mockRun({limit:1});
 await cycle(now);
 const paused=await tick(now+5*HOUR);
 assert.equal(placed.length,2);assert.equal(paused.enabled,true);assert.equal(paused.nextScanAt,Date.UTC(2026,0,3));
 const restarted=await tick(paused.nextScanAt);
 assert.equal(restarted.dailyRisk.attempts,1);assert.equal(placed.length,3);
});
test("metadata and public quote checks fail closed before planning",()=>{
 const at=rows(now);
 for(const patch of [{ask1Price:"120"},{fundingRate:".002"},{turnover24h:"5"},{bid1Size:"0.001"},{symbol:"BTCUSDT"}])
  assert.equal(intradayPlan({...ticker,...patch},i,at,"100","100",now).side,undefined);
 const incomplete=rows(now);incomplete[40][3]="0";
 assert.equal(hourBars(incomplete,now).length,0);
});
