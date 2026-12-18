"""Research-only chronological strategy selection using existing wallet replay.
The frozen historical period is diagnostic, never independent future evidence.
"""
import argparse
import importlib.util
import json
import pathlib
import statistics

spec = importlib.util.spec_from_file_location("wallet", pathlib.Path(__file__).with_name("futures-wallet-research.py"))
wallet = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wallet)

def eligible(rows):
    return bool(rows) and all(r["trades"] >= 10 and r["netReturn"] > 0
               and r["profitFactor"] is not None and r["profitFactor"] >= 1.30
               and r["lowEnvelopeDrawdown"] <= .05 for r in rows)

def evaluate(markets, budget):
    start = wallet.source.EVAL_START
    end = wallet.source.END
    day = wallet.DAY
    if end-start != 60*day:
        raise ValueError("expected frozen 60-day diagnostic period")
    def replay(strategy, policy, a, b):
        rows = []
        for scenario, costs in wallet.COSTS.items():
            r = wallet.simulate(markets, a, b, budget, strategy, costs, policy)
            r.pop("ledger")
            rows.append({"scenario": scenario, **r})
        return rows
    candidates = []
    for strategy in wallet.STRATEGIES:
        for policy in wallet.POLICIES:
            folds = [replay(strategy, policy, start+i*15*day, start+(i+1)*15*day) for i in range(3)]
            rows = [r for fold in folds for r in fold]
            candidates.append({"strategy": strategy, "policy": policy,
                "eligible": eligible(rows), "worstReturn": min(r["netReturn"] for r in rows),
                "medianReturn": statistics.median(r["netReturn"] for r in rows), "folds": folds})
    ranked = sorted((c for c in candidates if c["eligible"]),
                    key=lambda c: (-c["worstReturn"], -c["medianReturn"], c["strategy"], c["policy"]))
    winner = ranked[0] if ranked else None
    confirmation = replay(winner["strategy"], winner["policy"], start+45*day, end) if winner else []
    return {"schema": "QUANT_DIAGNOSTIC_V2", "budget": wallet.budget_key(budget),
            "sourceHashes": {s:m.hash for s,m in markets.items()},
            "candidates": candidates, "selected": {k:winner[k] for k in ("strategy","policy")} if winner else None,
            "confirmation": confirmation, "diagnosticPass": bool(confirmation and eligible(confirmation)),
            "decision": "RESEARCH_ONLY_NO_ORDERS",
            "limitations": "Previously observed historical period; not independent holdout evidence. Flat wallet resets per fold. No automatic promotion, exchange orders or guaranteed profit."}

if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("directory", type=pathlib.Path)
    p.add_argument("report", type=pathlib.Path)
    p.add_argument("--budget", required=True)
    a = p.parse_args()
    result = evaluate(wallet.load(a.directory), wallet.wallet_budget(a.budget))
    a.report.write_text(json.dumps(result, indent=2, allow_nan=False)+"\n")
    print(json.dumps({k:result[k] for k in ("selected","diagnosticPass","decision")}))
