import csv,json,tempfile,subprocess,sys,unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
class TestImport(unittest.TestCase):
    def run_import(self,kind='json',damage=False):
        x=json.loads((ROOT/'tests/fixtures/bitget-demo-synthetic.json').read_bytes())
        with tempfile.TemporaryDirectory() as tmp:
            paths=[]
            for name in ('fills','positions'):
                rows=x[name]
                if damage and name=='fills':
                    rows[1]['execId']=rows[0]['execId']
                p=Path(tmp)/(name+'.'+kind)
                if kind=='json':
                    p.write_text(json.dumps({'code':'00000','data':{'list':rows}}))
                else:
                    for r in rows:
                        if 'feeDetail' in r:
                            r.update(r.pop('feeDetail')[0])
                    keys=list(rows[0])
                    if kind=='csv':
                        with p.open('w',newline='') as f:
                            w=csv.DictWriter(f,fieldnames=keys);w.writeheader();w.writerows(rows)
                    else:
                        import openpyxl
                        book=openpyxl.Workbook()
                        book.active.append(keys)
                        for r in rows:book.active.append([r[k] for k in keys])
                        book.save(p);book.close()
                paths.append(str(p))
            result=subprocess.run([sys.executable,str(ROOT/'scripts/demo-export.py'),*paths,'--fees','POSITIVE_COST',
                                   '--complete-demo-export'],capture_output=True,timeout=30)
            if damage:
                self.assertNotEqual(result.returncode,0)
                self.assertIn('DUPLICATE_execId',result.stderr.decode())
                return
            self.assertEqual(result.returncode,0,result.stderr)
            data=json.loads(result.stdout)
            self.assertEqual(data['mode'],'DEMO')
            self.assertEqual(data['netUSDT'],'1.6888')
            self.assertEqual(data['account'],'MISSING_BALANCE_BRIDGE')

    def test_json(self):self.run_import()
    def test_csv(self):self.run_import('csv')
    def test_xlsx(self):self.run_import('xlsx')
    def test_duplicate(self):self.run_import('json',True)


if __name__=='__main__':
    unittest.main()
