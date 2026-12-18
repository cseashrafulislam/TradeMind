"""Frozen public hourly data; reuse the prior verified funding evidence when possible."""
import tempfile,time,shutil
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
def validate(d,symbol,start=START,end=END):
    if d.get("schema")!="FUTURES_HOURLY_V1" or d.get("symbol")!=symbol or d.get("start")!=start or d.get("end")!=end:raise ValueError("cache identity mismatch")
    i=s.check_spec(d["instrument"],symbol)
    for k in ("market","mark"):
        if clean(d[k],start,end)!=d[k]:raise ValueError("cache order mismatch")
    interval=int(i["fundInterval"])*H
    if [r[0] for r in d["funding"]]!=list(range((start//interval+1)*interval,end+1,interval)) or any(not D(r[1]).is_finite() or abs(D(r[1]))>D(".1") for r in d["funding"]):raise ValueError("incomplete or invalid funding events")
    if d.get("sha256")!=s.digest({k:v for k,v in d.items() if k!="sha256"}):raise ValueError("cache digest mismatch")
    return d
def funding(symbol,instrument,old,start=START,end=END):
    p=old/(symbol+".json") if old else None
    if p and p.exists() and symbol in s.UNIVERSE:
        d=s.validate(json.loads(p.read_text()),symbol)
        if int(d["instrument"]["fundInterval"])!=int(instrument["fundInterval"]):raise ValueError("funding interval changed")
        return d["funding"],d["sha256"]
    interval=int(instrument["fundInterval"])*H;target=(start//interval+1)*interval
    if target>end:return [],None
    found={}
    for page in range(1,26):
        j=s.get("/api/v2/mix/market/history-fund-rate",dict(symbol=symbol,productType="USDT-FUTURES",pageSize=100,pageNo=page))
        earliest=end+interval
        for x in j["data"]:
            if x["symbol"]!=symbol:raise ValueError("funding symbol mismatch")
            t=int(x["fundingTime"]);rate=str(D(x["fundingRate"]));earliest=min(earliest,t)
            if start<t<=end:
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
def roll(prior, instrument, end):
    """Extend verified closed bars by at most a week. Keep a rolling 80-day window."""
    symbol=prior["symbol"]
    last=prior["end"]
    validate(prior,symbol,last-80*DAY,last)
    if type(end) is not int or end%H or not last<end<=last+7*DAY or end>int(time.time()*1000):
        raise ValueError("invalid closed-hour cutoff")
    s.check_spec(instrument,symbol)
    fields=("fundInterval","pricePlace","priceEndStep","minTradeNum","minTradeUSDT","sizeMultiplier",
            "maxMarketOrderQty","maxOrderQty","takerFeeRate","volumePlace")
    if any(instrument[k]!=prior["instrument"][k] for k in fields):
        raise ValueError("contract change requires a new evidence version")
    start=end-80*DAY
    doc={"schema":prior["schema"],"symbol":symbol,"instrument":instrument,"start":start,"end":end,
         "previousSha256":prior["sha256"],"apiRequestTimeMin":prior["apiRequestTimeMin"]}
    times=[]
    for kind in ("market","mark"):
        page=s.get("/api/v3/market/candles",dict(category="USDT-FUTURES",symbol=symbol,interval="1H",
                   type=kind,limit=200,startTime=last-H,endTime=end-H))
        if page["requestTime"]<end:
            raise ValueError("exchange has not closed requested hour")
        times.append(page["requestTime"])
        doc[kind]=[r for r in prior[kind] if r[0]>=start]+clean(page["data"],last,end)
    doc["apiRequestTimeMax"]=max(times)
    updates,_=funding(symbol,instrument,None,last,end)
    doc["funding"]=[r for r in prior["funding"] if r[0]>start]+updates
    doc["sha256"]=s.digest(doc)
    return validate(doc,symbol,start,end)

def extend(src,out,end):
    if src.resolve()==out.resolve():
        raise ValueError("use a separate version directory")
    previous=json.loads((src/"manifest.json").read_text())
    last=previous["end"]
    if previous["schema"]!="FUTURES_HOURLY_MANIFEST_V1" or tuple(previous["universe"])!=UNIVERSE or previous["start"]!=last-80*DAY or previous["evaluationStart"]!=last-60*DAY:
        raise ValueError("prior manifest mismatch")
    if end%H or not last<end<=last+7*DAY or end>int(time.time()*1000):
        raise ValueError("invalid extension cutoff")
    manifest=dict(previous,start=end-80*DAY,evaluationStart=end-60*DAY,end=end,hashes={})
    def checked(root,symbol,cutoff,hashes):
        data=validate(json.loads((root/(symbol+".json")).read_text()),symbol,cutoff-80*DAY,cutoff)
        if data["sha256"]!=hashes[symbol]:
            raise ValueError("manifest digest mismatch")
        return data
    if out.exists():
        saved=json.loads((out/"manifest.json").read_text())
        if saved!={**manifest,"hashes":saved["hashes"]}:
            raise ValueError("output version conflict")
        for symbol in UNIVERSE:
            if checked(out,symbol,end,saved["hashes"])["previousSha256"]!=previous["hashes"][symbol]:
                raise ValueError("lineage mismatch")
        print("REUSED",end)
        return
    prior={symbol:checked(src,symbol,last,previous["hashes"]) for symbol in UNIVERSE}
    specs={i["symbol"]:i for i in s.get("/api/v2/mix/market/contracts",{"productType":"USDT-FUTURES"})["data"]}
    out.parent.mkdir(parents=True,exist_ok=True)
    tmp=pathlib.Path(tempfile.mkdtemp(dir=out.parent))
    try:
        for symbol in UNIVERSE:
            doc=roll(prior[symbol],specs[symbol],end)
            manifest["hashes"][symbol]=doc["sha256"]
            (tmp/(symbol+".json")).write_text(json.dumps(doc,separators=(",",":"))+"\n")
        (tmp/"manifest.json").write_text(json.dumps(manifest,sort_keys=True,indent=2)+"\n")
        tmp.rename(out)
    finally:
        if tmp.exists():
            shutil.rmtree(tmp)
    print("EXTENDED",end)

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("directory",type=pathlib.Path)
    p.add_argument("--prior",type=pathlib.Path)
    p.add_argument("--extend-from",type=pathlib.Path)
    p.add_argument("--end-ms",type=int)
    a=p.parse_args()
    if a.extend_from is not None or a.end_ms is not None:
        if a.extend_from is None or a.end_ms is None or a.prior is not None:
            p.error("--extend-from and --end-ms must be used together without --prior")
        extend(a.extend_from,a.directory,a.end_ms)
    else:
        main(a.directory,a.prior)
