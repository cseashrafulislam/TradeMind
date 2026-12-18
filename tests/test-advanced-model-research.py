import importlib.util
import pathlib
import unittest
import numpy as np
import torch

p=pathlib.Path(__file__).resolve().parents[1]/"scripts"/"advanced-model-research.py"
spec=importlib.util.spec_from_file_location("advanced_models",p)
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
DAY=m.DAY

class AdvancedModelTests(unittest.TestCase):
    def test_costs_are_adverse_and_stress_is_worse(self):
        self.assertLess(m.net_return(100,100,20,m.COSTS["base"]),0)
        self.assertLess(m.net_return(100,100,20,m.COSTS["stress"]),m.net_return(100,100,20,m.COSTS["base"]))
    def test_features_are_past_only(self):
        start=1000*DAY
        bars=[]
        for i in range(-125,4):
            v=100*1.001**i
            bars.append({"ts":start+i*DAY,"open":v,"close":v*1.001,"high":v*1.002,"low":v*.999,"volume":100+i+125})
        data={"start":start,"end":start+3*DAY,"symbols":{"BTCUSDT":{"feeBps":20,"bars":bars}}}
        a,x=m.build_samples(data)
        b=next(b for b in bars if b["ts"]==start)
        b["close"]*=10;b["high"]*=10
        aa,xx=m.build_samples(data)
        self.assertEqual(a[0]["ts"],start);self.assertEqual(aa[0]["ts"],start)
        np.testing.assert_array_equal(x[0],xx[0])
        self.assertNotEqual(x[1,-1,0],xx[1,-1,0])
    def test_grouped_splits_purge_label_touching_test(self):
        records=[{"ts":i*DAY,"exitAt":(i+1)*DAY,"symbol":s} for i in range(599) for s in ("A","B")]
        splits=list(m.split_dates(records))
        self.assertEqual(len(splits),4)
        for tr,te,first,last in splits:
            self.assertLess(max(records[i]["exitAt"] for i in tr),first)
            self.assertEqual(len(te),180)
            self.assertEqual(set(records[i]["ts"] for i in te),set(range(first,last+DAY,DAY)))
    def test_select_does_not_use_future_outcome(self):
        rows=[{"ts":0,"symbol":"A","momentum":.1,"base":-1},{"ts":0,"symbol":"B","momentum":.2,"base":1},{"ts":DAY,"symbol":"A","momentum":.1,"base":1}]
        self.assertEqual(m.select(rows,np.array([.61,.60,.59])),[0])
        rows[0]["base"]=100;rows[1]["base"]=-100
        self.assertEqual(m.select(rows,np.array([.61,.60,.59])),[0])
    def test_simulation_reconciles_and_rejects_overlap(self):
        row={"ts":0,"exitAt":DAY,"symbol":"A","base":.1,"stress":.08,"entryMid":100,"lowMid":95,"feeBps":20}
        res=m.simulate([row],[0],"base")
        self.assertAlmostEqual(res["netReturn"],.02)
        self.assertAlmostEqual(res["ledger"][0]["pnl"],.02)
        self.assertGreater(res["lowEnvelopeDrawdown"],0)
        with self.assertRaises(ValueError): m.simulate([row,row],[0,1],"base")
    def test_patch_transformer_shapes_and_finite_gradients(self):
        torch.manual_seed(42)
        model=m.PatchTSTClassifier(len(m.CHANNELS))
        a=torch.zeros(4,m.LOOKBACK,len(m.CHANNELS))
        out=model(a);self.assertEqual(tuple(out.shape),(4,))
        loss=torch.nn.BCEWithLogitsLoss()(out,torch.tensor([0.,1.,0.,1.]))
        loss.backward();self.assertTrue(torch.isfinite(loss))
        self.assertTrue(all(torch.isfinite(p.grad).all() for p in model.parameters() if p.grad is not None))

if __name__=="__main__":unittest.main()
