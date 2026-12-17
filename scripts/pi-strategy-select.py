"""Historical discovery only. No candidate weights or order permission."""
import json, pathlib, sys, math
from importlib.util import spec_from_file_location,module_from_spec
spec=spec_from_file_location("replay",pathlib.Path(__file__).with_name("signal-replay.py"))
replay=module_from_spec(spec);spec.loader.exec_module(replay)
FAMILIES=("TREND","BREAKOUT","PULLBACK","RANGE_REVERSION")
REVISION="PI_LAB_V1"
DAY=86400000

def metrics(rows):
    return {scenario:replay.evaluate_attempts(rows,[True]*len(rows),scenario) for scenario in ("base","stress")}

def eligible(m,minimum):
    return all(v["trades"]>=minimum and v["netPnlUsdt"]>0 and v["expectancyUsdt"]>0 and v["profitFactor"] is not None and v["profitFactor"]>=1.2 and v["unfilled"]<=v["trades"]*.25 for v in m.values())

def select(data):
    if data["revision"]!=REVISION or set(data["results"])!=set(FAMILIES) or data["end"]<=data["start"]:raise ValueError("Invalid strategy lab")
    start,end=data["start"],data["end"]
    # Shared calendar boundaries, not each family's observation quantiles.
    cuts=[start+(end-start)*i//100 for i in (0,40,60,80,100)]
    comparisons={};passed=[]
    for name in FAMILIES:
        source=data["results"][name];rows=source["rows"]
        if any(r["family"]!=name or r["style"]!=data["style"] or r["symbol"]!=data["symbol"] or not start<=r["ts"]<r["labelEnd"]<=end or j and r["ts"]<rows[j-1]["labelEnd"] for j,r in enumerate(rows)):raise ValueError("Invalid non-overlapping family rows")
        development=[r for r in rows if r["labelEnd"]<=cuts[3]]
        folds=[metrics([r for r in development if r["ts"]>=a and r["labelEnd"]<=b]) for a,b in zip(cuts[:3],cuts[1:4])]
        total=metrics(development)
        comparisons[name]={"observations":len(development),"rejections":source["rejections"],"development":total,"folds":folds}
        # Keep the previous minimum sample bar, and demand positive net costs
        # in each development block. No ranking based on reserved holdout.
        if len(development)>=600 and eligible(total,30) and all(eligible(m,5) for m in folds):passed.append(name)
    def rank(name):
        d=comparisons[name]["development"]
        return (d["stress"]["netPnlUsdt"],-d["stress"]["closedPnlDrawdownUsdt"],d["base"]["netPnlUsdt"],-FAMILIES.index(name))
    champion=max(passed,key=rank) if passed else None
    report={"revision":REVISION,"market":data["market"],"style":data["style"],"historicalStart":start,"historicalEnd":end,"reservedStart":cuts[3],"comparisons":comparisons,"champion":champion,"reservedDiagnostic":None,"decision":"WAIT_NO_RESEARCH_CHAMPION","prospectiveRequired":True}
    if champion:
        rows=[r for r in data["results"][champion]["rows"] if r["ts"]>=cuts[3]]
        hold=metrics(rows)
        report["reservedDiagnostic"]=hold
        report["decision"]="HISTORICAL_CHAMPION_ONLY" if eligible(hold,30) else "WAIT_RESERVED_FAILED"
    return report

def main():
    report=select(json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf8")))
    def rename(v):
        if isinstance(v,dict):return {k.replace("Usdt","UnitNotionalReturn"):rename(x) for k,x in v.items()}
        if isinstance(v,list):return [rename(x) for x in v]
        return v
    print(json.dumps(rename(report),allow_nan=False))
if __name__=="__main__":main()
