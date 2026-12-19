"""Reproduce committed research offline from the private, immutable input snapshot."""
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

root = Path(__file__).resolve().parents[1]
reports = root / "docs" / "research"
stamp = "2026-12-18"
archive = reports / "inputs" / f"bitget-{stamp}.tar.xz"


def check(a, b, path="report"):
    if isinstance(a, dict) and isinstance(b, dict) and a.keys() == b.keys():
        for key in a:
            check(a[key], b[key], f"{path}.{key}")
    elif isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        for i, (x, y) in enumerate(zip(a, b)):
            check(x, y, f"{path}[{i}]")
    elif isinstance(a, float) and isinstance(b, float) and math.isclose(a, b, rel_tol=1e-8, abs_tol=1e-10):
        return
    elif type(a) is not type(b) or a != b:
        raise ValueError(f"reproduction failed at {path}")


def verify():
    if hashlib.sha256(archive.read_bytes()).hexdigest() != "a19aed3ff9b298c630e00976ae873e54cc1f10cd04329b9a09ab0f9fe50d251a":
        raise ValueError("source digest mismatch")
    env = dict(os.environ, OMP_NUM_THREADS="2", OPENBLAS_NUM_THREADS="1")
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        with tarfile.open(archive, "r:xz") as f:
            f.extractall(folder, filter="data")
        def run(script, *args):
            command = (["node", "--experimental-strip-types"] if script.endswith(".mjs") else [sys.executable])
            subprocess.run([*command, root/"scripts"/script, *args], cwd=folder, env=env, check=True, stdout=subprocess.DEVNULL)
        def compare(name, result):
            check(json.loads((reports/f"{name}-{stamp}.json").read_text()), result, name)
            print(name, "verified", flush=True)
        run("adaptive-study.mjs", ".", "adaptive.json", "adaptive-models.mjs")
        compare("adaptive-study", json.loads((folder/"adaptive.json").read_text()))
        if (folder/"adaptive-models.mjs").read_bytes() != (root/"apps/worker/adaptive-models.mjs").read_bytes():
            raise ValueError("adaptive model artifact mismatch")
        run("context-study.mjs", ".", "context-study.json", "context-exits.mjs")
        if (folder/"context-exits.mjs").read_bytes() != (root/"apps/worker/context-exits.mjs").read_bytes():
            raise ValueError("context reference mismatch")
        compare("context-study", json.loads((folder/"context-study.json").read_text()))
        run("exit-study.mjs", ".", "exit-study.json")
        compare("exit-study", json.loads((folder/"exit-study.json").read_text()))
        run("channel-study.mjs", ".", "channel.json")
        compare("channel-study", json.loads((folder/"channel.json").read_text()))
        for name, extra in [("hourly-validation", []), ("increment", ["extension"])]:
            run("hourly-validation.mjs", "hourly", "result.json", "100", *extra)
            compare(name, json.loads((folder/"result.json").read_text()))
        run("quant-validation.py", "wallet", "wallet.json", "--budget", "100")
        wallet = json.loads((folder/"wallet.json").read_text())
        for c in wallet["candidates"]:
            del c["folds"]
        compare("wallet-validation", wallet)
        run("advanced-model-data.mjs", "spot", "daily.json")
        run("spot-validation.py", "daily.json", "spot.json")
        compare("spot-validation", json.loads((folder/"spot.json").read_text()))


if __name__ == "__main__":
    verify()
