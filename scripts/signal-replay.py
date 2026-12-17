"""Chronological, capital-independent evaluation of sampled order attempts.
Unit-notional P&L is not wallet P&L. No fills are invented for cancelled FOKs.
Risk replay approximates the production attempt cap, loss streak and cooldown;
the 2% wallet loss gate still requires dynamic position sizing at execution.
"""
from datetime import datetime, timezone
import math
def evaluate_attempts(rows,selected,scenario):
    day=None; attempts=streak=0; cooldown=0
    pnl=[]; unfilled=blocked=selected_count=0; exits={};fees=funding=0
    for row,yes in zip(rows,selected):
        if not yes:continue
        selected_count+=1
        ts=row["ts"]; current=datetime.fromtimestamp(ts/1000,timezone.utc).date()
        if day!=current:day=current;attempts=streak=0
        if attempts>=3 or streak>=2 or ts<cooldown:
            blocked+=1;continue
        attempts+=1
        outcome=row[scenario]
        if outcome is None:
            unfilled+=1
            continue
        net=outcome["netPnl"]
        if not math.isfinite(net):raise ValueError("invalid normalized return")
        pnl.append(net)
        reason=outcome.get("reason","UNKNOWN");exits[reason]=exits.get(reason,0)+1
        fees+=outcome.get("fees",0);funding+=outcome.get("funding",0)
        close=outcome.get("end",row["labelEnd"])
        if not isinstance(close,int) or not ts<close<=row["labelEnd"]:raise ValueError("invalid simulated close time")
        streak=streak+1 if net<0 else 0
        cooldown=close+(600000 if net<0 else 180000)
    gain=sum(max(0,x) for x in pnl);loss=sum(max(0,-x) for x in pnl)
    total=sum(pnl);equity=peak=dd=0
    for x in pnl:
        equity+=x;peak=max(peak,equity);dd=max(dd,peak-equity)
    return {"trades":len(pnl),"wins":sum(x>0 for x in pnl),"losses":sum(x<0 for x in pnl),"exitReasons":exits,"fees":fees,"funding":funding,"unfilled":unfilled,"blocked":blocked,"selected":selected_count,"attempts":len(pnl)+unfilled,"netPnlUsdt":total,"expectancyUsdt":total/len(pnl) if pnl else None,"profitFactor":gain/loss if loss else None,"closedPnlDrawdownUsdt":dd}
