"""Extend history backwards once, saving each verified public page for retries."""
import concurrent.futures
import importlib.util
import json
from pathlib import Path
import sys
import time
import gzip

spec = importlib.util.spec_from_file_location("hourly", Path(__file__).with_name("futures-hourly-data.py"))
hourly = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hourly)
H = hourly.H


def collect(symbol, directory, cache):
    source = json.loads((directory / (symbol + ".json")).read_text())
    end = source["start"]
    hourly.validate(source, symbol, end, source["end"])
    start = end - 60 * hourly.DAY
    doc = dict(symbol=symbol, successor=source["sha256"])
    for kind, route in [("market", "history-candles"), ("mark", "history-mark-candles")]:
        doc[kind] = []
        for lo in range(start, end, 190 * H):
            hi = min(lo + 190 * H, end)
            if hi <= end - 29 * hourly.DAY:
                continue
            page = cache / f"{symbol}-{kind}-{lo}.json"
            if not page.exists():
                reply = hourly.s.get("/api/v2/mix/market/" + route, dict(symbol=symbol, productType="USDT-FUTURES",
                                     granularity="1H", startTime=lo, endTime=hi, limit=200))
                page.write_text(json.dumps(hourly.clean(reply["data"], lo, hi)))
                time.sleep(.45)
            doc[kind].extend(hourly.clean(json.loads(page.read_text()), lo, hi))
    # Bitget returns most recent settlements first. Skip full pages covered
    # by the successor, then filter the boundary page to missing timestamps.
    step = int(source["instrument"]["fundInterval"]) * H
    # The public funding history is shorter than candle history. Only the
    # last nine days of the prefix will carry positions. Earlier bars warm up.
    evaluation = end - 9 * hourly.DAY
    found = {}
    for n in range(len(source["funding"]) // 100 + 1, 26):
        page = cache / f"{symbol}-funding-{n}.json"
        if not page.exists():
            reply = hourly.s.get("/api/v2/mix/market/history-fund-rate",
                                 dict(symbol=symbol, productType="USDT-FUTURES", pageSize=100, pageNo=n))
            page.write_text(json.dumps(reply["data"]))
            time.sleep(.45)
        data = json.loads(page.read_text())
        if not data:
            break
        for row in data:
            ts = int(row["fundingTime"])
            if row["symbol"] != symbol or ts in found and found[ts] != row["fundingRate"]:
                raise ValueError("Inconsistent funding history")
            if evaluation < ts <= end:
                found[ts] = row["fundingRate"]
        if min(int(x["fundingTime"]) for x in data) <= (evaluation // step + 1) * step:
            break
    doc["funding"] = sorted([k, v] for k, v in found.items())
    if sorted(found) != list(range((evaluation // step + 1) * step, end + 1, step)):
        raise ValueError("Incomplete prior settlements. Preserve the frozen archive.")
    # Retain all downloaded bars in the local page cache.
    for kind in ("market", "mark"):
        doc[kind] = doc[kind][-29*24:]
    return doc


if __name__ == "__main__":
    directory, cache, archive = map(Path, sys.argv[1:])
    if archive.exists():
        raise FileExistsError("Use the existing archive or a new path")
    cache.mkdir(exist_ok=True, parents=True)
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        jobs = [pool.submit(collect, sym, directory, cache) for sym in hourly.UNIVERSE]
        payload = json.dumps([job.result() for job in jobs], separators=(",", ":")).encode()
    archive.write_bytes(gzip.compress(payload, mtime=0))
