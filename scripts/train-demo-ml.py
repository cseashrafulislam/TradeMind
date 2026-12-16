"""Offline challenger evaluation only. Does not export order-capable models."""
import json, sys, math
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

def vector(f):
    return [1 if f["proposedSide"] == "LONG" else -1,
            *[v for t in f["trend"] for v in (t["ema9vs21Pct"], t["rsi"])],
            f["ema21vs50Pct"], f["atrPct"], f["spreadPct"],
            f["stopDistancePct"], f["targetDistancePct"], f["grossRewardRisk"],
            *f["recentReturnsPct"]]

def metrics(rows, selected, scenario):
    vals = [r[scenario]["netPnl"] for r, yes in zip(rows, selected) if yes and r[scenario] is not None]
    total = sum(vals)
    gain = sum(max(0, x) for x in vals)
    loss = sum(max(0, -x) for x in vals)
    equity = peak = dd = 0
    for x in vals:
        equity += x
        peak = max(peak, equity)
        dd = max(dd, peak-equity)
    return {"trades":len(vals),"unfilled":sum(1 for r,yes in zip(rows,selected) if yes and r[scenario] is None),
            "netPnlUsdt":total,"expectancyUsdt":total/len(vals) if vals else None,
            "profitFactor":gain/loss if loss else None,"closedPnlDrawdownUsdt":dd}

def main():
    if len(sys.argv)!=2:
        raise SystemExit("Usage: python scripts/train-demo-ml.py observations.json")
    with open(sys.argv[1], encoding="utf8") as fh:
        data=json.load(fh)
    if data.get("version")!="demo-research-v1":
        raise SystemExit("Unsupported research dataset")
    rows=data["rows"]
    if len(rows)<200 or any(a["labelEnd"]>b["ts"] for a,b in zip(rows,rows[1:])):
        raise SystemExit("INSUFFICIENT_DATA: need at least 200 nonoverlapping qualified observations")
    n=len(rows); cut1=n*60//100; cut2=n*80//100
    # Strict chronological split; purge any label that touches the next period.
    train=[r for r in rows[:cut1] if r["labelEnd"]<rows[cut1]["ts"]]
    valid=[r for r in rows[cut1:cut2] if r["labelEnd"]<rows[cut2]["ts"]]
    test=rows[cut2:]
    def xy(rs):
        x=[vector(r["features"]) for r in rs]
        if not all(all(isinstance(v,(int,float)) and math.isfinite(v) for v in a) for a in x):
            raise SystemExit("Invalid feature vector")
        return x,[int(r["base"]["netPnl"]>0) for r in rs]
    x,y=xy(train)
    if len(train)<100 or len(valid)<35 or len(test)<40 or min(sum(y),len(y)-sum(y))<20:
        raise SystemExit("INSUFFICIENT_DATA: chronological groups or training class counts too small")
    models={"logistic":make_pipeline(StandardScaler(),LogisticRegression(C=0.5,max_iter=1000)),
            "gradient_boosting":HistGradientBoostingClassifier(max_iter=100,max_leaf_nodes=7,min_samples_leaf=20,l2_regularization=2,early_stopping=False,random_state=42)}
    result={"status":"RESEARCH_ONLY_NOT_DEPLOYED","train":len(train),"validation":len(valid),"holdout":len(test),"threshold":0.60,"limitations":data["limitations"],"models":{}}
    for name, model in models.items():
        model.fit(x,y)
        result["models"][name]={}
        for split, rs in (("validation",valid),("untouched_holdout",test)):
            xx,yy=xy(rs)
            flags=[p[1]>=0.60 for p in model.predict_proba(xx)]
            result["models"][name][split]={s:{"model":metrics(rs,flags,s),"technical_baseline":metrics(rs,[True]*len(rs),s)} for s in ("base","stress")}
    print(json.dumps(result,indent=2,allow_nan=False))

if __name__=="__main__":
    main()
