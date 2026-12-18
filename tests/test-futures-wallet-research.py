import importlib.util,pathlib,unittest
from decimal import Decimal as D
from types import SimpleNamespace
from unittest.mock import patch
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
    def test_wallet_budget_accepts_positive_precise_amounts_and_rejects_invalid_values(self):
        for cents in range(1000,5001):
            amount=D(cents)/100
            self.assertEqual(m.wallet_budget(str(amount)),amount)
        for value in ("0","0.000000001","10000000000000000","NaN","Infinity","1e1","-10","",None,True,23.75):
            with self.subTest(value=value),self.assertRaises(ValueError):
                m.wallet_budget(value)
        for amount in ("0.00000001","1","9.99","50.01","10.001","10000000.12345678"):
            self.assertEqual(m.wallet_budget(amount),D(amount))
        self.assertEqual(m.wallet_budget("23.75"),D("23.75"))
        self.assertEqual(m.wallet_budget("50.00"),D(50))
    def test_fractional_wallet_simulation_and_report(self):
        start=m.source.EVAL_START;end=start+2*H
        result=m.simulate({},start,end,"23.75","BREAKOUT_BOTH",m.COSTS["BASE"])
        self.assertEqual(result["initial"],23.75)
        self.assertEqual(D(result["ending"]),D("23.75"))
        self.assertEqual(result["trades"],0)
        report=m.run({},["17.35","49.99"],summary_only=True)
        self.assertEqual(report["wallets"],[17.35,49.99])
        self.assertEqual(len(report["results"]),90)
        self.assertTrue(all("ledger" not in row for row in report["results"]))
        self.assertTrue(all(not row["diagnosticPass"] for row in report["candidates"]))
        with self.assertRaises(ValueError):m.run({},["20","20.00"])
    def test_fractional_wallet_order_caps_and_minimums(self):
        x=market();c=m.COSTS["BASE"];sig={"side":1,"stop":D(".985")}
        for balance in (D("10.01"),D("23.75"),D("49.99")):
            a,why=m.size_order(x,D(1),sig,balance,c)
            if a is None:self.assertIn(why,("WALLET_MINIMUM","RISK_MINIMUM"))
            else:
                self.assertEqual(why,"OK")
                self.assertGreaterEqual(a["margin"],x.min_quote)
                self.assertLessEqual(a["risk"],balance*m.RISK)
                self.assertLessEqual(a["margin"]+a["fee"],balance*m.MAX_MARGIN)
    def test_guard_remaining_risk_uses_all_budget_limits(self):
        self.assertEqual(m.entry_risk_limit(D(50),D(50),D(50)),D(".25"))
        self.assertEqual(m.entry_risk_limit(D("49.55"),D(50),D(50)),D(".05"))
        self.assertEqual(m.entry_risk_limit(D("48.60"),D("48.60"),D(50)),D(".10"))
        self.assertEqual(m.entry_risk_limit(D("48.49"),D("48.49"),D(50)),D(0))
    def test_guard_size_never_rounds_up_risk_and_cost_filter(self):
        x=market();c=m.COSTS["BASE"];sig={"side":1,"stop":D(".985")}
        sized,why=m.size_order(x,D(1),sig,D(50),c,risk_limit=D(".25"))
        self.assertEqual(why,"OK");self.assertLessEqual(sized["risk"],D(".25"))
        self.assertIsNone(m.size_order(x,D(1),sig,D(50),c,risk_limit=D(".001"))[0])
        _,why=m.size_order(x,D(1),sig,D(50),m.COSTS["STRESS"],risk_limit=D(".25"),cost_guard=True)
        self.assertEqual(why,"COST_TOO_HIGH")
    def test_regime_breadth_and_incomplete_universe(self):
        def f(a,b,c):return SimpleNamespace(features={7:{"fast":a,"slow":b,"old":c}})
        markets={str(i):f(3,2,1) if i<5 else f(1,2,3) for i in range(8)}
        self.assertTrue(m.regime_allows(markets,7,1,"BREAKOUT_BOTH"))
        self.assertFalse(m.regime_allows(markets,7,-1,"BREAKOUT_BOTH"))
        self.assertFalse(m.regime_allows(markets,7,1,"RANGE_BOTH"))
        markets["0"]=f(1,2,3)
        self.assertTrue(m.regime_allows(markets,7,1,"RANGE_BOTH"))
        self.assertFalse(m.regime_allows(markets,8,1,"BREAKOUT_BOTH"))
    def test_guard_locks_new_entries_after_adverse_stop(self):
        x=market();i=(m.source.EVAL_START-m.source.START)//H
        bars=[{"ts":m.source.START+j*H,"open":D(1),"high":D("1.01"),"low":D(".999"),"close":D(1)} for j in range(i+5)]
        bars[i]["low"]=D(".60")
        x.bars=bars;x.mark=bars;x.settle=lambda *args:D(0)
        x.features={j:{"close":1.,"atr":.01,"fast":.99} for j in range(i,i+5)}
        signal={"side":1,"strength":1,"stop":D(".99"),"hold":2}
        with patch.object(m,"signal",return_value=signal):
            result=m.simulate({"TEST":x},m.source.EVAL_START,m.source.EVAL_START+4*H,50,"BREAKOUT_BOTH",m.COSTS["WORST_STOP"],"CAPITAL_GUARD")
        self.assertEqual(result["trades"],1)
        self.assertTrue(result["sessionRiskLocked"])
        self.assertGreater(result["sessionBlockedBars"],0)
        self.assertLess(D(result["net"]),D("-1.5")) # a gap/stop overshoot is not a guaranteed 3% cap
    def test_guard_comparison_includes_no_trade_without_promoting_it(self):
        path=p.with_name("futures-risk-guard-research.py")
        spec=importlib.util.spec_from_file_location("guard_research",path)
        r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
        report=r.run({},["23.75"])
        self.assertEqual(len(report["cases"]),135)
        self.assertEqual(len(report["summary"]),9)
        self.assertTrue(all(row["trades"]==0 for row in report["summary"]))
        self.assertTrue(all(not row["diagnosticPass"] for row in report["candidates"]))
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
