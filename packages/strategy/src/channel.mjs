const sum=a=>a.reduce((s,x)=>s+x,0);
export function event(rows,j){
 if(j<49)return null;
 const prior=rows.slice(j-49,j-1),last=rows[j-1],c=Number(last[4]);
 const near=prior.slice(-20),hi=Math.max(...near.map(r=>+r[2])),lo=Math.min(...near.map(r=>+r[3]));
 const atr=sum(near.map((r,k)=>Math.max(+r[2],+prior[27+k][4])-Math.min(+r[3],+prior[27+k][4])))/20;
 const base=sum(prior.map(r=>+r[4]))/48,fast=sum(prior.slice(-12).map(r=>+r[4]))/12;
 const crossed=fast<=base&&fast+(c-prior[36][4])/12>base+(c-prior[0][4])/48?1:
  fast>=base&&fast+(c-prior[36][4])/12<base+(c-prior[0][4])/48?-1:0;
 if(!(atr>0)||Math.min(...near.map(r=>+r[5]),+last[5])<=0)return null;
 const up=last[2]>hi,down=last[3]<lo;
 const reclaim=c>lo&&c<hi&&up!==down?(down?1:-1):0;
 const trend=Math.abs(c-base)<atr?0:Math.sign(c-base);
 return {c,atr,trend,regime:(trend>0?"UP":trend<0?"DOWN":"RANGE")+(atr/c>.02?"_HIGH":"_NORMAL"),
  capacity:Math.min(...near.map(r=>+r[5]),+last[5]),volume:sum(near.map(r=>r[5]*r[4])),
  TREND:crossed,BREAK:c>hi?1:c<lo?-1:0,RECLAIM:reclaim,RECLAIM_TREND:reclaim===trend?reclaim:0};
}
