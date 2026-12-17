import unittest
from importlib.util import spec_from_file_location,module_from_spec
from pathlib import Path
spec=spec_from_file_location("selector",Path(__file__).with_name("pi-strategy-select.py"))
s=module_from_spec(spec);spec.loader.exec_module(s)
class SelectionTests(unittest.TestCase):
    def test_empty_families_never_approve(self):
        d={"revision":s.REVISION,"symbol":"PIUSDT","market":"SPOT","style":"DAY","start":0,"end":100*s.DAY,"results":{k:{"rows":[],"rejections":{}} for k in s.FAMILIES}}
        r=s.select(d)
        self.assertIsNone(r["champion"])
        self.assertEqual(r["decision"],"WAIT_NO_RESEARCH_CHAMPION")
        self.assertTrue(r["prospectiveRequired"])
    def test_no_fills_not_profit(self):
        self.assertFalse(s.eligible(s.metrics([]),30))
    def test_holdout_rows_do_not_enter_development(self):
        d={"revision":s.REVISION,"symbol":"PIUSDT","market":"SPOT","style":"DAY","start":0,"end":100*s.DAY,"results":{k:{"rows":[],"rejections":{}} for k in s.FAMILIES}}
        d["results"]["TREND"]["rows"]=[{"ts":90*s.DAY,"labelEnd":90*s.DAY+60000,"family":"TREND","style":"DAY","symbol":"PIUSDT","base":None,"stress":None}]
        self.assertEqual(s.select(d)["comparisons"]["TREND"]["observations"],0)
if __name__=="__main__":unittest.main()
