// Account metrics never take a simulated research result as a fallback.
export function sessionView(data,now,failed=false){
 const kind=data?.execution==="PAPER"?"Paper":data?.execution==="EXCHANGE_DEMO"?"Bitget Demo":null;
 const blocked=failed||!kind||data.profitUnresolved||data.status==="FUNDING_PENDING";
 const fresh=!blocked&&data.position&&data.status==="MONITORING"&&Number.isSafeInteger(data.markAt)&&
  now>=data.markAt&&now-data.markAt<=90000;
 const n=data?.profitSummary?.trades;
 const net=!blocked&&Number.isSafeInteger(n)&&n>0?data.profitSummary.net:null;
 const note=failed||!kind?"Status unavailable":blocked?"Waiting for reconciliation":net!=null?null:
  data.position||data.pending?"Awaiting a verified close":"No closed trades recorded this session";
 return {kind,net,note,open:fresh?data.unrealized:null,equity:!blocked&&(!data.position||fresh)?data.equity:null};
}
