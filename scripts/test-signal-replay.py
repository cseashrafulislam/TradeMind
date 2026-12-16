import unittest
from importlib.util import spec_from_file_location,module_from_spec
from pathlib import Path
spec=spec_from_file_location("signal_replay",Path(__file__).with_name("signal-replay.py"))
replay=module_from_spec(spec);spec.loader.exec_module(replay)
DAY=86400000
def row(ts,pnl):
    return {"ts":ts,"labelEnd":ts+60000,"base":None if pnl is None else {"netPnl":pnl,"end":ts+60000}}
class ReplayTests(unittest.TestCase):
    def test_nonfills_count_toward_attempt_cap(self):
        rs=[row(0,None),row(60000,None),row(120000,None),row(180000,.1),row(DAY,.2)]
        v=replay.evaluate_attempts(rs,[True]*5,"base")
        self.assertEqual((v["trades"],v["unfilled"],v["blocked"],v["attempts"]),(1,3,1,4))
        self.assertAlmostEqual(v["netPnlUsdt"],.2)
    def test_loss_streak_and_cooldown(self):
        rs=[row(0,-.01),row(120000,.2),row(720000,-.02),row(1500000,.2),row(DAY,.03)]
        v=replay.evaluate_attempts(rs,[True]*5,"base")
        self.assertEqual((v["trades"],v["blocked"]),(3,2))
        self.assertAlmostEqual(v["netPnlUsdt"],0)
    def test_unselected_no_attempt(self):
        v=replay.evaluate_attempts([row(0,-.5),row(60000,.1)],[False,True],"base")
        self.assertEqual(v["attempts"],1)
        self.assertAlmostEqual(v["netPnlUsdt"],.1)
if __name__=="__main__":unittest.main()
