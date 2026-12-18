"""Frozen public hourly data; reuse the prior verified funding evidence when possible."""
import argparse,concurrent.futures,importlib.util,json,os,pathlib
from decimal import Decimal as D
spec=importlib.util.spec_from_file_location("source",pathlib.Path(__file__).with_name("futures-wallet-data.py"))
s=importlib.util.module_from_spec(spec);spec.loader.exec_module(s)
H=3600000;DAY=s.DAY;START=s.START;END=s.END;EVAL_START=s.EVAL_START
UNIVERSE=(*s.UNIVERSE,"BNBUSDT","DOTUSDT","BCHUSDT","TRXUSDT")
def clean(raw,lo,hi):
    found={}
    for row in raw:
        if len(row)<6:raise ValueError("invalid hourly candle")
        t=int(row[0]);o,h,l,c,v=map(D,row[1:6])
        if t%H or not all(x.is_finite() and x>0 for x in (o,h,l,c)) or not v.is_finite() or v<0 or h<max(o,c) or l>min(o,c):raise ValueError("invalid hourly values")
        if lo<=t<hi:
            b=[t,*map(str,(o,h,l,c,v))]
            if t in found and found[t]!=b:raise ValueError("conflicting duplicates")
            found[t]=b
    if sorted(found)!=list(range(lo,hi,H)):raise ValueError("incomplete hourly coverage")
    return [found[t] for t in sorted(found)]
def validate(d,symbol):
    if d.get("schema")!="FUTURES_HOURLY_V1" or d.get("symbol")!=symbol or d.get("start")!=START or d.get("end")!=END:raise ValueError("cache identity mismatch")
    i=s.check_spec(d["instrument"],symbol)
    for k in ("market","mark"):
        if clean(d[k],START,END)!=d[k]:raise ValueError("cache order mismatch")
    interval=int(i["fundInterval"])*H
    if [r[0] for r in d["funding"]]!=list(range((START//interval+1)*interval,END+1,interval)) or any(not D(r[1]).is_finite() or abs(D(r[1]))>D(".1") for r in d["funding"]):raise ValueError("incomplete or invalid funding events")
    if d.get("sha256")!=s.digest({k:v for k,v in d.items() if k!="sha256"}):raise ValueError("cache digest mismatch")
    return d
def funding(symbol,instrument,old):
    p=old/(symbol+".json") if old else None
    if p and p.exists() and symbol in s.UNIVERSE:
        d=s.validate(json.loads(p.read_text()),symbol)
        if int(d["instrument"]["fundInterval"])!=int(instrument["fundInterval"]):raise ValueError("funding interval changed")
        return d["funding"],d["sha256"]
    interval=int(instrument["fundInterval"])*H;target=(START//interval+1)*interval
    found={}
    for page in range(1,26):
        j=s.get("/api/v2/mix/market/history-fund-rate",dict(symbol=symbol,productType="USDT-FUTURES",pageSize=100,pageNo=page))
        earliest=END+interval
        for x in j["data"]:
            if x["symbol"]!=symbol:raise ValueError("funding symbol mismatch")
            t=int(x["fundingTime"]);rate=str(D(x["fundingRate"]));earliest=min(earliest,t)
            if START<t<=END:
                if t in found and found[t]!=rate:raise ValueError("conflicting funding")
                found[t]=rate
        if earliest<=target or not j["data"]:break
    return [[t,found[t]] for t in sorted(found)],None
def fetch(symbol,meta,old,out):
    target=out/(symbol+".json")
    if target.exists():
        d=validate(json.loads(target.read_text()),symbol);return symbol,d["sha256"],"REUSED"
    i=s.check_spec(meta[symbol],symbol);data={};times=[]
    for kind in ("market","mark"):
        rows=[]
        split=END-40*DAY
        path="/api/v2/mix/market/history-candles" if kind=="market" else "/api/v2/mix/market/history-mark-candles"
        for lo in range(START,split,190*H):
            hi=min(split,lo+190*H)
            j=s.get(path,dict(symbol=symbol,productType="USDT-FUTURES",granularity="1H",startTime=lo,endTime=hi,limit=200))
            rows.extend(clean(j["data"],lo,hi));times.append(j["requestTime"])
        j=s.get("/api/v3/market/candles",dict(category="USDT-FUTURES",symbol=symbol,interval="1H",type=kind,limit=1000,startTime=split-H,endTime=END-H))
        rows.extend(clean(j["data"],split,END));times.append(j["requestTime"])
        data[kind]=rows
    f,prior=funding(symbol,i,old)
    d={"schema":"FUTURES_HOURLY_V1","symbol":symbol,"start":START,"end":END,"instrument":i,**data,"funding":f,"priorFundingHash":prior,"apiRequestTimeMin":min(times),"apiRequestTimeMax":max(times)}
    d["sha256"]=s.digest(d);validate(d,symbol)
    temp=target.with_suffix(".tmp");temp.write_text(json.dumps(d,separators=(",",":"))+"\n");os.replace(temp,target)
    return symbol,d["sha256"],"DOWNLOADED"
def main(out,old=None):
    out.mkdir(parents=True,exist_ok=True)
    missing=[x for x in UNIVERSE if not (out/(x+".json")).exists()]
    meta={x["symbol"]:x for x in s.get("/api/v2/mix/market/contracts",{"productType":"USDT-FUTURES"})["data"] if x.get("symbol") in missing} if missing else {}
    results={};errors={}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        fs={pool.submit(fetch,x,meta,old,out):x for x in UNIVERSE}
        for f in concurrent.futures.as_completed(fs):
            x=fs[f]
            try:
                sym,h,status=f.result();results[sym]=h;print(sym,status,h,flush=True)
            except Exception as e:errors[x]=str(e);print(x,"UNAVAILABLE",str(e),flush=True)
    if errors:raise SystemExit("Incomplete universe; no silent substitutions: "+str(errors))
    manifest={"schema":"FUTURES_HOURLY_MANIFEST_V1","start":START,"evaluationStart":EVAL_START,"end":END,"universe":UNIVERSE,"hashes":results}
    (out/"manifest.json").write_text(json.dumps(manifest,indent=2,sort_keys=True)+"\n")
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("directory",type=pathlib.Path);p.add_argument("--prior",type=pathlib.Path);a=p.parse_args();main(a.directory,a.prior)
