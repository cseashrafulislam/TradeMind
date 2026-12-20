"""Read two complete owner-provided Demo exports and pass normalized data over stdin only."""
import argparse
import csv
import json
from pathlib import Path
import subprocess
import sys

def require(ok,message):
    if not ok:
        raise ValueError(message)


def tabular(rows):
    keys=[str(x).strip() for x in next(rows)]
    require(all(keys) and len(keys)==len(set(keys)), 'Duplicate or empty column')
    result=[]
    for values in rows:
        if all(x in ('',None) for x in values):
            continue
        require(len(values)==len(keys),'Unexpected column count')
        obj={}
        for k,x in zip(keys,values):
            if x in ('',None):
                continue
            if k in ('execId','orderId','positionId','clientOid'):
                require(isinstance(x,str),'IDs must be unchanged text, not rounded spreadsheet numbers')
            obj[k]=str(x).strip()
        result.append(obj)
        require(len(result)<=100000,'Oversized export')
    return result


def load(path):
    require(0<path.stat().st_size<=32*1024*1024,'Missing or oversized file')
    kind=path.suffix.lower()
    if kind=='.csv':
        with path.open(encoding='utf-8-sig',newline='') as f:
            return tabular(csv.reader(f))
    if kind=='.xlsx':
        import openpyxl
        from zipfile import ZipFile
        with ZipFile(path) as archive:
            require(sum(x.file_size for x in archive.infolist())<=128*1024*1024,'Workbook too large')
        book=openpyxl.load_workbook(path,read_only=True,data_only=False,keep_links=False)
        try:
            require(len(book.worksheets)==1,'One worksheet per export required')
            sheet=book.worksheets[0]
            require((sheet.max_row or 0)<=100001 and (sheet.max_column or 0)<=200,'Worksheet too large')
            return tabular(sheet.values)
        finally:
            book.close()
    require(kind=='.json','Expected JSON, CSV or XLSX')
    raw=json.loads(path.read_text(encoding='utf-8-sig'))
    if isinstance(raw,dict):
        require(raw.get('code','00000')=='00000','Exchange returned an error')
        data=raw.get('data',raw)
        require(isinstance(data,dict) and not data.get('cursor'),'Merge all pages into one array first')
        raw=data.get('list')
    require(isinstance(raw,list) and all(isinstance(row,dict) for row in raw),'Invalid row list')
    return raw


def prepare(fills,positions,convention):
    require(fills and positions,'Both history files are required')
    basic={'category','symbol','createdTime'}
    for row in positions:
        require((basic|{'positionId','updatedTime','openTotalPos','closeTotalPos','openPriceAvg','closePriceAvg',
                'netProfit','cumRealisedPnl','cashDividend','totalFunding','openFeeTotal','closeFeeTotal',
                'marginCoin','marginMode','holdMode','posSide'}).issubset(row),'Missing V3 position fields')
    for row in fills:
        require((basic|{'execId','orderId','execQty','execPrice','side','tradeSide'}).issubset(row),'Missing V3 fill fields')
        if 'feeDetail' not in row and 'fee' in row and 'feeCoin' in row:
            row['feeDetail']=[dict(fee=row['fee'],feeCoin=row['feeCoin'])]
        if isinstance(row.get('feeDetail'),str):
            row['feeDetail']=json.loads(row['feeDetail'])
    times=[int(r['createdTime']) for r in fills+positions]+[int(r['updatedTime']) for r in positions]
    return dict(mode='DEMO',feeConvention=convention,complete=True,start=min(times),end=max(times)+1,
                fills=fills,positions=positions)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('fills',type=Path)
    parser.add_argument('positions',type=Path)
    parser.add_argument('--fees',choices=['SIGNED','POSITIVE_COST'],required=True)
    parser.add_argument('--complete-demo-export',required=True,action='store_true',
                        help='Confirm both exports cover one Demo account, one period, all pages.')
    args=parser.parse_args()
    try:
        records=prepare(load(args.fills),load(args.positions),args.fees)
        proc=subprocess.run(['node',str(Path(__file__).with_name('reconcile-bitget.mjs')),'-'],
                            input=json.dumps(records,allow_nan=False).encode(),timeout=120)
        sys.exit(proc.returncode)
    except (ValueError,KeyError,TypeError,StopIteration,ImportError,OSError,subprocess.TimeoutExpired) as error:
        print(json.dumps(dict(status='BLOCKED',decision='NO TRADE',reason=str(error) if type(error)==ValueError
                              and len(str(error))<95 and "'" not in str(error) else 'Unsupported or incomplete Demo export')),
              file=sys.stderr)
        sys.exit(2)
