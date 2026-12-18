"""Run independent PIUSDT research; never installs models or executes orders."""
import argparse, json, pathlib, subprocess, sys
ROOT=pathlib.Path(__file__).resolve().parents[1]
def main():
    p=argparse.ArgumentParser()
    p.add_argument("--days",type=int,default=None,help="Optional legacy bounded run; default auto history")
    p.add_argument("--out",required=True)
    p.add_argument("--persistent",action="store_true")
    p.add_argument("--sync-only",action="store_true")
    args=p.parse_args()
    if args.days is not None and not 2<=args.days<=90:p.error("legacy days 2–90")
    if args.persistent and args.days is not None:p.error("persistent history has its own rolling retention policy")
    if args.sync_only and not args.persistent:p.error("sync-only requires persistent history")
    out=pathlib.Path(args.out).resolve()
    out.mkdir(parents=True,exist_ok=False)
    report={"symbol":"PIUSDT","trainingScope":"MARKET_SIGNAL","returnBasis":"ENTRY_NOTIONAL","evaluation":"QUOTE_ANCHORED_FOK_V4","strategyRevision":"QUOTE_ANCHORED_RISK_V2","historyMode":"PERSISTENT_ROLLING" if args.persistent else "AUTO_AVAILABLE" if args.days is None else "BOUNDED","syncOnly":args.sync_only,"requestedDays":args.days,"markets":{}}
    def run(cmd,log=None):
        if log:
            with log.open("x",encoding="utf8") as fp:
                return subprocess.run(cmd,cwd=ROOT,stdout=fp,stderr=subprocess.PIPE,text=True)
        return subprocess.run(cmd,cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    for market in ("SPOT","FUTURES"):
        prefix=market.lower();data=out/(prefix+"-candles.json")
        entry={"state":"DATA_UNAVAILABLE"}
        report["markets"][market]=entry
        print("Syncing "+market+" history",flush=True)
        cmd=["node","--experimental-strip-types","scripts/pi-history-archive.mjs",market,str(data)] if args.persistent else ["node","--experimental-strip-types","scripts/download-pi-history.mjs",market,"auto" if args.days is None else str(args.days),str(data)]
        result=run(cmd)
        (out/(prefix+"-download.log")).write_text(result.stdout+"\n"+result.stderr,encoding="utf8")
        if result.returncode:
            entry["downloadError"]=result.stderr[-2500:].strip() or result.stdout[-1000:].strip() or "Download failed without detail"
            continue
        datasets=[]
        downloaded=json.loads(data.read_text(encoding="utf8"))
        entry["candles"]=len(downloaded["candles"])
        entry["history"]=downloaded.get("source",{})
        if args.sync_only:
            entry["state"]="HISTORY_SYNCED"
            continue
        print("Researching "+market,flush=True)
        instrument=downloaded["instrument"]
        entry["instrumentRules"]={k:instrument.get(k) for k in ("symbol","status","areaSymbol","baseCoin","quoteCoin","pricePrecision","priceMultiplier","minTradeUSDT","minOrderAmount","minOrderQty","quantityMultiplier","quantityPrecision","maxLimitOrderValue","maxMarketOrderValue","takerFeeRate") if k in instrument}
        entry["state"]="RESEARCH_FAILED"
        diagnostic=run(["node","--experimental-strip-types","scripts/market-cost-diagnostic.mjs",str(data)])
        if diagnostic.returncode:
            entry["researchError"]=diagnostic.stderr[-2500:].strip() or "Cost diagnostic failed"
            continue
        entry["costDiagnostic"]=json.loads(diagnostic.stdout)
        if market=="SPOT":
            swing=run(["node","--experimental-strip-types","scripts/spot-swing-research.mjs",str(data),"--extended"])
            if swing.returncode:
                entry["spotSwing"]={"decision":"WAIT_EXTENDED_DATA_UNAVAILABLE","error":swing.stderr[-900:].strip() or "Extended Spot data unavailable"}
                # Existing minute archive remains valid for diagnostic-only research.
                fallback=run(["node","--experimental-strip-types","scripts/spot-swing-research.mjs",str(data)])
                if fallback.returncode==0:
                    entry["spotSwing"]["archiveDiagnostic"]=json.loads(fallback.stdout)
            else:
                entry["spotSwing"]=json.loads(swing.stdout)
        entry["styles"]={}
        for style in ("SCALPING","DAY"):
            target=out/(prefix+"-"+style.lower()+".json")
            result=run(["node","--experimental-strip-types","scripts/demo-research-v2.mjs",str(data),style,"--signal"],target)
            (out/(prefix+"-"+style.lower()+".log")).write_text(result.stderr,encoding="utf8")
            if result.returncode:
                entry["researchError"]=result.stderr[-2500:].strip() or "Research failed without detail"
                break
            dataset=json.loads(target.read_text(encoding="utf8"))
            entry["styles"][style]={"evaluated":dataset["qualifying"]+sum(dataset.get("rejections",{}).values()),"qualifying":dataset["qualifying"],"unfilled":dataset["unfilled"],"observations":len(dataset["rows"]),"baseFilled":len(dataset["rows"])-dataset["unfilled"],"stressFilled":sum(row["stress"] is not None for row in dataset["rows"]),"rejections":dataset.get("rejections",{})}
            datasets.append(str(target))
        if len(datasets)!=2:continue
        entry["strategyLab"]={}
        for style in ("SCALPING","DAY"):
            lab=out/(prefix+"-"+style.lower()+"-lab.json")
            result=run(["node","--experimental-strip-types","scripts/pi-strategy-lab.mjs",str(data),style],lab)
            if result.returncode:
                entry["researchError"]=result.stderr[-2500:].strip() or "Strategy lab failed"
                break
            result=run([sys.executable,"scripts/pi-strategy-select.py",str(lab)])
            if result.returncode:
                entry["researchError"]=result.stderr[-2500:].strip() or "Strategy selection failed"
                break
            entry["strategyLab"][style]=json.loads(result.stdout)
        if len(entry["strategyLab"])!=2:continue
        candidate=out/(prefix+"-candidate.mjs")
        result=run([sys.executable,"scripts/train-ensemble.py",*datasets,"--market",prefix,"--signal","--out",str(candidate)],out/(prefix+"-validation.json"))
        (out/(prefix+"-training.log")).write_text(result.stderr,encoding="utf8")
        entry["state"]="CANDIDATE_FOR_MANUAL_REVIEW" if result.returncode==0 and candidate.is_file() else "NO_VALIDATED_MODEL" if "NO_VALIDATED_MODEL" in result.stderr else "TRAINING_FAILED"
        validation=out/(prefix+"-validation.json")
        try:
            validated=json.loads(validation.read_text(encoding="utf8"))
            entry["validation"]={k:{"passed":v.get("passed"),"reason":v.get("reason"),"count":v.get("count"),"policy":v.get("policy"),"historyPolicy":v.get("historyPolicy"),"holdout":v.get("holdout"),"baselineDiagnostic":v.get("baselineDiagnostic")} for k,v in validated.items()}
        except (OSError,ValueError):
            entry["trainingError"]=result.stderr[-2500:].strip() or "No validation report"
    report["autoCandidate"]=not args.sync_only and all(m["state"]=="CANDIDATE_FOR_MANUAL_REVIEW" for m in report["markets"].values())
    expected={"HISTORY_SYNCED"} if args.sync_only else {"NO_VALIDATED_MODEL","CANDIDATE_FOR_MANUAL_REVIEW"}
    report["researchCompleted"]=all(m["state"] in expected for m in report["markets"].values())
    report["decision"]="SYNCED" if args.sync_only and report["researchCompleted"] else "REVIEW_CANDIDATE" if report["autoCandidate"] else "WAIT_NO_VALIDATED_MODEL" if report["researchCompleted"] else "OPERATIONAL_FAILURE"
    (out/"summary.json").write_text(json.dumps(report,indent=2),encoding="utf8")
    print(json.dumps(report,indent=2))
    return 0 if report["researchCompleted"] else 2
if __name__=="__main__":sys.exit(main())

