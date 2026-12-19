"""Fixed rolling sensitivity and block-paired evidence. No holdout or threshold tuning."""
from btc_train import ROOT, np, pd, sha, json, atomic, folds, FULL, model
from pathlib import Path
import subprocess

def rolling():
    f=pd.read_parquet(ROOT/'features.parquet')
    d=json.loads((ROOT/'forecast.json').read_bytes())
    x,y=f[FULL].to_numpy(),f.gross.to_numpy()
    pred=[]
    for n,(i,j) in enumerate(folds(f)):
        i=i[-1095:]
        reg=model('ridge',100.).fit(x[i],y[i])
        pred.extend(reg.predict(x[j]))
    d['predictions']['rolling365']=pred
    atomic(ROOT/'replay.json',json.dumps(d).encode())

def intervals(daily):
    # Paired ten-day circular blocks on marked daily returns. Bonferroni across contrasts.
    x=np.array(list(daily.values()))
    n=x.shape[1]
    rng=np.random.default_rng(619)
    draws=[]
    for _ in range(100):
        idx=(rng.integers(0,n,(100,(n+9)//10,1))+np.arange(10))%n
        draws.append((np.prod(1+x[:,idx.reshape(100,-1)[:,:n]],axis=-1)-1)*100)
    r=np.concatenate(draws,axis=1)
    b=list(daily).index('A-ridge')
    p=.025/(2*len(x))
    return {k:dict(netPct=np.quantile(v,[p,1-p]).round(6).tolist(),
                   deltaPP=np.quantile(v-r[b],[p,1-p]).round(6).tolist()) for k,v in zip(daily,r)}

def report():
    d=json.loads((ROOT/'runs.json').read_bytes())
    for m in d['models']:
        artifact=ROOT/d['version']/f"{m['name']}-{m['fold']}.bin"
        if sha(artifact.read_bytes())!=m['weights'] or m['lastTrain']+30*3600000>=m['firstTest']:
            raise ValueError('model or purge mismatch')
    d['familyIntervals100']=intervals(d.pop('daily'))
    d.update(decision='NO TRADE',status='REJECTED',holdout='2026-09-01 to 2026-12-01 excluded',
             execution='Bitget BTCUSDT USDT-M hourly 1x. Current rules. Modeled spread/slippage. 8h settlement schedule assumed.',
             coverage={'hours':43824,'referenceMinutes':2629440,'fundingRecords':270,'independentPaperTradesCredited':0},
             absent=['historical depth','historical fees','confirmed news and chain vintages','matched multi-coin execution'])
    d['code']={p:sha(Path(p).read_bytes()) for p in ['scripts/btc-study.mjs','scripts/adaptive-study.mjs','scripts/intraday-replay.mjs','research/btc_review.py']}
    for key,r in d['runs'].items():
        for budget,scenarios in r.items():
            for case,m in scenarios.items():
                rows=json.loads((ROOT/d['version']/f'{key}-{budget}-{case}.json').read_bytes())
                if len(rows)!=m['trades'] or abs(sum(x['net'] for x in rows)-m['net'])>1e-7:
                    raise ValueError('ledger mismatch')
    atomic(ROOT/'btc-v1.json',json.dumps(d,separators=(',',':'),allow_nan=False).encode())
    print(d['version'],d['familyIntervals100']['F-ridge'])
if __name__=='__main__':
    rolling()
    subprocess.run(['node','--experimental-strip-types','scripts/btc-study.mjs'],check=True)
    report()
