import json
import math
import os
from pathlib import Path
import tempfile
import unittest
import numpy as np
from btc_net import (ROOT, H, DAY, VERSION, COLS, feature_set, rows_for, train, predict, fold_indices, signals_of,
                     execute, review, intervals)
from btc_net_forward import validate_export

FIRST=1797811200000
terms=dict(symbol='BTCUSDT',symbolType='perpetual',symbolStatus='normal',quoteCoin='USDT',fundInterval='8',
           minTradeNum='0.0001',minTradeUSDT='5',sizeMultiplier='0.0001',priceEndStep='1',pricePlace='1',
           maxOrderQty='1200',maxMarketOrderQty='220',takerFeeRate='0.0006')
model={'contract':terms}
def archive():
    start=FIRST+8*DAY;end=start+90*DAY
    state=dict(first=FIRST,start=start,end=end,last=end,version=VERSION,status='COMPLETE',count=2352,missed=0,modelDigest='fixture')
    rows=[]
    for n in range(2352):
        t=FIRST+n*H;h=t+H;at=h+900000
        def obs(data):
            return dict(data=data,ingestedAt=at)
        price=50000+80*math.sin(n/4)
        bar=[t,str(price),'50100','49900',str(price+1),'200']
        s=dict(market=obs(bar),mark=obs(list(bar)),reference=obs(dict(t=t,volume='1',close=str(price),trades=30,takerBuy='0.55')))
        if start<=h<end and h%(8*H)==0:
            s['contract']=obs(dict(terms))
            s['book']=obs(dict(at=at,spreadBps=2,sweep100Bps=2,bid=dict(price=49995,vwap=49995,depth=500),
                               ask=dict(price=50005,vwap=50005,depth=500)))
        rows.append(dict(h=h,scheduled=at,recordedAt=at,modelDigest='fixture',sources=s))
    return dict(version=VERSION,decision='NO TRADE',state=state,rows=rows)


class NetAudit(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp=tempfile.TemporaryDirectory()
        os.environ['BTC_CACHE']=cls.tmp.name
        cls.now=FIRST+100*DAY
    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()
    def test_frozen_windows(self):
        d=np.arange(1638316800000+8*DAY,1788220800000-6*H,8*H)
        folds=list(fold_indices(d))
        self.assertEqual([len(j) for i,j in folds],[1098,1095,1095])
        for i,j in folds:
            self.assertLess(d[i[-1]]+30*H,d[j[0]])
            self.assertLess(d[j[-1]]+6*H,1788220800000)
    def test_no_future_input_in_fit(self):
        x=np.arange(300,dtype=float).reshape(100,3)
        y=x/100
        baseline=train(x[:50],y[:50])
        x[50:]*=1000;y[50:]*=100
        self.assertEqual(train(x[:50],y[:50]),baseline)
    def test_capture_pipeline_end_to_end_synthetic_only(self):
        data,b,cost=validate_export(archive(),model,'fixture',self.now)
        f=feature_set(data,b)
        self.assertEqual(len(f),270)
        self.assertTrue(all(c==37 for c in cost))
        rows=rows_for(f)
        # Deliberately deterministic synthetic heads. No historical or live orders.
        x=f[COLS].to_numpy(dtype=float)
        head=train(np.zeros((20,len(COLS))),np.tile([40.,-1.,-1.],(20,1)))
        signals=signals_of(rows,predict(head,x),cost)
        out=execute(data,rows,'compare',signals)
        report=review(out,[30,30,30],'TEST')
        self.assertGreater(report['comparison']['control']['BASE']['trades'],0)
        self.assertEqual(report['comparison']['veto']['BASE']['trades'],0)
        self.assertEqual(report['status'],'REJECTED')
        self.assertFalse(report['approved'])
        self.assertEqual(report['decision'],'NO TRADE')
    def test_invalid_exports_block(self):
        for corrupt in [
            lambda x:x['rows'].pop(),
            lambda x:x['state'].update(missed=1),
            lambda x:x['rows'][191].update(recordedAt=x['rows'][191]['h']+H),
            lambda x:x['rows'][191]['sources']['book']['data'].update(at=FIRST),
            lambda x:x['rows'][191]['sources']['contract']['data'].update(fundInterval='4'),
            lambda x:x['rows'][0].update(modelDigest='old'),
            lambda x:x['rows'][200]['sources']['reference']['data'].update(volume='0')]:
            x=archive();corrupt(x)
            with self.assertRaises(ValueError):
                validate_export(x,model,'fixture',self.now)
    def test_control_and_intervention_use_paired_days(self):
        days=['0','0.12','-0.35']*30
        self.assertEqual(intervals(days,days)['paired'],[0.,0.])
    def test_development_hashes_and_untouched_gate(self):
        doc=json.loads((ROOT/'docs/research/btc-net-v2.json').read_bytes())
        self.assertFalse(doc['approved'])
        self.assertEqual(doc['phase'],'DEVELOPMENT_REUSED')
        self.assertEqual(doc['paperTradesCredited'],0)
        self.assertEqual(len(doc['modelDigest']),64)
        self.assertFalse(doc['checks']['positiveLowerBound'])


if __name__=='__main__':
    unittest.main()
