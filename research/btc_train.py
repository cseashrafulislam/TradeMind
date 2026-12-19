"""Offline BTC-v1. No authorization or Worker model export."""
import os
for key in ['OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS']:
    os.environ[key]='2'
from btc_features import ROOT, H, HOLDOUT, source, atomic, sha, pd, np, json
from pathlib import Path
from sklearn.linear_model import Ridge, LogisticRegression
from sklearn.ensemble import ExtraTreesRegressor, HistGradientBoostingRegressor
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.model_selection import TimeSeriesSplit
from sklearn.metrics import mean_squared_error
from lightgbm import LGBMRegressor
from xgboost import XGBRegressor
from catboost import CatBoostRegressor
import optuna, pickle, importlib.metadata

A='r1 r4 r24 r168 rv expansion atr rsi macd vwap volume channel failure weekend'.split()
FLOW=['delta','cvd','size']
CARRY=['premium','premiumChange']
FULL=A+FLOW+CARRY+['venue','divergence']
GROUPS={'A':A,'B':A+FLOW,'C':A+CARRY,'F':FULL}
SEED=619
def folds(f):
    for year in (2023,2024,2025):
        t=int(pd.Timestamp(f'{year}-09-01',tz='UTC').timestamp()*1000)
        end=int(pd.Timestamp(f'{year+1}-09-01',tz='UTC').timestamp()*1000)
        train=np.where(f.decision+6*H<t-24*H)[0]
        test=np.where((f.decision>=t)&(f.decision+6*H<end))[0]
        yield train,test

def tune(x,y,path):
    optuna.logging.set_verbosity(optuna.logging.WARNING)
    study=optuna.create_study(storage='sqlite:///'+str(path),study_name='ridge',load_if_exists=True,
                              sampler=optuna.samplers.GridSampler({'alpha':[1.,100.,1000.]},seed=SEED))
    def objective(trial):
        alpha=trial.suggest_categorical('alpha',[1.,100.,1000.])
        errors=[]
        for i,j in TimeSeriesSplit(n_splits=3,gap=4).split(y):
            m=make_pipeline(StandardScaler(),Ridge(alpha))
            errors.append(mean_squared_error(y[j],m.fit(x[i],y[i]).predict(x[j])))
        return np.mean(errors)
    if len(study.get_trials(states=(optuna.trial.TrialState.COMPLETE,)))<3:
        study.optimize(objective,n_trials=3)
    return study.best_params['alpha']

def model(name,alpha):
    return {
        'ridge':lambda:make_pipeline(StandardScaler(),Ridge(alpha)),
        'logit':lambda:make_pipeline(StandardScaler(),LogisticRegression(max_iter=500)),
        'extra':lambda:ExtraTreesRegressor(n_estimators=96,min_samples_leaf=24,n_jobs=2,random_state=SEED),
        'hist':lambda:HistGradientBoostingRegressor(max_iter=60,max_leaf_nodes=7,early_stopping=False,random_state=SEED),
        'light':lambda:LGBMRegressor(n_estimators=60,num_leaves=7,verbosity=-1,n_jobs=2,random_state=SEED),
        'xgb':lambda:XGBRegressor(n_estimators=60,max_depth=3,learning_rate=.05,n_jobs=2,random_state=SEED),
        'cat':lambda:CatBoostRegressor(iterations=60,depth=4,learning_rate=.05,verbose=False,thread_count=2,random_seed=SEED,allow_writing_files=False)
    }[name]()

def patch(x,y,i,j):
    m=source('advanced-model-research')
    torch=m.torch
    torch.manual_seed(m.SEED)
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    # 64 closed 8-hour observations including the current feature row.
    z=StandardScaler().fit(x[i])
    a=torch.tensor(z.transform(x).clip(-8,8),dtype=torch.float32)
    seq=lambda ids:a[ids[:,None]+np.arange(-63,1)]
    net=m.PatchTSTClassifier(x.shape[1])
    opt=torch.optim.AdamW(net.parameters(),lr=.001,weight_decay=.01)
    loss=torch.nn.BCEWithLogitsLoss()
    rng=np.random.default_rng(SEED)
    labels=torch.tensor(y>0,dtype=torch.float32)
    for _ in range(6):
        order=rng.permutation(i)
        for k in range(0,len(i),128):
            ids=order[k:k+128]
            opt.zero_grad()
            loss(net(seq(ids)),labels[ids]).backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(),1.)
            opt.step()
    net.eval()
    with torch.no_grad():
        p=torch.sigmoid(net(seq(j))).numpy()
    return (z,net.state_dict()),p

def train():
    f=pd.read_parquet(ROOT/'features.parquet')
    packages={k:importlib.metadata.version(k) for k in ['numpy','pandas','scikit-learn','lightgbm','catboost','torch','optuna','pyarrow']}
    packages['xgboost']=__import__('xgboost').__version__
    files=[ROOT/n for n in ('bitget.json','features.parquet','reference.json')]+[Path(__file__),Path(__file__).with_name('btc_features.py'),Path('scripts/advanced-model-research.py')]
    inputs={p.name:sha(p.read_bytes()) for p in files}
    version=sha(json.dumps([inputs,packages],sort_keys=True).encode())
    out=ROOT/version
    out.mkdir(exist_ok=True)
    y=f.gross.to_numpy()
    evidence=[]
    for n,(train_idx,j) in enumerate(folds(f)):
        i=train_idx[63:]
        for group,cols in GROUPS.items():
            x=f[cols].to_numpy()
            alpha=tune(x[i],y[i],out/f'{group}-{n}.sqlite')
            for name in (['ridge','logit','extra','hist','light','xgb','cat','patch'] if group=='F' else ['ridge']):
                key=f'{group}-{name}-{n}'
                file=out/(key+'.json')
                artifact=out/(key+'.bin')
                if file.exists():
                    info=json.loads(file.read_text())
                    if sha(artifact.read_bytes())!=info['weights'] or not np.isfinite(info['forecast']).all():
                        raise ValueError(key)
                    evidence.append(info)
                    continue
                if name=='patch':
                    estimator,p=patch(x,y,i,j)
                else:
                    estimator=model(name,alpha)
                    if name=='logit':
                        p=estimator.fit(x[i],y[i]>0).predict_proba(x[j])[:,1]
                    else:
                        pred=estimator.fit(x[i],y[i]).predict(x[j])
                if name in ('patch','logit'):
                    # Class-conditional training magnitudes, never a calibrated probability.
                    pred=p*y[i][y[i]>0].mean()+(1-p)*y[i][y[i]<=0].mean()
                if not np.isfinite(pred).all():
                    raise ValueError(key)
                atomic(artifact,pickle.dumps(estimator,protocol=5))
                info=dict(name=group+'-'+name,fold=n,train=len(i),test=len(j),alpha=alpha if name=='ridge' else None,
                          lastTrain=int(f.decision[i[-1]]),firstTest=int(f.decision[j[0]]),
                          weights=sha(artifact.read_bytes()),forecast=pred.tolist(),
                          mse=float(mean_squared_error(y[j],pred)))
                atomic(file,json.dumps(info,allow_nan=False).encode())
                evidence.append(info)
                print(key,len(i),len(j),flush=True)
    rows=f.loc[np.concatenate([j for _,j in folds(f)]),['decision','index','atr','r24','rv']].to_dict('records')
    names=sorted(set(r['name'] for r in evidence))
    predictions={key:[x for r in evidence if r['name']==key for x in r.pop('forecast')] for key in names}
    atomic(ROOT/'forecast.json',json.dumps(dict(version=version,inputs=inputs,packages=packages,models=evidence,rows=rows,predictions=predictions),allow_nan=False).encode())
if __name__=='__main__':
    train()
