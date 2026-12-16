import {paperExit} from "../../packages/strategy/src/paper.mjs";
export function portfolioValue(account,mark,now){
 if(!account)return null;
 if(!account.open)return {equity_micro:account.available_micro,unrealized_micro:0,stale:false};
 const p=account.open;
 if(!mark||mark.trade_id!==p.id||mark.quote_ts<p.opened_at||mark.quote_ts>now||now-mark.quote_ts>30000)
 return {equity_micro:null,unrealized_micro:null,stale:true};
 const e=paperExit(p,mark.bid,now,"MARK_ONLY");
 return {equity_micro:account.available_micro+e.proceeds_micro,unrealized_micro:e.proceeds_micro-p.cost_micro,stale:false};
}
export async function tradeHistory(db,params){
 const limit=Number(params.get("limit")??50),status=params.get("status")??"all",symbol=params.get("symbol")??"",raw=params.get("before"),id=params.get("id");
 if(!Number.isInteger(limit)||limit<1||limit>100||!["all","open","closed"].includes(status)||symbol&&!/^[A-Z0-9]{2,34}$/.test(symbol)||(raw===null)!==(id===null)||raw!==null&&(!/^\d{1,16}$/.test(raw)||!Number.isSafeInteger(Number(raw))||!/^[a-zA-Z0-9-]{1,80}$/.test(id)))return {error:"Invalid filters"};
 const where=[],values=[];
 if(status!=="all")where.push(status==="open"?"closed_at IS NULL":"closed_at IS NOT NULL");
 if(symbol){where.push("symbol=?");values.push(symbol);}
 if(raw!==null){where.push("(opened_at<? OR (opened_at=? AND id<?))");values.push(Number(raw),Number(raw),id);}
 values.push(limit+1);
 const rows=(await db.prepare("SELECT * FROM trades"+(where.length?" WHERE "+where.join(" AND "):"")+" ORDER BY opened_at DESC,id DESC LIMIT ?").bind(...values).all()).results;
 const items=rows.slice(0,limit),last=items.at(-1);
 return {items,next:rows.length>limit?{before:last.opened_at,id:last.id}:null};
}
