"""BTC-v1. Frozen dates. Feature timestamp is the end of the last closed hour."""
from btc_archive import ROOT, sha, atomic, validate
from btc_bitget import H, jobs, page
import json, importlib.util, pathlib
import numpy as np
import pandas as pd

START, END = 1638316800000, 1796083200000
HOLDOUT = 1788220800000  # September 2026 onward
def source(name):
    spec=importlib.util.spec_from_file_location(name,pathlib.Path(__file__).resolve().parents[1]/'scripts'/(name+'.py'))
    m=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m

def assemble():
    parser=source('futures-hourly-data')
    data={'history-candles':[], 'history-mark-candles':[]}
    funds={}
    manifest=[]
    for task in jobs(START,END):
        kind,key,_=task
        rows=page(task)
        manifest.append(json.loads((ROOT/f'{kind}-{key}.json').read_text()))
        if kind in data:
            data[kind].extend(rows)
        elif kind=='contracts':
            instrument=parser.s.check_spec(rows[0],'BTCUSDT')
            if int(instrument['fundInterval'])!=8:
                raise ValueError('funding schedule changed')
        else:
            for x in rows:
                t=int(x['fundingTime'])
                if x['symbol']!='BTCUSDT' or t%(8*H) or not abs(float(x['fundingRate']))<=.1 or t in funds:
                    raise ValueError('funding')
                funds[t]=x['fundingRate']
    if sorted(funds)!=list(range(min(funds),max(funds)+1,8*H)):
        raise ValueError('funding gaps')
    result=dict(instrument=instrument,funding=sorted(funds.items()),start=START,end=END)
    for key,rows in data.items():
        if len(set(int(r[0]) for r in rows))!=len(rows):
            raise ValueError('duplicate Bitget hour')
        result['market' if key=='history-candles' else 'mark']=parser.clean(rows,START,END)
    atomic(ROOT/'bitget.json',json.dumps(result).encode())
    atomic(ROOT/'bitget-sources.json',json.dumps(manifest).encode())
    return result

def features(a,mark,b):
    close=a.c
    f=pd.DataFrame(index=a.index)
    for n in (1,4,24,168):
        f[f'r{n}']=close.pct_change(n)
    f['rv']=f.r1.rolling(24).std()
    f['expansion']=f.rv/f.r1.rolling(168).std()
    tr=pd.concat([a.h-a.l,(a.h-close.shift()).abs(),(a.l-close.shift()).abs()],axis=1).max(axis=1)
    f['atr']=tr.rolling(14).mean()/close
    f['rsi']=close.diff().clip(lower=0).rolling(14).sum()/close.diff().abs().rolling(14).sum()
    ema=lambda n:close.ewm(span=n,adjust=False).mean()
    f['macd']=(ema(12)-ema(26))/close
    f['vwap']=close/((a.v*close).rolling(24).sum()/a.v.rolling(24).sum())-1
    f['volume']=a.v/a.v.rolling(24).mean()
    high=a.h.shift().rolling(24).max()
    low=a.l.shift().rolling(24).min()
    f['channel']=(close-low)/(high-low)
    f['failure']=((a.h>high)&(close<high)).astype(int)-((a.l<low)&(close>low)).astype(int)
    f['weekend']=pd.to_datetime(a.t,unit='ms',utc=True).dt.weekday.ge(5).astype(int)
    f['premium']=close/mark.c-1
    f['premiumChange']=f.premium.diff(4)
    f['delta']=b.delta/b.v
    f['cvd']=b.delta.rolling(24).sum()/b.v.rolling(24).sum()
    f['size']=b.v/b.trades
    f['venue']=close/b.c-1
    f['divergence']=f.r4-b.c.pct_change(4)
    return f.replace([np.inf,-np.inf],np.nan)

def frame(d):
    a,m=[pd.DataFrame(d[k],columns=['t',*'ohlcv']).astype(dict.fromkeys('ohlcv',float)) for k in ['market','mark']]
    b=pd.read_parquet(ROOT/'binance-60.parquet')
    validate(b,START,END,H)
    f=features(a,m,b)
    f['decision']=a.t+H
    f['index']=a.index+2
    # Wait an entire hour after features close. Four-hour hold, plus 1h delay stress.
    # Under the 8h schedule neither path spans settlement. No missing rates imputed.
    f=f[(f.decision%(8*H)==0)&(f.decision+6*H<HOLDOUT)&(f.decision>=START+8*24*H)].copy()
    if f.isna().any().any():
        raise ValueError(str(f.isna().sum()))
    j=f['index'].to_numpy()
    f['gross']=10000*(a.c.to_numpy()[j+3]/a.o.to_numpy()[j]-1)
    return f.reset_index(drop=True)

if __name__=='__main__':
    d=assemble()
    f=frame(d)
    atomic(ROOT/'features.parquet',f.to_parquet(index=False))
    print(len(d['market']),len(d['funding']),len(f))
