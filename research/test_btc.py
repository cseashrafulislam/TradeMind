import unittest
import pandas as pd
import numpy as np
from btc_archive import validate
from btc_features import features,H,HOLDOUT
from btc_labels import labels

class Audit(unittest.TestCase):
    def setUp(self):
        p=100+np.sin(np.arange(500))
        self.a=pd.DataFrame(dict(t=np.arange(500)*60000,o=p,h=p+1,l=p-1,c=p,v=2.,trades=10,delta=.2))
    def test_duplicates(self):
        for change in [dict(t=60000),dict(h=1.),dict(v=-1.),dict(l=np.nan)]:
            a=self.a.copy()
            for k,v in change.items():
                a.loc[4,k]=v
            with self.assertRaises(ValueError):
                validate(a,0,len(a)*60000,60000)
    def test_future_mutation(self):
        a=self.a
        f=features(a,a,a)
        a.loc[301:,'c']*=2
        pd.testing.assert_frame_equal(f.iloc[:301],features(a,a,a).iloc[:301])
    def test_labels(self):
        a=labels(self.a,60)
        self.assertEqual(set(a.side),{-1,1})
        self.assertTrue(((a.entryAt%(8*H)+H)<8*H).all())
        np.testing.assert_allclose(a.grossBps-a.netBps,37)
        self.assertTrue(a.minutes.between(1,60).all())
    def test_holdout(self):
        self.assertEqual(pd.Timestamp(HOLDOUT,unit='ms'),pd.Timestamp('2026-09-01'))
if __name__=='__main__':
    unittest.main()
