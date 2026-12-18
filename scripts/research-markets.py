"""Research-only multi-coin comparisons; no order or promotion path."""
import json,pathlib,subprocess,sys
ROOT=pathlib.Path(__file__).resolve().parents[1]
def main():
    out=pathlib.Path(sys.argv[1]).resolve()
    subprocess.run(["node","--experimental-strip-types","scripts/market-opportunity-research.mjs",str(out)],cwd=ROOT,check=True)
    report=json.loads((out/"discovery.json").read_text())
    failed=False
    for market,entry in report["markets"].items():
        if entry["state"]!="SYNCED":failed=True
        for coin in entry["coins"]:
            if coin["state"]!="SYNCED":continue
            filename=out/coin["file"]
            data=json.loads(filename.read_text())
            coin["history"]=data["source"];coin["candles"]=len(data["candles"])
            coin["strategies"]={}
            try:
                diagnostic=subprocess.run(["node","--experimental-strip-types","scripts/market-cost-diagnostic.mjs",str(filename)],cwd=ROOT,capture_output=True,text=True,check=True)
                coin["costDiagnostic"]=json.loads(diagnostic.stdout)
                if market=="SPOT":
                    swing=subprocess.run(["node","--experimental-strip-types","scripts/spot-swing-research.mjs",str(filename),"--extended"],cwd=ROOT,capture_output=True,text=True)
                    if swing.returncode:
                        coin["spotSwing"]={"decision":"WAIT_EXTENDED_DATA_UNAVAILABLE","error":swing.stderr[-900:].strip() or "Extended Spot data unavailable"}
                        fallback=subprocess.run(["node","--experimental-strip-types","scripts/spot-swing-research.mjs",str(filename)],cwd=ROOT,capture_output=True,text=True)
                        if fallback.returncode==0:
                            coin["spotSwing"]["archiveDiagnostic"]=json.loads(fallback.stdout)
                    else:
                        coin["spotSwing"]=json.loads(swing.stdout)
            except (subprocess.CalledProcessError,ValueError) as e:
                coin["state"]="RESEARCH_FAILED";coin["error"]=str(getattr(e,"stderr",None) or e)[-1000:];failed=True;continue
            for style in ("SCALPING","DAY"):
                try:
                    lab=subprocess.run(["node","--experimental-strip-types","scripts/pi-strategy-lab.mjs",str(filename),style],cwd=ROOT,capture_output=True,text=True,check=True)
                    target=out/(filename.stem+"-"+style.lower()+"-lab.json")
                    target.write_text(lab.stdout)
                    select=subprocess.run([sys.executable,"scripts/pi-strategy-select.py",str(target)],cwd=ROOT,capture_output=True,text=True,check=True)
                    coin["strategies"][style]=json.loads(select.stdout)
                except (subprocess.CalledProcessError,ValueError) as e:
                    coin["error"]=str(getattr(e,"stderr",None) or e)[-1000:]
                    failed=True;break
            coin["state"]="RESEARCH_COMPLETE" if len(coin["strategies"])==2 else "RESEARCH_FAILED"
    report["decision"]="OPERATIONAL_FAILURE" if failed else "RESEARCH_COMPLETE_NO_ORDER_PERMISSION"
    (out/"summary.json").write_text(json.dumps(report,indent=2,allow_nan=False))
    print(json.dumps(report,indent=2,allow_nan=False))
    return 2 if failed else 0
if __name__=="__main__":sys.exit(main())

