"""Read-only Futures wallet replay. Fixed 1x simulated positions; no exchange orders."""
import argparse, collections, importlib.util, json, math, pathlib, re, statistics
from decimal import Decimal as D, ROUND_DOWN, ROUND_UP, ROUND_FLOOR, ROUND_CEILING
spec=importlib.util.spec_from_file_location("market_source",pathlib.Path(__file__).with_name("futures-wallet-data.py"))
source=importlib.util.module_from_spec(spec);spec.loader.exec_module(source)
H4=source.H4;DAY=source.DAY;ZERO=D(0);ONE=D(1)
STRATEGIES=("BREAKOUT_BOTH","BREAKOUT_LONG","BREAKOUT_SHORT","ROTATION_BOTH","RANGE_BOTH")
COSTS={"BASE":{"feeMult":1,"spreadBps":10,"slippageBps":10,"worstStop":False},"STRESS":{"feeMult":2,"spreadBps":25,"slippageBps":25,"worstStop":False},"WORST_STOP":{"feeMult":2,"spreadBps":25,"slippageBps":25,"worstStop":True}}
RISK=D(".01"); DAILY_LOSS=D(".02"); MAX_MARGIN=D(".80")
# Fixed challenger rules, not fitted to the replay. The historical baseline is unchanged.
GUARD_RISK=D(".005");GUARD_DAILY=D(".01");GUARD_DRAWDOWN=D(".03");GUARD_COST_SHARE=D(".30")
POLICIES=("BASELINE","CAPITAL_GUARD","REGIME_GUARD")
def entry_risk_limit(cash,day_open,peak):
    """Remaining planned loss budget; gaps and funding can exceed modeled risk."""
    return max(ZERO,min(cash*GUARD_RISK,cash-day_open*(ONE-GUARD_DAILY),cash-peak*(ONE-GUARD_DRAWDOWN)))
def regime_allows(markets,i,side,strategy):
    # Closed history only. All coins need usable data; no incomplete-universe fallback.
    fs=[m.features.get(i) for m in markets.values()]
    if not fs or any(f is None for f in fs):return False
    up=sum(f["fast"]>f["slow"]>f["old"] for f in fs)
    down=sum(f["fast"]<f["slow"]<f["old"] for f in fs)
    threshold=(3*len(fs)+4)//5 # ceil(60% breadth)
    return max(up,down)<threshold if strategy=="RANGE_BOTH" else (up if side==1 else down)>=threshold
def wallet_budget(value):
    """Initial USDT wallet; exact positive decimal with a finite serialization boundary."""
    if isinstance(value,bool) or not isinstance(value,(str,int,D)):
        raise ValueError("budget must be a positive exact USDT amount (16 whole digits, 8 decimal places)")
    raw=format(value,"f") if isinstance(value,D) else str(value)
    if not re.fullmatch(r"[0-9]{1,16}(?:\.[0-9]{1,8})?",raw):
        raise ValueError("budget must be a positive exact USDT amount (16 whole digits, 8 decimal places)")
    amount=D(raw)
    if amount<=0:
        raise ValueError("budget must be a positive USDT amount")
    return D(format(amount.normalize(),"f"))
def budget_key(value):return format(value,"f")
def budget_json(value):
    # Keep historic numeric results where the decimal survives JSON round-trip.
    # Otherwise preserve the exact amount as a string, including unsafe JS integers.
    if value==value.to_integral_value():return int(value) if value<=9007199254740991 else budget_key(value)
    approximate=float(value)
    return approximate if D(str(approximate))==value else budget_key(value)
Q=lambda x:D(str(x))
def n(x):return float(x)
def bar(row):return {"ts":row[0],**dict(zip(("open","high","low","close","volume"),map(D,row[1:])))}
def step_round(v,step,rounding):return (v/step).to_integral_value(rounding=rounding)*step
class Market:
    def __init__(self,doc):
        self.symbol=doc["symbol"];self.instrument=doc["instrument"];self.hash=doc["sha256"]
        self.bars=[bar(r) for r in doc["market"]];self.mark=[bar(r) for r in doc["mark"]];self.funding=dict((t,D(r)) for t,r in doc["funding"])
        self.qty_step=D(self.instrument["sizeMultiplier"]);self.min_qty=D(self.instrument["minTradeNum"]);self.min_quote=D(self.instrument["minTradeUSDT"]);self.tick=D(self.instrument["priceEndStep"])*D(10)**-int(self.instrument["pricePlace"]);self.max_qty=D(self.instrument["maxMarketOrderQty"])
        self.fee=max(D(self.instrument["takerFeeRate"]),D(".001"))
        self.features={}
        for i in range(56,len(self.bars)):
            h=self.bars[:i]; closes=[n(x["close"]) for x in h[-56:]];last=h[-1]
            tr=[max(n(x["high"]-x["low"]),abs(n(x["high"]-p["close"])),abs(n(x["low"]-p["close"]))) for p,x in zip(h[-15:-1],h[-14:])]
            atr=statistics.mean(tr); fast=statistics.mean(closes[-20:]);slow=statistics.mean(closes[-50:]);old=statistics.mean(closes[-56:-6])
            prior=closes[-21:-1];sd=statistics.pstdev(prior);z=(closes[-1]-statistics.mean(prior))/sd if sd>0 else 0
            self.features[i]={"close":closes[-1],"open":n(last["open"]),"atr":atr,"fast":fast,"slow":slow,"old":old,"upper":max(n(x["high"]) for x in h[-21:-1]),"lower":min(n(x["low"]) for x in h[-21:-1]),"mom":closes[-1]/closes[-43]-1,"z":z}
    def price(self,mid,side,c):
        v=mid*(ONE+side*Q(c["spreadBps"])/20000)*(ONE+side*Q(c["slippageBps"])/10000)
        return step_round(v,self.tick,ROUND_CEILING if side==1 else ROUND_FLOOR)
    def fee_rate(self,c):return self.fee*c["feeMult"]
    def settle(self,i,qty,side,c,uncertain=False):
        m=self.mark[i];t=m["ts"];charge=ZERO
        # Funding at the end of a bar belongs to this bar; no double-count at the next open.
        # If an intrabar exit's timing is unknown, charge possible debits but ignore credits.
        for ts,rate in self.funding.items():
            if t<ts<=t+H4:
                signed=side*rate
                if c["feeMult"]>1 or uncertain:
                    signed=max(ZERO,signed)*c["feeMult"]
                mid=m["close"] if ts==t+H4 and not uncertain else (m["high"] if signed>=0 else m["low"])
                charge+=qty*mid*signed
        return charge

def load(directory):
    m=json.loads((directory/"manifest.json").read_text())
    if m["start"]!=source.START or m["evaluationStart"]!=source.EVAL_START or m["end"]!=source.END or tuple(m["universe"])!=source.UNIVERSE or len(m["results"])!=len(source.UNIVERSE):raise ValueError("frozen manifest mismatch")
    result={}
    for s in source.UNIVERSE:
        d=source.validate(json.loads((directory/(s+".json")).read_text()),s)
        if not any(r["symbol"]==s and r["hash"]==d["sha256"] and r["status"] in ("DOWNLOADED","REUSED") for r in m["results"]):raise ValueError("manifest digest mismatch")
        result[s]=Market(d)
    return result

def signal(f,strategy,ts):
    if f is None or f["atr"]<=0:return None
    atr=f["atr"];p=f["close"];up=f["fast"]>f["slow"] and f["slow"]>f["old"];down=f["fast"]<f["slow"] and f["slow"]<f["old"]
    if strategy.startswith("BREAKOUT"):
        side=1 if up and p>f["upper"] and strategy!="BREAKOUT_SHORT" else -1 if down and p<f["lower"] and strategy!="BREAKOUT_LONG" else 0
        strength=abs(p-(f["upper"] if side==1 else f["lower"]))/atr
        hold=12;multiple=2.5
    elif strategy=="ROTATION_BOTH":
        if ts%DAY:return None
        side=1 if up and f["mom"]>0 else -1 if down and f["mom"]<0 else 0
        strength=abs(f["mom"])/(atr/p);hold=6;multiple=2.5
    elif strategy=="RANGE_BOTH":
        if abs(f["slow"]/f["old"]-1)>.01:return None
        side=1 if f["z"]< -2 and p>f["open"] else -1 if f["z"]>2 and p<f["open"] else 0
        strength=abs(f["z"]);hold=6;multiple=2.5
    else:raise ValueError("unknown strategy")
    if not side:return None
    return {"side":side,"strength":strength,"stop":Q(p-side*multiple*atr),"hold":hold}

def size_order(m,mid,s,balance,c,risk_limit=None,cost_guard=False):
    side=s["side"];entry=m.price(mid,side,c)
    stop=step_round(s["stop"],m.tick,ROUND_FLOOR if side==1 else ROUND_CEILING)
    if not stop>0 or side*(mid-stop)<=0 or not entry>0:return None,"INVALID_STOP"
    exit=m.price(stop,-side,c);fee=m.fee_rate(c)
    # Include both modeled fees and a conservative funding allowance in sizing.
    unit_risk=side*(entry-exit)+fee*(entry+exit)+entry*D(".002")
    if unit_risk<=0:return None,"INVALID_RISK"
    cash_cap=(balance*MAX_MARGIN)/(entry*(ONE+fee))
    if cost_guard:
        flat_exit=m.price(mid,-side,c)
        roundtrip=side*(entry-flat_exit)+fee*(entry+flat_exit)+entry*D(".002")
        if roundtrip>abs(mid-stop)*GUARD_COST_SHARE:return None,"COST_TOO_HIGH"
    limit=balance*RISK if risk_limit is None else min(balance*RISK,risk_limit)
    risk_cap=limit/unit_risk
    qty=step_round(min(cash_cap,risk_cap,m.max_qty),m.qty_step,ROUND_DOWN)
    min_qty=max(m.min_qty,step_round(m.min_quote/entry,m.qty_step,ROUND_UP))
    if cash_cap<min_qty:return None,"WALLET_MINIMUM"
    if qty<min_qty:return None,"RISK_MINIMUM"
    if qty*entry*(ONE+fee)>balance*MAX_MARGIN or qty*unit_risk>limit:raise ValueError("order cap violated")
    return {"qty":qty,"entry":entry,"stop":stop,"margin":qty*entry,"fee":qty*entry*fee,"risk":qty*unit_risk},"OK"

def simulate(markets,start,end,budget,strategy,c,policy="BASELINE"):
    if policy not in POLICIES:raise ValueError("unknown research policy")
    guarded=policy!="BASELINE"
    first=(start-source.START)//H4;last=(end-source.START)//H4
    if start<source.EVAL_START or end>source.END or first>=last or start%H4 or end%H4:raise ValueError("invalid fixed window")
    budget=wallet_budget(budget)
    cash=D(budget);peak=cash;drawdown=ZERO;low_dd=ZERO;pos=None;trades=[];fees=ZERO;funding=ZERO
    rejects=collections.Counter();opportunities=0;daily_block=0;day=None;day_open=cash;loss_streak=0
    session_locked=False;daily_locked=False;session_block=0
    def equity(mid):
        if not pos:return cash
        m=markets[pos["symbol"]]; price=m.price(mid,-pos["side"],c)
        return cash+pos["side"]*pos["qty"]*(price-pos["entry"])-pos["qty"]*price*m.fee_rate(c)
    def mark(value):
        nonlocal peak,drawdown,low_dd,session_locked,daily_locked
        peak=max(peak,value);drawdown=max(drawdown,(peak-value)/peak);low_dd=max(low_dd,drawdown)
        if guarded:
            if value<=peak*(ONE-GUARD_DRAWDOWN):session_locked=True
            if value<=day_open*(ONE-GUARD_DAILY):daily_locked=True
    def charge(i,uncertain):
        nonlocal cash,funding
        m=markets[pos["symbol"]];f=m.settle(i,pos["qty"],pos["side"],c,uncertain);cash-=f;funding+=f;pos["funding"]+=f
    def close(mid,at,reason):
        nonlocal cash,fees,pos,loss_streak
        m=markets[pos["symbol"]];exit=m.price(mid,-pos["side"],c)
        gross=pos["side"]*pos["qty"]*(exit-pos["entry"]);fee=pos["qty"]*exit*m.fee_rate(c)
        cash+=gross-fee;fees+=fee;net=gross-pos["fee"]-fee-pos["funding"]
        trades.append({"symbol":pos["symbol"],"side":"LONG" if pos["side"]==1 else "SHORT","entryAt":pos["at"],"exitAt":at,"qty":str(pos["qty"]),"entryPrice":str(pos["entry"]),"exitPrice":str(exit),"margin":str(pos["margin"]),"plannedRisk":str(pos["risk"]),"entryFee":str(pos["fee"]),"exitFee":str(fee),"funding":str(pos["funding"]),"net":str(net),"balance":str(cash),"reason":reason})
        loss_streak=loss_streak+1 if net<0 else 0
        pos=None;mark(cash)
    for i in range(first,last):
        ts=source.START+i*H4
        if day!=ts//DAY:
            day=ts//DAY;day_open=equity(markets[pos["symbol"]].mark[i]["open"]) if pos else cash;loss_streak=0;daily_locked=False
        if guarded and pos:
            opening_equity=equity(markets[pos["symbol"]].mark[i]["open"])
            if opening_equity<=peak*(ONE-GUARD_DRAWDOWN):session_locked=True
            if opening_equity<=day_open*(ONE-GUARD_DAILY):daily_locked=True
        if pos:
            m=markets[pos["symbol"]];f=m.features.get(i);b=m.bars[i];side=pos["side"]
            if f and strategy!="RANGE_BOTH":
                t=step_round(Q(f["close"]-side*2.5*f["atr"]),m.tick,ROUND_FLOOR if side==1 else ROUND_CEILING)
                if t>0:pos["stop"]=max(t,pos["stop"]) if side==1 else min(t,pos["stop"])
            if side*(b["open"]-pos["stop"])<=0:
                close(b["open"],ts,"STOP_GAP")
            elif i-pos["index"]>=pos["hold"] or f and ((strategy=="RANGE_BOTH" and side*(f["close"]-f["fast"])>=0) or (strategy!="RANGE_BOTH" and side*(f["close"]-f["fast"])<0)):
                close(b["open"],ts,"TREND_OR_TIME")
        elif i<last-1 and cash>0:
            if guarded and session_locked:session_block+=1
            elif loss_streak>=2 or daily_locked or cash<=day_open*(ONE-(GUARD_DAILY if guarded else DAILY_LOSS)):daily_block+=1
            else:
                candidates=[]
                for sym,m in markets.items():
                    a=signal(m.features.get(i),strategy,ts)
                    if a:candidates.append((sym,a))
                candidates.sort(key=lambda pair:(-pair[1]["strength"],pair[0]));opportunities+=len(candidates)
                for sym,a in candidates:
                    m=markets[sym];b=m.bars[i];f=m.features[i]
                    if a["side"]*(n(b["open"])-f["close"])>.5*f["atr"]:
                        rejects["ENTRY_GAP"]+=1;continue
                    if policy=="REGIME_GUARD" and not regime_allows(markets,i,a["side"],strategy):
                        rejects["REGIME_MISMATCH"]+=1;continue
                    limit=entry_risk_limit(cash,day_open,peak) if guarded else None
                    sized,reason=size_order(m,b["open"],a,cash,c,risk_limit=limit,cost_guard=policy=="REGIME_GUARD")
                    if sized is None:rejects[reason]+=1;continue
                    cash-=sized["fee"];fees+=sized["fee"]
                    pos={**sized,"symbol":sym,"side":a["side"],"at":ts,"index":i,"hold":a["hold"],"funding":ZERO}
                    break
        if pos:
            m=markets[pos["symbol"]];b=m.bars[i];mk=m.mark[i];side=pos["side"]
            adverse=mk["low"] if side==1 else mk["high"];market_bad=b["low"] if side==1 else b["high"]
            low_dd=max(low_dd,(peak-equity(adverse))/peak)
            # Conservative margin distress diagnostic, NOT an exchange liquidation calculation.
            margin_loss=side*pos["qty"]*(adverse-pos["entry"])-max(ZERO,pos["funding"])
            distress=pos["margin"]+margin_loss<=pos["margin"]*D(".10")
            stop_hit=side*(market_bad-pos["stop"])<=0
            if distress or stop_hit:
                charge(i,True)
                low_dd=max(low_dd,(peak-equity(adverse))/peak)
                close(market_bad if distress or c["worstStop"] else pos["stop"],ts+H4,"MARGIN_DISTRESS" if distress else "STOP")
            else:
                charge(i,False);low_dd=max(low_dd,(peak-equity(adverse))/peak);mark(equity(mk["close"]))
        else:mark(cash)
    if pos:close(markets[pos["symbol"]].bars[last-1]["close"],end,"PERIOD_END")
    total=sum((D(t["net"]) for t in trades),ZERO)
    if cash-D(budget)!=total:raise ValueError("capital reconciliation failed")
    if fees!=sum((D(t["entryFee"])+D(t["exitFee"]) for t in trades),ZERO) or funding!=sum((D(t["funding"]) for t in trades),ZERO):raise ValueError("cost reconciliation failed")
    gains=sum((max(ZERO,D(t["net"])) for t in trades),ZERO);losses=sum((max(ZERO,-D(t["net"])) for t in trades),ZERO)
    by_symbol={}
    for s in markets:
        tt=[t for t in trades if t["symbol"]==s]
        by_symbol[s]={"trades":len(tt),"net":str(sum((D(t["net"]) for t in tt),ZERO))}
    by_side={side:{"trades":sum(t["side"]==side for t in trades),"net":str(sum((D(t["net"]) for t in trades if t["side"]==side),ZERO))} for side in ("LONG","SHORT")}
    return {**({"policy":policy,"sessionRiskLocked":session_locked,"sessionBlockedBars":session_block} if guarded else {}),"initial":budget_json(budget),"ending":str(cash),"net":str(total),"netReturn":n(total/D(budget)),"trades":len(trades),"wins":sum(D(t["net"])>0 for t in trades),"profitFactor":n(gains/losses) if losses else None,"markedDrawdown":n(drawdown),"lowEnvelopeDrawdown":n(low_dd),"fees":str(fees),"fundingNetCharge":str(funding),"opportunities":opportunities,"dailyBlockedBars":daily_block,"rejections":dict(rejects),"bySymbol":by_symbol,"bySide":by_side,"ledger":trades}

def affordability(markets,budgets=(10,50)):
    budgets=tuple(map(wallet_budget,budgets))
    out={}
    for s,m in markets.items():
        price=m.bars[-1]["close"];required=max(m.min_qty,step_round(m.min_quote/price,m.qty_step,ROUND_UP));notional=required*price
        out[s]={"minQuantity":str(required),"lastObservedPrice":str(price),"minNotionalAtClose":str(notional),"minTradeUSDT":str(m.min_quote),"within80PctWallet":{budget_key(b):notional*(ONE+m.fee)<=b*MAX_MARGIN for b in budgets}}
    return out
def run(markets,budgets=(10,50),summary_only=False):
    budgets=tuple(map(wallet_budget,budgets))
    if not budgets or len(set(budgets))!=len(budgets):raise ValueError("provide distinct wallet amounts")
    windows=[("FULL_60D",source.EVAL_START,source.END),("FIRST_30D",source.EVAL_START,source.EVAL_START+30*DAY),("LAST_30D",source.EVAL_START+30*DAY,source.END)]
    results=[]
    for budget in budgets:
        for strategy in STRATEGIES:
            for label,c in COSTS.items():
                for window,start,end in windows:
                    v=simulate(markets,start,end,budget,strategy,c)
                    if summary_only or window!="FULL_60D":v.pop("ledger")
                    results.append({"budget":budget_json(budget),"strategy":strategy,"scenario":label,"window":window,"start":start,"end":end,**v})
    candidates=[]
    for budget in budgets:
        for strategy in STRATEGIES:
            cases=[x for x in results if x["budget"]==budget_json(budget) and x["strategy"]==strategy]
            passed=all(x["trades"]>=(30 if x["window"]=="FULL_60D" else 10) and x["netReturn"]>0 and x["profitFactor"] is not None and x["profitFactor"]>=1.2 and x["lowEnvelopeDrawdown"]<=.1 for x in cases)
            candidates.append({"budget":budget_json(budget),"strategy":strategy,"diagnosticPass":passed,"decision":"RESEARCH_ONLY_NO_ORDERS"})
    return {"schema":"FUTURES_SMALL_WALLET_V1","sourceHashes":{s:m.hash for s,m in markets.items()},"start":source.START,"evaluationStart":source.EVAL_START,"end":source.END,"wallets":[budget_json(b) for b in budgets],"universe":source.UNIVERSE,"leverage":1,"riskPerTrade":str(RISK),"maxMargin":str(MAX_MARGIN),"dailyLossGuard":str(DAILY_LOSS),"costs":COSTS,"affordability":affordability(markets,budgets),"candidates":candidates,"results":results,"limitations":"Historical simulation only, fixed non-PI/BTC currently listed universe and previously observed market era; no independent future validation. Current contract rules applied retrospectively; actual size rules/ticks/fees/account eligibility may differ. Actual public historical funding rates, modeled settlement mark prices and synthetic spread/slippage. Fixed 1x notional cap and conservative margin-distress check are not exact venue liquidation. Intrabar path and order book unavailable; stops simulated, adverse worst scenario uses candle extreme. Full and half windows overlap. No borrowed leverage above 1x, account access, actual order or automatic model promotion."}
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("directory",type=pathlib.Path);p.add_argument("report",type=pathlib.Path)
    p.add_argument("--budget",action="append",metavar="USDT",help="positive exact USDT wallet amount; repeat for comparison; omitted = legacy 10/50 benchmark")
    p.add_argument("--summary-only",action="store_true",help="omit trade ledgers from the report")
    a=p.parse_args()
    try:
        budgets=tuple(map(wallet_budget,a.budget or (10,50)))
        if len(set(budgets))!=len(budgets):raise ValueError("provide distinct wallet amounts")
    except ValueError as e:p.error(str(e))
    r=run(load(a.directory),budgets,a.summary_only);a.report.write_text(json.dumps(r,indent=2,allow_nan=False)+"\n")
    for x in r["results"]:
        if x["window"]=="FULL_60D":print(x["budget"],x["strategy"],x["scenario"],"end",round(float(x["ending"]),4),"pnl",round(float(x["net"]),4),"trades",x["trades"],"wins",x["wins"],"rejections",x["rejections"])
    print(json.dumps(r["candidates"],indent=2))
