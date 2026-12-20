"""Evaluate the sealed, owner-exported BTC shadow window. Offline only."""
import argparse
import json
import math
import os
from pathlib import Path
from decimal import Decimal
import pandas as pd
from btc_net import (H, DAY, ROOT, VERSION, COLS, check, read, digest, execute, feature_set,
                     rows_for, predict, signals_of, review, write)

RULES = ('symbol','symbolType','symbolStatus','quoteCoin','fundInterval','minTradeNum','minTradeUSDT',
         'sizeMultiplier','priceEndStep','pricePlace','maxOrderQty','maxMarketOrderQty','takerFeeRate')


def validate_quote(book,at,fee):
    check(type(book['at']) is int and 0<=at-book['at']<=15000, 'Stale order book')
    bid,ask=book['bid'],book['ask']
    px=[float(item[k]) for item in (bid,ask) for k in ('price','vwap','depth')]
    check(all(math.isfinite(x) and x>0 for x in px),'Invalid depth')
    b,bv,bd,a,av,ad=px
    check(bv<=b+1e-8 and b<a and a<=av+1e-8 and min(bd,ad)>=100,'Depth or spread invalid')
    spread=(a-b)*20000/(a+b)
    sweep=(av-bv)*20000/(a+b)
    check(math.isclose(spread,book['spreadBps'],abs_tol=1e-7) and
          math.isclose(sweep,book['sweep100Bps'],abs_tol=1e-7),'Inconsistent capture')
    # Keep adverse per-side floors and increase the common hurdle for visible depth.
    return 2*max(6,10000*float(fee))+max(5,spread)+max(20,sweep-spread)


def validate_export(export,frozen,model_hash,now):
    check(export.get('version')==VERSION and export.get('decision')=='NO TRADE','Wrong export')
    s=export['state']
    first=s['first'];start=first+8*DAY;end=start+90*DAY
    check(type(first) is int and first%DAY==0 and first>=1797724800000 and end<=now
          and s['start']==start and s['end']==end and s['last']==end and s['status']=='COMPLETE'
          and s['version']==VERSION and s['modelDigest']==model_hash and s['missed']==0 and
          s['count']==len(export['rows'])==98*24, 'Incomplete or incompatible forward window')
    rows=sorted(export['rows'],key=lambda row:row['h'])
    data={'instrument':frozen['contract'],'market':[],'mark':[]}
    refs=[];hurdles=[]
    for k,r in enumerate(rows):
        t=first+k*H;h=t+H;at=r['recordedAt'];scheduled=r['scheduled']
        check(r['modelDigest']==model_hash and r['h']==h and type(scheduled) is int and type(at) is int
              and h+900000<=scheduled<=at<h+H-60000 and at<=now,'Late or shifted observation')
        src=r['sources']
        check(all(type(z['ingestedAt']) is int and scheduled<=z['ingestedAt']<=at for z in src.values()),
              'Future or retroactive input')
        for name in ['market','mark']:
            bar=src[name]['data']
            check(len(bar)==6 and bar[0]==t and (name=='mark' or Decimal(bar[5])>0),'Bad bar')
            data[name].append(bar)
        b=src['reference']['data']
        v,buy,c=map(float,[b['volume'],b['takerBuy'],b['close']])
        check(b['t']==t and math.isfinite(v) and math.isfinite(c) and c>0 and v>0 and
              0<=buy<=v and type(b['trades']) is int and b['trades']>0,'Bad reference')
        refs.append([t,c,v,2*buy-v,b['trades']])
        if start<=h<end and h%(8*H)==0:
            i=src['contract']['data'];base=frozen['contract']
            check(all(i[k]==base[k] if k in RULES[:4] else Decimal(str(i[k]))==Decimal(str(base[k]))
                      for k in RULES),'Changed contract or fee schedule')
            q=src['book']
            check(q['data']['at']<=q['ingestedAt'],'Future quote')
            hurdles.append(validate_quote(q['data'],at,i['takerFeeRate']))
    return data,pd.DataFrame(refs,columns=['t','c','v','delta','trades']),hurdles


def evaluate(path,folder):
    published=json.loads((ROOT/'docs/research/btc-net-v2.json').read_bytes())
    model_hash=published['modelDigest']
    frozen=json.loads(read(folder/'frozen.json',model_hash))
    check(frozen['version']==VERSION and frozen['features']==COLS,'Feature order mismatch')
    for name,value in frozen['code'].items():
        read(ROOT/name,value)
    check(path.stat().st_size<=16*1024*1024,'Oversize export')
    raw=path.read_bytes()
    now=int(pd.Timestamp.now(tz='UTC').timestamp()*1000)
    data,b,hurdles=validate_export(json.loads(raw),frozen,model_hash,now)
    frame=feature_set(data,b)
    check(len(frame)==len(hurdles)==270,'Window boundary error')
    rows=rows_for(frame)
    signals=signals_of(rows,predict(frozen['fit'],frame[COLS].to_numpy(dtype=float)),hurdles)
    results=execute(data,rows,'compare',signals)
    report=review(results,[30,30,30],'FORWARD_SHADOW')
    report.update(modelDigest=model_hash,exportDigest=digest(raw),independentPaperTrades=0)
    result=folder/'forward.json'
    if result.exists():
        check(json.loads(result.read_bytes())==report,'Another result already recorded')
    else:
        write(folder/'forward-detail.json',dict(signals=signals,results=results))
        write(result,report)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('export',type=Path)
    parser.add_argument('--out',type=Path,default=Path('.research/btc-net-v2'))
    args=parser.parse_args()
    os.environ['BTC_CACHE']=str(args.out.resolve())
    try:
        print(json.dumps(evaluate(args.export,args.out),indent=2))
    except (ValueError, KeyError, TypeError, ArithmeticError, OSError) as ex:
        print(json.dumps(dict(status='BLOCKED',decision='NO TRADE',reason=str(ex))))
        raise SystemExit(2)
