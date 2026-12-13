import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
test("ledger prevents a second open position and atomically emits signals and outbox",()=>{
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON");
 for(const file of ["0001_initial.sql","0002_trailing_stop.sql","0003_owner_auth.sql"])db.exec(readFileSync(new URL("../migrations/"+file,import.meta.url),"utf8"));
 db.exec("INSERT INTO account VALUES(1,10000000,1000)");
 const insert=db.prepare("INSERT INTO trades(id,symbol,session,strategy_version,opened_at,entry_price,quantity,cost_micro,entry_fee_micro,stop_bid,target_bid,fee_bps,slip_bps) VALUES(?, 'TESTUSDT','2026-12-13','test',1000,'10','0.5',5000000,5000,'9','13',10,10)");
 insert.run("a");assert.throws(()=>insert.run("b"));
 assert.equal(db.prepare("SELECT COUNT(*) n FROM signals").get().n,1);
 db.prepare("UPDATE trades SET closed_at=2000,exit_price='11',proceeds_micro=5490000,exit_fee_micro=5500,reason='TAKE_PROFIT' WHERE id='a' AND closed_at IS NULL").run();
 assert.equal(db.prepare("SELECT COUNT(*) n FROM signals").get().n,2);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM notification_outbox").get().n,2);
 assert.equal(db.prepare("SELECT initial_micro+(SELECT SUM(proceeds_micro-cost_micro) FROM trades) balance FROM account").get().balance,10490000);
 insert.run("b");assert.equal(db.prepare("SELECT COUNT(*) n FROM trades WHERE closed_at IS NULL").get().n,1);
 db.close();
});
