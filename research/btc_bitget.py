"""Content-addressed Bitget hourly partitions. at most 8 workers, public reads only."""
from btc_archive import ROOT, atomic, fetch, sha
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import time, json, gzip

H=3600000
BASE='https://api.bitget.com/api/v2/mix/market/'
def page(task):
    kind,key,params=task
    path=ROOT/f'{kind}-{key}.json'
    if path.exists():
        meta=json.loads(path.read_text())
        blob=ROOT/meta['file']
        if blob.exists() and sha(blob.read_bytes())==meta['sha256']:
            return json.loads(gzip.decompress(blob.read_bytes()))
    url=BASE+kind+'?symbol=BTCUSDT&productType=USDT-FUTURES'+params
    time.sleep(.65)
    res=json.loads(fetch(url))
    if res.get('code')!='00000' or not res['data']:
        raise ValueError(str(task)+str(res.get('msg')))
    raw=gzip.compress(json.dumps(res['data']).encode(),mtime=0)
    digest=sha(raw)
    blob=ROOT/(digest+'.gz')
    atomic(blob,raw)
    atomic(path,json.dumps(dict(file=blob.name,sha256=digest,url=url,receivedAt=int(time.time()*1000))).encode())
    return res['data']

def jobs(start,end):
    yield 'contracts',end,''
    for i in range(1,4):
        yield 'history-fund-rate',f'{end}-{i}',f'&pageSize=100&pageNo={i}'
    for t in range(end,start,-200*H):
        for k in ['history-candles','history-mark-candles']:
            yield k,t,f'&granularity=1H&endTime={t}&limit=200'

if __name__=='__main__':
    end=int(datetime(2026,12,1,tzinfo=timezone.utc).timestamp()*1000)
    start=int(datetime(2021,12,1,tzinfo=timezone.utc).timestamp()*1000)
    def collect(task):
        try:
            rows=page(task)
            print(task[:2],len(rows),rows[-1].get('fundingTime') if isinstance(rows[-1],dict) else rows[0][0],flush=True)
        except Exception as e:
            print('missing',task[:2],str(e)[:100],flush=True)
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(collect,jobs(start,end)))
