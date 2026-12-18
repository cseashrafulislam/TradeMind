"""Matched historical comparison of fixed loss-control policies; never places orders."""
import argparse,importlib.util,json,pathlib,statistics
spec=importlib.util.spec_from_file_location("wallet",pathlib.Path(__file__).with_name("futures-wallet-research.py"))
w=importlib.util.module_from_spec(spec);spec.loader.exec_module(w)
DEFAULT_BUDGETS=("10","12.50","17.35","23.75","33.33","40","49.99","50")

def run(markets,budgets=DEFAULT_BUDGETS):
    amounts=tuple(map(w.wallet_budget,budgets))
    if not amounts or len(set(amounts))!=len(amounts):raise ValueError("provide distinct wallet amounts")
    windows=(("FULL_60D",w.source.EVAL_START,w.source.END),("FIRST_30D",w.source.EVAL_START,w.source.EVAL_START+30*w.DAY),("LAST_30D",w.source.EVAL_START+30*w.DAY,w.source.END))
    cases=[];candidates=[]
    for budget in amounts:
        for strategy in w.STRATEGIES:
            for policy in w.POLICIES:
                group=[]
                for scenario,cost in w.COSTS.items():
                    for window,start,end in windows:
                        x=w.simulate(markets,start,end,budget,strategy,cost,policy)
                        group.append({"budget":w.budget_json(budget),"strategy":strategy,"policy":policy,"scenario":scenario,"window":window,
                                      **{k:x[k] for k in ("net","netReturn","trades","wins","profitFactor","lowEnvelopeDrawdown","fees","fundingNetCharge","rejections")},
                                      "sessionRiskLocked":x.get("sessionRiskLocked",False)})
                cases+=group
                passed=all(x["trades"]>=(30 if x["window"]=="FULL_60D" else 10) and x["netReturn"]>0 and x["profitFactor"] is not None and x["profitFactor"]>=1.2 and x["lowEnvelopeDrawdown"]<=.1 for x in group)
                candidates.append({"budget":w.budget_json(budget),"strategy":strategy,"policy":policy,"diagnosticPass":passed,"decision":"RESEARCH_ONLY_NO_ORDERS"})
    summary=[]
    for scenario in w.COSTS:
        base={(x["budget"],x["strategy"]):x for x in cases if x["policy"]=="BASELINE" and x["scenario"]==scenario and x["window"]=="FULL_60D"}
        for policy in w.POLICIES:
            rows=[x for x in cases if x["policy"]==policy and x["scenario"]==scenario and x["window"]=="FULL_60D"]
            deltas=[w.D(x["net"])-w.D(base[(x["budget"],x["strategy"])]["net"]) for x in rows]
            summary.append({"scenario":scenario,"policy":policy,"cases":len(rows),"tradedCases":sum(x["trades"]>0 for x in rows),"positiveCases":sum(w.D(x["net"])>0 for x in rows),"negativeCases":sum(w.D(x["net"])<0 for x in rows),"trades":sum(x["trades"] for x in rows),"meanNetReturn":statistics.mean(x["netReturn"] for x in rows),"worstReturn":min(x["netReturn"] for x in rows),"maxLowEnvelopeDrawdown":max(x["lowEnvelopeDrawdown"] for x in rows),"betterThanBaseline":sum(d>0 for d in deltas),"worseThanBaseline":sum(d<0 for d in deltas),"equalToBaseline":sum(d==0 for d in deltas),"diagnosticPasses":sum(x["diagnosticPass"] for x in candidates if x["policy"]==policy)})
    return {"schema":"FUTURES_RISK_GUARD_V1","start":w.source.START,"evaluationStart":w.source.EVAL_START,"end":w.source.END,"sourceHashes":{s:m.hash for s,m in markets.items()},"budgets":[w.budget_json(b) for b in amounts],"baselineRisk":str(w.RISK),"guardRisk":str(w.GUARD_RISK),"guardDailyLoss":str(w.GUARD_DAILY),"guardSessionDrawdown":str(w.GUARD_DRAWDOWN),"guardCostShare":str(w.GUARD_COST_SHARE),"policies":w.POLICIES,"summary":summary,"candidates":candidates,"cases":cases,"limitations":"Same historical data previously inspected; challenger rules are fixed heuristics, not independently validated. 1x, one position, synthetic cost and tick/size constraints; risk caps are planned, not guaranteed realized stop limits. Session drawdown locks new entries, does not guarantee liquidation or force exit. A no-trade result is not profitable. Scenario returns are separate counterfactuals, not one portfolio; full/half windows overlap. No actual orders or model promotion."}

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("directory",type=pathlib.Path);p.add_argument("report",type=pathlib.Path);p.add_argument("--budget",action="append")
    a=p.parse_args()
    try:amounts=tuple(map(w.wallet_budget,a.budget or DEFAULT_BUDGETS))
    except ValueError as e:p.error(str(e))
    if len(set(amounts))!=len(amounts):p.error("provide distinct wallet amounts")
    report=run(w.load(a.directory),amounts)
    a.report.write_text(json.dumps(report,indent=2,allow_nan=False)+"\n")
    print(json.dumps(report["summary"],indent=2))
