"""Read-only public Bitget Futures evidence. Fixed cutoff, verified reusable caches."""
import argparse, concurrent.futures, datetime, hashlib, json, math, os, pathlib, urllib.parse, urllib.request
from decimal import Decimal
H4=14_400_000;DAY=86_400_000
END=int(datetime.datetime(2026,12,18,12,tzinfo=datetime.timezone.utc).timestamp()*1000)
START=END-80*DAY
EVAL_START=END-60*DAY
UNIVERSE=("ETHUSDT","SOLUSDT","XRPUSDT","DOGEUSDT","ADAUSDT","LINKUSDT","LTCUSDT","AVAXUSDT")
ROOT="https://api.bitget.com"
def get(path,params):
    url=ROOT+path+"?"+urllib.parse.urlencode(params)
    with urllib.request.urlopen(url,timeout=20) as r:
        if r.status!=200 or urllib.parse.urlparse(r.url).hostname!="api.bitget.com":raise ValueError("unexpected public endpoint")
        j=json.load(r)
    if j.get("code")!="00000" or not isinstance(j.get("data"),list) or not isinstance(j.get("requestTime"),int):raise ValueError("invalid public response "+path)
    return j

def clean_bars(raw,lo,hi):
    found={}
    for row in raw:
        if len(row)<6:raise ValueError("invalid candle")
        t=int(row[0]); o,h,l,c,v=map(Decimal,row[1:6])
        if t%H4 or not all(x.is_finite() and x>0 for x in (o,h,l,c)) or h<max(o,c) or l>min(o,c) or not v.is_finite() or v<0:raise ValueError("invalid bar")
        if lo<=t<hi:
            b=[t,*map(str,(o,h,l,c,v))]
            if t in found and found[t]!=b:raise ValueError("conflicting duplicate candle")
            found[t]=b
    if sorted(found)!=list(range(lo,hi,H4)):raise ValueError("missing candle(s); refusing to fill gaps")
    return [found[t] for t in sorted(found)]

def check_spec(i,s):
    if i.get("symbol")!=s or i.get("quoteCoin")!="USDT" or i.get("symbolType")!="perpetual" or i.get("symbolStatus")!="normal" or "USDT" not in i.get("supportMarginCoins",[]) or i.get("isRwa","NO")!="NO":raise ValueError("ineligible contract "+s)
    for k in ("minTradeNum","minTradeUSDT","sizeMultiplier","priceEndStep","maxMarketOrderQty","takerFeeRate"):
        if not Decimal(i[k]).is_finite() or Decimal(i[k])<=0:raise ValueError("invalid contract rules "+k)
    if not 0<=int(i["pricePlace"])<=12 or not 0<=int(i["volumePlace"])<=12 or int(i["fundInterval"]) not in (1,2,4,8,24) or Decimal(i["minLever"])>1 or Decimal(i["maxLever"])<1:raise ValueError("ineligible 1x contract")
    if Decimal(i["sizeMultiplier"])%(Decimal(10)**-int(i["volumePlace"]))!=0:raise ValueError("inconsistent quantity step")
    return i

def validate(doc,s):
    if doc.get("schema")!="FUTURES_WALLET_4H_V1" or doc.get("symbol")!=s or doc.get("start")!=START or doc.get("end")!=END:raise ValueError("cache identity mismatch")
    spec=check_spec(doc["instrument"],s)
    for k in ("market","mark"):
        if clean_bars(doc[k],START,END)!=doc[k]:raise ValueError("cache ordering or coverage mismatch")
    interval=int(spec["fundInterval"])*3600000
    expected=list(range((START//interval+1)*interval,END+1,interval))
    # Boundary at END only if it is an actual settlement time.
    actual=[r[0] for r in doc["funding"]]
    if actual!=expected or any(not Decimal(r[1]).is_finite() or abs(Decimal(r[1]))>Decimal(".1") for r in doc["funding"]):raise ValueError("funding coverage incomplete or schedule changed")
    # Exact data digest, excluding the digest field itself.
    payload={k:v for k,v in doc.items() if k!="sha256"}
    if doc.get("sha256")!=digest(payload):raise ValueError("cache digest mismatch")
    return doc

def digest(doc):return hashlib.sha256(json.dumps(doc,sort_keys=True,separators=(",",":"),ensure_ascii=False).encode()).hexdigest()

def fetch_one(s,spec,out):
    target=out/(s+".json")
    if target.exists():
        doc=validate(json.loads(target.read_text()),s)
        return {"symbol":s,"status":"REUSED","hash":doc["sha256"],"marketRows":len(doc["market"]),"fundingRows":len(doc["funding"])}
    spec=check_spec(spec,s)
    data={};times=[]
    for k,path in (("market","/api/v2/mix/market/history-candles"),("mark","/api/v2/mix/market/history-mark-candles")):
        bars=[]
        for lo in range(START,END,190*H4):
            hi=min(END,lo+190*H4)
            j=get(path,dict(symbol=s,productType="USDT-FUTURES",granularity="4H",startTime=lo,endTime=hi,limit=200))
            times.append(j["requestTime"]);bars.extend(clean_bars(j["data"],lo,hi))
        data[k]=bars
    fund={}; interval=int(spec["fundInterval"])*3600000
    expected=list(range((START//interval+1)*interval,END+1,interval))
    # Bound pages; never extrapolate missing or changed funding intervals.
    for page in range(1,26):
        j=get("/api/v2/mix/market/history-fund-rate",dict(symbol=s,productType="USDT-FUTURES",pageSize=100,pageNo=page))
        if not j["data"]:break
        times.append(j["requestTime"]);earliest=END+interval
        for x in j["data"]:
            if x["symbol"]!=s:raise ValueError("funding symbol mismatch")
            t=int(x["fundingTime"]);rate=Decimal(x["fundingRate"]);earliest=min(earliest,t)
            if START<t<=END:
                v=str(rate)
                if t in fund and fund[t]!=v:raise ValueError("conflicting funding rate")
                fund[t]=v
        if earliest<=expected[0]:break
    doc={"schema":"FUTURES_WALLET_4H_V1","symbol":s,"start":START,"end":END,"source":"Bitget public V2 market/mark/funding","instrument":spec,**data,"funding":[[t,fund[t]] for t in sorted(fund)],"apiRequestTimeMin":min(times),"apiRequestTimeMax":max(times)}
    doc["sha256"]=digest(doc)
    validate(doc,s)
    temp=target.with_suffix(".tmp")
    temp.write_text(json.dumps(doc,separators=(",",":"),ensure_ascii=False)+"\n")
    os.replace(temp,target)
    return {"symbol":s,"status":"DOWNLOADED","hash":doc["sha256"],"marketRows":len(doc["market"]),"fundingRows":len(doc["funding"])}

def main(out):
    out.mkdir(parents=True,exist_ok=True)
    missing=[s for s in UNIVERSE if not (out/(s+".json")).is_file()]
    metadata={}
    if missing:
        j=get("/api/v2/mix/market/contracts",{"productType":"USDT-FUTURES"})
        metadata={i["symbol"]:i for i in j["data"] if i.get("symbol") in missing}
    results=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        fs={pool.submit(fetch_one,s,metadata.get(s),out):s for s in UNIVERSE}
        for f in concurrent.futures.as_completed(fs):
            s=fs[f]
            try:r=f.result()
            except Exception as e:r={"symbol":s,"status":"UNAVAILABLE","error":str(e)[:350]}
            print(json.dumps(r),flush=True);results.append(r)
    manifest={"schema":"FUTURES_WALLET_MANIFEST_V1","start":START,"evaluationStart":EVAL_START,"end":END,"universe":UNIVERSE,"results":sorted(results,key=lambda r:r["symbol"])}
    (out/"manifest.json").write_text(json.dumps(manifest,indent=2)+"\n")
    if any(r["status"]=="UNAVAILABLE" for r in results):raise SystemExit("One or more markets unavailable, no silent replacement.")
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("directory",type=pathlib.Path);a=p.parse_args();main(a.directory)
