"""Offline research. No automatic deployment or live orders."""
import argparse, hashlib, json, math, pathlib, sys
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier
from lightgbm import LGBMClassifier
from importlib.util import spec_from_file_location, module_from_spec
spec=spec_from_file_location("legacy_metrics", pathlib.Path(__file__).with_name("train-demo-ml.py"))
legacy=module_from_spec(spec); spec.loader.exec_module(legacy)
SCHEMA="tm-futures-features-v2"

def vector(f):
    if f["proposedSide"] not in ("LONG","SHORT") or f["style"] not in ("SCALPING","DAY") or len(f["emaSlopes"])!=3: raise ValueError("invalid feature schema")
    x=[1 if f["proposedSide"]=="LONG" else -1,*f["emaSlopes"],f["rsi"],f["atrPct"],f["spreadPct"],f["fundingRate"],f["netRewardRisk"]]
    if not all(isinstance(v,(float,int)) and math.isfinite(v) for v in x): raise ValueError("nonfinite feature")
    return x

def xgb_tree(n):
    if "leaf" in n: return {"leaf":float(n["leaf"])}
    children={c["nodeid"]:c for c in n["children"]}
    return {"f":int(n["split"].removeprefix("f")),"t":float(n["split_condition"]),"op":"lt","left":xgb_tree(children[n["yes"]]),"right":xgb_tree(children[n["no"]])}

def lgb_tree(n):
    if "leaf_value" in n: return {"leaf":float(n["leaf_value"])}
    if n["decision_type"]!="<=": raise ValueError("unsupported split")
    return {"f":int(n["split_feature"]),"t":float(n["threshold"]),"op":"lte","left":lgb_tree(n["left_child"]),"right":lgb_tree(n["right_child"])}

def tree(n,x):
    if "leaf" in n: return n["leaf"]
    v=x[n["f"]]; yes=np.float32(v)<np.float32(n["t"]) if n["op"]=="lt" else v<=n["t"]
    return tree(n["left"] if yes else n["right"],x)

def portable(m,x):
    a=m["logistic"]; z=[a["b"]+np.dot(a["w"],x)]
    for name in ("xgboost","lightgbm"):
        a=m[name]; z.append(a["base"]+sum(tree(t,x) for t in a["trees"]))
    return 1/(1+np.exp(-np.clip(z,-40,40)))

def flags(p):
    return (p.min(axis=1)>=.55)&(p.mean(axis=1)>=.60)&(np.ptp(p,axis=1)<=.20)

def evaluate(rows,p):
    selected=flags(p)
    out={s:{"ensemble":legacy.metrics(rows,selected,s),"baseline":legacy.metrics(rows,[True]*len(rows),s)} for s in ("base","stress")}
    out["models"]={name:{s:legacy.metrics(rows,p[:,j]>=.60,s) for s in ("base","stress")} for j,name in enumerate(("logistic","xgboost","lightgbm"))}
    return out

def passes(result):
    for scenario in ("base","stress"):
        a=result[scenario]["ensemble"]; b=result[scenario]["baseline"]
        if a["trades"]<30 or a["netPnlUsdt"]<=0 or a["expectancyUsdt"] is None or a["expectancyUsdt"]<=max(0,b["expectancyUsdt"] or 0) or a["profitFactor"] is None or a["profitFactor"]<1.2 or a["closedPnlDrawdownUsdt"]>b["closedPnlDrawdownUsdt"]: return False
    return True

def fit(rows):
    rows=sorted(rows,key=lambda r:(r["ts"],r["symbol"]))
    kept=[]; end=-1
    for r in rows:
        if r["ts"]>=end: kept.append(r);end=r["labelEnd"]
    rows=kept;n=len(rows)
    if n<600: return {"passed":False,"reason":"NEED_600_NONOVERLAPPING_OBSERVATIONS","count":n}
    c1=n*60//100;c2=n*80//100
    train=[r for r in rows[:c1] if r["labelEnd"]<rows[c1]["ts"]]
    valid=[r for r in rows[c1:c2] if r["labelEnd"]<rows[c2]["ts"]];test=rows[c2:]
    def xy(rs):return np.array([vector(r["features"]) for r in rs],dtype=np.float64),np.array([int(r["base"]["netPnl"]>0) for r in rs])
    x,y=xy(train)
    if min(sum(y),len(y)-sum(y))<50:return {"passed":False,"reason":"INSUFFICIENT_CLASSES"}
    scale=StandardScaler().fit(x);lr=LogisticRegression(C=.5,max_iter=1000).fit(scale.transform(x),y)
    xgb=XGBClassifier(n_estimators=80,max_depth=3,learning_rate=.05,min_child_weight=15,reg_lambda=3,base_score=.5,objective="binary:logistic",n_jobs=2,random_state=42).fit(x,y)
    lgb=LGBMClassifier(n_estimators=80,max_depth=3,num_leaves=7,min_child_samples=30,learning_rate=.05,reg_lambda=3,verbosity=-1,n_jobs=2,random_state=42).fit(x,y)
    w=lr.coef_[0]/scale.scale_
    models={"logistic":{"w":w.tolist(),"b":float(lr.intercept_[0]-np.dot(w,scale.mean_))},"xgboost":{"base":0,"trees":[xgb_tree(json.loads(t)) for t in xgb.get_booster().get_dump(dump_format="json")]},"lightgbm":{"base":0,"trees":[lgb_tree(t["tree_structure"]) for t in lgb.booster_.dump_model()["tree_info"]]}}
    report={}
    for name,rs in (("validation",valid),("holdout",test)):
        xx,_=xy(rs);p=np.column_stack((lr.predict_proba(scale.transform(xx))[:,1],xgb.predict_proba(xx)[:,1],lgb.predict_proba(xx)[:,1]))
        pp=np.array([portable(models,row) for row in xx])
        if not np.allclose(p,pp,rtol=0,atol=2e-5) or not np.array_equal(flags(p),flags(pp)):raise ValueError("portable prediction parity failed")
        report[name]=evaluate(rs,p)
    ok=all(passes(v) for v in report.values())
    return {"passed":ok,"count":n,"dataEnd":rows[-1]["labelEnd"],"report":report,**({"models":models} if ok else {})}

def main():
    p=argparse.ArgumentParser();p.add_argument("datasets",nargs="+");p.add_argument("--out",required=True,help="new candidate JS file");args=p.parse_args()
    groups={"SCALPING":[],"DAY":[]};hashes=[];budgets=set()
    for file in args.datasets:
        raw=pathlib.Path(file).read_bytes();data=json.loads(raw)
        if data.get("version")!=SCHEMA or data.get("style") not in groups:raise ValueError("incompatible research dataset")
        hashes.append(hashlib.sha256(raw).hexdigest());budgets.add(float(data["budget"]))
        for row in data["rows"]:
            if row["style"]!=data["style"] or row["symbol"]!=data["symbol"] or row["features"]["style"]!=row["style"] or row["features"]["symbol"]!=row["symbol"] or not isinstance(row["ts"],int) or not isinstance(row["labelEnd"],int) or row["labelEnd"]<=row["ts"]:raise ValueError("invalid row")
            for s in ("base","stress"):
                v=row[s]
                if v is not None and not math.isfinite(v["netPnl"]):raise ValueError("invalid P&L")
            groups[row["style"]].append(row)
    if len(budgets)!=1:raise ValueError("Use a single research budget per run")
    styles={k:fit(v) for k,v in groups.items()}
    report={k:{a:b for a,b in v.items() if a!="models"} for k,v in styles.items()}
    print(json.dumps(report,indent=2,allow_nan=False))
    if not any(v["passed"] for v in styles.values()):sys.exit("NO_VALIDATED_MODEL")
    candidate={"schema":SCHEMA,"status":"VALIDATED_RESEARCH_CANDIDATE","dataEnd":min(v["dataEnd"] for v in styles.values() if v["passed"]),"budget":budgets.pop(),"datasetHashes":hashes,"styles":styles}
    out=pathlib.Path(args.out)
    if out.resolve()==(pathlib.Path(__file__).resolve().parents[1]/"apps/worker/demo-models.mjs").resolve():sys.exit("Review candidate before manual deployment")
    with out.open("x",encoding="utf8") as fh:fh.write("export default "+json.dumps(candidate,allow_nan=False,separators=(",",":"))+";\n")
if __name__=="__main__":main()
