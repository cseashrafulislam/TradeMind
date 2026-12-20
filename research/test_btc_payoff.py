"""Synthetic fixtures only. No account, remote store or external feeds."""
import json
import subprocess
import unittest
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import os
from unittest.mock import patch
import numpy as np
from test_btc_net import archive, FIRST
from btc_net import H, DAY, encode, ROOT, digest, feature_set
from btc_net_forward import validate_export
from btc_payoff import (COLS, FILE, calibrate, code_id, fit_model, verify_receipts, replay, check_labels)


class PayoffTests(unittest.TestCase):
    def test_calibration_excludes_best_dependent_samples_and_unavailable_fills(self):
        days=np.arange(40)*DAY
        c=calibrate(days,np.array([-1.]*39+[999.]))
        self.assertLess(c['withoutBestBp'],0)
        self.assertEqual(c['blocks'],4)
        self.assertIsNone(calibrate(days[:0],np.array([]))['lowerBp'])
        self.assertTrue(np.isnan(check_labels([[None,-5]], [0])[0,0]))
        with self.assertRaises(ValueError):
            check_labels([[float('inf'),0]],[0])

    def test_temporal_cutoffs_and_no_future_leakage(self):
        rng=np.random.default_rng(94)
        times=np.arange(1300)*8*H
        x=rng.normal(size=(1300,len(COLS)))
        y=rng.normal(size=(1300,2))
        ids=np.arange(1200)
        fit=fit_model(x,y,times,ids)
        self.assertLess(fit['fitThrough']+30*H,fit['calibrationFirst'])
        x[1200:]=999
        y[1200:]=999
        self.assertEqual(fit,fit_model(x,y,times,ids))
        y[800:1190]=123
        self.assertEqual(fit['long'],fit_model(x,y,times,ids)['long'])
        with self.assertRaises(ValueError):
            fit_model(x,y,times,np.delete(ids,300))

    def test_published_evidence(self):
        p=json.loads(FILE.read_bytes())
        self.assertEqual(p['model']['codeDigest'],code_id())
        self.assertEqual(digest(encode(p['model'])),p['modelDigest'])
        self.assertFalse(p['approved'])
        self.assertEqual(p['decision'],'NO TRADE')
        self.assertEqual(p['paperTradesCredited'],0)
        self.assertEqual(p['decisions'],3288)
        for f in p['folds']:
            self.assertLess(f['cutoff']+30*H,f['first'])
            self.assertLess(f['last']+6*H,p['excludedFrom'])
        for cases in p['comparisons'].values():
            for row in cases.values():
                self.assertEqual(row['trades']+sum(row['reasons'].values()),p['decisions'])
        if p['comparisons']['filtered']['BASE']['trades']==0:
            self.assertEqual(p['status'],'NO_QUALIFYING_TRADES')

    def test_full_98_day_archive_and_no_retroactive_replacements(self):
        p=json.loads(FILE.read_bytes());model=p['model'];now=FIRST+100*DAY
        raw=archive()
        for j,r in enumerate(raw['rows']):
            b=r['sources']['reference']['data']
            b['takerBuy']=str(.51+.04*np.sin(j*.4))
            b['close']=str(float(b['close'])+2.5)
            r['sources']['mark']['data'][4]=str(float(r['sources']['market']['data'][4])-.8)
        cmd=['node','tests/btc-payoff-stream.mjs']
        result=subprocess.run(cmd,input=encode(raw),cwd=ROOT,check=True,capture_output=True,timeout=90)
        saved=json.loads(result.stdout)
        data,ref,hurdles=validate_export(saved,model,model['source'],now)
        with TemporaryDirectory() as temp, patch.dict(os.environ,{'BTC_CACHE':temp}):
            f=feature_set(data,ref)
            entries=[dict(fold=0,cost=cost,control=0) for cost in hurdles]
            report,detail=replay(data,f,entries,[model],[30]*3,'TEST_ONLY')
        self.assertEqual(report['decisions'],270)
        self.assertEqual(report['decision'],'NO TRADE')
        self.assertFalse(report['approved'])
        verify_receipts(saved,detail['signals'],p['modelDigest'],now)
        row=saved['rows'][191]
        for change in [lambda r:r.pop('payoff'),lambda r:r['payoff'].update(issuedAt=r['h']+H),
                       lambda r:r['payoff'].update(netBp=999),lambda r:r['markout'].update(moveBp=0),
                       lambda r:r['payoff'].update(modelDigest='tampered')]:
            saved['rows'][191]=deepcopy(row)
            change(saved['rows'][191])
            with self.assertRaises(ValueError):
                verify_receipts(saved,detail['signals'],p['modelDigest'],now)


if __name__=='__main__':
    unittest.main()
