import importlib.util,pathlib,unittest
import numpy as np
p=pathlib.Path(__file__).resolve().parents[1]/"scripts"/"optimized-model-research.py"
spec=importlib.util.spec_from_file_location("optimized_models",p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
D=m.DAY;H=m.H4

def fixture():
    start=2000*D
    ts=np.arange(start-70*D,start+2*D,H,dtype=np.int64)
    close=100*np.exp(np.arange(len(ts))*.001)
    v=np.column_stack((close*.999,close*1.002,close*.998,close,np.arange(len(ts))+10))
    names=["BTCUSDT","ETHUSDT","PIUSDT","SOLUSDT","LTCUSDT","BNBUSDT","ADAUSDT","DOGEUSDT"]
    raw={s:(ts.copy(),v.copy()) for s in names}
    daily={}
    for s in names:
        daily[s]={int(ts[i]):{"ts":int(ts[i]),"close":float(v[i+5,3])} for i in range(0,len(ts)-5,6)}
    return start,daily,raw

class OptimizationTests(unittest.TestCase):
    def test_features_never_read_at_or_after_decision(self):
        at,daily,raw=fixture();state=m.regime_features(daily,at)
        a=m.mtf_features(daily,raw,"ETHUSDT",at,state)
        self.assertIsNotNone(a)
        for s,(ts,v) in raw.items():v[ts>=at]*=4
        for ds in daily.values():
            for t in ds:
                if t>=at:ds[t]["close"]*=4
        np.testing.assert_allclose(a,m.mtf_features(daily,raw,"ETHUSDT",at,m.regime_features(daily,at)),rtol=0,atol=0)
    def test_monday_week_excludes_incomplete_week(self):
        at,daily,raw=fixture()
        start=m.monday_start(at)
        self.assertLessEqual(start,at)
        self.assertEqual(m.monday_start(start),start)
        self.assertEqual(m.monday_start(start+6*D),start)
        self.assertEqual(m.monday_start(start+7*D),start+7*D)
    def test_nested_folds_purge_and_stay_inside_outer_training(self):
        rows=[{"ts":i*D,"exitAt":(i+1)*D,"symbol":s} for i in range(599) for s in ("BTC","ETH")]
        for outer,outer_test,_,_ in m.b.split_dates(rows):
            for tr,va in m.inner_splits(rows,outer):
                self.assertTrue(set(tr).issubset(outer));self.assertTrue(set(va).issubset(outer))
                self.assertFalse(set(va).intersection(outer_test))
                self.assertLess(max(rows[i]["exitAt"] for i in tr),min(rows[i]["ts"] for i in va))
                self.assertEqual(len(va),60)
    def test_inner_profit_gate_requires_samples_and_both_costs(self):
        def metrics(n,ret=.01,pf=1.5,dd=.03):return {"trades":n,"netReturn":ret,"profitFactor":pf,"lowEnvelopeDrawdown":dd}
        good=[{"base":metrics(4),"stress":metrics(4)} for _ in range(2)]
        self.assertTrue(m.eligible(good))
        self.assertFalse(m.eligible([{"base":metrics(1),"stress":metrics(1)} for _ in range(2)]))
        good[0]["stress"]["netReturn"]=-.001
        self.assertFalse(m.eligible(good))
    def test_threshold_chooses_one_per_day_without_outcome(self):
        rows=[{"ts":0,"symbol":"A","stress":-1},{"ts":0,"symbol":"B","stress":1},{"ts":D,"symbol":"A","stress":1}]
        scores=np.array([.5,.49,.34])
        self.assertEqual(m.choose(rows,scores,.45),[0])
        rows[0]["stress"]=100;rows[1]["stress"]=-100
        self.assertEqual(m.choose(rows,scores,.45),[0])
    def test_four_hour_mismatch_rejected(self):
        at,daily,raw=fixture()
        source={"mtfSchema":"VERIFIED_SPOT_4H_DAILY_V1","asOf":int(raw["BTCUSDT"][0][-1]+H),"symbols":{},"fourHour":{}}
        for s,(ts,v) in raw.items():
            source["fourHour"][s]=[{"ts":int(t),**dict(zip(("open","high","low","close","volume"),row))} for t,row in zip(ts,v)]
            source["symbols"][s]={"bars":[{"ts":int(ts[0]),"open":v[0,0],"high":v[:6,1].max(),"low":v[:6,2].min(),"close":v[5,3],"volume":v[:6,4].sum()+1}]}
        with self.assertRaisesRegex(ValueError,"4H/daily mismatch"):m.arrays(source)

if __name__=="__main__":unittest.main()
