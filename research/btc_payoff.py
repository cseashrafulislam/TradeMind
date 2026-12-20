"""Offline BTCUSDT net-return experiment. No network, orders or release authority."""
import argparse
from decimal import Decimal
import json
import os
from pathlib import Path
import subprocess
import numpy as np
import pandas as pd
from btc_net import (ROOT, H, DAY, FROZEN, CUTOFF, SCENARIOS, check, encode, digest, read,
                     development_data, fold_indices, train, predict, rows_for, review, write,
                     signals_of, feature_set)
from btc_net_forward import validate_export, RULES
from btc_net import COLS as CONTROL_COLS

VERSION = 'btc-payoff-v1'
COLS = 'r1 r4 r24 rv atr volume channel premium delta cvd venue divergence'.split()
BASE = ROOT/'docs/research/btc-net-v2.json'
FILE = ROOT/'docs/research/btc-payoff.json'
ENGINE = ROOT/'scripts/btc-payoff.mjs'
SOURCES = ['research/btc_payoff.py', 'research/btc_net.py', 'research/btc_net_forward.py',
           'research/btc_features.py', 'scripts/btc-payoff.mjs', 'scripts/btc-net.mjs',
           'packages/strategy/src/btc-payoff.mjs', 'apps/worker/btc-payoff.mjs', 'scripts/adaptive-study.mjs',
           'scripts/intraday-replay.mjs', 'docs/research/btc-payoff.md']


def code_id():
    return digest(encode({p:digest((ROOT/p).read_bytes()) for p in SOURCES}))


def execute(data, rows, mode, **kwargs):
    params = dict(**data, mode=mode, rows=rows, **kwargs)
    result = subprocess.run(['node','--experimental-strip-types',str(ENGINE)],input=encode(params),
                            stdout=subprocess.PIPE, check=True, timeout=240)
    return json.loads(result.stdout)


def calibrate(times, values):
    # Group dependent observations on a ten-day grid before estimating uncertainty.
    if not len(values):
        return dict(fills=0, blocks=0, meanBp=None, withoutBestBp=None, lowerBp=None, winRate=None)
    check(len(times)==len(values) and np.isfinite(values).all(), 'Invalid calibration')
    bins = times//(10*DAY)
    averages = np.array([values[bins==b].mean() for b in np.unique(bins)])
    lower = averages.mean()-2*averages.std(ddof=1)/np.sqrt(len(averages)) if len(averages)>1 else None
    return dict(fills=len(values),blocks=len(averages),meanBp=float(values.mean()),
                withoutBestBp=float((values.sum()-values.max())/(len(values)-1)) if len(values)>1 else None,
                lowerBp=float(lower) if lower is not None else None,winRate=float((values>0).mean()))


def fit_model(x, y, times, idx):
    check(len(idx)>540 and np.all(np.diff(times[idx])==8*H), 'Calibration continuity')
    cal = idx[-540:]
    fit = idx[times[idx]+30*H<times[cal[0]]]
    check(len(fit)>300 and times[fit[-1]]+30*H<times[cal[0]], 'Calibration overlap')
    model = dict(columns=COLS, cutoff=int(times[idx[-1]]), fitThrough=int(times[fit[-1]]),
                 calibrationFirst=int(times[cal[0]]), calibration={})
    estimates=[]
    for j,side in enumerate(('long','short')):
        ok = fit[np.isfinite(y[fit,j])]
        check(len(ok)>=300, 'Sparse training data')
        state = train(x[ok],y[ok,j:j+1])
        estimates.append(predict(state,x[cal]).ravel())
        model[side] = dict(mean=state['mean'],scale=state['scale'],shift=state['shift'][0],
                           weights=[w[0] for w in state['weights']],samples=len(ok))
    for j,side in enumerate(('long','short')):
        selected = (estimates[j]>0)&(estimates[j]>estimates[1-j])&np.isfinite(y[cal,j])
        model['calibration'][side] = calibrate(times[cal][selected],y[cal,j][selected])
    return model


def check_labels(values, rows):
    arr = np.asarray(values, dtype=float)
    check(arr.shape==(len(rows),2) and np.isfinite(arr[~np.isnan(arr)]).all() and
          all(t is None or type(t) in (float,int) and np.isfinite(t) for r in values for t in r),
          'Bad paired outcomes')
    return arr


def summarize(result, windows, phase):
    output = result['out']
    for lane in output.values():
        for run in lane.values():
            for r in run['ledger']:
                net = Decimal(r.get('gross',r.get('raw')))-Decimal(r['execution'])-Decimal(r['fee'])
                reserve = Decimal(r.get('reserve',r.get('excessBookReserve')))
                check(net+Decimal(r['funding'])-reserve==Decimal(r['net']), 'Unreconciled components')
    reviews = {name:review(dict(control=output['control'],veto=output[name]), windows,phase)
               for name in ('raw','filtered')}
    table = {'control':reviews['raw']['comparison']['control']}
    for name,rep in reviews.items():
        table[name] = rep['comparison']['veto']
    filtered = reviews['filtered']
    return dict(version=VERSION,phase=phase,comparisons=table,decision='NO TRADE',approved=False,
                paperTradesCredited=0,decisions=len(result['signals']),intervalsUSDT=filtered['intervalsUSDT'],
                status='NO_QUALIFYING_TRADES' if table['filtered']['BASE']['trades']==0 else filtered['status'],
                checks=filtered['checks'])


def replay(data, frame, entries, models, windows, phase):
    rows=rows_for(frame)
    check(len(rows)==len(entries) and np.isfinite(frame[COLS].to_numpy()).all(),'Misaligned features')
    x=frame[COLS].to_numpy(dtype=float).tolist()
    signals=[dict(x=v,h=r['decision'],fold=e['fold'],costBp=e['cost']) for r,e,v in zip(rows,entries,x,strict=True)]
    zero=np.zeros((len(rows),2))
    control=signals_of(rows,np.column_stack(([e['control'] for e in entries],zero)),[e['cost'] for e in entries])
    result=execute(data,rows,'replay',models=models,signals=signals,control=control)
    return summarize(result,windows,phase),result


def develop(cache,out):
    original=json.loads(FROZEN.read_bytes())
    check(original['version']=='de28cc9c01c2bd0732bfe45c17b20846bab78d57913a7757d0e5e7ce7d4798c4','Wrong checkpoint')
    data,f=development_data(cache,original)
    rows=rows_for(f)
    key=digest(encode([original['version'],digest(ENGINE.read_bytes()),digest((ROOT/'scripts/btc-net.mjs').read_bytes()),rows]))
    file=out/('labels-'+key+'.json')
    if file.exists():
        labels=json.loads(read(file,file.with_suffix('.sha256').read_text().strip()))
    else:
        labels=execute(data,rows,'labels')
        write(file,labels)
        file.with_suffix('.sha256').write_text(digest(file.read_bytes())+'\n')
    y=check_labels(labels,rows)
    x=f[COLS].to_numpy(dtype=float)
    times=f.decision.to_numpy()
    entries=[]; models=[]; tests=[]; folds=[]
    for fold,(i,j) in enumerate(fold_indices(times)):
        m=fit_model(x,y,times,i)
        check(m['cutoff']+30*H<times[j[0]] and times[j[-1]]+6*H<CUTOFF,'Test overlap')
        control=json.loads((cache/original['version']/f'F-ridge-{fold}.json').read_bytes())['forecast']
        check(len(control)==len(j),'Missing control scores')
        entries.extend(dict(fold=fold,cost=37,control=v) for v in control)
        models.append(m);tests.extend(j)
        folds.append(dict(first=int(times[j[0]]),last=int(times[j[-1]]),cutoff=m['cutoff'],
                          fitThrough=m['fitThrough'],calibration=m['calibration']))
    report,result=replay(data,f.iloc[tests],entries,models,[366,365,365],'DEVELOPMENT_REUSED')
    old=json.loads(BASE.read_bytes())
    for s in SCENARIOS:
        c=report['comparisons']['control'][s]
        ref=old['comparison']['control'][s]
        check(c['netUSDT']==ref['netUSDT'] and c['trades']==ref['trades'], 'Control drift')
    fit=fit_model(x,y,times,np.arange(63,len(times)))
    model=dict(**fit,contract={k:data['instrument'][k] for k in RULES},source=old['modelDigest'],
               version=VERSION,codeDigest=code_id(),origin=original['version'])
    report.update(model=model,modelDigest=digest(encode(model)),folds=folds,labelRows=len(rows),
                  labelDigest=digest(file.read_bytes()),excludedFrom=CUTOFF)
    write(out/'development-detail.json',dict(result=result,folds=models))
    write(out/'development.json',report)
    return report


def verify_receipts(archive, signals, model_id, now):
    # Reconstruct predictions using independent Python feature extraction and the
    # common decision rule. No late, missing or revised receipt counts as forward.
    times={r['h']:r for r in archive['rows']}
    check(len(times)==len(archive['rows']) and len(signals)==270, 'Archive size mismatch')
    check(all(r.get('payoff') is None and r.get('markout') is None for r in archive['rows']
              if r['h']% (8*H) or not archive['state']['start']<=r['h']<archive['state']['end']),
          'Receipt outside schedule')
    for expected in signals:
        h=expected['h']
        record=times[h]
        receipt=record.get('payoff')
        mark=record.get('markout')
        check(isinstance(receipt,dict) and isinstance(mark,dict),'Missing forecast or outcome')
        q=record['sources']['book']['data']
        check(receipt['modelDigest']==mark['modelDigest']==model_id and receipt['h']==mark['h']==h and
              receipt['decision']=='NO TRADE' and receipt['side']==expected['side'] and
              receipt['reason']==expected['reason'] and receipt['entryAt']==h+H and receipt['due']==h+5*H and
              type(receipt['issuedAt']) is int and record['recordedAt']<=receipt['issuedAt']<h+H-60000 and
              receipt['bookAt']==q['at'] and 0<=receipt['issuedAt']-q['at']<=15000 and
              type(mark['at']) is int and times[h+5*H]['recordedAt']<=mark['at']<=now and mark['at']<h+6*H,
              'Invalid forecast receipt')
        for field in ['longBp','shortBp','netBp','costBp']:
            check(type(receipt[field]) in (int,float) and abs(receipt[field]-expected[field])<1e-6,
                  'Prediction mismatch '+field)
        op=Decimal(times[h+2*H]['sources']['market']['data'][1])
        end=Decimal(times[h+5*H]['sources']['market']['data'][4])
        move=(end-op)/op*(10000 if expected['side']=='long' else -10000)
        check(abs(float(move)-mark['moveBp'])<1e-6 and
              abs(float(move)-expected['costBp']-mark['beforeStopBp'])<1e-6,'Markout mismatch')


def forward(export,folder,out):
    published=json.loads(FILE.read_bytes())
    model=published['model']
    check(published['version']==VERSION and model['codeDigest']==code_id() and
          digest(encode(model))==published['modelDigest'] and model['columns']==COLS, 'Frozen policy mismatch')
    check(model['source']==json.loads(BASE.read_bytes())['modelDigest'],'Source version changed')
    frozen=json.loads(read(folder/'frozen.json',model['source']))
    for path,value in frozen['code'].items():
        read(ROOT/path,value)
    check(export.stat().st_size<=16*1024*1024, 'Oversize export')
    raw=export.read_bytes()
    archive=json.loads(raw)
    now=int(pd.Timestamp.now(tz='UTC').timestamp()*1000)
    data,ref,costs=validate_export(archive,frozen,model['source'],now)
    frame=feature_set(data,ref)
    check(len(frame)==len(costs)==270,'Incomplete forward observations')
    old=predict(frozen['fit'],frame[CONTROL_COLS].to_numpy(dtype=float))
    entries=[dict(fold=0,cost=c,control=float(p[0])) for c,p in zip(costs,old,strict=True)]
    report,detail=replay(data,frame,entries,[model],[30,30,30],'FORWARD_SHADOW')
    verify_receipts(archive,detail['signals'],published['modelDigest'],now)
    report.update(modelDigest=published['modelDigest'],exportDigest=digest(raw))
    path=out/'forward.json'
    if path.exists():
        check(json.loads(path.read_bytes())==report,'Different forward data already recorded')
    else:
        write(out/'forward-detail.json',detail)
        write(path,report)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache',type=Path,default=Path(os.environ.get('BTC_CACHE','.btc-cache')))
    parser.add_argument('--out',type=Path,default=Path('.research/btc-payoff'))
    parser.add_argument('--forward',type=Path)
    parser.add_argument('--net-folder',type=Path,default=Path('.research/btc-net-v2'))
    args=parser.parse_args()
    os.environ['BTC_CACHE']=str(args.cache.resolve())
    try:
        check(not args.out.resolve().is_relative_to(args.cache.resolve()), 'Output overlaps input')
        args.out.mkdir(exist_ok=True,parents=True)
        rep=forward(args.forward,args.net_folder,args.out) if args.forward else develop(args.cache,args.out)
        print(json.dumps({k:v for k,v in rep.items() if k not in ['model','folds']},indent=2,allow_nan=False))
    except (OSError, ValueError, ArithmeticError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        print(json.dumps(dict(decision='NO TRADE',status='BLOCKED',reason=str(exc))))
        raise SystemExit(2)
