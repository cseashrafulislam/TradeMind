"""Exploratory offline daily Spot model benchmark, never order authorization."""
import argparse, collections, hashlib, json, math, pathlib, importlib.metadata
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score, log_loss, accuracy_score
from sklearn.preprocessing import StandardScaler
from catboost import CatBoostClassifier
from xgboost import XGBClassifier
from lightgbm import LGBMClassifier
import torch
from torch import nn

DAY=86_400_000
SEED=42
LOOKBACK=64
CHANNELS=("close_return","intraday_return","range","relative_volume","momentum20","momentum50","btc_momentum20")
MODELS=("logistic","xgboost","lightgbm","catboost","patchtst")
THRESHOLD=.60
EXPOSURE=.20
COSTS={"base":(1,10,10),"stress":(2,25,25)}
DATES_PER_FOLD=90
N_FOLDS=4
MIN_TRAIN_DAYS=200

def positive(x): return math.isfinite(x) and x>0
def net_return(entry,exit,fee_bps,cost):
    mult,spread,slip=cost
    fee=fee_bps*mult/10000
    buy=entry*(1+spread/20000)*(1+slip/10000)*(1+fee)
    sell=exit*(1-spread/20000)*(1-slip/10000)*(1-fee)
    return sell/buy-1

def load_source(p):
    raw=p.read_bytes(); d=json.loads(raw)
    if d.get("schema")!="VERIFIED_SPOT_DAILY_V1" or d["end"]-d["start"]!=600*DAY or d["end"]%DAY or len(d["symbols"])!=12 or "BTCUSDT" not in d["symbols"]: raise ValueError("invalid source")
    for s,obj in d["symbols"].items():
        if not isinstance(obj["sourceHash"],str) or len(obj["sourceHash"])!=64 or not 20<=obj["feeBps"]<=100: raise ValueError("invalid provenance or fees")
        prior=None
        for b in obj["bars"]:
            if b["ts"]%DAY or b["ts"]>=d["end"] or prior is not None and b["ts"]!=prior+DAY or not all(positive(b[k]) for k in ("open","high","low","close")) or b["high"]<max(b["open"],b["close"]) or b["low"]>min(b["open"],b["close"]) or not math.isfinite(b["volume"]) or b["volume"]<0: raise ValueError("invalid daily bar "+s)
            prior=b["ts"]
        if prior!=d["end"]-DAY: raise ValueError("incomplete symbol history "+s)
    return d,hashlib.sha256(raw).hexdigest()

def build_samples(d):
    bars={s:{b["ts"]:b for b in obj["bars"]} for s,obj in d["symbols"].items()}
    btc=bars["BTCUSDT"]
    def day_feature(series,t):
        b=series.get(t); p=series.get(t-DAY); m=series.get(t-20*DAY); long=series.get(t-50*DAY)
        market=btc.get(t); market_prev=btc.get(t-20*DAY)
        vols=[series.get(t-i*DAY) for i in range(1,21)]
        if any(x is None for x in [b,p,m,long,market,market_prev,*vols]): return None
        v=np.mean([x["volume"] for x in vols])
        if not positive(v): return None
        return [math.log(b["close"]/p["close"]),math.log(b["close"]/b["open"]),math.log(b["high"]/b["low"]),math.log1p(b["volume"]/v),math.log(b["close"]/m["close"]),math.log(b["close"]/long["close"]),math.log(market["close"]/market_prev["close"])]
    cache={s:{t:day_feature(series,t) for t in series} for s,series in bars.items()}
    records=[]; seq=[]
    for at in range(d["start"],d["end"]-DAY,DAY):
        for symbol,series in sorted(bars.items()):
            history=[cache[symbol].get(at-i*DAY) for i in range(LOOKBACK,0,-1)]
            if any(x is None for x in history) or at not in series or at+DAY not in series: continue
            b=series[at]; out=series[at+DAY]; fee=d["symbols"][symbol]["feeBps"]
            records.append({"ts":at,"exitAt":at+DAY,"symbol":symbol,"entryMid":b["open"],"exitMid":out["open"],"lowMid":b["low"],"feeBps":fee,"momentum":history[-1][4],**{k:net_return(b["open"],out["open"],fee,v) for k,v in COSTS.items()}})
            seq.append(history)
    if not records: raise ValueError("no observations")
    x=np.asarray(seq,dtype=np.float32)
    if x.shape!=(len(records),LOOKBACK,len(CHANNELS)) or not np.isfinite(x).all(): raise ValueError("invalid features")
    return records,x

def split_dates(records):
    dates=np.array(sorted(set(r["ts"] for r in records)),dtype=np.int64)
    if len(dates)<MIN_TRAIN_DAYS+N_FOLDS*DATES_PER_FOLD or np.any(np.diff(dates)!=DAY): raise ValueError("insufficient contiguous sample dates")
    start=len(dates)-N_FOLDS*DATES_PER_FOLD
    for i in range(N_FOLDS):
        test=dates[start+i*DATES_PER_FOLD:start+(i+1)*DATES_PER_FOLD]
        # Purge labels touching the first test timestamp. Cross-coin rows stay together.
        train=np.array([j for j,r in enumerate(records) if r["exitAt"]<test[0]])
        valid=np.array([j for j,r in enumerate(records) if test[0]<=r["ts"]<=test[-1]])
        if len(set(records[j]["ts"] for j in train))<MIN_TRAIN_DAYS or not len(valid): raise ValueError("insufficient train/test samples")
        yield train,valid,int(test[0]),int(test[-1])

def summarize(x):
    # All five models have the same causal channels and lookback. Tree models get
    # compact summary features; the patch model consumes their ordered sequences.
    return np.concatenate([x[:,-1],*[v for n in (5,20,64) for v in (x[:,-n:].mean(1),x[:,-n:].std(1))]],axis=1)

class PatchTSTClassifier(nn.Module):
    """Small channel-independent patch Transformer adapted for binary labels."""
    def __init__(self,channels):
        super().__init__()
        self.channels=channels
        self.patch=8; self.tokens=LOOKBACK//self.patch
        hidden=24
        self.proj=nn.Linear(self.patch,hidden)
        self.pos=nn.Parameter(torch.zeros(1,self.tokens,hidden))
        layer=nn.TransformerEncoderLayer(d_model=hidden,nhead=4,dim_feedforward=48,dropout=.10,batch_first=True)
        self.encoder=nn.TransformerEncoder(layer,num_layers=1,enable_nested_tensor=False)
        self.head=nn.Sequential(nn.LayerNorm(channels*hidden),nn.Linear(channels*hidden,1))
    def forward(self,x):
        batch=x.shape[0]
        patches=x.transpose(1,2).contiguous().reshape(batch*self.channels,self.tokens,self.patch)
        z=self.encoder(self.proj(patches)+self.pos)
        return self.head(z.mean(1).reshape(batch,self.channels*24)).squeeze(-1)

def patch_predict(a,y,b):
    torch.manual_seed(SEED)
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    mean=a.mean(axis=(0,1)); std=np.maximum(a.std(axis=(0,1)),1e-6)
    aa=torch.from_numpy(np.clip((a-mean)/std,-8,8).astype(np.float32))
    bb=torch.from_numpy(np.clip((b-mean)/std,-8,8).astype(np.float32))
    labels=torch.from_numpy(y.astype(np.float32))
    net=PatchTSTClassifier(a.shape[-1]); opt=torch.optim.AdamW(net.parameters(),lr=.001,weight_decay=.01)
    criterion=nn.BCEWithLogitsLoss()
    rng=torch.Generator().manual_seed(SEED)
    for _ in range(6):
        net.train()
        for ids in torch.randperm(len(aa),generator=rng).split(128):
            opt.zero_grad(); loss=criterion(net(aa[ids]),labels[ids]); loss.backward()
            nn.utils.clip_grad_norm_(net.parameters(),1.0); opt.step()
    net.eval()
    with torch.no_grad():
        return torch.cat([torch.sigmoid(net(v)) for v in bb.split(256)]).numpy().astype(float)

def predict_models(a,y,b):
    if min(int(y.sum()),len(y)-int(y.sum()))<30: raise ValueError("insufficient two-class training labels")
    aa,bb=summarize(a),summarize(b)
    scale=StandardScaler().fit(aa)
    models={
      "logistic":LogisticRegression(C=.5,max_iter=1000,random_state=SEED),
      "xgboost":XGBClassifier(n_estimators=80,max_depth=3,learning_rate=.05,min_child_weight=15,reg_lambda=3,n_jobs=2,random_state=SEED,eval_metric="logloss"),
      "lightgbm":LGBMClassifier(n_estimators=80,max_depth=3,num_leaves=7,min_child_samples=30,learning_rate=.05,reg_lambda=3,verbosity=-1,n_jobs=2,random_state=SEED),
      "catboost":CatBoostClassifier(iterations=80,depth=4,learning_rate=.05,l2_leaf_reg=3,verbose=False,thread_count=2,random_seed=SEED,allow_writing_files=False)
    }
    out={}
    for name,model in models.items():
        u,v=(scale.transform(aa),scale.transform(bb)) if name=="logistic" else (aa,bb)
        model.fit(u,y); out[name]=model.predict_proba(v)[:,1]
    out["patchtst"]=patch_predict(a,y,b)
    for name,p in out.items():
        if p.shape!=(len(b),) or not np.isfinite(p).all() or np.any((p<0)|(p>1)): raise ValueError("invalid probabilities "+name)
    return out

def select(records,score,baseline=None):
    """At most one next-open, next-day-open trade per date. No future outcome use."""
    groups=collections.defaultdict(list)
    for i,r in enumerate(records): groups[r["ts"]].append(i)
    chosen=[]
    for at,inds in sorted(groups.items()):
        if baseline=="cash": continue
        if baseline=="btc": candidates=[i for i in inds if records[i]["symbol"]=="BTCUSDT"]
        elif baseline=="momentum": candidates=[i for i in inds if records[i]["momentum"]>0]
        else: candidates=[i for i in inds if score[i]>=THRESHOLD]
        if candidates:
            chosen.append(sorted(candidates,key=lambda i:(-(records[i]["momentum"] if baseline=="momentum" else score[i]),records[i]["symbol"]))[0])
    return chosen

def simulate(records,chosen,scenario):
    balance=peak=1.; drawdown=low_drawdown=0.; gains=losses=0.; trades=[]; prev_exit=0
    for i in chosen:
        r=records[i]
        if r["ts"]<prev_exit: raise ValueError("overlapping executed trades")
        before=balance
        pnl=before*EXPOSURE*r[scenario]
        low=before*(1+EXPOSURE*net_return(r["entryMid"],r["lowMid"],r["feeBps"],COSTS[scenario]))
        balance+=pnl; gains+=max(pnl,0);losses+=max(-pnl,0)
        low_drawdown=max(low_drawdown,(peak-low)/peak)
        peak=max(peak,balance);drawdown=max(drawdown,(peak-balance)/peak);low_drawdown=max(low_drawdown,drawdown)
        prev_exit=r["exitAt"]
        trades.append({"ts":r["ts"],"exitAt":r["exitAt"],"symbol":r["symbol"],"netReturnOnNotional":r[scenario],"pnl":pnl,"equityAfter":balance})
    if abs(balance-1-sum(x["pnl"] for x in trades))>1e-9: raise ValueError("ledger did not reconcile")
    return {"netReturn":balance-1,"trades":len(trades),"wins":sum(x["pnl"]>0 for x in trades),"profitFactor":gains/losses if losses else None,"markedDrawdown":drawdown,"lowEnvelopeDrawdown":low_drawdown,"ledger":trades}

def classification(y,p):
    return {"accuracy":float(accuracy_score(y,p>=.5)),"auc":float(roc_auc_score(y,p)) if len(np.unique(y))==2 else None,"logLoss":float(log_loss(y,np.clip(p,1e-7,1-1e-7),labels=[0,1])),"aboveThreshold":int(np.sum(p>=THRESHOLD)),"meanScore":float(p.mean()),"maxScore":float(p.max())}
def compact(m): return {k:v for k,v in m.items() if k!="ledger"}

def run(d,digest):
    records,x=build_samples(d)
    y=np.array([int(r["stress"]>0) for r in records],dtype=np.int32)
    full_rows=[]; full_scores={m:[] for m in MODELS}; folds=[]
    for tr,te,start,end in split_dates(records):
        actual=[records[i] for i in te]
        preds=predict_models(x[tr],y[tr],x[te])
        result={"start":start,"end":end,"trainRows":len(tr),"trainDays":len(set(records[i]["ts"] for i in tr)),"testRows":len(te),"trainPositiveRate":float(y[tr].mean()),"testPositiveRate":float(y[te].mean()),"models":{}}
        for name,p in preds.items():
            chosen=select(actual,p); full_scores[name].extend(p.tolist())
            result["models"][name]={"classification":classification(y[te],p),**{s:compact(simulate(actual,chosen,s)) for s in COSTS}}
        full_rows.extend(actual);folds.append(result);print("Completed fold",len(folds),flush=True)
    result={"schema":"ADVANCED_SPOT_DAILY_V1","sourceSha256":digest,"sourceHashes":{s:x["sourceHash"] for s,x in d["symbols"].items()},"versions":{k:importlib.metadata.version(k) for k in ("numpy","scikit-learn","xgboost","lightgbm","catboost","torch")},"sampleRows":len(records),"sampleDays":len(set(r["ts"] for r in records)),"outOfSampleRows":len(full_rows),"outOfSampleDays":len(set(r["ts"] for r in full_rows)),"threshold":THRESHOLD,"exposurePerTrade":EXPOSURE,"lookbackDays":LOOKBACK,"channels":CHANNELS,"costs":COSTS,"folds":folds,"models":{},"baselines":{}}
    labels=np.array([int(r["stress"]>0) for r in full_rows])
    for name,p in full_scores.items():
        p=np.array(p); selected=select(full_rows,p)
        result["models"][name]={"classification":classification(labels,p),**{s:simulate(full_rows,selected,s) for s in COSTS}}
        metrics=result["models"][name]
        metrics["diagnosticPass"]=all(metrics[s]["trades"]>=30 and metrics[s]["netReturn"]>0 and metrics[s]["profitFactor"] is not None and metrics[s]["profitFactor"]>=1.2 and metrics[s]["lowEnvelopeDrawdown"]<=.10 and all(f["models"][name][s]["trades"]>=5 and f["models"][name][s]["netReturn"]>0 for f in folds) for s in COSTS)
    for name in ("cash","btc","momentum"):
        chosen=select(full_rows,np.zeros(len(full_rows)),baseline=name)
        result["baselines"][name]={s:compact(simulate(full_rows,chosen,s)) for s in COSTS}
    result.update({"decision":"RESEARCH_ONLY_NO_TRADE_AUTHORIZATION","limitations":"Previously inspected fixed universe; no truly independent future holdout, actual exchange fills, historical quotes/depth/fees or order-size validation. Daily fixed-clock one-position simulation, not a production strategy replay. Classifier probabilities uncalibrated; selection threshold fixed before fit. Cost assumptions are hypothetical. Cross-coin same-date samples are correlated; grouped purged temporal folds. PatchTST-style supervised classifier, not pretrained foundation model. No persisted weights or promotion."})
    return result

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("daily",type=pathlib.Path);p.add_argument("report",type=pathlib.Path);a=p.parse_args()
    d,digest=load_source(a.daily)
    benchmark=run(d,digest);a.report.write_text(json.dumps(benchmark,indent=2,allow_nan=False)+"\n")
    print(json.dumps({"rows":benchmark["sampleRows"],"dates":benchmark["sampleDays"],"testedRows":benchmark["outOfSampleRows"],"testedDays":benchmark["outOfSampleDays"],"models":{k:{"classification":v["classification"],**{s:compact(v[s]) for s in COSTS},"pass":v["diagnosticPass"]} for k,v in benchmark["models"].items()},"baselines":{k:{s:compact(v[s]) for s in COSTS} for k,v in benchmark["baselines"].items()}},indent=2,allow_nan=False))
