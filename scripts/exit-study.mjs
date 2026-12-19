// Bounded research-only paired attribution. No exchange order dependencies.
import fs from "node:fs";
import {pathToFileURL} from "node:url";
import {inputs} from "./channel-study.mjs";
import {rowsFor,portfolio} from "./adaptive-study.mjs";
const H=3600000,DAY=24*H,sum=a=>a.reduce((s,x)=>s+x,0),round=x=>Number(x.toFixed(8)),iso=t=>new Date(t).toISOString();
export function attribution(ledger,paired=[]){
 const losses=ledger.filter(x=>x.net<0),gross=sum(ledger.map(x=>x.raw)),cost=sum(ledger.map(x=>x.cost));
 const missed=losses.filter(x=>x.exitAudit?.maxNet!=null&&Number(x.exitAudit.maxNet)>0);
 const possible=ledger.filter(x=>x.exitAudit?.maxNet!=null).length;
 const differences=paired.map(x=>x.challenger.net-x.baseline.net);
 const byReason={};
 for(const x of ledger){const r=byReason[x.reason]??={count:0,net:0,gross:0,cost:0};r.count++;r.net+=x.net;r.gross+=x.raw;r.cost+=x.cost;}
 for(const r of Object.values(byReason)){for(const k of ["net","gross","cost"])r[k]=round(r[k]);}
 return {gross:round(gross),cost:round(cost),lossTrades:losses.length,grossPositiveNetLoss:losses.filter(x=>x.raw>0).length,
  heldEvidenceTrades:possible,profitableExcursionThenLoss:missed.length,excursionLossNet:round(sum(missed.map(x=>x.net))),
  paired:{count:paired.length,activated:paired.filter(x=>x.challenger.exitAudit.lockAt!==null).length,
   improved:differences.filter(x=>x>1e-9).length,worsened:differences.filter(x=>x< -1e-9).length,
   delta:round(sum(differences)),baselineNet:round(sum(paired.map(x=>x.baseline.net))),challengerNet:round(sum(paired.map(x=>x.challenger.net)))},byReason};
}
function compact(run){const {ledger,paired,...r}=run;return {...r,attribution:attribution(ledger??[],paired??[])};}
export function study(root){
 const data=inputs(root),spot=data.find(x=>x.name==="SPOT"),early=data.find(x=>x.name==="SPOT_EARLY"),future=data.find(x=>x.name==="FUTURES"),before=data.find(x=>x.name==="FUTURES_EARLY");
 const sr=rowsFor(spot,"SPOT",early.start),fr=[...rowsFor(before,"FUTURES"),...rowsFor(future,"FUTURES")];
 const windows=[
  ["SPOT","2023-24",sr,early.start,spot.start],["SPOT","2024-25",sr,spot.start,Date.UTC(2025,11,19)],["SPOT","2025-26",sr,Date.UTC(2025,11,19),spot.end],
  ["FUTURES","EARLY",fr,before.start,before.end],["FUTURES","MIDDLE",fr,future.start,Date.UTC(2026,10,20)],["FUTURES","LATE",fr,Date.UTC(2026,10,20),future.end]];
 const results=[];
 for(const [market,id,all,start,end] of windows){
  const rows=all.filter(r=>r.c.signalAt>=start&&r.c.signalAt+r.c.holdHours*H<=end).map(r=>({...r,end:Math.min(r.end,end)}));
  const folds=[{start,end,models:{}}],runs={};
  for(const mode of ["RULES","SLOW_BREAKOUT","RANGE_RECLAIM"]){
   runs[mode]={};
   for(const scenario of ["BASE","STRESS","DELAY"]){
    const base=portfolio(rows,folds,mode,scenario,start,end,{audit:true,pair:true});
    const lock=portfolio(rows,folds,mode,scenario,start,end,{audit:true,lock:true});
    runs[mode][scenario]={baseline:compact(base),lock:compact(lock),portfolioDelta:round(lock.net-base.net)};
   }
  }
  results.push({market,id,start:iso(start),end:iso(end),days:(end-start)/DAY,runs});
 }
 return {status:"NO APPROVED STRATEGY",version:"exit-lock-1r-v1",inputs:"Existing frozen Bitget snapshot; historical periods previously inspected",
  hypothesis:"Single fixed cost-covering stop ratchet after a completed close at one initial R, effective next bar; not an optimized threshold.",
  limitations:"Independent reset accounts, overlapping policies and same historical universe; paired comparison is not a portfolio and cannot prove executable profit. Spread/slippage and order rules are modeled. Exit-bar extrema excluded. No prospective evidence, no automatic promotion.",results};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [root,out]=process.argv.slice(2),r=study(root);
 fs.writeFileSync(out,JSON.stringify(r)+"\n");
 for(const w of r.results)for(const [policy,v] of Object.entries(w.runs)){
  const b=v.BASE.baseline,l=v.BASE.lock,a=b.attribution;
  console.log(w.market,w.id,policy,"trades",b.trades,l.trades,"net",b.net,l.net,"stress",v.STRESS.lock.net,"delay",v.DELAY.lock.net,
   "paired",a.paired.delta,"giveback",a.profitableExcursionThenLoss,"cost",a.cost,"PF",l.pf);
 }
}
