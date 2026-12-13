CREATE TABLE account (
 id INTEGER PRIMARY KEY CHECK(id=1),
 initial_micro INTEGER NOT NULL CHECK(initial_micro BETWEEN 2000000 AND 200000000),
 created_at INTEGER NOT NULL
);
CREATE TABLE trades (
 id TEXT PRIMARY KEY,
 symbol TEXT NOT NULL,
 session TEXT NOT NULL,
 strategy_version TEXT NOT NULL,
 opened_at INTEGER NOT NULL,
 closed_at INTEGER,
 entry_price TEXT NOT NULL,
 quantity TEXT NOT NULL,
 cost_micro INTEGER NOT NULL CHECK(cost_micro>0),
 entry_fee_micro INTEGER NOT NULL CHECK(entry_fee_micro>=0),
 stop_bid TEXT NOT NULL,
 target_bid TEXT NOT NULL,
 fee_bps INTEGER NOT NULL CHECK(fee_bps BETWEEN 0 AND 9999),
 slip_bps INTEGER NOT NULL CHECK(slip_bps BETWEEN 0 AND 9999),
 exit_price TEXT,
 proceeds_micro INTEGER CHECK(proceeds_micro>=0),
 exit_fee_micro INTEGER CHECK(exit_fee_micro>=0),
 reason TEXT,
 CHECK((closed_at IS NULL AND exit_price IS NULL AND proceeds_micro IS NULL AND exit_fee_micro IS NULL AND reason IS NULL) OR
 (closed_at>=opened_at AND exit_price IS NOT NULL AND proceeds_micro IS NOT NULL AND exit_fee_micro IS NOT NULL AND reason IS NOT NULL))
);
CREATE UNIQUE INDEX one_open_trade ON trades((1)) WHERE closed_at IS NULL;
CREATE INDEX trade_closed ON trades(closed_at DESC);
CREATE INDEX trade_opened ON trades(opened_at DESC);
CREATE TABLE scan_state (
 id INTEGER PRIMARY KEY CHECK(id=1),
 scanned_at INTEGER NOT NULL,
 status TEXT NOT NULL,
 payload TEXT NOT NULL
);
CREATE TABLE signals (
 id TEXT PRIMARY KEY,
 trade_id TEXT NOT NULL REFERENCES trades(id),
 action TEXT NOT NULL CHECK(action IN ('PAPER_BUY','PAPER_SELL')),
 created_at INTEGER NOT NULL,
 payload TEXT NOT NULL,
 UNIQUE(trade_id,action)
);
CREATE INDEX signals_time ON signals(created_at DESC);
CREATE TABLE notification_outbox (
 id TEXT PRIMARY KEY REFERENCES signals(id),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
 attempts INTEGER NOT NULL DEFAULT 0,
 next_attempt INTEGER NOT NULL,
 last_error TEXT
);
CREATE INDEX pending_notifications ON notification_outbox(status,next_attempt);
CREATE TABLE ai_daily (
 utc_day TEXT PRIMARY KEY,
 used INTEGER NOT NULL CHECK(used>=0)
);
CREATE TABLE monitor_state (
 id INTEGER PRIMARY KEY CHECK(id=1),
 trade_id TEXT NOT NULL,
 quote_ts INTEGER NOT NULL,
 bid TEXT NOT NULL,
 ask TEXT NOT NULL
);
CREATE TRIGGER trade_buy AFTER INSERT ON trades BEGIN
 INSERT INTO signals VALUES(NEW.id||':buy',NEW.id,'PAPER_BUY',NEW.opened_at,
 json_object('symbol',NEW.symbol,'entry',NEW.entry_price,'quantity',NEW.quantity,'cost_micro',NEW.cost_micro,'stop',NEW.stop_bid,'target',NEW.target_bid));
 INSERT INTO notification_outbox(id,next_attempt) VALUES(NEW.id||':buy',NEW.opened_at);
END;
CREATE TRIGGER trade_sell AFTER UPDATE OF closed_at ON trades
 WHEN OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL BEGIN
 INSERT INTO signals VALUES(NEW.id||':sell',NEW.id,'PAPER_SELL',NEW.closed_at,
 json_object('symbol',NEW.symbol,'exit',NEW.exit_price,'pnl_micro',NEW.proceeds_micro-NEW.cost_micro,'reason',NEW.reason));
 INSERT INTO notification_outbox(id,next_attempt) VALUES(NEW.id||':sell',NEW.closed_at);
END;
