"""Nested walk-forward MTF optimization. Historical research, never live authorization."""
import argparse, collections, datetime, importlib.metadata, importlib.util, json, math, pathlib, warnings
import numpy as np
import optuna
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import roc_auc_score
from catboost import CatBoostClassifier
from xgboost import XGBClassifier
from lightgbm import LGBMClassifier

spec=importlib.util.spec_from_file_location("benchmark",pathlib.Path(__file__).with_name("advanced-model-research.py"))
b=importlib.util.module_from_spec(spec);spec.loader.exec_module(b)
DAY=b.DAY; H4=DAY//6; SEED=42
MODELS=("logistic","xgboost","lightgbm","catboost")
REGIMES=("BULLISH","BEARISH","SIDEWAYS")
TRIALS=6; INNER_DAYS=30; MIN_INNER_TRADES=8; MIN_OUTER_TRADES=30
THRESHOLDS=(.35,.45,.55,.60)
optuna.logging.set_verbosity(optuna.logging.WARNING)

def arrays(d):
    if d.get("mtfSchema")!="VERIFIED_SPOT_4H_DAILY_V1" or set(d["symbols"])!=set(d.get("fourHour",{})): raise ValueError("verified 4H data required")
    daily={s:{row["ts"]:row for row in obj["bars"]} for s,obj in d["symbols"].items()}
    raw={}
    for s,rows in d["fourHour"].items():
        ts=np.array([row["ts"] for row in rows],dtype=np.int64)
        v=np.array([[row[k] for k in ("open","high","low","close","volume")] for row in rows],dtype=float)
        if len(ts)<127 or np.any(ts%H4) or np.any(np.diff(ts)!=H4) or ts[-1]+H4!=d["asOf"] or not np.isfinite(v).all() or np.any(v[:,:4]<=0) or np.any(v[:,4]<0) or np.any(v[:,1]<np.maximum(v[:,0],v[:,3])) or np.any(v[:,2]>np.minimum(v[:,0],v[:,3])): raise ValueError("invalid 4H "+s)
        # Independently reconcile every full UTC day's OHLCV with its daily aggregate.
        for day,bar in daily[s].items():
            i=int(np.searchsorted(ts,day)); group=v[i:i+6]
            if len(group)!=6 or ts[i]!=day or not np.allclose([group[0,0],group[:,1].max(),group[:,2].min(),group[-1,3],group[:,4].sum()],[bar[k] for k in ("open","high","low","close","volume")],rtol=1e-12,atol=1e-12): raise ValueError("4H/daily mismatch "+s)
        raw[s]=(ts,v)
    return daily,raw

def trailing(raw,at,n):
    ts,v=raw
    i=int(np.searchsorted(ts,at,side="left"))
    if i<n or ts[i-1]+H4!=at: return None
    return v[i-n:i]

def monday_start(at):
    dt=datetime.datetime.fromtimestamp(at/1000,datetime.timezone.utc)
    return at-at%DAY-dt.weekday()*DAY

def regime_features(daily,at):
    btc=daily["BTCUSDT"]
    closes=[btc.get(at-j*DAY) for j in range(50,0,-1)]
    if any(x is None for x in closes): return None
    c=np.array([x["close"] for x in closes]); fast=c[-20:].mean(); slow=c.mean()
    regime="BULLISH" if c[-1]>slow and fast>slow else "BEARISH" if c[-1]<slow and fast<slow else "SIDEWAYS"
    breadth=[]
    for series in daily.values():
        prev=[series.get(at-j*DAY) for j in range(20,0,-1)]
        if all(x is not None for x in prev):
            cc=np.array([x["close"] for x in prev]);breadth.append(cc[-1]>cc.mean())
    if len(breadth)<8:return None
    return regime,[math.log(c[-1]/slow),math.log(fast/slow),float(np.mean(breadth)),*[float(regime==r) for r in REGIMES]]

def mtf_features(daily,raw,s,at,state):
    a=trailing(raw[s],at,127); market=trailing(raw["BTCUSDT"],at,127)
    if a is None or market is None or state is None:return None
    close=a[:,3]; ret=np.diff(np.log(close)); mr=np.diff(np.log(market[:,3]))
    feat=[]
    # 4H, 12H, 1D, 3D, 7D and 21D trailing log returns and realized volatility.
    for n in (1,3,6,18,42,126):
        feat.extend([float(np.log(close[-1]/close[-n-1])),float(ret[-n:].std())])
    for n in (6,42,126):
        h=a[-n:]
        feat.extend([float(np.log(close[-1]/close[-n:].mean())),float(np.log(h[:,1]/h[:,2]).mean())])
    v6=a[-6:,4].mean();v42=a[-48:-6,4].mean()
    feat.append(float(np.log1p(v6/max(v42,1e-12))))
    # OHLC pressure is a candle proxy only, not order-book or taker flow.
    spread=a[-6:,1]-a[-6:,2]
    feat.append(float(np.mean(np.divide(a[-6:,3]-a[-6:,0],spread,out=np.zeros(6),where=spread>0))))
    for n in (42,126):
        x,y=ret[-n:],mr[-n:]
        feat.append(float(np.corrcoef(x,y)[0,1]) if x.std()>1e-12 and y.std()>1e-12 else 0.)
        feat.append(float(x.sum()-y.sum()))
    # Completed UTC Monday-to-Monday weeks only, no current partial week.
    w=monday_start(at)
    week_closes=[]
    for i in range(5,0,-1):
        r=daily[s].get(w-(7*(i-1)+1)*DAY)
        if r is None:return None
        week_closes.append(r["close"])
    wc=np.array(week_closes)
    feat.extend([float(np.log(wc[-1]/wc[-2])),float(np.log(wc[-1]/wc[0])),float(np.diff(np.log(wc)).std()),float(np.log(wc[-1]/wc[-4:].mean()))])
    feat.extend(state[1])
    if not np.isfinite(feat).all():raise ValueError("nonfinite MTF features")
    return feat

def make_samples(d):
    daily,raw=arrays(d)
    records,seq=b.build_samples(d); base=b.summarize(seq)
    cache={r["ts"]:regime_features(daily,r["ts"]) for r in records}
    features=[]; kept=[]; regimes=[]
    for i,r in enumerate(records):
        state=cache[r["ts"]];x=mtf_features(daily,raw,r["symbol"],r["ts"],state)
        if x is None:continue
        features.append([*base[i],*x]);kept.append(r);regimes.append(state[0])
    a=np.array(features,dtype=np.float32)
    if a.ndim!=2 or not np.isfinite(a).all() or len(kept)!=len(records): raise ValueError("MTF coverage differs from prior benchmark; refuse incomparable run")
    return kept,a,np.array(regimes)

def inner_splits(records,outer_train):
    dates=sorted(set(records[i]["ts"] for i in outer_train))
    if len(dates)<2*INNER_DAYS+120:raise ValueError("insufficient nested training history")
    for lo in (len(dates)-2*INNER_DAYS,len(dates)-INNER_DAYS):
        start,end=dates[lo],dates[lo+INNER_DAYS-1]
        tr=np.array([i for i in outer_train if records[i]["exitAt"]<start])
        va=np.array([i for i in outer_train if start<=records[i]["ts"]<=end])
        if not len(tr) or not len(va):raise ValueError("empty inner fold")
        yield tr,va

def suggest(trial,name):
    if name=="logistic":
        params={"C":trial.suggest_float("C",.02,2,log=True)}
    else:
        params={"depth":trial.suggest_int("depth",2,5),"iterations":trial.suggest_categorical("iterations",[40,80,120]),"learningRate":trial.suggest_float("learningRate",.02,.12,log=True),"reg":trial.suggest_float("reg",1,10,log=True)}
    return params,trial.suggest_categorical("threshold",list(THRESHOLDS))

def fit_predict(name,p,x,y,tr,va):
    if len(np.unique(y[tr]))!=2:raise ValueError("one training class")
    a,z=x[tr],x[va]
    if name=="logistic":
        sc=StandardScaler().fit(a);a,z=sc.transform(a),sc.transform(z)
        model=LogisticRegression(C=p["C"],max_iter=1000,random_state=SEED)
    elif name=="xgboost":model=XGBClassifier(n_estimators=p["iterations"],max_depth=p["depth"],learning_rate=p["learningRate"],reg_lambda=p["reg"],min_child_weight=15,eval_metric="logloss",n_jobs=2,random_state=SEED)
    elif name=="lightgbm":model=LGBMClassifier(n_estimators=p["iterations"],max_depth=p["depth"],num_leaves=min(31,2**p["depth"]-1),learning_rate=p["learningRate"],reg_lambda=p["reg"],min_child_samples=30,verbosity=-1,n_jobs=2,random_state=SEED)
    elif name=="catboost":model=CatBoostClassifier(iterations=p["iterations"],depth=p["depth"],learning_rate=p["learningRate"],l2_leaf_reg=p["reg"],verbose=False,thread_count=2,random_seed=SEED,allow_writing_files=False)
    else:raise ValueError("unknown model")
    model.fit(a,y[tr])
    q=model.predict_proba(z)[:,1]
    if len(q)!=len(va) or not np.isfinite(q).all() or np.any((q<0)|(q>1)):raise ValueError("invalid prediction")
    return q

def choose(rows,scores,threshold):
    daily=collections.defaultdict(list)
    for i,r in enumerate(rows):
        if scores[i]>=threshold:daily[r["ts"]].append(i)
    return [min(v,key=lambda i:(-scores[i],rows[i]["symbol"])) for _,v in sorted(daily.items())]

def summary(rows,chosen):
    return {s:b.compact(b.simulate(rows,chosen,s)) for s in b.COSTS}

def eligible(inner):
    return sum(x["stress"]["trades"] for x in inner)>=MIN_INNER_TRADES and all(x[s]["trades"]>=3 and x[s]["netReturn"]>0 and x[s]["profitFactor"] is not None and x[s]["profitFactor"]>=1.2 and x[s]["lowEnvelopeDrawdown"]<=.1 for x in inner for s in b.COSTS)

def tune(name,records,x,y,outer_train):
    splits=list(inner_splits(records,outer_train))
    def objective(trial):
        params,threshold=suggest(trial,name)
        results=[]
        for tr,va in splits:
            rows=[records[i] for i in va];scores=fit_predict(name,params,x,y,tr,va)
            results.append(summary(rows,choose(rows,scores,threshold)))
        score=min(v["stress"]["netReturn"] for v in results)-.002*max(0,MIN_INNER_TRADES-sum(v["stress"]["trades"] for v in results))
        trial.set_user_attr("eligible",eligible(results));trial.set_user_attr("inner",results)
        return score
    study=optuna.create_study(direction="maximize",sampler=optuna.samplers.TPESampler(seed=SEED))
    study.enqueue_trial({"C":.5,"threshold":.60} if name=="logistic" else {"depth":3,"iterations":80,"learningRate":.05,"reg":3.,"threshold":.60})
    study.optimize(objective,n_trials=TRIALS,show_progress_bar=False)
    passed=[t for t in study.trials if t.user_attrs.get("eligible")]
    winner=max(passed or study.trials,key=lambda t:(t.value,-t.number))
    audit=[{"trial":t.number,"params":t.params,"score":t.value,"inner":t.user_attrs["inner"],"eligible":t.user_attrs["eligible"]} for t in study.trials]
    cfg=dict(winner.params); threshold=cfg.pop("threshold")
    return cfg,threshold,bool(winner.user_attrs["eligible"]),audit,winner.number

def aggregate(rows,indices,regimes):
    out={s:b.simulate(rows,indices,s) for s in b.COSTS}
    out["byRegime"]={r:summary(rows,[i for i in indices if regimes[i]==r]) for r in REGIMES}
    return out

def run(d,digest):
    records,x,regimes=make_samples(d);y=np.array([int(r["stress"]>0) for r in records],dtype=np.int32)
    all_rows=[];all_regimes=[];selections={m:[] for m in MODELS};gated={m:[] for m in MODELS};oos_scores={m:[] for m in MODELS};folds=[]
    for fold,(tr,te,start,end) in enumerate(b.split_dates(records),1):
        rows=[records[i] for i in te];offset=len(all_rows);all_rows.extend(rows);all_regimes.extend(regimes[te].tolist())
        f={"fold":fold,"start":start,"end":end,"trainRows":len(tr),"testRows":len(te),"innerPurged":True,"models":{}}
        for name in MODELS:
            p,t,valid,audit,winner=tune(name,records,x,y,tr)
            scores=fit_predict(name,p,x,y,tr,te);chosen=choose(rows,scores,t)
            selections[name].extend(offset+i for i in chosen)
            if valid:gated[name].extend(offset+i for i in chosen)
            oos_scores[name].extend(scores.tolist())
            f["models"][name]={"parameters":p,"threshold":t,"innerGate":valid,"trial":winner,"trials":audit,"outerDiagnostic":summary(rows,chosen),"outerGated":summary(rows,chosen if valid else [])}
            print(f"fold {fold} {name}: inner gate {valid}, test trades {len(chosen)}",flush=True)
        folds.append(f)
    result={"schema":"MTF_NESTED_OPTIMIZATION_V1","sourceSha256":digest,"sourceHashes":{s:v["sourceHash"] for s,v in d["symbols"].items()},"versions":{k:importlib.metadata.version(k) for k in ("numpy","scikit-learn","xgboost","lightgbm","catboost","optuna")},"sampleRows":len(records),"sampleDays":len(set(r["ts"] for r in records)),"featureCount":x.shape[1],"timeframes":["4H","1D","1W"],"outOfSampleRows":len(all_rows),"outOfSampleDays":len(set(r["ts"] for r in all_rows)),"trialCount":TRIALS*len(MODELS)*len(folds),"thresholdOptions":THRESHOLDS,"innerValidationDays":2*INNER_DAYS,"regimeCounts":dict(collections.Counter(all_regimes)),"folds":folds,"models":{},"decision":"RESEARCH_ONLY_NO_TRADE_AUTHORIZATION"}
    yy=np.array([int(r["stress"]>0) for r in all_rows])
    for name in MODELS:
        diag=aggregate(all_rows,selections[name],all_regimes);guard=aggregate(all_rows,gated[name],all_regimes)
        passed=all(guard[s]["trades"]>=MIN_OUTER_TRADES and guard[s]["netReturn"]>0 and guard[s]["profitFactor"] is not None and guard[s]["profitFactor"]>=1.2 and guard[s]["lowEnvelopeDrawdown"]<=.1 and all(f["models"][name]["outerGated"][s]["trades"]>=5 and f["models"][name]["outerGated"][s]["netReturn"]>0 for f in folds) for s in b.COSTS)
        result["models"][name]={"auc":float(roc_auc_score(yy,oos_scores[name])),"innerGateFolds":sum(f["models"][name]["innerGate"] for f in folds),"diagnostic":diag,"gated":guard,"diagnosticPass":passed}
    result["limitations"]="Exploratory reuse of previously inspected fixed Spot universe, not independent future evidence. 4H/1D/complete UTC 1W only; no minute data, historical depth, aggressor trades, fee history, funding or actual orders. OHLC pressure proxy is not order flow. Pooled regime-conditioned feature model; no independent per-regime models. Existing PatchTST benchmark unchanged. Two purged inner windows, four purged outer windows; all hyperparameters and BUY thresholds chosen only from inner windows. Same 24h fixed-clock simulated execution, 20% allocation and cost labels as advanced benchmark, no position portfolio or actual execution validation."
    return result

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("source",type=pathlib.Path);p.add_argument("report",type=pathlib.Path);a=p.parse_args()
    d,digest=b.load_source(a.source);result=run(d,digest)
    a.report.write_text(json.dumps(result,indent=2,allow_nan=False)+"\n")
    print(json.dumps({k:{"innerGateFolds":v["innerGateFolds"],"auc":v["auc"],"diagnostic":{s:b.compact(v["diagnostic"][s]) for s in b.COSTS},"gated":{s:b.compact(v["gated"][s]) for s in b.COSTS},"pass":v["diagnosticPass"]} for k,v in result["models"].items()},indent=2,allow_nan=False))
