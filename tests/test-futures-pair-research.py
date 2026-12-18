import importlib.util,pathlib,unittest
from decimal import Decimal as D
from types import SimpleNamespace
from unittest.mock import patch
p=pathlib.Path(__file__).resolve().parents[1]/"scripts"/"futures-pair-research.py"
spec=importlib.util.spec_from_file_location("pair",p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
H=m.H
def fixture(symbol):
    i=(m.h.EVAL_START-m.h.START)//H
    bars=[{"ts":m.h.START+j*H,"open":D(1),"high":D("1.001"),"low":D(".999"),"close":D(1)} for j in range(i+5)]
    x=SimpleNamespace(symbol=symbol,bars=bars,mark=bars,qty_step=D(".1"),min_qty=D(".1"),min_quote=D(5),tick=D(".0001"),max_qty=D(1000),fee=D(".001"),funding={})
    x.price=lambda mid,side,c:m.w.Market.price(x,mid,side,c)
    x.fee_rate=lambda c:m.w.Market.fee_rate(x,c)
    x.f={j:{"ret":.05 if symbol=="A" else -.05,"atr":D(".001"),"returns":[.001,-.002,.003,-.004]*18,"fund":D(".001"),"close":D(1),"ret24":.02 if symbol=="A" else -.02,"ret4":-.001 if symbol=="A" else .001,"ret1":.001 if symbol=="A" else -.001} for j in range(i,i+5)}
    return x,i
class Tests(unittest.TestCase):
    def test_candle_coverage_and_duplicate(self):
        row=[0,"1","1.1",".9","1","10"]
        self.assertEqual(len(m.h.clean([row],0,H)),1)
        with self.assertRaises(ValueError):m.h.clean([row],0,2*H)
        with self.assertRaises(ValueError):m.h.clean([row,[0,"1","1.1",".9","1","11"]],0,H)
    def test_ranked_direction_and_funding_filter(self):
        a,i=fixture("A");b,_=fixture("B");markets={"A":a,"B":b}
        self.assertEqual(m.ranked_pairs(markets,i,"RELATIVE_MOMENTUM",m.COSTS["BASE"])[0][1:],("A","B"))
        self.assertEqual(m.ranked_pairs(markets,i,"RELATIVE_REVERSAL",m.COSTS["BASE"])[0][1:],("B","A"))
        self.assertEqual(m.ranked_pairs(markets,i,"FUNDING_SPREAD",m.COSTS["BASE"]),[])
        b.f[i]["fund"]=D(".05")
        self.assertEqual(m.ranked_pairs(markets,i,"FUNDING_SPREAD",m.COSTS["BASE"])[0][1:],("A","B"))
    def test_new_hourly_feature_uses_only_closed_history_and_old_funding(self):
        doc={"symbol":"TEST","sha256":"fixture","instrument":{"sizeMultiplier":".1","minTradeNum":".1","minTradeUSDT":"5","priceEndStep":"1","pricePlace":"4","maxMarketOrderQty":"1000","takerFeeRate":".001"}}
        rows=[]
        for j in range(180):
            v=D(100)+D(j)/100+D(j%5)/10
            rows.append([j*H,str(v),str(v+1),str(v-1),str(v),str(1)])
        doc["market"]=rows;doc["mark"]=rows;doc["funding"]=[[169*H,".001"],[170*H,".002"]]
        f=m.Market(doc).f[170]
        rows[170][4]="5000";doc["funding"][-1][1]=".099"
        self.assertEqual(m.Market(doc).f[170],f)
    def test_size_1x_and_hedge_and_minimum(self):
        a,i=fixture("A");b,_=fixture("B");mk={"A":a,"B":b};c=m.COSTS["BASE"]
        pair,why=m.size(mk,i,"A","B",D(10),c,D(".075"))
        self.assertIsNone(pair);self.assertEqual(why,"PAIR_MINIMUM")
        pair,why=m.size(mk,i,"A","B",D(50),c,D(".375"))
        self.assertEqual(why,"OK");self.assertLessEqual(pair["plannedRisk"],D(".375"))
        l,r=pair["legs"];self.assertLessEqual(max(l["notional"],r["notional"]),min(l["notional"],r["notional"])*D("1.10"))
        self.assertLessEqual(sum(x["notional"]+x["entryFee"] for x in pair["legs"]),D(35))
    def test_single_trend_filter_and_wallet_risk(self):
        a,i=fixture("A");b,_=fixture("B");b.f[i]["ret"]=.04;b.f[i]["ret24"]=.01
        mk={"A":a,"B":b}
        self.assertEqual(m.ranked_single(mk,i,"SINGLE_TREND_72H")[0][1:],("A",1))
        sized,why=m.size_single(mk,i,"A",1,D(50),m.COSTS["BASE"],D(".375"))
        self.assertEqual(why,"OK");self.assertLessEqual(sized["plannedRisk"],D(".375"))
        self.assertEqual(len(sized["legs"]),1)
        self.assertIsNone(m.size_single(mk,i,"A",1,D(10),m.COSTS["BASE"],D(".075"))[0])
    def test_funding_actual_signed_and_stressed(self):
        a,i=fixture("A");a.funding[a.bars[i]["ts"]+H]=D(".001")
        l={"side":1,"qty":D(10)}
        self.assertEqual(m.funding(a,i,l,m.COSTS["BASE"],False),D(".01"))
        l["side"]=-1
        self.assertEqual(m.funding(a,i,l,m.COSTS["BASE"],False),D("-.01"))
        self.assertEqual(m.funding(a,i,l,m.COSTS["STRESS"],False),D("-.0075"))
        self.assertEqual(m.funding(a,i,l,m.COSTS["BASE"],True),D(0))
    def test_pair_stop_closes_both_and_reconciles(self):
        a,i=fixture("A");b,_=fixture("B");mk={"A":a,"B":b}
        # Choose UTC midnight inside fixture separately via patch; real replay only enters there.
        start=m.h.EVAL_START
        end=start+4*H
        # Frozen cutoff is noon; force fixture timestamps onto midnight via patching replay epoch.
        # Instead test a wider fixture spanning next midnight.
        for x in mk.values():
            row=x.bars[-1].copy()
            for j in range(i+5,i+20):
                x.bars.append({**row,"ts":m.h.START+j*H})
                x.f[j]=x.f[i].copy()
        j=i+(24-(start//H)%24)%24
        a.bars[j]["low"]=D(".9")
        result=m.replay(mk,50,"RELATIVE_MOMENTUM",m.COSTS["WORST_STOP"],start,m.h.START+(j+2)*H)
        self.assertEqual(result["trades"],1);self.assertEqual(result["ledger"][0]["reason"],"PAIR_STOP")
        self.assertEqual(D(result["ending"])-D(50),D(result["net"]))
    def test_no_trade_never_passes(self):
        r=m.run({},["23.75"])
        self.assertEqual(len(r["cases"]),45)
        self.assertTrue(all(not x["diagnosticPass"] for x in r["candidates"]))
if __name__=="__main__":unittest.main()
