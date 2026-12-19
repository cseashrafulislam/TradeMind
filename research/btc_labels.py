"""Post-cutoff label diagnostics only. Never read by training or model selection."""
from btc_archive import ROOT, atomic, sha, validate, json, pd
import numpy as np

def labels(a,horizon):
    n=horizon
    starts=np.flatnonzero((a.t%300000==0)&(a.t%(8*3600000)>0)&
                          (a.t%(8*3600000)+60000*n<8*3600000)&(a.index+n<=len(a)))
    entry=a.o.to_numpy()[starts,None]
    # Two ATR based on trailing 60 completed minutes. Fixed 37bp round trip estimate.
    tr=pd.concat([a.h-a.l,(a.h-a.c.shift()).abs(),(a.l-a.c.shift()).abs()],axis=1).max(axis=1)
    risk=tr.rolling(60).mean().shift().to_numpy()[starts,None]*2/entry*10000
    cols=np.arange(n)
    def path(k):
        return (a[k].to_numpy()[starts[:,None]+cols]/entry-1)*10000
    high,low,close=path('h'),path('l'),path('c')
    def first(hit):
        return np.where(hit.any(1),hit.argmax(1)+1,n+1)
    result=[]
    for side in [1,-1]:
        best,worst=(high,low) if side==1 else (-low,-high)
        stop=first(worst<=-risk)
        target=first(best>=risk*2)
        duration=np.minimum(np.minimum(stop,target),n)
        gross=np.where((stop<=target)&(stop<=n),worst[np.arange(len(starts)),duration-1],
                       np.where(target<=n,risk[:,0]*2,close[:,-1]*side))
        net=gross-37
        profit=first(close*side>37)
        result.append(pd.DataFrame(dict(entryAt=a.t.to_numpy()[starts],horizon=n,side=side,
            horizonMFE=best.max(1),horizonMAE=worst.min(1),grossBps=gross,netBps=net,
            minutes=duration,stopMinute=np.where(stop<=n,stop,np.nan),
            targetMinute=np.where(target<=n,target,np.nan),profitCloseMinute=np.where(profit<=duration,profit,np.nan),
            label=np.where(net>0,side,0),riskBps=risk[:,0])).dropna(subset=['riskBps']))
    return pd.concat(result,ignore_index=True)

if __name__=='__main__':
    start,end=1796083200000,1797638400000
    parts=[]
    for t in range(start,end,43200000):
        path=ROOT/f'bitget-1m-{t}.parquet'
        if sha(path.read_bytes())!=json.loads(path.with_suffix('.json').read_bytes())['sha256']:
            raise ValueError('minute integrity')
        parts.append(pd.read_parquet(path))
    a=validate(pd.concat(parts,ignore_index=True),start,end,60000)
    for h in (5,15,30,60,240):
        frame=labels(a,h)
        atomic(ROOT/f'labels-{h}.parquet',frame.to_parquet(index=False))
        print(h,len(frame))
