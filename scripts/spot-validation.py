"""Frozen 4H-derived daily Spot study. Reuses the portfolio and purged fold engine."""
import argparse
import importlib.util
import json
import pathlib
import numpy as np
from sklearn.ensemble import ExtraTreesClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

spec = importlib.util.spec_from_file_location("benchmark", pathlib.Path(__file__).with_name("advanced-model-research.py"))
b = importlib.util.module_from_spec(spec)
spec.loader.exec_module(b)
POLICIES = ("cash", "momentum", "base_label", "original_logistic", "calibrated_logistic", "without_btc", "extra_trees")
DAY = b.DAY


def partition(records, train, first):
    # A prior 60-day calibration slice, purged at both boundaries.
    cut = first - 61 * DAY
    fit = np.array([i for i in train if records[i]["exitAt"] < cut])
    cal = np.array([i for i in train if cut <= records[i]["ts"] and records[i]["exitAt"] < first])
    if len({records[i]["ts"] for i in fit}) < 150 or len({records[i]["ts"] for i in cal}) != 60:
        raise ValueError("insufficient purged history")
    return fit, cal


def predict(x, returns, fit, cal, test, trees=False):
    model = (ExtraTreesClassifier(n_estimators=120, min_samples_leaf=30, max_features="sqrt", random_state=42, n_jobs=1)
             if trees else make_pipeline(StandardScaler(), LogisticRegression(C=.1, max_iter=1000)))
    y = returns > 0
    if any(len(np.unique(y[indices])) < 2 for indices in (fit, cal)):
        raise ValueError("need two outcome classes")
    model.fit(x[fit], y[fit])
    def logits(indices):
        p = model.predict_proba(x[indices])[:, 1].clip(1e-6, 1 - 1e-6)
        return np.log(p / (1 - p)).reshape(-1, 1)
    calibrator = LogisticRegression().fit(logits(cal), y[cal])
    p = calibrator.predict_proba(logits(test))[:, 1]
    # Conditional payoff estimates from the calibration period only.
    v = returns[cal]
    ev = p * v[v > 0].mean() + (1 - p) * v[v <= 0].mean()
    return p, ev


def distribution(daily):
    # Sample entire market dates in contiguous weeks, including uninvested days.
    n = len(daily)
    rng = np.random.default_rng(42)
    starts = rng.integers(n, size=(10000, (n + 6) // 7))
    paths = daily[((starts[:, :, None] + np.arange(7)) % n).reshape(len(starts), -1)[:, :n]]
    end = np.prod(1 + paths, axis=1) - 1
    tail = .025 / (len(POLICIES) * len(b.COSTS))
    return np.quantile(end, [tail, 1-tail]).tolist()


def stats(rows, choices, scenario):
    result = b.simulate(rows, choices, scenario)
    ledger = result.pop("ledger")
    by_date = {t["ts"]: t["netReturnOnNotional"] * b.EXPOSURE for t in ledger}
    daily = np.array([by_date.get(t, 0.) for t in sorted({r["ts"] for r in rows})])
    if not np.isclose(np.prod(1 + daily) - 1, result["netReturn"], atol=1e-12, rtol=0):
        raise ValueError("daily reconciliation failed")
    downside = np.sqrt(np.mean(np.minimum(daily, 0) ** 2))
    sigma = daily.std(ddof=1)
    dd = result["markedDrawdown"]
    annual = (1 + result["netReturn"]) ** (365 / len(daily)) - 1
    return dict(result, adjustedReturnInterval=distribution(daily),
                sharpe=float(daily.mean() * np.sqrt(365) / sigma) if sigma else None,
                sortino=float(daily.mean() * np.sqrt(365) / downside) if downside else None,
                calmar=annual/dd if dd else None,
                meanNetPerTrade=result["netReturn"]/len(ledger) if ledger else None)


def evaluate(source, digest):
    records, seq = b.build_samples(source)
    features = b.summarize(seq)
    stress = np.array([r["stress"] for r in records])
    base = np.array([r["base"] for r in records])
    selected = {name: [] for name in POLICIES}
    rows, folds = [], []
    for train, test, first, last in b.split_dates(records):
        fit, cal = partition(records, train, first)
        current = [records[i] for i in test]
        fold = {"first": first, "lastSignal": last, "fitEnd": max(records[i]["exitAt"] for i in fit),
                "calibrationStart": records[cal[0]]["ts"], "calibrationEnd": records[cal[-1]]["exitAt"], "models": {}}
        for name in POLICIES:
            diagnostics = {}
            if name in ("cash", "momentum"):
                choices = b.select(current, None, baseline=name)
            elif name in ("original_logistic", "base_label"):
                model = make_pipeline(StandardScaler(), LogisticRegression(C=.5 if name == "original_logistic" else .1, max_iter=1000, random_state=42))
                model.fit(features[train], (stress if name == "original_logistic" else base)[train] > 0)
                choices = b.select(current, model.predict_proba(features[test])[:, 1])
            else:
                x = b.summarize(seq[:, :, :-1]) if name == "without_btc" else features
                p, ev = predict(x, stress, fit, cal, test, name == "extra_trees")
                choices = b.select(current, np.where(ev > 0, p, 0.))
                diagnostics = {"stressBrier": float(np.mean((p - (stress[test] > 0))**2)),
                               "meanProbability": float(p.mean()), "observed": float((stress[test] > 0).mean())}
            selected[name].extend(len(rows) + i for i in choices)
            fold["models"][name] = {**diagnostics, **{k: b.compact(b.simulate(current, choices, k)) for k in b.COSTS}}
        rows.extend(current)
        folds.append(fold)
    results = {}
    for name, choices in selected.items():
        cases = {k: stats(rows, choices, k) for k in b.COSTS}
        reasons = []
        for k, r in cases.items():
            if r["trades"] < 30 or any(f["models"][name][k]["trades"] < 5 for f in folds):
                reasons.append(k + ": insufficient observations")
            if r["netReturn"] <= 0 or any(f["models"][name][k]["netReturn"] <= 0 for f in folds):
                reasons.append(k + ": inconsistent or nonpositive returns")
            if (r["profitFactor"] or 0) < 1.30 or (r["sharpe"] or 0) < 1 or r["lowEnvelopeDrawdown"] >= .10:
                reasons.append(k + ": risk or payoff threshold")
            if r["adjustedReturnInterval"][0] <= 0:
                reasons.append(k + ": uncertainty includes loss or zero")
        results[name] = {**cases, "failures": reasons, "fills": [[rows[i]["ts"], rows[i]["symbol"]] for i in choices]}
    return {"revision": "SPOT_PURGED_V1", "dataSha256": digest, "sourceHashes": {s:v["sourceHash"] for s,v in source["symbols"].items()},
            "costs": b.COSTS, "threshold": b.THRESHOLD, "fraction": b.EXPOSURE, "folds": folds, "results": results,
            "decision": "NO TRADE", "independentHoldout": False,
            "limitations": "Exploratory reused universe and dates. Normalized equity only, synthetic costs and fills, no lot/minimum or historical depth. Overlapping market risks. Weekly circular bootstrap family adjustment within this study only. Annualized daily ratios assume zero cash return. No release authority."}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("daily", type=pathlib.Path)
    parser.add_argument("output", type=pathlib.Path)
    args = parser.parse_args()
    result = evaluate(*b.load_source(args.daily))
    args.output.write_text(json.dumps(result, indent=2, allow_nan=False)+"\n")
    for name, r in result["results"].items():
        print(name, r["base"]["trades"], r["base"]["netReturn"], r["stress"]["netReturn"])
