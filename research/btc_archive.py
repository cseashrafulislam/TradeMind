"""Closed monthly reference archives only. Never an execution feed."""
from pathlib import Path
import hashlib, json, io, zipfile, urllib.request, time, concurrent.futures
import pandas as pd
import os

ROOT = Path(os.environ.get('BTC_CACHE', '.btc-cache'))
ROOT.mkdir(exist_ok=True, parents=True)
def sha(data):
    return hashlib.sha256(data).hexdigest()

def atomic(path, data):
    tmp = path.with_suffix('.tmp.'+str(os.getpid()))
    tmp.write_bytes(data)
    tmp.replace(path)

def fetch(url):
    for i in range(3):
        try:
            with urllib.request.urlopen(url, timeout=40) as response:
                return response.read()
        except Exception:
            if i == 2:
                raise
            time.sleep(2**i)

def month(date):
    name = 'BTCUSDT-1m-'+date.strftime('%Y-%m')+'.zip'
    url = 'https://data.binance.vision/data/futures/um/monthly/klines/BTCUSDT/1m/'+name
    path = ROOT/name
    check = ROOT/(name+'.CHECKSUM')
    if not check.exists():
        atomic(check, fetch(url+'.CHECKSUM'))
    raw = path.read_bytes() if path.exists() else fetch(url)
    if sha(raw) != check.read_text().split()[0]:
        raise ValueError(name+' checksum')
    if not path.exists():
        atomic(path, raw)
    return name

if __name__ == '__main__':
    end = pd.Timestamp.now(tz='UTC').normalize().replace(day=1)
    dates = pd.date_range(end-pd.DateOffset(years=5), end, freq='MS', inclusive='left')
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        tasks = {pool.submit(month,d):d for d in reversed(dates)}
        for job in concurrent.futures.as_completed(tasks):
            try:
                print(job.result(), flush=True)
            except Exception as exc:
                print('missing', tasks[job], exc, flush=True)

def validate(frame, start, end, step):
    import numpy as np
    if not np.array_equal(frame.t.to_numpy(), np.arange(start,end,step)) or end > int(time.time()*1000):
        raise ValueError('gap, duplicate, alignment or incomplete candle')
    if (not np.isfinite(frame.to_numpy()).all() or (frame.l<=0).any() or
        (frame.h<frame[['o','c']].max(axis=1)).any() or
        (frame.l>frame[['o','c']].min(axis=1)).any() or (frame.v<0).any()):
        raise ValueError('OHLCV')
    return frame

def reference():
    parts=[]
    provenance=[]
    for d in pd.date_range('2021-12-01','2026-11-01',freq='MS',tz='UTC'):
        name=month(d)
        digest=(ROOT/(name+'.CHECKSUM')).read_text().split()[0]
        output=ROOT/(name+'.v1.parquet')
        start=d.value//10**6
        end=(d+pd.offsets.MonthBegin()).value//10**6
        if not output.exists():
            with zipfile.ZipFile(ROOT/name) as z:
                with z.open(name[:-3]+'csv') as f:
                    header=not f.read(1).isdigit()
                with z.open(name[:-3]+'csv') as f:
                    a=pd.read_csv(f,header=None,skiprows=int(header))
            a.columns='t o h l c v closeTime quote trades buy buyQuote unused'.split()
            validate(a,start,end,60000)
            if ((a.closeTime!=a.t+59999)|(a.buy<0)|(a.buy>a.v)|(a.trades<0)).any():
                raise ValueError(name)
            atomic(output,a.to_parquet(index=False,compression='zstd'))
        a=validate(pd.read_parquet(output),start,end,60000)
        provenance.append(dict(name=name,sha256=digest,parquet=sha(output.read_bytes()),rows=len(a)))
        parts.append(a)
    a=pd.concat(parts,ignore_index=True)
    a['delta']=2*a.buy-a.v
    for minutes in [5,15,30,60,240,1440,10080]:
        step=minutes*60000
        offset=345600000 if minutes==10080 else 0
        b=a.groupby((a.t-offset)//step).agg(dict(t='first',o='first',h='max',l='min',c='last',v='sum',trades='sum',delta='sum',quote='sum',closeTime='max'))
        b=b[(b.closeTime+1-b.t)==step]
        atomic(ROOT/f'binance-{minutes}.parquet',b.to_parquet(index=False,compression='zstd'))
    atomic(ROOT/'reference.json',json.dumps(provenance).encode())
    print(len(a),a.t.min(),a.t.max())
