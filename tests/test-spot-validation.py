import importlib.util
import pathlib
import unittest
import numpy as np

spec=importlib.util.spec_from_file_location("study",pathlib.Path(__file__).resolve().parents[1]/"scripts"/"spot-validation.py")
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class StudyTests(unittest.TestCase):
    def test_purged_calibration_no_touching_labels(self):
        records=[{"ts":i*m.DAY,"exitAt":(i+1)*m.DAY} for i in range(300)]
        fit,cal=m.partition(records,np.arange(300),300*m.DAY)
        self.assertLess(records[fit[-1]]["exitAt"],records[cal[0]]["ts"])
        self.assertLess(records[cal[-1]]["exitAt"],300*m.DAY)
        self.assertEqual(len(cal),60)

    def test_outcomes_do_not_change_predictions(self):
        rng=np.random.default_rng(3)
        x=rng.normal(size=(260,5))
        y=rng.normal(size=260)
        a,b,c=np.split(np.arange(260),[160,230])
        original=m.predict(x,y,a,b,c)
        y[c]=1e6
        np.testing.assert_array_equal(original,m.predict(x,y,a,b,c))

    def test_cash_has_no_sharpe_or_edge(self):
        rows=[{"ts":j*m.DAY} for j in range(90)]
        r=m.stats(rows,[],"base")
        self.assertEqual(r["adjustedReturnInterval"],[0,0])
        self.assertIsNone(r["profitFactor"])
        self.assertIsNone(r["sharpe"])


if __name__=="__main__":
    unittest.main()
