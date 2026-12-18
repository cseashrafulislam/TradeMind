"""Optional one-time recovery of the year before the frozen BTC and ETH archive."""
import concurrent.futures
import gzip
import json
from pathlib import Path
import sys
import time
from urllib.parse import urlencode
from urllib.request import urlopen

H4 = 14400000
END = 1734566400000
START = END - 366 * 6 * H4
SYMBOLS = ("BTCUSDT", "ETHUSDT")


def fetch(symbol, cache):
    result = []
    for lo in range(START, END, 98 * H4):
        hi = min(END, lo + 98 * H4)
        path = cache / f"{symbol}-{lo}.json"
        if path.exists():
            rows = json.loads(path.read_text())
        else:
            query = urlencode(dict(category="SPOT", symbol=symbol, interval="4H", type="market",
                                   startTime=lo-1, endTime=hi, limit=100))
            with urlopen("https://api.bitget.com/api/v3/market/history-candles?" + query, timeout=25) as r:
                data = json.load(r)
            if data["code"] != "00000":
                raise ValueError(data["code"])
            rows = sorted([x[:6] for x in data["data"] if lo <= int(x[0]) < hi], key=lambda x: int(x[0]))
            time.sleep(.25)
        if [int(x[0]) for x in rows] != list(range(lo, hi, H4)):
            raise ValueError("incomplete or duplicated older history")
        if not path.exists():
            path.write_text(json.dumps(rows))
        result.extend(rows)
    return result


if __name__ == "__main__":
    cache, output = map(Path, sys.argv[1:])
    if output.exists():
        raise FileExistsError("Use the saved artifact or a new output file")
    cache.mkdir(parents=True, exist_ok=True)
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        series = dict(zip(SYMBOLS, pool.map(lambda symbol: fetch(symbol, cache), SYMBOLS)))
    payload = json.dumps(series, separators=(",", ":")).encode()
    output.write_bytes(gzip.compress(payload, mtime=0))
