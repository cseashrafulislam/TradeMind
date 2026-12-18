import test from "node:test";
import assert from "node:assert/strict";
import {demoRequest,demoOrder,demoPlan,demoControl,demoTick,demoStatus,demoConnectionTest,transportCode,demoList,demoTestPlan,demoCloseOrder,entryFeasible} from "../apps/worker/demo.mjs";
const env={BITGET_DEMO_KEY:"demo-key",BITGET_DEMO_SECRET:"demo-secret",BITGET_DEMO_PASSPHRASE:"demo-pass"};
const now=Date.UTC(2026,0,2,12);
const category="USDT-FUTURES",symbol="BTCUSDT";
const ticker={category,symbol,bid1Price:"100",ask1Price:"100.01",bid1Size:"100",ask1Size:"100",ts:now};
const instrument={category,symbol,status:"online",type:"perpetual",quoteCoin:"USDT",instrumentType:"crypto",minOrderQty:".01",minOrderAmount:"5",quantityMultiplier:".01",priceMultiplier:".01",maxOrderQty:"100",maxMarketOrderQty:"100",takerFeeRate:".0006"};
const storage=()=>{const map=new Map();return {async get(k){return structuredClone(map.get(k));},async put(k,v){map.set(k,structuredClone(v));}};};
const plan={side:"buy",qty:".05",price:"100",stopLoss:"98",takeProfit:"106"};
test("demo signing is hardcoded to paptrading and restricts endpoint",async()=>{
 const body=demoOrder(plan,"d123");
 const res=await demoRequest(env,"/api/v3/trade/place-order",{},body,async(url,opt)=>{
  assert.equal(url.hostname,"api.bitget.com");assert.equal(opt.headers.paptrading,"1");assert.equal(opt.method,"POST");
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(env.BITGET_DEMO_SECRET),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const sig=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(String(now)+"POST"+url.pathname+opt.body));
  assert.equal(opt.headers["ACCESS-SIGN"],btoa(String.fromCharCode(...new Uint8Array(sig))));return Response.json({code:"00000",data:{orderId:"123"}});
 },()=>now);
 assert.equal(res.orderId,"123");
 await assert.rejects(demoRequest(env,"/api/v3/account/withdrawal",{},body),/DEMO_ENDPOINT_NOT_ALLOWED/);
 await assert.rejects(demoRequest(env,"/api/v3/trade/place-order",{}, {...body,category:"SPOT"}),/DEMO_ORDER_NOT_ALLOWED/);
});
test("one USDT cannot bypass exchange minimum or use leverage",()=>{
 assert.match(demoPlan(ticker,instrument,[],"1","100",now).reason,/minimum/);
 assert.equal(demoOrder(plan,"d123").marginMode,"isolated");
});
const snap=path=>{
 if(path.endsWith("settings"))return {uid:"1",holdMode:"one_way_mode",symbolConfigList:[{category,symbol,marginMode:"isolated",leverage:"1"}]};
 if(path.endsWith("assets"))return {usdtEquity:"100",assets:[{coin:"USDT",available:"100",debt:"0"}]};
 if(path.endsWith("current-position")||path.endsWith("unfilled-orders"))return {list:[]};
 if(path.endsWith("unfilled-strategy-orders"))return [];
 throw Error("unexpected");
};
test("demo does not arm before account check or send orders at one USDT",async()=>{
 const st=storage();let placed=0;
 assert.equal((await demoStatus(env,st)).enabled,false);
 assert.equal((await demoControl({},st,{action:"start",budget:"1",confirm:"DEMO_ONLY"},snap)).statusCode,409);
 const armed=await demoControl(env,st,{action:"start",budget:"1",confirm:"DEMO_ONLY"},snap);assert.equal(armed.enabled,true);assert.equal(armed.equity,"100");assert.equal(armed.available,"100");
 await demoTick(env,st,async(path)=>{if(path.endsWith("instruments"))return [instrument];if(path.endsWith("tickers"))return [ticker];if(path.endsWith("candles"))return [];if(path.endsWith("place-order"))placed++;return snap(path);},()=>now);
 const state=await demoStatus(env,st);assert.equal(state.status,"WAIT");assert.equal(placed,0);assert.equal(state.uid,undefined);assert.equal(state.identity,undefined);
 await demoControl(env,st,{action:"stop"});assert.equal((await demoStatus(env,st)).enabled,false);
});
test("unresolved persisted order is queried, never submitted again",async()=>{
 const st=storage();await demoControl(env,st,{action:"start",budget:"10",confirm:"DEMO_ONLY"},snap);
 const state=await st.get("demo.auto.v1");state.pending=demoOrder(plan,"d123");await st.put("demo.auto.v1",state);
 let writes=0,queries=0;
 const api=async(path)=>{if(path.endsWith("order-info")){queries++;throw Error("DEMO_NETWORK");}if(path.endsWith("place-order"))writes++;return snap(path);};
 await demoTick(env,st,api);await demoTick(env,st,api);
 assert.equal(queries,2);assert.equal(writes,0);assert.equal((await demoStatus(env,st)).enabled,false);assert.equal((await demoStatus(env,st)).pending.clientOid,"d123");
});

test("filled entry never treats the preceding flat snapshot as a completed position",async()=>{
 const st=storage();await demoControl(env,st,{action:"start",budget:"10",confirm:"DEMO_ONLY"},snap);
 const state=await st.get("demo.auto.v1");state.pending=demoOrder(plan,"d123");await st.put("demo.auto.v1",state);
 const api=async path=>path.endsWith("order-info")?{clientOid:"d123",orderId:"9",symbol,category,side:"buy",cumExecQty:".05",avgPrice:"100",orderStatus:"filled"}:snap(path);
 await demoTick(env,st,api,()=>now);
 assert.equal((await demoStatus(env,st)).status,"MONITORING");assert.ok((await demoStatus(env,st)).position);
 await demoTick(env,st,api,()=>now+60000);
 assert.equal((await demoStatus(env,st)).status,"RECONCILING");
 await demoTick(env,st,api,()=>now+120000);
 assert.equal((await demoStatus(env,st)).status,"COMPLETE");assert.equal((await demoStatus(env,st)).enabled,false);
});

test("demo signed transport never follows redirects and reports safe errors",async()=>{
 let calls=0;
 await assert.rejects(demoRequest(env,"/api/v3/account/settings",{},null,async(url,opt)=>{
  calls++;assert.equal(opt.redirect,"manual");assert.equal(opt.headers.paptrading,"1");
  return new Response(null,{status:302,headers:{Location:"https://untrusted.example"}});
 }),/DEMO_REDIRECT_302/);assert.equal(calls,1);
 await assert.rejects(demoRequest(env,"/api/v3/account/settings",{},null,async()=>new Response(null,{status:403})),/DEMO_HTTP_403/);
 await assert.rejects(demoRequest(env,"/api/v3/account/settings",{},null,async()=>{throw new DOMException("private detail","TimeoutError");}),e=>e.message.includes("DEMO_TIMEOUT")&&!e.message.includes("private"));
 assert.equal(transportCode(new TypeError("Invalid header private detail")),"DEMO_INVALID_HEADER");
});
test("read-only demo diagnostics stop on first rejected settings request",async()=>{
 let calls=[];
 const failed=await demoConnectionTest(env,async path=>{calls.push(path);throw Error("DEMO_HTTP_403 ("+path+")");});
 assert.deepEqual(calls,["/api/v3/account/settings"]);assert.equal(failed.checks.at(-1).ok,false);
 calls=[];
 const passed=await demoConnectionTest(env,async path=>{calls.push(path);return snap(path);});
 assert.deepEqual(calls,["/api/v3/account/settings","/api/v3/account/assets","/api/v3/position/current-position","/api/v3/trade/unfilled-orders","/api/v3/trade/unfilled-strategy-orders"]);assert.ok(passed.checks.every(c=>c.ok));
});

test("only the exact demo position null-list sentinel is accepted",()=>{
 for(const kind of ["positions","orders","strategies"]){
  assert.deepEqual(demoList([],kind),[]);
  assert.deepEqual(demoList({list:[]},kind),[]);
  assert.deepEqual(demoList({list:[{symbol:"BTCUSDT"}]},kind),[{symbol:"BTCUSDT"}]);
  for(const value of [null,undefined,{}, {list:""}, {list:[null]}, {list:[],cursor:"next"},{list:null,cursor:"next"}])assert.throws(()=>demoList(value,kind),/DEMO_/);
  if(kind==="positions")assert.deepEqual(demoList({list:null},kind),[]);
  else assert.throws(()=>demoList({list:null},kind),/DEMO_/);
 }
});
test("demo can arm for explicit bare empty lists, but not ambiguous lists",async()=>{
 const bare=path=>path.endsWith("current-position")||path.endsWith("unfilled-orders")?[]:snap(path);
 assert.equal((await demoControl(env,storage(),{action:"start",budget:"1",confirm:"DEMO_ONLY"},bare)).enabled,true);
 const invalid=path=>path.endsWith("unfilled-orders")?{list:null}:snap(path);
 const blocked=await demoControl(env,storage(),{action:"start",budget:"1",confirm:"DEMO_ONLY"},invalid);
 assert.equal(blocked.error,"DEMO_OPEN_ORDERS_NULL_LIST");
 const diagnostic=await demoConnectionTest(env,invalid);
 assert.equal(diagnostic.checks.find(c=>c.name==="Pending orders").detail,"DEMO_OPEN_ORDERS_NULL_LIST");
});

test("observed empty demo positions response passes preflight without ignoring pending orders",async()=>{
 const empty=path=>path.endsWith("current-position")?{list:null}:snap(path);
 const st=storage();
 const result=await demoControl(env,st,{action:"start",budget:"1",confirm:"DEMO_ONLY"},empty);
 assert.equal(result.enabled,true);assert.equal(result.status,"ARMED");
 assert.ok((await demoConnectionTest(env,empty)).checks.every(c=>c.ok));
 const pending=path=>path.endsWith("unfilled-orders")?{list:[{symbol:"BTCUSDT"}]}:empty(path);
 assert.equal((await demoControl(env,storage(),{action:"start",budget:"1",confirm:"DEMO_ONLY"},pending)).error,"DEMO_ACCOUNT_MUST_BE_FLAT");
 const malformed=path=>path.endsWith("current-position")?{}:empty(path);
 assert.equal((await demoControl(env,storage(),{action:"start",budget:"1",confirm:"DEMO_ONLY"},malformed)).error,"DEMO_POSITIONS_UNKNOWN_OBJECT");
});

test("execution test plan uses smallest legal quantity and no strategy candles",()=>{
 const i={...instrument,maxMarketOrderQty:"100"};
 const p=demoTestPlan(ticker,i,"100","100",now);
 assert.equal(p.side,"buy");assert.ok(Number(p.qty)*Number(p.price)<10);
 assert.match(demoTestPlan(ticker,i,"1","100",now).reason,/minimum/);
 const close=demoCloseOrder(p,p.qty,"d123");assert.equal(close.reduceOnly,"yes");assert.equal(close.side,"sell");assert.equal(close.orderType,"market");
});
test("demo timed close is signed, reduce-only and cannot become an unrestricted market order",async()=>{
 const close=demoCloseOrder(plan,".05","d123");
 await demoRequest(env,"/api/v3/trade/place-order",{},close,async(url,opt)=>{
  assert.equal(opt.headers.paptrading,"1");assert.equal(JSON.parse(opt.body).reduceOnly,"yes");
  return Response.json({code:"00000",data:{orderId:"9"}});
 });
 await assert.rejects(demoRequest(env,"/api/v3/trade/place-order",{}, {...close,reduceOnly:"no"}),/DEMO_ORDER_NOT_ALLOWED/);
});
test("timed test closes after five minutes, confirms fills and flat account before second entry",async()=>{
 const st=storage(),armed=await demoControl(env,st,{action:"start-test",budget:"100",confirm:"DEMO_ONLY"},snap);assert.equal(armed.mode,"EXECUTION_TEST");
 let tm=Date.now(),holding=false,orders=[],last;
 const api=async(path,params,body)=>{
  if(path.endsWith("instruments"))return [{...instrument,maxMarketOrderQty:"100"}];
  if(path.endsWith("tickers"))return [{...ticker,ts:tm}];
  if(path.endsWith("max-open-available"))return {available:"100",maxBuyOpen:"1",buyOpenCost:"10"};
  if(path.endsWith("place-order")){orders.push(body);last=body;holding=body.reduceOnly!=="yes";return {orderId:"9"};}
  if(path.endsWith("order-info"))return {clientOid:last.clientOid,orderId:"9",symbol,category,side:last.side,cumExecQty:last.qty,avgPrice:"100",orderStatus:"filled",reduceOnly:last.reduceOnly};
  if(path.endsWith("current-position"))return {list:holding?[{symbol,category,holdMode:"one_way_mode",posSide:"long",marginMode:"isolated",leverage:"1",total:last.qty,available:last.qty,unrealisedPnl:"0"}]:[]};
  if(path.endsWith("unfilled-strategy-orders"))return holding?[{symbol,category,posSide:"long",stopLoss:last.stopLoss,takeProfit:last.takeProfit,status:"pending"}]:[];
  return snap(path);
 };
 const tick=async()=>demoTick(env,st,api,()=>tm);
 await tick();assert.equal(orders.length,1);tm+=60000;await tick();
 tm+=240000;await tick();assert.equal(orders.length,1);
 tm+=60000;await tick();assert.equal(orders.length,2);assert.equal(orders[1].reduceOnly,"yes");
 tm+=60000;await tick();assert.equal((await demoStatus(env,st)).testCloseConfirmed,true);
 tm+=60000;await tick();tm+=60000;await tick();
 assert.equal((await demoStatus(env,st)).testCycles,1);assert.equal(orders.length,2);
 tm+=60000;await tick();assert.equal(orders.length,3);assert.equal(orders[2].reduceOnly,"no");
});

test("new strategy continues only after observed protected position and two flat snapshots",async()=>{
 const st=storage();await demoControl(env,st,{action:"start",budget:"10",confirm:"DEMO_ONLY"},snap);
 const state=await st.get("demo.auto.v1");state.pending=demoOrder(plan,"d123");await st.put("demo.auto.v1",state);
 let holding=false;
 const api=async path=>{
  if(path.endsWith("order-info"))return {clientOid:"d123",orderId:"9",symbol,category,side:"buy",cumExecQty:".05",avgPrice:"100",orderStatus:"filled"};
  if(holding&&path.endsWith("current-position"))return {list:[{symbol,category,posSide:"long",total:".05",marginMode:"isolated",leverage:"1",unrealisedPnl:"0"}]};
  if(holding&&path.endsWith("unfilled-strategy-orders"))return [{symbol,category,posSide:"long",stopLoss:"98",takeProfit:"106",status:"pending"}];
  return snap(path);
 };
 await demoTick(env,st,api,()=>now);holding=true;await demoTick(env,st,api,()=>now+60000);
 assert.equal((await demoStatus(env,st)).protectionSeen,true);
 holding=false;await demoTick(env,st,api,()=>now+120000);await demoTick(env,st,api,()=>now+180000);
 const end=await demoStatus(env,st);assert.equal(end.enabled,true);assert.equal(end.status,"WAIT");assert.equal(end.position,null);
 assert.deepEqual(end.events.map(x=>x.type),["OPEN","FLAT_VERIFIED"]);
 assert.equal(end.events[1].avgPrice,undefined);
 await demoControl(env,st,{action:"stop"});assert.equal((await demoStatus(env,st)).enabled,false);
});

test("fixed settings persist without credentials; invalid requests and active edits rejected",async()=>{
 const st=storage();
 const saved=await demoControl({},st,{action:"save-settings",budget:"1.25",coinMode:"FIXED",fixedSymbol:"PIUSDT",confirm:"DEMO_ONLY"});
 assert.deepEqual(saved.settings,{marketType:"FUTURES",coinMode:"FIXED",fixedSymbol:"PIUSDT",budget:"1.25"});
 assert.equal((await demoControl({},st,{action:"save-settings",budget:"1",coinMode:"AUTO",fixedSymbol:"PIUSDT",confirm:"DEMO_ONLY"})).statusCode,400);
 assert.equal((await demoControl(env,st,{action:"start-test",budget:"1",confirm:"DEMO_ONLY"},snap)).statusCode,400);
 const piSnap=path=>path.endsWith("settings")?{...snap(path),symbolConfigList:[{category,symbol:"PIUSDT",marginMode:"isolated",leverage:"1"}]}:snap(path);
 const armed=await demoControl(env,st,{action:"start",budget:"1.25",confirm:"DEMO_ONLY"},piSnap);
 assert.equal(armed.singlePhase,true);assert.equal(armed.runCoin.fixedSymbol,"PIUSDT");
 assert.equal((await demoControl(env,st,{action:"save-settings",budget:"10",coinMode:"AUTO",confirm:"DEMO_ONLY"})).statusCode,409);
 const calls=[];
 await demoTick(env,st,async(path,params)=>{if(path.endsWith("instruments")||path.endsWith("tickers")){calls.push(params.symbol);return [];}return piSnap(path);},()=>now);
 assert.deepEqual(calls,[]);assert.match((await demoStatus(env,st)).reason,/No validated current-revision model/);
});

test("market settings are exclusive and paper mode never calls signed exchange API",async()=>{
 const st=storage(),noApi=()=>{throw Error("unexpected signed API");};
 const b={action:"start",marketType:"SPOT",coinMode:"FIXED",fixedSymbol:"PIUSDT",budget:"1.25",confirm:"DEMO_ONLY"};
 const a=await demoControl({},st,b,noApi);assert.equal(a.execution,"PAPER");assert.equal(a.available,"1.25");assert.equal(a.enabled,true);
 assert.equal((await demoControl(env,st,{...b,marketType:"FUTURES"},noApi)).statusCode,409);
 await demoControl({},st,{action:"stop"},noApi);assert.equal((await demoStatus({},st)).enabled,false);
 assert.equal((await demoControl({},st,{...b,marketType:"INVALID"},noApi)).statusCode,400);
});


test("technical test explicitly permits Spot paper only, no account API",async()=>{
 const api=()=>assert.fail("Paper must never call signed API"),body={action:"start",budget:"10",confirm:"DEMO_ONLY",coinMode:"FIXED",fixedSymbol:"PIUSDT",technicalTest:true};
 for(const marketType of ["AUTO","FUTURES"])assert.equal((await demoControl({},storage(),{...body,marketType},api)).statusCode,400);
 const st=storage(),started=await demoControl({},st,{...body,marketType:"SPOT"},api);
 assert.equal(started.execution,"PAPER");assert.equal(started.ml.state,"RULE_TEST");assert.equal(started.enabled,true);assert.equal(started.settings.technicalTest,true);
 assert.equal((await demoControl({},st,{...body,marketType:"SPOT"},api)).statusCode,409);
 const stopped=await demoControl({},st,{action:"stop"},api);assert.equal(stopped.enabled,false);
});

test("dynamic wallet settings accept positive precise amounts but arm only with sufficient available balance",async()=>{
 for(const budget of ["0.00000001","1","50.01","10000000.12345678"]){
  const st=storage(),b={action:"save-settings",budget,confirm:"DEMO_ONLY"};
  assert.equal((await demoControl({},st,b)).settings.budget,budget);
 }
 for(const budget of ["0","-1","1e3","12.000000001"," 1","1\n",1,null]){
  assert.equal((await demoControl({},storage(),{action:"save-settings",budget,confirm:"DEMO_ONLY"})).statusCode,400);
 }
 assert.equal((await demoControl(env,storage(),{action:"start",budget:"101",confirm:"DEMO_ONLY"},snap)).error,"DEMO_INSUFFICIENT_BALANCE");
});
test("opening preflight requires exact side capacity and available margin before submitting",async()=>{
 const path="/api/v3/account/max-open-available";
 const buy={...plan,qty:"0.05"},good={available:"100",maxBuyOpen:"0.05",buyOpenCost:"5"};
 const read=async(p,params,b)=>{assert.equal(p,path);assert.deepEqual(b,{category,symbol,marginMode:"isolated",orderType:"limit",side:"buy",price:"100",size:"0.05"});return good;};
 assert.equal(await entryFeasible(read,buy,"10","100"),true);
 for(const response of [{...good,maxBuyOpen:"0.04"},{...good,available:"4"},{...good,buyOpenCost:"11"}])assert.equal(await entryFeasible(async()=>response,buy,"10","100"),false);
 await assert.rejects(entryFeasible(async()=>({...good,buyOpenCost:""}),buy,"10","100"),/DEMO_PREFLIGHT_INVALID/);
 const st=storage();await demoControl(env,st,{action:"start-test",budget:"100",confirm:"DEMO_ONLY"},snap);
 const api=async p=>p.endsWith("instruments")?[instrument]:p.endsWith("tickers")?[ticker]:p===path?{...good,maxBuyOpen:"0",buyOpenCost:"0"}:p.endsWith("place-order")?assert.fail("must not place order"):snap(p);
 await demoTick(env,st,api,()=>now);
 const result=await demoStatus(env,st);assert.equal(result.pending,null);assert.equal(result.status,"WAIT");
});
