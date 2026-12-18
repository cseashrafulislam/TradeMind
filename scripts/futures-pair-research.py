"""Fixed pair and single-position futures challengers on closed 1h data.
Research only, no exchange account access, use no leverage above 1x.
"""
import argparse,importlib.util,json,math,pathlib,statistics,collections
from decimal import Decimal as D,ROUND_DOWN,ROUND_UP,ROUND_FLOOR,ROUND_CEILING
def module(name,path):
    spec=importlib.util.spec_from_file_location(name,pathlib.Path(__file__).with_name(path))
    obj=importlib.util.module_from_spec(spec);spec.loader.exec_module(obj);return obj
h=module("hourly","futures-hourly-data.py");w=module("wallet","futures-wallet-research.py")
H=h.H;DAY=h.DAY;ZERO=D(0);ONE=D(1)
PAIR_POLICIES=("RELATIVE_MOMENTUM","RELATIVE_REVERSAL","FUNDING_SPREAD")
SINGLE_POLICIES=("SINGLE_TREND_72H","SINGLE_PULLBACK_48H")
POLICIES=PAIR_POLICIES+SINGLE_POLICIES
BUDGETS=("10","17.35","23.75","33.33","40","50")
COSTS={"BASE":dict(feeMult=1,spreadBps=10,slippageBps=10,fundDebit=D(1),fundCredit=D(1),worstStop=False),
       "STRESS":dict(feeMult=2,spreadBps=25,slippageBps=25,fundDebit=D("1.25"),fundCredit=D(".75"),worstStop=False),
       "WORST_STOP":dict(feeMult=2,spreadBps=25,slippageBps=25,fundDebit=D("1.25"),fundCredit=D(".75"),worstStop=True)}
RISK=D(".0075");MARGIN=D(".70");DAILY=D(".01");SESSION=D(".03")
class Market:
    price=w.Market.price;fee_rate=w.Market.fee_rate
    def __init__(self,d):
        self.symbol=d["symbol"];self.hash=d["sha256"];i=d["instrument"]
        self.bars=[w.bar(r) for r in d["market"]];self.mark=[w.bar(r) for r in d["mark"]]
        self.funding={t:D(r) for t,r in d["funding"]}
        self.qty_step=D(i["sizeMultiplier"]);self.min_qty=D(i["minTradeNum"]);self.min_quote=D(i["minTradeUSDT"]);self.tick=D(i["priceEndStep"])*D(10)**-int(i["pricePlace"]);self.max_qty=D(i["maxMarketOrderQty"]);self.fee=max(D(i["takerFeeRate"]),D(".001"))
        close=[float(x["close"]) for x in self.bars]
        returns=[0]+[math.log(b/a) for a,b in zip(close,close[1:])]
        self.f={}
        for j in range(169,len(close)):
            hist=self.bars[j-24:j];prev=self.bars[j-25:j-1]
            atr=statistics.mean(float(max(a["high"]-a["low"],abs(a["high"]-b["close"]),abs(a["low"]-b["close"]))) for a,b in zip(hist,prev))
            ret=close[j-1]/close[j-169]-1;rs=returns[j-72:j];vol=statistics.pstdev(rs)
            if atr<=0 or vol<=0:continue
            t=self.bars[j]["ts"]
            fund=sum((r for ft,r in self.funding.items() if t-72*H<=ft<t),ZERO)
            self.f[j]={"ret":ret,"atr":D(str(atr)),"returns":rs,"fund":fund,"close":self.bars[j-1]["close"],"ret24":close[j-1]/close[j-25]-1,"ret4":close[j-1]/close[j-5]-1,"ret1":close[j-1]/close[j-2]-1}
def load(directory):
    manifest=json.loads((directory/"manifest.json").read_text())
    if manifest.get("schema")!="FUTURES_HOURLY_MANIFEST_V1" or tuple(manifest.get("universe",()))!=h.UNIVERSE or (manifest.get("start"),manifest.get("evaluationStart"),manifest.get("end"))!=(h.START,h.EVAL_START,h.END):raise ValueError("manifest mismatch")
    out={}
    for s in h.UNIVERSE:
        d=h.validate(json.loads((directory/(s+".json")).read_text()),s)
        if manifest["hashes"][s]!=d["sha256"]:raise ValueError("manifest hash mismatch")
        out[s]=Market(d)
    return out
def ranked_pairs(markets,j,policy,c):
    """All ranking inputs are from completed candles and strictly previous funding events."""
    if policy not in PAIR_POLICIES:raise ValueError("unknown pair policy")
    fs={s:m.f.get(j) for s,m in markets.items()}
    if any(f is None for f in fs.values()):return []
    pairs=[]
    for a,lo in fs.items():
        for b,sh in fs.items():
            if a==b:continue
            corr=statistics.correlation(lo["returns"],sh["returns"])
            if corr<.5:continue
            spread=lo["ret"]-sh["ret"]
            if policy=="RELATIVE_MOMENTUM":
                if spread<.03:continue
                score=spread
            elif policy=="RELATIVE_REVERSAL":
                if spread>-.03:continue
                score=-spread
            else:
                # Prior 72-hour net funding is only a heuristic, not a known next rate.
                differential=sh["fund"]-lo["fund"]
                friction=sum((2*markets[s].fee_rate(c)+D(c["spreadBps"]+2*c["slippageBps"])/10000 for s in (a,b)),ZERO)
                if differential<=friction:continue
                score=float(differential-friction)
            pairs.append((score,a,b))
    return sorted(pairs,key=lambda v:(-v[0],v[1],v[2]))
def size(markets,j,a,b,cash,c,risk):
    legs=[];total_unit=ZERO;worst_fee=ZERO
    for sym,side in ((a,1),(b,-1)):
        m=markets[sym];mid=m.bars[j]["open"];f=m.f[j];entry=m.price(mid,side,c)
        stop=w.step_round(mid-side*D("2.5")*f["atr"],m.tick,ROUND_FLOOR if side==1 else ROUND_CEILING)
        if stop<=0 or entry<=0 or side*(mid-stop)<=0:return None,"INVALID_STOP"
        fee=m.fee_rate(c);exit=m.price(stop,-side,c)
        unit=side*(entry-exit)+fee*(entry+exit)+entry*D(".002")
        if unit<=0:return None,"INVALID_RISK"
        total_unit+=unit/entry;worst_fee=max(worst_fee,fee)
        legs.append(dict(symbol=sym,side=side,entry=entry,stop=stop,unit=unit,feeRate=fee))
    cap=min(cash*MARGIN/(2*(ONE+worst_fee)),risk/total_unit)
    if cap<=0:return None,"RISK_MINIMUM"
    for l in legs:
        m=markets[l["symbol"]];q=w.step_round(min(cap/l["entry"],m.max_qty),m.qty_step,ROUND_DOWN)
        if q<m.min_qty or q*l["entry"]<m.min_quote:return None,"PAIR_MINIMUM"
        l.update(qty=q,notional=q*l["entry"],entryFee=q*l["entry"]*l["feeRate"])
    notionals=[l["notional"] for l in legs]
    if max(notionals)>min(notionals)*D("1.10"):return None,"HEDGE_ROUNDING"
    planned=sum((l["qty"]*l["unit"] for l in legs),ZERO)
    employed=sum((l["notional"]+l["entryFee"] for l in legs),ZERO)
    if employed>cash*MARGIN or planned>risk:raise ValueError("pair cap violated")
    return {"legs":legs,"plannedRisk":planned},"OK"
def ranked_single(markets,j,policy):
    fs={s:m.f.get(j) for s,m in markets.items()}
    if not fs or any(f is None for f in fs.values()):return []
    threshold=(3*len(fs)+4)//5
    bullish=sum(f["ret"]>0 for f in fs.values())>=threshold
    bearish=sum(f["ret"]<0 for f in fs.values())>=threshold
    rows=[]
    for sym,f in fs.items():
        side=1 if bullish and f["ret"]>=.03 else -1 if bearish and f["ret"]<=-.03 else 0
        if not side:continue
        if policy=="SINGLE_TREND_72H" and side*f["ret24"]<=0:continue
        if policy=="SINGLE_PULLBACK_48H" and not (side*f["ret4"]<0 and side*f["ret1"]>0):continue
        score=abs(f["ret"])/statistics.pstdev(f["returns"])
        rows.append((score,sym,side))
    return sorted(rows,key=lambda v:(-v[0],v[1]))
def size_single(markets,j,sym,side,cash,c,risk):
    m=markets[sym];mid=m.bars[j]["open"];f=m.f[j]
    if abs(mid-f["close"])>f["atr"]:return None,"ENTRY_GAP"
    stop_distance=max(mid*D(".02"),D("2.5")*f["atr"])
    entry=m.price(mid,side,c);stop=w.step_round(mid-side*stop_distance,m.tick,ROUND_FLOOR if side==1 else ROUND_CEILING)
    if stop<=0 or entry<=0:return None,"INVALID_STOP"
    fee=m.fee_rate(c);out=m.price(stop,-side,c)
    unit=side*(entry-out)+fee*(entry+out)+entry*D(".002")
    if unit<=0:return None,"INVALID_RISK"
    q=w.step_round(min(cash*MARGIN/(entry*(ONE+fee)),risk/unit,m.max_qty),m.qty_step,ROUND_DOWN)
    if q<m.min_qty or q*entry<m.min_quote:return None,"SINGLE_MINIMUM"
    if q*unit>risk or q*entry*(ONE+fee)>cash*MARGIN:raise ValueError("single cap violated")
    return {"legs":[dict(symbol=sym,side=side,entry=entry,stop=stop,unit=unit,feeRate=fee,qty=q,notional=q*entry,entryFee=q*entry*fee)],"plannedRisk":q*unit},"OK"
def funding(m,j,l,c,uncertain):
    ts=m.mark[j]["ts"];rate=m.funding.get(ts+H)
    if rate is None:return ZERO
    signed=rate*l["side"]
    if uncertain and signed<0:return ZERO
    px=m.mark[j]["high"] if uncertain else m.mark[j]["close"]
    return l["qty"]*px*signed*(c["fundDebit"] if signed>=0 else c["fundCredit"])
def replay(markets,budget,policy,c,start,end,ranks=None):
    budget=w.wallet_budget(budget)
    if policy not in POLICIES:raise ValueError("unknown policy")
    pair=policy in PAIR_POLICIES
    if start<h.EVAL_START or end>h.END or start>=end or start%H or end%H:raise ValueError("bad window")
    cash=budget;peak=cash;dd=ZERO;worst=ZERO;locked=False;day=None;day_open=cash;daily_locked=False
    pos=None;fees=ZERO;funds=ZERO;trades=[];rejections=collections.Counter();opportunities=0
    first=(start-h.START)//H;last=(end-h.START)//H
    def prices(j,kind):
        return [markets[l["symbol"]].mark[j][kind] for l in pos["legs"]]
    def value(mids):
        result=cash
        for l,mid in zip(pos["legs"],mids):
            p=markets[l["symbol"]].price(mid,-l["side"],c)
            result+=l["side"]*l["qty"]*(p-l["entry"])-l["qty"]*p*l["feeRate"]
        return result
    def mark(equity,adverse=None):
        nonlocal peak,dd,worst,locked,daily_locked
        peak=max(peak,equity);dd=max(dd,(peak-equity)/peak)
        worst=max(worst,dd,(peak-adverse)/peak if adverse is not None else ZERO)
        if equity<=peak*(ONE-SESSION):locked=True
        if equity<=day_open*(ONE-DAILY):daily_locked=True
    def apply_funding(j,uncertain):
        nonlocal cash,funds
        for l in pos["legs"]:
            f=funding(markets[l["symbol"]],j,l,c,uncertain);cash-=f;funds+=f;pos["funding"]+=f
    def close(mids,at,reason):
        nonlocal cash,pos,fees
        gross=ZERO;exit_fees=ZERO
        for l,mid in zip(pos["legs"],mids):
            p=markets[l["symbol"]].price(mid,-l["side"],c)
            gross+=l["side"]*l["qty"]*(p-l["entry"]);exit_fees+=l["qty"]*p*l["feeRate"]
        entry_fees=sum((l["entryFee"] for l in pos["legs"]),ZERO)
        cash+=gross-exit_fees;fees+=exit_fees
        net=gross-entry_fees-exit_fees-pos["funding"]
        trades.append({"entryAt":pos["ts"],"exitAt":at,"long":next((l["symbol"] for l in pos["legs"] if l["side"]==1),None),"short":next((l["symbol"] for l in pos["legs"] if l["side"]==-1),None),"net":str(net),"fees":str(entry_fees+exit_fees),"fundingCharge":str(pos["funding"]),"plannedRisk":str(pos["plannedRisk"]),"reason":reason})
        pos=None;mark(cash)
    for j in range(first,last):
        ts=h.START+j*H
        if day!=ts//DAY:
            day=ts//DAY;day_open=value(prices(j,"open")) if pos else cash;daily_locked=False
        if pos:
            opens=[markets[l["symbol"]].bars[j]["open"] for l in pos["legs"]]
            if any(l["side"]*(p-l["stop"])<=0 for p,l in zip(opens,pos["legs"])):
                close(opens,ts,"STOP_GAP")
            elif j-pos["j"]>=pos["hold"]:
                close(opens,ts,"TIME")
        # At most one entry per UTC day, no same-bar reentry after an exit.
        elif ts%DAY==0 and j<last-1 and cash>0 and not locked and not daily_locked:
            risk=max(ZERO,min(cash*RISK,cash-day_open*(ONE-DAILY),cash-peak*(ONE-SESSION)))
            key=(j,policy,c["feeMult"],c["spreadBps"],c["slippageBps"])
            if ranks is None:pairs=ranked_pairs(markets,j,policy,c) if pair else ranked_single(markets,j,policy)
            else:
                if key not in ranks:ranks[key]=ranked_pairs(markets,j,policy,c) if pair else ranked_single(markets,j,policy)
                pairs=ranks[key]
            opportunities+=len(pairs)
            for _,a,b in pairs:
                candidate,reason=size(markets,j,a,b,cash,c,risk) if pair else size_single(markets,j,a,b,cash,c,risk)
                if candidate is None:rejections[reason]+=1;continue
                entry_fee=sum((l["entryFee"] for l in candidate["legs"]),ZERO)
                cash-=entry_fee;fees+=entry_fee
                pos={**candidate,"j":j,"ts":ts,"hold":48 if policy in ("RELATIVE_REVERSAL","SINGLE_PULLBACK_48H") else 72,"funding":ZERO}
                break
        if pos:
            bad=[markets[l["symbol"]].bars[j]["low" if l["side"]==1 else "high"] for l in pos["legs"]]
            bad_mark=[markets[l["symbol"]].mark[j]["low" if l["side"]==1 else "high"] for l in pos["legs"]]
            triggered=[l["side"]*(p-l["stop"])<=0 for p,l in zip(bad,pos["legs"])]
            distress=any(l["side"]*(p-l["entry"])<=-l["entry"]*D(".9") for p,l in zip(bad_mark,pos["legs"]))
            adverse=value(bad_mark);worst=max(worst,(peak-adverse)/peak)
            if any(triggered) or distress:
                apply_funding(j,True)
                # Exit both legs. Non-triggering leg timing is unknown: use its adverse extreme.
                mids=[p if distress or c["worstStop"] or not hit else l["stop"] for p,hit,l in zip(bad,triggered,pos["legs"])]
                close(mids,ts+H,"MARGIN_DISTRESS" if distress else "PAIR_STOP" if pair else "SINGLE_STOP")
            else:
                apply_funding(j,False);mark(value(prices(j,"close")),value(bad_mark))
        else:mark(cash)
    if pos:close([markets[l["symbol"]].bars[last-1]["close"] for l in pos["legs"]],end,"PERIOD_END")
    nets=[D(t["net"]) for t in trades];total=sum(nets,ZERO)
    if cash-budget!=total or fees!=sum((D(t["fees"]) for t in trades),ZERO) or funds!=sum((D(t["fundingCharge"]) for t in trades),ZERO):raise ValueError("pair reconciliation failure")
    gain=sum((max(ZERO,x) for x in nets),ZERO);loss=sum((max(ZERO,-x) for x in nets),ZERO)
    return {"initial":str(budget),"ending":str(cash),"net":str(total),"return":float(total/budget),"trades":len(trades),"wins":sum(x>0 for x in nets),"profitFactor":float(gain/loss) if loss else None,"drawdown":float(dd),"adverseEnvelope":float(worst),"fees":str(fees),"fundingCharge":str(funds),"locked":locked,"opportunities":opportunities,"rejections":dict(rejections),"ledger":trades}
def run(markets,budgets=BUDGETS):
    budgets=tuple(map(w.wallet_budget,budgets))
    if not budgets or len(set(budgets))!=len(budgets):raise ValueError("distinct budget amounts required")
    windows=[("FULL",h.EVAL_START,h.END),("FIRST",h.EVAL_START,h.EVAL_START+30*DAY),("LAST",h.EVAL_START+30*DAY,h.END)]
    cases=[];candidates=[];ranks={}
    for budget in budgets:
        for policy in POLICIES:
            g=[]
            for scenario,c in COSTS.items():
                for window,start,end in windows:
                    v=replay(markets,budget,policy,c,start,end,ranks)
                    if window!="FULL":v.pop("ledger")
                    g.append({"budget":str(budget),"policy":policy,"scenario":scenario,"window":window,**v})
            cases+=g
            passed=all(x["trades"]>=(12 if x["window"]=="FULL" else 5) and x["return"]>0 and x["profitFactor"] is not None and x["profitFactor"]>=1.2 and x["adverseEnvelope"]<=.10 for x in g)
            candidates.append({"budget":str(budget),"policy":policy,"diagnosticPass":passed,"decision":"RESEARCH_ONLY_NO_ORDERS"})
    return {"schema":"FUTURES_HOURLY_CHALLENGER_V1","sourceHashes":{s:m.hash for s,m in markets.items()},"start":h.START,"evaluationStart":h.EVAL_START,"end":h.END,"budgets":[str(x) for x in budgets],"policies":POLICIES,"risk":str(RISK),"marginCap":str(MARGIN),"candidates":candidates,"cases":cases,"limitations":"Previously inspected calendar period, newly collected hourly candles and four additional futures symbols; not independent forward validation. Current contract minima and conservative modeled execution; 1x each leg, pair strategies approximately equal notional, single strategies use one position, no guaranteed neutrality or stop fill. Both legs use adverse price envelopes when exit timing is uncertain; funding credits omitted on uncertain intrabar exits, stress funding credit/debit haircuts. Cash/no trades is not profit. No order book historical fills, live orders or promotion."}
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("directory",type=pathlib.Path);p.add_argument("report",type=pathlib.Path);p.add_argument("--budget",action="append");a=p.parse_args()
    try:b=tuple(map(w.wallet_budget,a.budget or BUDGETS))
    except ValueError as e:p.error(str(e))
    if len(set(b))!=len(b):p.error("distinct budget amounts required")
    out=run(load(a.directory),b);a.report.write_text(json.dumps(out,indent=2,allow_nan=False)+"\n")
    for x in out["cases"]:
        if x["window"]=="FULL":print(x["budget"],x["policy"],x["scenario"],round(x["return"]*100,4),x["trades"],x["wins"],x["rejections"])
    print("passes",sum(x["diagnosticPass"] for x in out["candidates"]))
