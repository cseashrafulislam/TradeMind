"""Optional high-resolution Bitget audit. Independent from the frozen hourly study."""
from btc_archive import ROOT, fetch, sha, atomic, validate
import json, time, pandas as pd

def collect(end, days=27):
    if end%86400000 or end>time.time()*1000 or not 1<=days<=28:
        raise ValueError('closed UTC days required')
    for t in range(end-days*86400000,end,720*60000):
        path=ROOT/f'bitget-1m-{t}.json'
        url=('https://api.bitget.com/api/v3/market/candles?category=USDT-FUTURES&symbol=BTCUSDT'
             f'&interval=1m&type=market&startTime={t-60000}&endTime={t+43200000}&limit=1000')
        if path.exists():
            meta=json.loads(path.read_bytes())
            if sha(path.with_suffix('.parquet').read_bytes())!=meta['sha256']:
                raise ValueError('changed minute partition')
            continue
        r=json.loads(fetch(url))
        if r['code']!='00000':
            raise ValueError(r.get('msg'))
        a=pd.DataFrame([x[:6] for x in r['data']],columns=['t','o','h','l','c','v']).astype({'t':'int64',**dict.fromkeys('ohlcv','float64')})
        b=validate(a[(a.t>=t)&(a.t<t+43200000)].sort_values('t'),t,t+43200000,60000)
        data=b.to_parquet(index=False,compression='zstd')
        atomic(path.with_suffix('.parquet'),data)
        atomic(path,json.dumps(dict(url=url,receivedAt=int(time.time()*1000),sha256=sha(data))).encode())
        time.sleep(.2)
if __name__=='__main__':
    collect(int(time.time()/86400)*86400000)
