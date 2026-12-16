import {strategyVersion} from "../../packages/strategy/src/index.ts";
import {sessionKey} from "../../packages/strategy/src/paper.mjs";
export async function account(db,initial,now){
 if(!Number.isFinite(initial)||initial<2||initial>200)throw new Error("Invalid initial capital");
 await db.prepare("INSERT OR IGNORE INTO account VALUES(1,?,?)").bind(Math.round(initial*1000000),now).run();
}
export async function ledger(db,now){
 const a=await db.prepare("SELECT initial_micro FROM account WHERE id=1").first();
 if(!a)return null;
 // Session boundaries are 10:00 Asia/Dhaka, i.e. 04:00 UTC.
 const start=Date.parse(sessionKey(now)+"T04:00:00Z");
 const totals=await db.prepare("SELECT COALESCE(SUM(CASE WHEN closed_at IS NOT NULL THEN proceeds_micro-cost_micro ELSE 0 END),0) pnl,COALESCE(SUM(CASE WHEN closed_at>=? THEN proceeds_micro-cost_micro ELSE 0 END),0) session_pnl,COALESCE(SUM(CASE WHEN closed_at IS NOT NULL AND proceeds_micro>cost_micro THEN proceeds_micro-cost_micro ELSE 0 END),0) profit,COALESCE(SUM(CASE WHEN closed_at IS NOT NULL AND proceeds_micro<cost_micro THEN cost_micro-proceeds_micro ELSE 0 END),0) loss,COUNT(closed_at) closed_count,COALESCE(SUM(CASE WHEN closed_at IS NOT NULL AND proceeds_micro>cost_micro THEN 1 ELSE 0 END),0) wins FROM trades").bind(start).first();
 const open=await db.prepare("SELECT * FROM trades WHERE closed_at IS NULL").first();
 const recent=await db.prepare("SELECT proceeds_micro-cost_micro pnl FROM trades WHERE closed_at>=? ORDER BY closed_at DESC LIMIT 2").bind(start).all();
 const consecutiveLosses=recent.results.length===2&&recent.results.every(r=>r.pnl<0);
 return {initial_micro:a.initial_micro,...totals,equity_micro:a.initial_micro+totals.pnl,available_micro:a.initial_micro+totals.pnl-(open?.cost_micro??0),session_start_micro:a.initial_micro+totals.pnl-totals.session_pnl,open,consecutiveLosses};
}
export async function openTrade(db,trade,revision){
 const id=crypto.randomUUID();
 const result=await db.prepare("INSERT INTO trades(id,symbol,session,strategy_version,opened_at,entry_price,quantity,cost_micro,entry_fee_micro,stop_bid,target_bid,fee_bps,slip_bps,control_revision) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM operating_controls WHERE id=1 AND paused=0 AND revision=?) AND NOT EXISTS(SELECT 1 FROM trades WHERE closed_at IS NULL) AND ? <= (SELECT initial_micro FROM account WHERE id=1)+COALESCE((SELECT SUM(proceeds_micro-cost_micro) FROM trades WHERE closed_at IS NOT NULL),0)")
 .bind(id,trade.symbol,trade.session,strategyVersion,trade.opened_at,trade.entry_price,trade.quantity,trade.cost_micro,trade.entry_fee_micro,trade.stop_bid,trade.target_bid,trade.fee_bps,trade.slip_bps,revision,revision,trade.cost_micro).run();
 return result.meta.changes===1?id:null;
}
export async function closeTrade(db,id,exit){
 const result=await db.prepare("UPDATE trades SET closed_at=?,exit_price=?,proceeds_micro=?,exit_fee_micro=?,reason=? WHERE id=? AND closed_at IS NULL")
 .bind(exit.closed_at,exit.exit_price,exit.proceeds_micro,exit.exit_fee_micro,exit.reason,id).run();
 return result.meta.changes===1;
}
export async function saveScan(db,now,status,payload){
 await db.prepare("INSERT INTO scan_state VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET scanned_at=excluded.scanned_at,status=excluded.status,payload=excluded.payload WHERE scan_state.scanned_at<=excluded.scanned_at").bind(now,status,JSON.stringify(payload)).run();
}
export async function saveMark(db,tradeId,q){
 await db.prepare("INSERT INTO monitor_state VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET trade_id=excluded.trade_id,quote_ts=excluded.quote_ts,bid=excluded.bid,ask=excluded.ask WHERE monitor_state.trade_id<>excluded.trade_id OR monitor_state.quote_ts<excluded.quote_ts").bind(tradeId,q.ts,String(q.bid),String(q.ask)).run();
}

export async function updatePeak(db,id,peak){
 const r=await db.prepare("UPDATE trades SET peak_bid=? WHERE id=? AND closed_at IS NULL").bind(peak,id).run();
 return r.meta.changes===1;
}
