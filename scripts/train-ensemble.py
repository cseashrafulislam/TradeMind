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
replay_spec=spec_from_file_location("signal_replay",pathlib.Path(__file__).with_name("signal-replay.py"))
replay=module_from_spec(replay_spec);replay_spec.loader.exec_module(replay)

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

POLICIES=("logistic","xgboost","lightgbm","consensus")
def flags(p,policy):
    if policy=="consensus":return (p.min(axis=1)>=.55)&(p.mean(axis=1)>=.60)&(np.ptp(p,axis=1)<=.20)
    return p[:,POLICIES.index(policy)]>=.60

def evaluate(rows,selected,risk_replay=False):
    out={}
    score=replay.evaluate_attempts if risk_replay else legacy.metrics
    for scenario in ("base","stress"):
        m=score(rows,selected,scenario)
        # Penalize abstention and stress nonfills through per-opportunity return.
        m["netPerOpportunity"]=m["netPnlUsdt"]/len(rows)
        out[scenario]={"model":m,"baseline":score(rows,[True]*len(rows),scenario)}
    return out

def passes(result,min_trades=30):
    for scenario in ("base","stress"):
        a=result[scenario]["model"]; b=result[scenario]["baseline"]
        if a["trades"]<min_trades or a["netPnlUsdt"]<=max(0,b["netPnlUsdt"]) or a["expectancyUsdt"] is None or a["expectancyUsdt"]<=max(0,b["expectancyUsdt"] or 0) or a["profitFactor"] is None or a["profitFactor"]<1.2 or a["closedPnlDrawdownUsdt"]>b["closedPnlDrawdownUsdt"] or a["unfilled"]>a["trades"]*.25:return False
    return True

def xy(rs):
    return np.array([vector(r["features"]) for r in rs],dtype=np.float64),np.array([int(r["base"] is not None and r["base"]["netPnl"]>0) for r in rs])

def fit_models(rows):
    x,y=xy(rows)
    if len(rows)<150 or min(sum(y),len(y)-sum(y))<30:return None
    scale=StandardScaler().fit(x);lr=LogisticRegression(C=.5,max_iter=1000).fit(scale.transform(x),y)
    xgb=XGBClassifier(n_estimators=80,max_depth=3,learning_rate=.05,min_child_weight=15,reg_lambda=3,base_score=.5,objective="binary:logistic",n_jobs=2,random_state=42).fit(x,y)
    lgb=LGBMClassifier(n_estimators=80,max_depth=3,num_leaves=7,min_child_samples=30,learning_rate=.05,reg_lambda=3,verbosity=-1,n_jobs=2,random_state=42).fit(x,y)
    w=lr.coef_[0]/scale.scale_
    models={"logistic":{"w":w.tolist(),"b":float(lr.intercept_[0]-np.dot(w,scale.mean_))},"xgboost":{"base":0,"trees":[xgb_tree(json.loads(t)) for t in xgb.get_booster().get_dump(dump_format="json")]},"lightgbm":{"base":0,"trees":[lgb_tree(t["tree_structure"]) for t in lgb.booster_.dump_model()["tree_info"]]}}
    def predict(rs):
        xx,_=xy(rs);p=np.column_stack((lr.predict_proba(scale.transform(xx))[:,1],xgb.predict_proba(xx)[:,1],lgb.predict_proba(xx)[:,1]))
        pp=np.array([portable(models,row) for row in xx])
        if not np.allclose(p,pp,rtol=0,atol=2e-5) or any(not np.array_equal(flags(p,k),flags(pp,k)) for k in POLICIES):raise ValueError("portable prediction parity failed")
        return p
    return models,predict

def fit(rows,adaptive=False):
    rows=sorted(rows,key=lambda r:(r["ts"],r["symbol"]))
    kept=[]; end=-1
    for r in rows:
        if r["ts"]>=end:kept.append(r);end=r["labelEnd"]
    rows=kept;n=len(rows)
    if n<600:return {"passed":False,"reason":"NEED_600_NONOVERLAPPING_OBSERVATIONS","count":n,"baselineDiagnostic":{scenario:replay.evaluate_attempts(rows,[True]*n,scenario) for scenario in ("base","stress")} if adaptive else None}
    cutoff=n*80//100
    # All history policies share the same validation periods and untouched holdout.
    # Fractions apply to available training observations, not fixed calendar days.
    histories={"all":1.0,"recent_half":0.5,"recent_quarter":0.25} if adaptive else {"all":1.0}
    comparisons={};fold_results={};eligible=[]
    def training(prefix,fraction,boundary):
        clean=[r for r in prefix if r["labelEnd"]<boundary]
        return clean[-max(1,math.ceil(len(clean)*fraction)):]
    for history,fraction in histories.items():
        oof_rows=[];oof_p=[];folds=[];valid_history=True
        for lo,hi in ((35,50),(50,65),(65,80)):
            a=n*lo//100;b=n*hi//100
            train=training(rows[:a],fraction,rows[a]["ts"])
            valid=[r for r in rows[a:b] if r["labelEnd"]<rows[b]["ts"]]
            fitted=fit_models(train)
            if fitted is None or not valid:valid_history=False;break
            p=fitted[1](valid);oof_rows.extend(valid);oof_p.extend(p)
            folds.append({k:evaluate(valid,flags(p,k),adaptive) for k in POLICIES})
        if not valid_history:continue
        p=np.array(oof_p)
        comparison={k:evaluate(oof_rows,flags(p,k),adaptive) for k in POLICIES}
        comparisons[history]=comparison;fold_results[history]=folds
        eligible.extend((history,k) for k in POLICIES if passes(comparison[k]) and all(f[k]["stress"]["model"]["trades"]>=5 and f[k]["stress"]["model"]["netPnlUsdt"]>0 for f in folds))
    if not eligible:return {"passed":False,"reason":"NO_WALK_FORWARD_CHAMPION" if comparisons else "INSUFFICIENT_WALK_FORWARD_DATA","count":n,"comparison":comparisons,"folds":fold_results}
    def rank(pair):
        h,k=pair;m=comparisons[h][k]
        return (m["stress"]["model"]["netPerOpportunity"],m["base"]["model"]["netPerOpportunity"],-m["stress"]["model"]["closedPnlDrawdownUsdt"],-POLICIES.index(k),histories[h])
    history,champion=max(eligible,key=rank)
    train=training(rows[:cutoff],histories[history],rows[cutoff]["ts"]);holdout=rows[cutoff:]
    fitted=fit_models(train)
    if fitted is None:return {"passed":False,"reason":"INSUFFICIENT_FINAL_TRAINING_DATA"}
    models,predict=fitted;result=evaluate(holdout,flags(predict(holdout),champion),adaptive)
    ok=passes(result)
    # Never retry a different history/model policy against the holdout.
    return {"passed":ok,"count":n,"dataEnd":rows[-1]["labelEnd"],"policy":champion,"historyPolicy":history,"trainingObservations":len(train),"trainingStart":train[0]["ts"],"symbols":sorted(set(r["symbol"] for r in train)&set(r["symbol"] for r in holdout)),"comparison":comparisons,"folds":fold_results,"holdout":result,**({"models":models if champion=="consensus" else {champion:models[champion]}} if ok else {})}

def main():
    p=argparse.ArgumentParser();p.add_argument("datasets",nargs="+");p.add_argument("--out",required=True,help="new candidate JS file");p.add_argument("--market",choices=["futures","spot"],default="futures");p.add_argument("--signal",action="store_true");args=p.parse_args()
    schema="tm-spot-features-v1" if args.market=="spot" else SCHEMA
    groups={"SCALPING":[],"DAY":[]};hashes=[];budgets=set()
    for file in args.datasets:
        raw=pathlib.Path(file).read_bytes();data=json.loads(raw)
        if data.get("version")!=schema or data.get("style") not in groups:raise ValueError("incompatible research dataset")
        hashes.append(hashlib.sha256(raw).hexdigest())
        if args.signal:
            if data.get("trainingScope")!="MARKET_SIGNAL" or data.get("returnBasis")!="ENTRY_NOTIONAL" or data.get("evaluation")!="QUOTE_ANCHORED_FOK_V4" or data.get("strategyRevision")!="QUOTE_ANCHORED_RISK_V2" or "budget" in data:raise ValueError("signal mode requires normalized market-signal dataset")
        else:
            if "trainingScope" in data:raise ValueError("legacy mode cannot mix signal datasets")
            budgets.add(float(data["budget"]))
        for row in data["rows"]:
            if args.signal and row["features"].get("strategyRevision")!="QUOTE_ANCHORED_RISK_V2":raise ValueError("strategy revision mismatch")
            if args.market=="spot" and (row["features"].get("market")!="SPOT" or row["features"].get("proposedSide")!="LONG"):raise ValueError("invalid spot row")
            if row["style"]!=data["style"] or row["symbol"]!=data["symbol"] or row["features"]["style"]!=row["style"] or row["features"]["symbol"]!=row["symbol"] or not isinstance(row["ts"],int) or not isinstance(row["labelEnd"],int) or row["labelEnd"]<=row["ts"]:raise ValueError("invalid row")
            for s in ("base","stress"):
                v=row[s]
                if v is not None and (not math.isfinite(v["netPnl"]) or (args.signal and (not isinstance(v.get("end"),int) or not row["ts"]<v["end"]<=row["labelEnd"]))):raise ValueError("invalid P&L or close time")
            groups[row["style"]].append(row)
    if not args.signal and len(budgets)!=1:raise ValueError("Use a single research budget per run")
    styles={k:fit(v,adaptive=args.signal) for k,v in groups.items()}
    report={k:{a:b for a,b in v.items() if a!="models"} for k,v in styles.items()}
    if args.signal:
        # Internal metric names are inherited from the legacy scorer; report unit-notional returns explicitly.
        def rename(v):
            if isinstance(v,dict):return {k.replace("Usdt","UnitNotionalReturn"):rename(x) for k,x in v.items()}
            if isinstance(v,list):return [rename(x) for x in v]
            return v
        report=rename(report)
    print(json.dumps(report,indent=2,allow_nan=False))
    if not any(v["passed"] for v in styles.values()):sys.exit("NO_VALIDATED_MODEL")
    candidate={"schema":schema,"selection":"walk-forward-unit-return-v7" if args.signal else "walk-forward-cost-v2","status":"VALIDATED_RESEARCH_CANDIDATE","dataEnd":min(v["dataEnd"] for v in styles.values() if v["passed"]),"datasetHashes":hashes,"styles":rename(styles) if args.signal else styles,**({"trainingScope":"MARKET_SIGNAL","returnBasis":"ENTRY_NOTIONAL","evaluation":"QUOTE_ANCHORED_FOK_V4","strategyRevision":"QUOTE_ANCHORED_RISK_V2"} if args.signal else {"budget":budgets.pop()})}
    out=pathlib.Path(args.out)
    if out.resolve() in {(pathlib.Path(__file__).resolve().parents[1]/"apps/worker"/name).resolve() for name in ("demo-models.mjs","spot-models.mjs")}:sys.exit("Review candidate before manual deployment")
    with out.open("x",encoding="utf8") as fh:fh.write("export default "+json.dumps(candidate,allow_nan=False,separators=(",",":"))+";\n")
if __name__=="__main__":main()
