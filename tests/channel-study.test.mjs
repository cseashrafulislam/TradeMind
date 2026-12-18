import test from "node:test";
import assert from "node:assert/strict";
import {event,simulate,statistics,carryScreen,reject} from "../scripts/channel-study.mjs";
import {exitTrade} from "../scripts/intraday-replay.mjs";
const H=3600000,DAY=H*24;
const bars=Array.from({length:60},(_,j)=>[j*H,100,102,98,100,1000]);
const instrument={takerFeeRate:".0006",minOrderAmount:"1",minOrderQty:".01",maxOrderQty:"9999",quantityMultiplier:".01",priceMultiplier:".01"};
function asset(){return {symbol:"ETHUSDT",market:structuredClone(bars),mark:structuredClone(bars),instrument,funding:new Map()};}
test("channel uses prior bars only and rejects ambiguous two-sided sweeps",()=>{
 const rows=structuredClone(bars);
 rows[48][3]=95;
 const e=event(rows,49);
 assert.equal(e.RECLAIM,1);assert.equal(e.atr,4);
 rows[49]=[49*H,1,5000,1,5000,10000000];
 assert.deepEqual(event(rows,49),e);
 rows[48][2]=104;assert.equal(event(rows,49).RECLAIM,0);
 rows[48][4]=103;assert.equal(event(rows,49).BREAK,1);
 rows[45][5]=0;assert.equal(event(rows,49),null);
});
test("four-hour traces use exact deadlines, funding direction, stop-first and adverse gap",()=>{
 const a=asset();a.span=4*H;
 for(const rows of [a.market,a.mark])rows.forEach((r,j)=>r[0]=j*4*H);
 a.funding.set(4*H,".001");
 const plan={side:"buy",qty:"1",signalAt:0,stopLoss:95,takeProfit:105,price:101};
 const trace=[],c={tickRounding:true,halfSpread:0,slip:0,feeMult:1,holdHours:8,trace:(...v)=>trace.push(v)};
 const closed=exitTrade(a,0,plan,c);
 assert.equal(closed.at,8*H);assert.equal(closed.funding,"-0.1");assert.equal(closed.net,"-0.22");
 assert.equal(trace.length,1);assert.equal(trace[0][0],4*H);
 a.mark[1]=[4*H,90,115,85,95,500];
 const gap=exitTrade(a,0,plan,c);
 assert.equal(gap.reason,"STOP");assert.equal(gap.reference,"90");
 assert.equal(exitTrade(a,0,plan,{...c,worstStop:true}).exit,"85");
});
test("single position, delayed fill, decimals, minimum and Spot short veto",()=>{
 const a=asset(),d={name:"FUTURES",start:0,end:60*H,span:H};
 const e={...event(bars,49),t:49*H,j:49,a,RECLAIM:1};
 const run=(budget,mode="BASE")=>simulate(d,[e,e], "RECLAIM",mode,budget);
 assert.equal(run("1").history.length,0);
 const r=run("100");assert.equal(r.history.length,1);
 assert.equal(r.history[0].entryAt,49*H);assert.equal(run("100","DELAY").history[0].entryAt,50*H);
 assert.ok(r.dd>0&&r.net<0);
 const b=statistics(d,r,"100");
 assert.ok(Math.abs(b.gains+b.losses-b.costs-b.net)<2e-6);
 e.RECLAIM=-1;assert.equal(run("100").history[0].side,"sell");
 d.name="SPOT";assert.equal(run("100").history.length,0);
});
test("funding proxy excludes current and future settlement and pairs identical instruments",()=>{
 const a=asset(),s=asset();s.span=4*H;
 s.market=[[0,100,100,100,100,20]];
 a.funding=new Map([[H,".001"],[4*H,".02"],[5*H,".01"]]);
 const row=carryScreen({markets:[s],span:4*H},{markets:[a],start:0,end:6*H})[0];
 assert.equal(row.maxProxyBps,10);assert.equal(row.eligible,0);
});
test("neither attractive metrics nor a single winner unlock validation",()=>{
 const b={trades:6,net:2,pf:3,sharpe:2,ddPct:2,adjustedLower:-1,withoutBest:-.1,folds:[1,1,-1,1]};
 const reasons=reject(b,b,b);
 for(const reason of ["SPARSE","UNCERTAIN","UNSTABLE","RETROSPECTIVE_ONLY","NO_FORWARD_ACCEPTANCE"])assert.ok(reasons.includes(reason));
 const flat=statistics({start:0,end:60*DAY},{marks:[],history:[],dd:0,net:0},"100");
 assert.equal(flat.ci95,null);assert.equal(flat.pf,null);assert.equal(flat.sharpe,null);
});
