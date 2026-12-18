import importlib.util
import pathlib
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("cache", pathlib.Path(__file__).resolve().parents[1]/"scripts"/"futures-hourly-data.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
H, DAY = m.H, m.DAY
end = 20000 * DAY
symbol = "ETHUSDT"
specification = dict(symbol=symbol, quoteCoin="USDT", symbolType="perpetual", symbolStatus="normal",
                     supportMarginCoins=["USDT"], fundInterval="8", minLever="1", maxLever="10",
                     pricePlace="2", volumePlace="2", sizeMultiplier=".01", priceEndStep="1",
                     maxMarketOrderQty="100", maxOrderQty="100", minTradeNum=".01", minTradeUSDT="5", takerFeeRate=".001")


def bar(t):
    return [t, "100", "101", "99", "100", "1"]


def fixture():
    start = end - 80*DAY
    bars = [bar(t) for t in range(start, end, H)]
    doc = dict(schema="FUTURES_HOURLY_V1", symbol=symbol, instrument=specification, start=start, end=end,
               market=bars, mark=bars, apiRequestTimeMin=end, funding=[[t, "0"] for t in range(start+8*H,end+1,8*H)])
    doc["sha256"] = m.s.digest(doc)
    return doc


class CacheTests(unittest.TestCase):
    def test_roll_reuses_history_and_checks_lineage(self):
        prior = fixture()
        def get(path, params):
            self.assertEqual(params["startTime"], end-H)
            return {"requestTime": end+H, "data": [bar(end)]}
        with patch.object(m.s, "get", side_effect=get) as api:
            doc = m.roll(prior, specification, end+H)
            self.assertEqual(api.call_count, 2)
        self.assertEqual(doc["market"][:-1], prior["market"][1:])
        self.assertEqual(doc["previousSha256"], prior["sha256"])
        self.assertEqual(doc["funding"], prior["funding"])
        self.assertEqual(prior["end"], end)

    def test_corruption_changes_and_gaps_fail_closed(self):
        with patch.object(m.s, "get", side_effect=AssertionError("unexpected request")):
            for doc, rules in [(fixture(),dict(specification,takerFeeRate=".002")), (dict(fixture(),sha256="bad"),specification)]:
                with self.assertRaises(ValueError):
                    m.roll(doc,rules,end+H)
        with patch.object(m.s, "get", return_value={"requestTime": end+2*H,"data":[bar(end)]}):
            with self.assertRaisesRegex(ValueError,"incomplete"):
                m.roll(fixture(),specification,end+2*H)

    def test_duplicate_funding_conflict(self):
        rates=[dict(symbol=symbol,fundingTime=end+8*H,fundingRate=v) for v in (".001",".002")]
        with patch.object(m.s, "get",return_value={"data":rates}):
            with self.assertRaisesRegex(ValueError,"conflicting"):
                m.funding(symbol,specification,None,end,end+8*H)


if __name__=="__main__":
    unittest.main()
