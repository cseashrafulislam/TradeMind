"""Run from repository root. Default is offline checkpoint verification, never promotion."""
import argparse, sys, subprocess, json
from pathlib import Path
from btc_archive import ROOT, sha

def verify():
    report=json.loads((ROOT/'btc-v1.json').read_bytes())
    for name,digest in report['inputs'].items():
        path=(Path('scripts') if name=='advanced-model-research.py' else Path('research') if name.endswith('.py') else ROOT)/name
        if sha(path.read_bytes())!=digest:
            raise ValueError('input mismatch '+name)
    for path,digest in report['code'].items():
        if sha(Path(path).read_bytes())!=digest:
            raise ValueError('changed replay '+path)
    for entry in json.loads((ROOT/'reference.json').read_bytes()):
        if sha((ROOT/entry['name']).read_bytes())!=entry['sha256']:
            raise ValueError('reference mismatch')
    for entry in json.loads((ROOT/'bitget-sources.json').read_bytes()):
        if sha((ROOT/entry['file']).read_bytes())!=entry['sha256']:
            raise ValueError('partition mismatch')
    folder=ROOT/report['version']
    for m in report['models']:
        if sha((folder/f"{m['name']}-{m['fold']}.bin").read_bytes())!=m['weights']:
            raise ValueError('changed weights')
    for k,results in report['runs'].items():
        for b,scenarios in results.items():
            for case,r in scenarios.items():
                rows=json.loads((folder/f'{k}-{b}-{case}.json').read_bytes())
                if len(rows)!=r['trades'] or abs(sum(t['net'] for t in rows)-r['net'])>1e-7:
                    raise ValueError('ledger mismatch')
    print(report['version'],report['decision'])
    if json.loads(Path('docs/research/btc-v1.json').read_bytes())!=report:
        raise ValueError('New research version differs from frozen evidence. Manual review required.')

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--resume',action='store_true')
    args=parser.parse_args()
    if args.resume and not (ROOT/'btc-v1.json').exists():
        if not (ROOT/'features.parquet').exists():
            from btc_archive import reference
            reference()
            subprocess.run([sys.executable,'research/btc_features.py'],check=True)
        if not (ROOT/'forecast.json').exists():
            subprocess.run([sys.executable,'research/btc_train.py'],check=True)
        subprocess.run([sys.executable,'research/btc_review.py'],check=True)
    verify()
