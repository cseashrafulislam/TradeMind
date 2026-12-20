"""Fixed offline comparison. No network, unpickling, exchange access or approval."""
import argparse
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import zipfile
from decimal import Decimal, getcontext
getcontext().prec = 64
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
H = 3600000
DAY = 24*H
START = 1638316800000
CUTOFF = 1788220800000
VERSION = 'btc-net-v2'
COLS = 'r1 r4 r24 r168 rv expansion atr rsi macd vwap volume channel failure weekend delta cvd size premium premiumChange venue divergence'.split()
ENGINE = ROOT/'scripts/btc-net.mjs'
FROZEN = ROOT/'docs/research/btc-v1.json'
SOURCES = ['research/btc_net.py', 'research/btc_net_forward.py', 'apps/worker/btc-net.mjs', 'apps/worker/context-sources.mjs', 'research/btc_features.py', 'scripts/btc-net.mjs',
           'scripts/adaptive-study.mjs', 'scripts/intraday-replay.mjs', 'docs/research/btc-net-protocol.md']
SCENARIOS = ('BASE', 'STRESS', 'DELAY')


def check(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(data):
    return json.dumps(data, separators=(',', ':'), sort_keys=True, allow_nan=False).encode()


def read(path, expected):
    raw = path.read_bytes()
    check(digest(raw) == expected, 'Changed input '+path.name)
    return raw


def write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(encode(data)+b'\n')
    os.replace(f.name, path)


def execute(data, rows, mode, signals=None):
    args = {**data, 'rows':rows, 'mode':mode, 'signals':signals}
    res = subprocess.run(['node', '--experimental-strip-types', str(ENGINE)],
                         input=encode(args), stdout=subprocess.PIPE, check=True, timeout=600)
    return json.loads(res.stdout)


def feature_set(data, reference):
    # Use exactly the frozen feature function, including the prior-bar weekend definition.
    from btc_features import features
    a, m = [pd.DataFrame(data[k], columns=['t', *'ohlcv']).astype(dict.fromkeys('ohlcv',float))
            for k in ['market','mark']]
    check(np.array_equal(a.t, m.t) and np.array_equal(a.t, reference.t) and
          np.all(np.diff(a.t)==H), 'Candle alignment')
    f = features(a, m, reference)
    f['decision'] = a.t+H
    f['index'] = a.index+2
    f = f[(f.decision % (8*H)==0) & (f.decision>=a.t.iloc[0]+8*DAY) &
          (f.decision+6*H<a.t.iloc[-1]+H)].copy()
    j = f['index'].to_numpy()
    f['gross'] = 10000*(a.c.to_numpy()[j+3]/a.o.to_numpy()[j]-1)
    check(np.isfinite(f.to_numpy()).all(), 'Unavailable features')
    return f.reset_index(drop=True)


def reference_hours(cache, manifest):
    # Fallback for offline environments without Parquet. Do not open reserved months.
    parts=[]
    for m in manifest:
        name=m['name']
        if name >= 'BTCUSDT-1m-2026-09.zip':
            continue
        check(Path(name).name==name and name.startswith('BTCUSDT-1m-'), 'Unexpected ZIP')
        with zipfile.ZipFile(io.BytesIO(read(cache/name,m['sha256']))) as z:
            with z.open(name[:-3]+'csv') as fp:
                header = not fp.read(1).isdigit()
            with z.open(name[:-3]+'csv') as fp:
                x=pd.read_csv(fp,header=None,skiprows=int(header))
        x.columns='t o h l c v ct q trades buy buyq unused'.split()
        check(len(x)==m['rows'] and np.all(np.diff(x.t)==60000) and (x.ct-x.t==59999).all() and
              x.buy.between(0,x.v).all() and (x.l>0).all() and (x.l<=x[['o','c']].min(axis=1)).all() and
              (x.h>=x[['o','c']].max(axis=1)).all() and np.isfinite(x.to_numpy()).all(),'Bad minute archive')
        x['delta']=2*x.buy-x.v
        y=x.groupby(x.t//H).agg(dict(t='first',c='last',v='sum',trades='sum',delta='sum'))
        check(len(y)*60==len(x),'Incomplete hour')
        parts.append(y)
    return pd.concat(parts,ignore_index=True)


def development_data(cache, original):
    inputs=original['inputs']
    for path,sha in original['code'].items():
        read(ROOT/path,sha)
    read(ROOT/'research/btc_features.py',inputs['btc_features.py'])
    raw=json.loads(read(cache/'bitget.json',inputs['bitget.json']))
    count=(CUTOFF-START)//H
    data={k:raw[k][:count] for k in ('market','mark')}
    data['instrument']=raw['instrument']
    check(all(len(data[k])==count and data[k][0][0]==START and data[k][-1][0]==CUTOFF-H
              for k in ['market','mark']), 'Unsafe development range')
    parquet=read(cache/'features.parquet',inputs['features.parquet'])
    if importlib.util.find_spec('pyarrow') is not None:
        f=pd.read_parquet(io.BytesIO(parquet))
    else:
        manifests=json.loads(read(cache/'reference.json',inputs['reference.json']))
        f=feature_set(data,reference_hours(cache, manifests))
    check(len(f)==5181 and f.decision.max()+6*H<CUTOFF and np.all(np.diff(f.decision)==8*H) and
          np.isfinite(f.to_numpy()).all(),'Unexpected feature scope')
    return data,f


def rows_for(f):
    return f[['decision','index','atr']].to_dict('records')


def train(x, labels):
    mean=x.mean(axis=0)
    scale=x.std(axis=0)
    scale[scale==0]=1
    z=(x-mean)/scale
    shift=labels.mean(axis=0)
    weights=np.linalg.solve(z.T@z+1000*np.eye(z.shape[1]),z.T@(labels-shift))
    return {'mean':mean.tolist(),'scale':scale.tolist(),'shift':shift.tolist(),'weights':weights.tolist()}


def predict(state, x):
    v=((x-state['mean'])/state['scale'])@state['weights']+state['shift']
    check(np.isfinite(v).all(),'Invalid forecast')
    return v


def fold_indices(decision):
    for year in (2023,2024,2025):
        lo,hi=[int(pd.Timestamp(f'{y}-09-01',tz='UTC').timestamp()*1000) for y in (year,year+1)]
        i=np.flatnonzero(decision+6*H < lo-24*H)[63:]
        j=np.flatnonzero((decision>=lo)&(decision+6*H<hi))
        check(len(i)>0 and len(j)>0 and decision[i[-1]]+30*H<decision[j[0]],'Purging error')
        yield i,j


def signals_of(rows, prediction, hurdles=None):
    if hurdles is None:
        hurdles=[37.0]*len(rows)
    return [dict(decision=r['decision'],gross=float(v[0]),longNet=float(v[1]),shortNet=float(v[2]),hurdle=float(c))
            for r,v,c in zip(rows,prediction,hurdles,strict=True)]


def intervals(base,candidate):
    a,b=[np.asarray(v,dtype=float) for v in (base,candidate)]
    check(len(a)==len(b) and len(a)>=30, 'Insufficient days')
    rng=np.random.default_rng(619)
    series=np.array([b,b-a])
    draws=[]
    for _ in range(200):
        idx=(rng.integers(0,len(a),(100,(len(a)+9)//10,1))+np.arange(10))%len(a)
        samples=series[:,idx.reshape(100,-1)[:,:len(a)]].sum(axis=-1)
        draws.append(samples)
    bounds=np.quantile(np.hstack(draws),[.0125,.9875],axis=1).T
    return dict(net=bounds[0].tolist(),paired=bounds[1].tolist())


def metrics(run,windows):
    values=[Decimal(x['net']) for x in run['ledger']]
    wins=sum((x for x in values if x>0),Decimal(0))
    loss=-sum((x for x in values if x<0),Decimal(0))
    net=Decimal(run['net'])
    changes=list(map(Decimal,run['daily']))
    check(sum(changes)==sum(values)==net and sum(windows)==len(changes),'Cash mismatch')
    check(len(values)+sum(run['reasons'].values())==len(changes)*3,'Lost decision')
    equity=Decimal(100)
    rets=[]
    for x in changes:
        rets.append(float(x/equity))
        equity+=x
    sd=np.std(rets,ddof=1)
    periods=[float(sum(changes[j-k:j])) for k,j in zip(windows,np.cumsum(windows))]
    return dict(trades=len(values),netUSDT=float(net),wins=sum(v>0 for v in values),
                expectancy=float(net/len(values)) if values else None,profitFactor=float(wins/loss) if loss else None,
                sharpe=float(np.sqrt(365)*np.mean(rets)/sd) if sd>0 else None,markedDDPct=100*run['drawdown'],
                withoutBest=float(net-max(values)) if values else None,windowsUSDT=periods,reasons=run['reasons'])


def review(output,windows,phase):
    table={name:{s:metrics(r[s],windows) for s in SCENARIOS} for name,r in output.items()}
    bounds=intervals(*(output[k]['BASE']['daily'] for k in ('control','veto')))
    v=table['veto']
    base=v['BASE']
    checks={'positiveExpectancy':(base['expectancy'] or 0)>0,'positiveLowerBound':bounds['net'][0]>0,
            'incrementalLowerBound':bounds['paired'][0]>0,'pf':(base['profitFactor'] or 0)>=1.5,
            'sharpe':(base['sharpe'] or 0)>=1.5,'drawdown':all(r['markedDDPct']<=8 for r in v.values()),
            'stress':v['STRESS']['netUSDT']>0,'delay':v['DELAY']['netUSDT']>0,
            'allWindows':all(x>0 for r in v.values() for x in r['windowsUSDT']),
            'withoutBest':(base['withoutBest'] or 0)>0}
    return dict(version=VERSION,phase=phase,decision='NO TRADE',approved=False,paperTradesCredited=0,
                comparison=table,intervalsUSDT=bounds,checks=checks,
                status='REJECTED' if not all(checks.values()) else 'REVIEW_ONLY')


def develop(cache,out):
    original=json.loads(FROZEN.read_bytes())
    check(original['version']=='de28cc9c01c2bd0732bfe45c17b20846bab78d57913a7757d0e5e7ce7d4798c4','Not frozen v1')
    data,f=development_data(cache,original)
    rows=rows_for(f)
    label_key=digest(encode([original['version'],digest(ENGINE.read_bytes()),digest(encode(rows))]))
    label_file=out/('labels-'+label_key+'.json')
    if label_file.exists():
        raw=read(label_file,label_file.with_suffix('.sha256').read_text().strip())
        labels=json.loads(raw)
    else:
        labels=execute(data,rows,'labels')
        write(label_file,labels)
        label_file.with_suffix('.sha256').write_text(digest(label_file.read_bytes())+'\n')
    x=f[COLS].to_numpy(dtype=float)
    targets=np.column_stack((f.gross.to_numpy(),np.asarray([[float(z['netUSDT']) for z in row] for row in labels])))
    check(targets.shape==(len(f),3) and np.isfinite(targets).all(),'Bad net labels')
    predictions=[];test=[];folds=[]
    for number,(i,j) in enumerate(fold_indices(f.decision.to_numpy())):
        fit=train(x[i],targets[i])
        p=predict(fit,x[j])
        frozen=cache/original['version']/f'F-ridge-{number}.json'
        np.testing.assert_allclose(p[:,0],json.loads(frozen.read_bytes())['forecast'],rtol=1e-8,atol=1e-8)
        predictions.extend(p);test.extend(j)
        folds.append(dict(train=len(i),test=len(j),lastTrain=int(f.decision.iloc[i[-1]]),firstTest=int(f.decision.iloc[j[0]])))
    test_rows=[rows[i] for i in test]
    signals=signals_of(test_rows,predictions)
    result=execute(data,test_rows,'compare',signals)
    report=review(result,[366,365,365],'DEVELOPMENT_REUSED')
    for s in SCENARIOS:
        v=report['comparison']['control'][s]
        old=original['runs']['F-ridge']['100'][s]
        check(v['trades']==old['trades'] and abs(v['netUSDT']-old['net'])<1.e-7,'Control changed '+s)
    for scenario in SCENARIOS:
        for lane in result.values():
            for record in lane[scenario]['ledger']:
                check(Decimal(record['raw'])-Decimal(record['execution'])-Decimal(record['excessBookReserve'])
                      -Decimal(record['fee'])+Decimal(record['funding'])==Decimal(record['net']),'Cost bridge')
    frozen=dict(version=VERSION,features=COLS,fit=train(x[63:],targets[63:]),contract=data['instrument'],
                trainedThrough=int(f.decision.iloc[-1]),inputs=original['version'],
                code={p:digest((ROOT/p).read_bytes()) for p in SOURCES})
    write(out/'frozen.json',frozen)
    report.update(folds=folds,decisions=len(test),labelRows=len(rows),labelDigest=digest(label_file.read_bytes()),
                  fillsPerSide=[sum(r[k]['filled'] for r in labels) for k in (0,1)],modelDigest=digest((out/'frozen.json').read_bytes()))
    write(out/'development-detail.json',dict(signals=signals,results=result))
    write(out/'development.json',report)
    print(json.dumps(report,indent=2,allow_nan=False))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache',type=Path,default=Path(os.environ.get('BTC_CACHE','.btc-cache')))
    parser.add_argument('--out',type=Path,default=Path('.research/btc-net-v2'))
    args=parser.parse_args()
    check(args.cache.is_dir(),'Local v1 checkpoint required')
    check(not args.out.resolve().is_relative_to(args.cache.resolve()),'Keep outputs separate')
    os.environ['BTC_CACHE']=str(args.cache.resolve())
    args.out.mkdir(exist_ok=True,parents=True)
    develop(args.cache,args.out)
