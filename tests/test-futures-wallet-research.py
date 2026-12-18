import importlib.util,pathlib,unittest
from decimal import Decimal as D
from types import SimpleNamespace
p=pathlib.Path(__file__).resolve().parents[1]/"scripts"/"futures-wallet-research.py"
spec=importlib.util.spec_from_file_location("wallet_research",p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
H=m.H4
def market():
    class TestMarket:
        qty_step=D("1");min_qty=D("1");min_quote=D("5");tick=D(".001");max_qty=D("10000");fee=D(".001")
        price=m.Market.price
        fee_rate=m.Market.fee_rate
    return TestMarket()
class Tests(unittest.TestCase):
    def test_market_candle_rejects_gap_or_conflicting_duplicate(self):
        row=[0,"10","11","9","10","1"]
        self.assertEqual(len(m.source.clean_bars([row],0,H)),1)
        with self.assertRaises(ValueError):m.source.clean_bars([row],0,2*H)
        with self.assertRaises(ValueError):m.source.clean_bars([row,[0,"10","11","9","10","2"]],0,H)
    def test_risk_minimum_and_wallet_sizing(self):
        x=market();c=m.COSTS["BASE"];sig={"side":1,"stop":D(".95")}
        a,why=m.size_order(x,D(1),sig,D(10),c)
        self.assertIsNone(a);self.assertEqual(why,"RISK_MINIMUM")
        b,why=m.size_order(x,D(1),sig,D(50),c)
        self.assertEqual(why,"OK");self.assertGreaterEqual(b["margin"],D(5));self.assertLessEqual(b["risk"],D(".50"));self.assertLessEqual(b["margin"]+b["fee"],D(40))
        self.assertIsNone(m.size_order(x,D(10),{"side":1,"stop":D("9.99")},D(10),c)[0])
    def test_round_prices_adversely(self):
        x=market();c=m.COSTS["BASE"]
        self.assertGreater(x.price(D("1"),1,c),D(1));self.assertLess(x.price(D("1"),-1,c),D(1))
        self.assertEqual(x.price(D("1"),1,c)%x.tick,0)
    def test_signed_funding_and_stress_no_credit(self):
        x=SimpleNamespace(mark=[{"ts":0,"high":D(101),"low":D(99),"close":D(100)}],funding={H:D(".001")})
        self.assertEqual(m.Market.settle(x,0,D(1),1,m.COSTS["BASE"]),D(".1"))
        self.assertEqual(m.Market.settle(x,0,D(1),-1,m.COSTS["BASE"]),D("-.1"))
        self.assertEqual(m.Market.settle(x,0,D(1),-1,m.COSTS["STRESS"]),D(0))
        self.assertEqual(m.Market.settle(x,0,D(1),1,m.COSTS["STRESS"]),D(".2"))
    def test_future_bar_cannot_change_closed_history_signal(self):
        doc={"symbol":"TEST","sha256":"fixture","instrument":{"sizeMultiplier":"1","minTradeNum":"1","minTradeUSDT":"5","priceEndStep":"1","pricePlace":"3","maxMarketOrderQty":"1000","takerFeeRate":".0006"},"funding":[]}
        rows=[]
        for i in range(64):
            v=D(100+i)
            rows.append([i*H,str(v),str(v+1),str(v-1),str(v),str(10)])
        doc["market"]=rows;doc["mark"]=rows
        old=m.Market(doc).features[60]
        rows[60][4]="10000"
        self.assertEqual(m.Market(doc).features[60],old)
    def test_short_breakout_direction(self):
        f={"close":90.,"atr":2.,"slow":100.,"fast":95.,"old":101.,"upper":110.,"lower":91.,"mom":-.1,"z":-2.5,"open":91.}
        self.assertEqual(m.signal(f,"BREAKOUT_BOTH",0)["side"],-1)
        self.assertEqual(m.signal(f,"BREAKOUT_SHORT",0)["side"],-1)
        self.assertIsNone(m.signal(f,"BREAKOUT_LONG",0))
if __name__=="__main__":unittest.main()
